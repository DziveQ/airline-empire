/**
 * Flight crew: cockpit crew pairs with type ratings, home bases, duty limits
 * and rest (EASA ORO.FTL, simplified; data/crew.ts), standby and positioning.
 *
 * Pilot headcount still lives in the workforce pools; crewDaily keeps one
 * pair per available captain and first officer, assigns ratings and bases to
 * fit the fleet, sets standby and positions slip crews to outstations. Each
 * flight then takes a legal pair when its turnaround is planned: preferably
 * the pair already on the aircraft, else a rested pair at the airport.
 * Delays carry over to the crew's next flight through the duty clock.
 */
import type { Aircraft, Company, CrewTeam, FlightInstance, WorldState } from '../types';
import { FTL, CREW_PLANNING, ratingOf } from '../data/crew';
import { TIMING } from '../data/timing';
import { MODELS } from '../data/aircraft';
import { AIRPORTS } from '../data/airports';
import { localMinuteOfDay } from '../core/localtime';
import { chance } from '../core/rng';
import { cents, type Cents } from '../core/money';
import { haversineKm } from '../core/util';
import { book } from './ledger';
import { weeklyBlockHours, blockMinutes } from './schedule';

const MIN = 60_000;
const DAY = 86_400_000;

export function modelRating(modelId: string): string {
  return ratingOf(MODELS[modelId].family);
}

export function teamsOf(c: Company): CrewTeam[] {
  return (c.crew ??= []);
}

// ------------------------------------------------------------------ Duty limits

/** Maximum basic FDP (two pilots) for a duty starting at a local minute of the day, with n sectors. */
export function basicFdpMin(localStartMin: number, sectors: number): number {
  let max = FTL.fdpBands[0][1];
  for (const [from, v] of FTL.fdpBands) if (localStartMin >= from) max = v;
  return Math.max(FTL.minFdpMin, max - Math.max(0, sectors - 2) * FTL.perSectorReductionMin);
}

function restClass(modelId: string): 'class1' | 'class3' {
  const m = MODELS[modelId];
  return m.category === 'widebody' || m.category === 'jumbo' || (m.freighter && m.mtowT > 150) ? 'class1' : 'class3';
}

/** Scheduled block minutes of a flight (taxi out, air time, taxi in). */
export function flightBlockMin(f: FlightInstance): number {
  return f.ops ? f.ops.taxiOutMin + f.ops.airMin + f.ops.taxiInMin : f.blockMin;
}

/**
 * Pilots needed for a single-sector duty: 2, 3 or 4 (augmented), or 0 when
 * even a four-pilot crew would exceed the ultra-long-haul limit.
 */
export function pilotsNeeded(modelId: string, from: string, reportAt: number, blockMin: number): number {
  const need = FTL.reportMin + blockMin + FTL.postFlightMin;
  if (need <= basicFdpMin(localMinuteOfDay(from, reportAt), 1)) return 2;
  const aug = FTL.augmented[restClass(modelId)];
  if (need <= aug[3]) return 3;
  if (need <= aug[4]) return 4;
  return need <= FTL.ulrFdpMin && restClass(modelId) === 'class1' ? 4 : 0;
}

/** FDP limit for a duty: basic by local start time and sectors, or augmented (ULR when a single sector needs it). */
export function fdpLimitMin(modelId: string, dutyFrom: string, dutyStart: number, sectors: number, pilots: number, sectorBlockMin = 0): number {
  if (pilots < 3) return basicFdpMin(localMinuteOfDay(dutyFrom, dutyStart), sectors);
  const aug = FTL.augmented[restClass(modelId)];
  if (pilots === 3) return aug[3];
  const need = FTL.reportMin + sectorBlockMin + FTL.postFlightMin;
  return restClass(modelId) === 'class1' ? Math.max(aug[4], Math.min(FTL.ulrFdpMin, need)) : aug[4];
}

/** Minimum rest after a duty of `dutyMin` minutes, at home base or away. */
export function restMin(team: CrewTeam, dutyMin: number, at = team.loc): number {
  return Math.max(dutyMin, at === team.base ? FTL.restHomeMin : FTL.restAwayMin);
}

/** When the pair's rest after its last duty ends (0 = no duty yet). */
export function restEnd(team: CrewTeam): number {
  if (!team.dutyStart) return 0;
  return team.dutyEnd + restMin(team, Math.max(0, team.dutyEnd - team.dutyStart) / MIN) * MIN;
}

/** Duty minutes in the 7 days before `at`, excluding the current duty. */
export function duty7Min(team: CrewTeam, at: number): number {
  let s = 0;
  for (const [start, min] of team.recent) if (start >= at - 7 * DAY) s += min;
  return s;
}

/** Make expired training, sickness and positioning available again. */
function refresh(team: CrewTeam, now: number): void {
  if ((team.status === 'off' || team.status === 'training') && team.freeAt <= now) team.status = 'line';
}

export interface TeamCheck {
  legal: boolean;
  /** The flight starts a new duty (else it continues the current one). */
  newDuty: boolean;
  /** Report time of the duty. */
  dutyStart: number;
  /** Earliest off-block this pair could make. */
  earliestOff: number;
  /** Minutes beyond the FDP limit (positive = illegal without discretion). */
  overMin: number;
  reason?: string;
}

/**
 * Whether a pair may operate a flight pushing back at `offBlockAt`. A pair
 * whose rest is not complete continues its duty (the gap counts as duty).
 */
export function checkTeam(team: CrewTeam, f: FlightInstance, modelId: string, offBlockAt: number, pilots: number, now: number, forceNew = false): TeamCheck {
  refresh(team, now);
  const block = flightBlockMin(f);
  const reportAt = f.std - FTL.reportMin * MIN;
  const endOf = (off: number) => off + (block + FTL.postFlightMin) * MIN;
  const rested = Math.max(restEnd(team), team.freeAt);
  const continuing = !forceNew && team.dutyStart > 0 && rested > reportAt && team.dutyEnd > reportAt - 6 * 60 * MIN && team.loc === f.from && team.pilots === pilots;
  if (continuing) {
    const limit = fdpLimitMin(modelId, team.dutyFrom, team.dutyStart, team.sectors + 1, pilots, block);
    const off = Math.max(offBlockAt, team.dutyEnd);
    const over = Math.round((endOf(off) - team.dutyStart) / MIN - limit);
    const d7 = duty7Min(team, team.dutyStart) + (endOf(off) - team.dutyStart) / MIN;
    if (d7 > FTL.maxDuty7dMin) return { legal: false, newDuty: false, dutyStart: team.dutyStart, earliestOff: off, overMin: over, reason: 'Over 60 duty hours in 7 days' };
    return { legal: over <= 0, newDuty: false, dutyStart: team.dutyStart, earliestOff: off, overMin: over, reason: over > 0 ? 'Duty time limit' : undefined };
  }
  const start = Math.max(reportAt, rested, forceNew ? offBlockAt - FTL.reportMin * MIN : 0);
  const off = Math.max(offBlockAt, start + FTL.reportMin * MIN);
  const limit = fdpLimitMin(modelId, f.from, start, 1, pilots, block);
  const over = Math.round((endOf(off) - start) / MIN - limit);
  const d7 = duty7Min(team, start) + (endOf(off) - start) / MIN;
  if (d7 > FTL.maxDuty7dMin) return { legal: false, newDuty: true, dutyStart: start, earliestOff: off, overMin: over, reason: 'Over 60 duty hours in 7 days' };
  const late = off > offBlockAt;
  return { legal: over <= 0 && !late, newDuty: true, dutyStart: start, earliestOff: off, overMin: over, reason: late ? 'Rest not complete' : over > 0 ? 'Duty time limit' : undefined };
}

// ------------------------------------------------------------------ Assignment

export interface CrewOffer {
  teams: CrewTeam[];
  checks: TeamCheck[];
}

export interface CrewSearch {
  pilots: number;
  /** Legal line pairs, best first. */
  line: CrewOffer | null;
  /** Legal standby pairs at the airport. */
  standby: CrewOffer | null;
  /** Earliest off-block enough line pairs at the airport could make after rest (delay option). */
  earliestOff: number | null;
  /** The pairs for that delayed push-back, so a delay can reserve them. */
  delayed: CrewOffer | null;
  /** Pairs that could position from elsewhere and still operate, with their arrival. */
  position: (CrewOffer & { arrival: number; cost: Cents; from: string }) | null;
  /** The aircraft's current pair could operate with commander's discretion. */
  discretion: CrewOffer | null;
  reason: string;
}

function busy(team: CrewTeam, f: FlightInstance): boolean {
  return !!team.flightId && team.flightId !== f.id;
}

/** Best `n` candidates; with `prefer`, the best ones passing it when there are enough. */
function pick(cands: { t: CrewTeam; chk: TeamCheck }[], n: number, ac: Aircraft, prefer?: (x: { t: CrewTeam; chk: TeamCheck }) => boolean): CrewOffer | null {
  if (cands.length < n) return null;
  cands.sort((a, b) => {
    const sa = a.t.aircraftId === ac.id && !a.chk.newDuty ? 0 : !a.chk.newDuty ? 1 : 2;
    const sb = b.t.aircraftId === ac.id && !b.chk.newDuty ? 0 : !b.chk.newDuty ? 1 : 2;
    return sa - sb || duty7Min(a.t, a.chk.dutyStart) - duty7Min(b.t, b.chk.dutyStart) || (a.t.id < b.t.id ? -1 : 1);
  });
  let sel = cands.slice(0, n);
  if (prefer && !sel.every(prefer)) {
    const good: typeof cands = [];
    for (const x of cands) {
      if (prefer(x)) good.push(x);
      if (good.length === n) break;
    }
    if (good.length === n) sel = good;
  }
  return { teams: sel.map((x) => x.t), checks: sel.map((x) => x.chk) };
}

export function positioningMinutes(from: string, to: string, modelId: string): number {
  const a = AIRPORTS[from];
  const b = AIRPORTS[to];
  const km = haversineKm(a.lat, a.lon, b.lat, b.lon);
  return blockMinutes(km, MODELS[modelId], from, to) + CREW_PLANNING.positionExtraMin;
}

export function positioningCost(state: WorldState, from: string, to: string, pairs = 1): Cents {
  const a = AIRPORTS[from];
  const b = AIRPORTS[to];
  const km = haversineKm(a.lat, a.lon, b.lat, b.lon);
  const p = CREW_PLANNING.positionTicketUsd;
  return cents((p.base + p.perKm * km) * 2 * pairs * state.economy.inflationIndex * 100);
}

/** Look for legal crew for a flight pushing back at `offBlockAt`. Pure: draws no random numbers. */
/**
 * Could the pair, after operating `f`, also operate the aircraft's next
 * sector `ret` out of the outstation? Crew planners pair an outbound sector
 * with its return so crews are not stranded where none are based.
 */
function canReturn(t: CrewTeam, chk: TeamCheck, f: FlightInstance, ret: FlightInstance, modelId: string, pilots: number, now: number): boolean {
  const onBlock = chk.earliestOff + flightBlockMin(f) * MIN;
  const after: CrewTeam = {
    ...t,
    loc: f.to,
    dutyStart: chk.dutyStart,
    dutyFrom: chk.newDuty ? f.from : t.dutyFrom,
    sectors: chk.newDuty ? 1 : t.sectors + 1,
    dutyEnd: onBlock + FTL.postFlightMin * MIN,
    freeAt: onBlock + FTL.postFlightMin * MIN,
    pilots,
    status: 'line',
  };
  delete after.flightId;
  return checkTeam(after, ret, modelId, Math.max(ret.std, onBlock), pilots, now).legal;
}

export function findCrew(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance, offBlockAt: number, exclude?: Set<string>, ret?: FlightInstance): CrewSearch {
  const now = state.now;
  const rating = modelRating(ac.modelId);
  const block = flightBlockMin(f);
  const pilots = pilotsNeeded(ac.modelId, f.from, f.std - FTL.reportMin * MIN, block);
  const out: CrewSearch = { pilots, line: null, standby: null, earliestOff: null, delayed: null, position: null, discretion: null, reason: '' };
  if (!pilots) {
    out.reason = `The ${Math.round(block / 60)} h sector exceeds the ultra-long-haul duty limit even with four pilots.`;
    return out;
  }
  const n = pilots > 2 ? 2 : 1;
  const line: { t: CrewTeam; chk: TeamCheck }[] = [];
  const stby: { t: CrewTeam; chk: TeamCheck }[] = [];
  const disc: { t: CrewTeam; chk: TeamCheck }[] = [];
  const resting: CrewTeam[] = [];
  let rated = 0;
  for (const t of teamsOf(c)) {
    if (t.rating !== rating || t.loc !== f.from || busy(t, f) || exclude?.has(t.id)) continue;
    refresh(t, now);
    if (t.status === 'off' || t.status === 'training' || t.freeAt > now + 12 * 60 * MIN) continue;
    rated++;
    const chk = checkTeam(t, f, ac.modelId, offBlockAt, pilots, now);
    if (chk.legal) (t.status === 'standby' ? stby : line).push({ t, chk });
    else if (t.status === 'line') {
      if (!chk.newDuty && chk.overMin > 0 && chk.overMin <= (pilots > 2 ? FTL.discretionAugmentedMin : FTL.discretionMin) && t.aircraftId === ac.id && !t.discretionMin) disc.push({ t, chk });
      resting.push(t);
    }
  }
  // Prefer pairs that can also fly the aircraft back from the outstation.
  const back = ret ? (x: { t: CrewTeam; chk: TeamCheck }) => f.to === x.t.base || canReturn(x.t, x.chk, f, ret, ac.modelId, pilots, now) : undefined;
  out.line = pick(line, n, ac, back);
  out.standby = !out.line && stby.length ? pick([...line, ...stby], n, ac, back) : null;
  out.discretion = disc.length >= n ? pick(disc, n, ac) : null;
  // Earliest legal push-back with a fresh duty after rest (only needed when no pair is legal now).
  const later: { t: CrewTeam; off: number }[] = [];
  if (!out.line) {
    for (const t of resting) {
      const off = Math.max(offBlockAt, Math.max(restEnd(t), t.freeAt) + FTL.reportMin * MIN);
      if (checkTeam(t, f, ac.modelId, off, pilots, now, true).legal) later.push({ t, off });
    }
  }
  if (later.length >= n) {
    later.sort((a, b) => a.off - b.off || (a.t.id < b.t.id ? -1 : 1));
    const sel = later.slice(0, n);
    const off = sel[n - 1].off;
    out.earliestOff = off;
    out.delayed = { teams: sel.map((x) => x.t), checks: sel.map((x) => checkTeam(x.t, f, ac.modelId, off, pilots, now, true)) };
  }
  // Positioning: rested pairs elsewhere, nearest first.
  if (!out.line && (c.opsPolicy?.allowPositioning ?? true)) {
    const cands: { t: CrewTeam; arrival: number }[] = [];
    for (const t of teamsOf(c)) {
      // Only from crew bases: pairs at outstations are slip crews waiting for their own return flights.
      if (t.rating !== rating || t.loc === f.from || t.loc !== t.base || busy(t, f) || exclude?.has(t.id)) continue;
      refresh(t, now);
      if (t.status === 'off' || t.status === 'training' || Math.max(restEnd(t), t.freeAt) > now) continue;
      cands.push({ t, arrival: now + positioningMinutes(t.loc, f.from, ac.modelId) * MIN });
    }
    cands.sort((a, b) => a.arrival - b.arrival || (a.t.id < b.t.id ? -1 : 1));
    const sel = cands.slice(0, n);
    if (sel.length === n) {
      const arrival = Math.max(...sel.map((x) => x.arrival));
      const off = Math.max(offBlockAt, arrival + 30 * MIN);
      // Positioning before a flight duty counts as part of it: the duty starts now.
      const limit = fdpLimitMin(ac.modelId, sel[0].t.loc, now, 1, pilots, block);
      if ((off + (block + FTL.postFlightMin) * MIN - now) / MIN <= limit) {
        const from = sel[0].t.loc;
        const chk: TeamCheck = { legal: true, newDuty: true, dutyStart: now, earliestOff: off, overMin: 0 };
        out.position = { teams: sel.map((x) => x.t), checks: sel.map(() => chk), arrival, cost: positioningCost(state, from, f.from, n), from };
      }
    }
  }
  out.reason = rated === 0 ? `No ${rating}-rated crew at ${f.from}.` : `No ${rating}-rated crew at ${f.from} is within duty and rest limits.`;
  return out;
}

/** Roll for sickness among new-duty pairs; sick pairs go off. Returns the pairs that reported fit. */
export function reportForDuty(state: WorldState, offer: CrewOffer): boolean {
  let fit = true;
  offer.teams.forEach((t, i) => {
    if (offer.checks[i].newDuty && chance(state.rng, CREW_PLANNING.sickPerDuty)) {
      t.status = 'off';
      t.freeAt = state.now + CREW_PLANNING.sickHours * 60 * MIN;
      fit = false;
    }
  });
  return fit;
}

/** Put pairs on a flight. */
export function assignTeams(state: WorldState, c: Company, offer: CrewOffer, f: FlightInstance, ac: Aircraft, pilots: number, positionedFrom?: string): void {
  offer.teams.forEach((t, i) => {
    const chk = offer.checks[i];
    if (chk.newDuty) {
      if (t.dutyStart) t.recent.push([t.dutyStart, Math.round(Math.max(0, t.dutyEnd - t.dutyStart) / MIN)]);
      t.recent = t.recent.filter(([s]) => s >= chk.dutyStart - 7 * DAY);
      // A rest away from base means a hotel night and allowances.
      if (t.dutyStart && t.loc !== t.base && !positionedFrom) book(c, 'crewTravel', -cents(CREW_PLANNING.layoverUsdPerPilot * 2 * state.economy.inflationIndex * 100));
      t.dutyStart = chk.dutyStart;
      t.dutyFrom = positionedFrom ?? f.from;
      t.sectors = 1;
      t.pilots = pilots;
      t.discretionMin = 0;
      t.dutyEnd = chk.earliestOff;
    } else {
      t.sectors += 1;
      t.dutyEnd = Math.max(t.dutyEnd, chk.earliestOff);
    }
    t.status = 'line';
    t.flightId = f.id;
    t.aircraftId = ac.id;
    t.loc = f.from;
  });
  f.crew = offer.teams.map((t) => t.id);
  f.pilots = pilots;
}

/** Positioning: book tickets and move the pairs; they arrive at `arrival`. */
export function positionTeams(state: WorldState, c: Company, offer: CrewOffer & { arrival: number; cost: Cents }, to: string): void {
  book(c, 'crewTravel', -offer.cost);
  for (const t of offer.teams) {
    t.loc = to;
    t.freeAt = offer.arrival;
  }
}

/** The crew of a flight is on block at `to`. */
export function crewOnBlock(state: WorldState, c: Company, f: FlightInstance, to: string): void {
  for (const id of f.crew ?? []) {
    const t = teamsOf(c).find((x) => x.id === id);
    if (!t || t.flightId !== f.id) continue;
    t.loc = to;
    t.dutyEnd = state.now + FTL.postFlightMin * MIN;
    delete t.flightId;
  }
}

/** Release the crew of a cancelled flight. A duty that had not flown yet is undone. */
export function releaseCrew(state: WorldState, c: Company, f: FlightInstance): void {
  for (const id of f.crew ?? []) {
    const t = teamsOf(c).find((x) => x.id === id);
    if (!t || t.flightId !== f.id) continue;
    delete t.flightId;
    t.sectors = Math.max(0, t.sectors - 1);
    if (t.sectors === 0) {
      // Reported but never flew: the duty ends now if they had reported, else it never started.
      if (t.dutyStart >= state.now) {
        const last = t.recent.pop();
        t.dutyStart = last ? last[0] : 0;
        t.dutyEnd = last ? last[0] + last[1] * MIN : 0;
        t.dutyFrom = t.base;
      } else t.dutyEnd = state.now;
    }
  }
  delete f.crew;
}

/** Commander's discretion used: record it on the pairs. */
export function useDiscretion(offer: CrewOffer): void {
  offer.teams.forEach((t, i) => (t.discretionMin = Math.max(1, offer.checks[i].overMin)));
}

// ------------------------------------------------------------------ Daily planning

/** Relative crew need per type rating from the fleet's scheduled block hours (augmented sectors count extra). */
function ratingDemand(state: WorldState, c: Company): Map<string, { need: number; base: Map<string, number> }> {
  const out = new Map<string, { need: number; base: Map<string, number> }>();
  for (const ac of Object.values(state.aircraft)) {
    if (ac.companyId !== c.id) continue;
    const r = modelRating(ac.modelId);
    let e = out.get(r);
    if (!e) out.set(r, (e = { need: 0, base: new Map() }));
    let aug = 1;
    for (const rot of ac.rotations) {
      const route = state.routes[rot.routeId];
      if (!route) continue;
      const blk = blockMinutes(route.distanceKm, MODELS[ac.modelId], route.origin, route.destination);
      if (blk + FTL.reportMin + FTL.postFlightMin > 13 * 60) aug = Math.max(aug, 2);
    }
    e.need += Math.max(0.5, (weeklyBlockHours(state, c, ac) / 17) * aug);
    e.base.set(ac.base, (e.base.get(ac.base) ?? 0) + 1);
  }
  return out;
}

function mainBase(e: { base: Map<string, number> } | undefined, c: Company): string {
  let best = '';
  let n = -1;
  for (const [b, k] of [...(e?.base ?? new Map<string, number>())].sort((x, y) => (x[0] < y[0] ? -1 : 1))) if (k > n) [best, n] = [b, k];
  return best || Object.values(c.bases).find((b) => b.isHub)?.airport || Object.keys(c.bases)[0];
}

/** Pairs available for flying: one per captain and first officer, less leave and training. */
export function crewPairsTarget(c: Company): number {
  return Math.floor(Math.min(c.workforce.pilots.headcount, c.workforce.firstOfficers.headcount) * CREW_PLANNING.availability);
}

function newTeam(state: WorldState, base: string, rating: string): CrewTeam {
  return { id: `ct${state.nextId++}`, base, rating, loc: base, status: 'line', freeAt: 0, dutyStart: 0, dutyEnd: 0, dutyFrom: base, sectors: 0, pilots: 2, recent: [] };
}

/**
 * Keep the crew pairs in line with headcount and fleet: add or remove pairs,
 * retrain pairs to the type ratings the fleet needs, and set standby.
 */
export function syncCrew(state: WorldState, c: Company): void {
  const teams = teamsOf(c);
  const now = state.now;
  for (const t of teams) refresh(t, now);
  const demand = ratingDemand(state, c);
  const target = crewPairsTarget(c);
  const totalNeed = [...demand.values()].reduce((s, e) => s + e.need, 0);
  const want = new Map<string, number>();
  for (const [r, e] of [...demand].sort((a, b) => (a[0] < b[0] ? -1 : 1))) want.set(r, totalNeed > 0 ? (e.need / totalNeed) * target : 0);
  const have = () => {
    const m = new Map<string, number>();
    for (const t of teams) m.set(t.rating, (m.get(t.rating) ?? 0) + 1);
    return m;
  };
  const gap = (r: string, h: Map<string, number>) => (want.get(r) ?? 0) - (h.get(r) ?? 0);
  // Add pairs for new hires.
  while (teams.length < target) {
    const h = have();
    const r = [...want.keys()].sort((a, b) => gap(b, h) - gap(a, h) || (a < b ? -1 : 1))[0];
    if (!r) break;
    teams.push(newTeam(state, mainBase(demand.get(r), c), r));
  }
  // Remove pairs after departures: idle pairs of the most over-staffed rating first.
  while (teams.length > target) {
    const h = have();
    const idle = teams.filter((t) => !t.flightId);
    if (!idle.length) break;
    idle.sort((a, b) => gap(a.rating, h) - gap(b.rating, h) || (a.loc === a.base ? 0 : 1) - (b.loc === b.base ? 0 : 1) || (a.id < b.id ? 1 : -1));
    teams.splice(teams.indexOf(idle[0]), 1);
  }
  // Type rating courses: move idle pairs from a clear surplus to a clear shortage.
  for (let guard = 0; guard < 20; guard++) {
    const h = have();
    const ratings = [...new Set([...want.keys(), ...h.keys()])].sort();
    const short = ratings.filter((r) => gap(r, h) >= 1).sort((a, b) => gap(b, h) - gap(a, h))[0];
    const surplus = ratings.filter((r) => gap(r, h) <= -1).sort((a, b) => gap(a, h) - gap(b, h))[0];
    if (!short || !surplus) break;
    const t = teams.find((x) => x.rating === surplus && !x.flightId && x.status !== 'training' && x.loc === x.base);
    if (!t) break;
    t.rating = short;
    t.base = mainBase(demand.get(short), c);
    t.loc = t.base;
    t.status = 'training';
    t.freeAt = now + TIMING.typeRatingHours * 3_600_000;
    delete t.aircraftId;
    book(c, 'training', -cents(CREW_PLANNING.typeRatingUsdPerPilot * 2 * state.economy.inflationIndex * 100));
  }
  // Standby: a share of the idle pairs at each base and rating.
  const pct = (c.opsPolicy?.standbyPct ?? CREW_PLANNING.defaultStandbyPct) / 100;
  const groups = new Map<string, CrewTeam[]>();
  for (const t of teams) {
    if (t.status !== 'line' && t.status !== 'standby') continue;
    const k = `${t.base}|${t.rating}`;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = []));
    g.push(t);
  }
  for (const k of [...groups.keys()].sort()) {
    const g = groups.get(k)!;
    const wantStandby = Math.round(g.length * pct);
    const pool = g.filter((t) => !t.flightId && t.loc === t.base).sort((a, b) => duty7Min(a, now) - duty7Min(b, now) || (a.id < b.id ? -1 : 1));
    pool.forEach((t, i) => (t.status = i < wantStandby ? 'standby' : 'line'));
  }
}

/**
 * Slip crews: today's departures from airports where no pair is based need a
 * rested pair there when the inbound pair cannot continue (overnight stops,
 * long sectors). Crew planners book the positioning ahead of the day (the
 * tickets are charged now and the pair is assumed rested on arrival). Pairs
 * left at an outstation with nothing to fly go home.
 */
export function planSlipCrews(state: WorldState, c: Company, flights: FlightInstance[], instant = false): void {
  const teams = teamsOf(c);
  const now = state.now;
  const crewBases = new Set(teams.map((t) => `${t.base}|${t.rating}`));
  const need = new Map<string, number>();
  const byAc = new Map<string, FlightInstance[]>();
  for (const f of flights) {
    if (f.companyId !== c.id || f.phase !== 'scheduled') continue;
    let a = byAc.get(f.aircraftId);
    if (!a) byAc.set(f.aircraftId, (a = []));
    a.push(f);
  }
  for (const [acId, list] of [...byAc].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const ac = state.aircraft[acId];
    if (!ac) continue;
    const r = modelRating(ac.modelId);
    list.sort((a, b) => a.std - b.std);
    list.forEach((f, i) => {
      if (crewBases.has(`${f.from}|${r}`)) return;
      const prev = list[i - 1];
      let ok = false;
      if (prev && prev.to === f.from) {
        const start = prev.std - FTL.reportMin * MIN;
        const end = f.sta + FTL.postFlightMin * MIN;
        const pilots = pilotsNeeded(ac.modelId, prev.from, start, flightBlockMin(prev));
        ok = pilots > 0 && (end - start) / MIN <= fdpLimitMin(ac.modelId, prev.from, start, 2, pilots, flightBlockMin(prev)) && f.std - prev.sta < 6 * 60 * MIN;
      }
      if (!ok) {
        const k = `${f.from}|${r}`;
        const pilots = pilotsNeeded(ac.modelId, f.from, f.std - FTL.reportMin * MIN, Math.round(flightBlockMin(f) * (1 + CREW_PLANNING.blockBufferPct / 100)));
        need.set(k, (need.get(k) ?? 0) + (pilots === 2 ? 1 : 2));
      }
    });
  }
  const at = (loc: string, r: string) => teams.filter((t) => t.loc === loc && t.rating === r && !t.flightId && t.status !== 'training');
  for (const k of [...need.keys()].sort()) {
    const [loc, r] = k.split('|');
    let missing = need.get(k)! - at(loc, r).length;
    if (missing <= 0) continue;
    const donors = teams
      .filter((t) => t.rating === r && t.loc === t.base && !t.flightId && (t.status === 'line' || t.status === 'standby') && Math.max(restEnd(t), t.freeAt) <= now)
      .sort((a, b) => duty7Min(a, now) - duty7Min(b, now) || (a.id < b.id ? -1 : 1));
    for (const t of donors) {
      if (missing <= 0) break;
      // Keep the base's standby cover and at least one pair per departure wave.
      if (at(t.base, r).length <= 1) continue;
      if (!instant) book(c, 'crewTravel', -positioningCost(state, t.loc, loc));
      t.loc = loc;
      t.status = 'line';
      delete t.aircraftId;
      missing--;
    }
  }
  // Pairs stranded at an outstation with nothing to fly today go home.
  for (const t of teams) {
    if (t.loc === t.base || t.flightId || t.status === 'training') continue;
    const k = `${t.loc}|${t.rating}`;
    if ((need.get(k) ?? 0) > 0) {
      need.set(k, need.get(k)! - 1);
      continue;
    }
    if (Math.max(restEnd(t), t.freeAt) > now) continue;
    if (!instant) book(c, 'crewTravel', -positioningCost(state, t.loc, t.base));
    t.loc = t.base;
    delete t.aircraftId;
  }
}

/** Daily crew planning for one airline (after today's flights are built). */
export function crewDaily(state: WorldState, c: Company, flights: FlightInstance[], initial = false): void {
  syncCrew(state, c);
  planSlipCrews(state, c, flights, initial);
}
