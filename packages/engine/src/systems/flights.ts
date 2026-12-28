/**
 * Flight operations. Each flight is a chain of timed queue events:
 *
 *   plan (STD-2h) > release (STD-1h) > board > off-block > taxi > airborne
 *   > landed > on-block > turnaround done
 *
 * The release decides whether the flight may operate (aircraft status,
 * airport closures, crew, strikes, technical faults and the dispatch plan:
 * fuel, weights, runway, ETOPS). Boarding waits for the aircraft: a late
 * inbound flight delays the turnaround and so the next departure. Money,
 * wear and statistics are booked at on-block.
 */
import type { Aircraft, Company, Defect, FlightInstance, Route, WorldState, FeedbackCause, QueuedEvent, FlightEventPhase, TurnTask, IssueOption, OpsIssue } from '../types';
import { schedule } from '../core/queue';
import { msToTick, tickToMs } from '../core/time';
import { BOARDING_MIN, FLIGHT_TIMING, DISPATCH } from '../data/performance';
import { planFlight, estimateBurnKg, paxMassKg, pickAlternate } from './dispatch';
import { weatherAt } from './weather';
import { turnaroundMinutes, blockMinutes } from './schedule';

import { pushNews } from './ledger';
import { addPartWear, aircraftPerformance, brakeCoolingMin } from './mods';
import { MODELS } from '../data/aircraft';
import { AIRPORTS } from '../data/airports';
import { cents, type Cents } from '../core/money';
import { chance, randInt, nextRandom } from '../core/rng';
import { localMinuteOfDay } from '../core/localtime';
import { COMPENSATION, CONNECTIONS, CURFEWS, DIVERSION, SLOTS, inCurfew } from '../data/disruption';
import { REPAIRS, CHECKS, MEL_DAYS } from '../data/maintenance';
import { FTL } from '../data/crew';
import { findCrew, reportForDuty, assignTeams, positionTeams, crewOnBlock, releaseCrew, teamsOf, flightBlockMin, fdpLimitMin, type CrewSearch } from './crew';
import { airworthinessProblem, rollDefect, deferDefect, repairPlan, startRepair, defectDef, planMaintenance, dailyCheckDue, bookDailyCheck, workLabel } from './maintenance';
import { raiseIssue, issueHandlers, policyOf, delayCost, cancelCost, paxOf, lostConnectionShare, issuesOf, type IssueInput } from './ops';
import { dayOf, toDate } from '../core/time';
import { clamp, haversineKm } from '../core/util';
import { book } from './ledger';
import { getModifiers } from './modifiers';
import { aircraftAge } from './fleet';
import { productEffects, isPartnerBase } from './commercial';
import { ALLIANCE_RULES } from '../data/commercial';
import { CABIN_Q } from './demand';

export const MAINT_COST_FACTOR = 0.4;
export const DISTRIBUTION_RATE = 0.09;
const CATERING_POS: Record<string, number> = { ultra_low_cost: 0.2, low_cost: 0.5, standard: 1, premium: 1.4, luxury: 2.0 };
const POLICY_COST: Record<string, number> = { minimal: 0.8, standard: 1, intensive: 1.3 };
export const POLICY_WEAR: Record<string, number> = { minimal: 1.4, standard: 1, intensive: 0.7 };
const SERVICE_SAT: Record<string, number> = { ultra_low_cost: -10, low_cost: -5, standard: 0, premium: 6, luxury: 11 };

/** Effective fuel price (USD/kg) after hedging and local multipliers. */
export function fuelPriceFor(state: WorldState, c: Company, airport: string): number {
  const eco = state.economy;
  const hedge = getModifiers(state, c).fuelHedging;
  const p = eco.fuelMean + (eco.fuelPrice - eco.fuelMean) * (1 - hedge);
  return p * eco.inflationIndex * state.airports[airport].fuelMultiplier;
}

export interface FlightCosts {
  fuelKg: number;
  fuel: Cents;
  carbon: Cents;
  airportFees: Cents;
  navigation: Cents;
  handling: Cents;
  catering: Cents;
  maintenance: Cents;
  total: Cents;
}

/** Per-flight cost model. Used by execution and by estimates. */
export function flightCosts(
  state: WorldState,
  c: Company,
  modelId: string,
  ageYears: number,
  condition: number,
  from: string,
  to: string,
  distanceKm: number,
  blockMin: number,
  pax: { F: number; J: number; Y: number },
  seatsTotal: number,
  cargoKg: number,
  /** Planned burn from the flight's dispatch plan; estimated when absent. */
  burnKg?: number,
  /** Maintenance cost change from aircraft modifications (fraction). */
  maintExtra = 0,
): FlightCosts {
  const m = MODELS[modelId];
  const mods = getModifiers(state, c);
  const infl = state.economy.inflationIndex;
  const paxTotal = pax.F + pax.J + pax.Y;
  const mass = paxMassKg(distanceKm);
  const fuelKg = burnKg ?? estimateBurnKg(state, c, modelId, ageYears, distanceKm, paxTotal * (mass.pax + mass.bag) + cargoKg);
  const fuel = cents(fuelKg * fuelPriceFor(state, c, from) * 100);
  const origin = AIRPORTS[from];
  const carbonPrice = state.economy.carbonPrice[origin.region] ?? 0;
  const carbon = cents(((fuelKg * 3.16) / 1000) * carbonPrice * (1 - mods.carbonCost) * 100);
  const apFrom = state.airports[from];
  const apTo = state.airports[to];
  const landing = AIRPORTS[to].landingFeePerTonne * m.mtowT * apTo.feeMultiplier;
  const paxFees = origin.paxFee * paxTotal * apFrom.feeMultiplier;
  const airportFees = cents((landing + paxFees) * infl * 100);
  const navigation = cents(0.07 * distanceKm * Math.sqrt(m.mtowT / 50) * infl * 100);
  const ownBase = c.bases[from];
  const gh = ownBase?.facilities.groundHandling ?? 0;
  const cargoFac = ownBase?.facilities.cargo ?? 0;
  const partnerF = !ownBase && isPartnerBase(state, c, from) ? 1 - ALLIANCE_RULES.partnerHandling : 1;
  const handlingBase = (200 + 4 * paxTotal) * (1 - mods.groundCost) * (1 - 0.03 * gh) * (ownBase ? 0.85 : partnerF);
  const cargoHandling = cargoKg * 0.08 * (1 - mods.cargoCost) * (1 - 0.04 * cargoFac);
  const handling = cents((handlingBase + cargoHandling) * infl * 100);
  const dk = distanceKm / 1000;
  const pos = (CATERING_POS[c.positioning] ?? 1) * productEffects(c).cateringMult;
  const catering = cents((pax.Y * (2 + dk * 3) + pax.J * (15 + dk * 12) + pax.F * (40 + dk * 25)) * pos * infl * 100);
  const hangar = c.bases[from]?.facilities.maintenance ?? 0;
  const maintenance = cents(
    m.maintPerHour * MAINT_COST_FACTOR * (blockMin / 60) * (1 + 0.035 * ageYears) * (1 + (100 - condition) / 200) *
      (1 - mods.maintenanceCost) * (1 - 0.04 * hangar) * (POLICY_COST[c.maintenancePolicy] ?? 1) *
      state.economy.maintenanceCostIndex * (1 + maintExtra) * infl * 100,
  );
  const total = fuel + carbon + airportFees + navigation + handling + catering + maintenance;
  return { fuelKg, fuel, carbon, airportFees, navigation, handling, catering, maintenance, total };
}

/** Probability that a flight suffers a technical failure. */
export function breakdownProbability(state: WorldState, c: Company, ac: Aircraft): number {
  const m = MODELS[ac.modelId];
  const mods = getModifiers(state, c);
  const cond = (100 - ac.condition) / 25;
  return clamp(0.0015 * (1 / m.reliability) * (1 + cond * cond) * (1 - mods.reliability) * c.ops.engineeringFactor, 0, 0.5);
}

export function delayProbability(state: WorldState, c: Company, from: string): number {
  const mods = getModifiers(state, c);
  const ap = state.airports[from];
  const st = AIRPORTS[from];
  const month = toDate(state.tick, state.epochDay).month;
  const winter = st.hemisphere === 1 ? (month <= 1 || month === 11 ? 1 : 0) : month >= 5 && month <= 7 ? 1 : 0;
  const checkin = c.bases[from]?.facilities.checkin ?? 0;
  const strike = ap.strikeUntil > state.tick ? 0.4 : 0;
  const p = 0.07 + ap.congestion * 0.15 + st.weatherRisk * (0.08 + 0.12 * winter) + c.ops.delayAdd + strike;
  return clamp(p * (1 - mods.delayReduction) * (1 - 0.03 * checkin), 0.01, 0.95);
}

function dayStat(route: Route, day: number) {
  let s = route.history[route.history.length - 1];
  if (!s || s.day !== day) {
    s = { day, pax: 0, paxConnecting: 0, seats: 0, revenue: 0, cost: 0, cargoKg: 0, flights: 0, demand: 0, fuel: 0, fees: 0, service: 0, maint: 0 };
    route.history.push(s);
    if (route.history.length > 120) route.history.shift();
  }
  return s;
}

function perfStat(ac: Aircraft, day: number) {
  let p = ac.perf[ac.perf.length - 1];
  if (!p || p.day !== day) {
    p = { day, revenue: 0, cost: 0, flights: 0, pax: 0, hours: 0 };
    ac.perf.push(p);
    if (ac.perf.length > 30) ac.perf.shift();
  }
  return p;
}

/** Record why passengers lost satisfaction (same terms as the satisfaction formula). */
function addFeedback(c: Company, cause: FeedbackCause, points: number): void {
  if (points <= 0) return;
  const fb = (c.todayStats.feedback ??= {});
  fb[cause] = (fb[cause] ?? 0) + points;
}

const MIN = 60_000;

export type CancelReason = 'crew' | 'cabin' | 'tech' | 'closed' | 'strike' | 'airportStrike' | 'grounded' | 'maintenance' | 'dispatch' | 'position' | 'delay' | 'hangar' | 'curfew';

const CANCEL_TEXT: Record<CancelReason, string> = {
  crew: 'No legal flight crew',
  cabin: 'No cabin crew available',
  tech: 'Technical fault found before departure',
  closed: 'Airport or route closed',
  strike: 'Staff strike',
  airportStrike: 'Airport ground staff strike',
  grounded: 'Aircraft grounded',
  maintenance: 'Aircraft in maintenance',
  dispatch: 'Not released by dispatch',
  position: 'Aircraft not at the departure airport',
  delay: 'Delay too long',
  hangar: 'Aircraft taken into the hangar at short notice',
  curfew: 'Night curfew',
};

/** Airline-caused cancellations owe regulatory compensation; weather, closures, airport strikes and planned maintenance do not. */
const LIABLE = new Set<CancelReason>(['crew', 'cabin', 'tech', 'strike', 'dispatch', 'position', 'delay', 'hangar', 'curfew']);

/** EU261-style compensation per passenger by distance (USD), before the claim rate. */
function compensationPerPax(distanceKm: number): number {
  return COMPENSATION.cancelUsd(distanceKm);
}

function cancel(state: WorldState, c: Company, f: FlightInstance, reason: CancelReason, blocks?: string[]): void {
  releaseCrew(state, c, f);
  delete f.issueId;
  f.status = 'cancelled';
  f.phase = 'cancelled';
  delete f.next;
  f.waitingAircraft = false;
  f.times.cancelled = state.now;
  f.cancelReason = CANCEL_TEXT[reason];
  if (blocks?.length) f.blocks = blocks;
  const paxTotal = f.pax.F + f.pax.J + f.pax.Y;
  // Regulatory compensation applies to short-notice, airline-caused
  // cancellations. Planned maintenance and recalls are rebooked in advance;
  // weather and airport strikes are extraordinary circumstances.
  const liable = LIABLE.has(reason);
  if (liable && paxTotal > 0) book(c, 'compensation', -cents(paxTotal * compensationPerPax(f.distanceKm) * COMPENSATION.claimRate * state.economy.inflationIndex * 100));
  c.todayStats.cancelled += 1;
  c.stats.cancelled += 1;
  c.todayStats.satisfactionSum += paxTotal * (liable ? 20 : 45);
  c.todayStats.cancelledPax = (c.todayStats.cancelledPax ?? 0) + paxTotal;
  addFeedback(c, 'cancellation', paxTotal * (72 - (liable ? 20 : 45)));
  f.pax = { F: 0, J: 0, Y: 0 };
  f.revenue = 0;
  f.cargoRevenue = 0;
  f.ancillary = 0;
}

/** Cancel the aircraft's released flights: it is going into the hangar. */
export function cancelReleasedFlights(state: WorldState, c: Company, ac: Aircraft): number {
  let n = 0;
  for (const f of flightsOfAircraft(state, ac.id)) {
    if (f.phase === 'released' || (f.phase === 'planned' && f.issueId)) {
      cancel(state, c, f, 'hangar');
      n++;
    }
  }
  return n;
}

/** True while passengers board or the aircraft is moving for one of its flights. */
export function aircraftCommitted(state: WorldState, ac: Aircraft): boolean {
  return flightsOfAircraft(state, ac.id).some((f) => f.phase === 'boarding' || f.phase === 'offblock' || f.phase === 'taxi');
}

// ------------------------------------------------------------------ Lookups

const byIdCache = new WeakMap<FlightInstance[], Map<string, FlightInstance>>();
const byAircraftCache = new WeakMap<FlightInstance[], Map<string, FlightInstance[]>>();

export function flightById(state: WorldState, id: string): FlightInstance | undefined {
  let m = byIdCache.get(state.flightsToday);
  if (!m) {
    m = new Map(state.flightsToday.map((f) => [f.id, f]));
    byIdCache.set(state.flightsToday, m);
  }
  return m.get(id);
}

/** Today's flights (and unfinished ones from yesterday) of an aircraft, by scheduled departure. */
export function flightsOfAircraft(state: WorldState, aircraftId: string): FlightInstance[] {
  let m = byAircraftCache.get(state.flightsToday);
  if (!m) {
    m = new Map();
    for (const f of state.flightsToday) {
      let arr = m.get(f.aircraftId);
      if (!arr) m.set(f.aircraftId, (arr = []));
      arr.push(f);
    }
    for (const arr of m.values()) arr.sort((a, b) => a.std - b.std || (a.id < b.id ? -1 : 1));
    byAircraftCache.set(state.flightsToday, m);
  }
  return m.get(aircraftId) ?? [];
}

const PRE_DEPARTURE = new Set(['scheduled', 'planned', 'released', 'boarding']);
const MOVING = new Set(['offblock', 'taxi', 'airborne', 'landed']);

function queueFlight(state: WorldState, f: FlightInstance, phase: FlightEventPhase, at: number): void {
  f.next = phase;
  schedule(state, { at: Math.max(at, state.now), kind: 'flight', flightId: f.id, phase });
}

/** Queue the first lifecycle event of newly built flights. */
export function scheduleNewFlights(state: WorldState, flights: FlightInstance[]): void {
  for (const f of flights) if (f.phase === 'scheduled') queueFlight(state, f, 'plan', f.std - FLIGHT_TIMING.planBeforeMin * MIN);
}

// ------------------------------------------------------------------ Event handler

export function runFlightEvent(state: WorldState, ev: QueuedEvent): void {
  const f = ev.flightId ? flightById(state, ev.flightId) : undefined;
  if (!f || f.next !== ev.phase) return;
  delete f.next;
  const c = state.companies[f.companyId];
  const ac = state.aircraft[f.aircraftId];
  const now = state.now;
  if (!c || c.status !== 'active' || !ac || ac.companyId !== c.id) {
    // The airline or aircraft is gone. A flight already moving simply ends.
    if (MOVING.has(f.phase)) {
      f.phase = 'completed';
      f.status = 'landed';
    } else if (c) cancel(state, c, f, 'closed');
    else {
      f.phase = 'cancelled';
      f.status = 'cancelled';
    }
    return;
  }
  switch (ev.phase) {
    case 'plan': {
      // The draft plan is for the player to review and edit; AI airlines go straight to the release check.
      if (!c.isAI) {
        const rel = planFlight(state, c, ac, f, f.dispatch);
        f.ops = { airMin: rel.airMin, taxiOutMin: rel.taxiOutMin, taxiInMin: rel.taxiInMin, burnKg: rel.fuel.burn, lwRatio: rel.weights.lw / rel.weights.mlw };
        f.release = rel;
      }
      f.phase = 'planned';
      f.times.planned = now;
      queueFlight(state, f, 'release', f.std - FLIGHT_TIMING.releaseBeforeMin * MIN);
      break;
    }
    case 'release':
      releaseFlight(state, c, ac, f);
      break;
    case 'board':
      boardFlight(state, c, ac, f);
      break;
    case 'offblock': {
      f.phase = 'offblock';
      f.status = 'airborne';
      f.times.offblock = now;
      ac.inFlight = f.id;
      f.delayMin = Math.max(0, Math.round((now - f.std) / MIN));
      if (f.delayMin >= DISPATCH.lateMin) {
        c.todayStats.delayed += 1;
        c.stats.delayed += 1;
      } else c.stats.onTime += 1;
      queueFlight(state, f, 'taxi', now + FLIGHT_TIMING.pushbackMin * MIN);
      break;
    }
    case 'taxi':
      f.phase = 'taxi';
      f.times.taxi = now;
      // Taxi-out time counts from off-block and includes the pushback.
      queueFlight(state, f, 'airborne', now + Math.max(1, (f.ops?.taxiOutMin ?? 10) - FLIGHT_TIMING.pushbackMin) * MIN);
      break;
    case 'airborne':
      f.phase = 'airborne';
      f.times.airborne = now;
      queueFlight(state, f, 'landed', now + (f.ops?.airMin ?? f.blockMin - 20) * MIN);
      break;
    case 'landed': {
      if (!f.diverted) {
        // Destination closed or below minima on arrival: hold, then divert to the alternate.
        const alt = diversionAlternate(state, ac, f);
        if (alt) {
          f.diverted = alt.code;
          const extra = DIVERSION.holdMin + Math.round((alt.km / MODELS[ac.modelId].speedKmh) * 60) + 10;
          f.delayCauses = [...(f.delayCauses ?? []), { code: 'DV', label: `Diverted to ${alt.code}`, min: extra }];
          queueFlight(state, f, 'landed', now + extra * MIN);
          break;
        }
      }
      f.phase = 'landed';
      f.times.landed = now;
      queueFlight(state, f, 'onblock', now + (f.ops?.taxiInMin ?? 6) * MIN);
      break;
    }
    case 'onblock': {
      const at = f.diverted ?? f.to;
      f.phase = 'onblock';
      f.times.onblock = now;
      f.status = 'landed';
      f.arrTick = msToTick(now, state.epochDay);
      ac.inFlight = null;
      ac.loc = at;
      ac.lastOnBlockAt = now;
      ac.brakeCoolMin = brakeCoolingMin(ac, f.ops?.lwRatio ?? 0.85, AIRPORTS[at].runwayM, weatherAt(state, at, now).tempC);
      crewOnBlock(state, c, f, at);
      completeFlight(state, c, ac, f);
      f.phase = 'turnaround';
      f.times.turnaround = now;
      queueFlight(state, f, 'done', now + turnaroundMinutes(state, c, MODELS[ac.modelId], at) * MIN);
      afterLanding(state, c, ac);
      wakeWaiting(state, ac);
      break;
    }
    case 'done':
      f.phase = 'completed';
      f.times.completed = now;
      break;
  }
}

const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
const flightLabel = (f: FlightInstance) => `${f.from}-${f.to} ${hhmm(f.std)}`;
const fmtDelay = (min: number) => (min < 60 ? `${Math.round(min)} min` : `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, '0')}`);
const usd = (state: WorldState, x: number) => cents(x * state.economy.inflationIndex * 100);

/** Where to divert on arrival, or null to land as planned. Draws random numbers only in bad weather or closures. */
function diversionAlternate(state: WorldState, ac: Aircraft, f: FlightInstance): { code: string; km: number } | null {
  const apTo = state.airports[f.to];
  let divert = !apTo.open || apTo.closedUntil > state.tick;
  if (!divert) {
    const wx = weatherAt(state, f.to, state.now);
    if (wx.phenomenon === 'thunderstorm') divert = chance(state.rng, DIVERSION.thunderstormChance);
    else if (wx.category === 'LIMC' && AIRPORTS[f.to].size < 4) divert = chance(state.rng, DIVERSION.lowVisChance);
  }
  if (!divert) return null;
  const usable = (code: string) => AIRPORTS[code] && state.airports[code].open && state.airports[code].closedUntil <= state.tick && code !== f.to;
  if (f.release?.alternate && usable(f.release.alternate)) return { code: f.release.alternate, km: f.release.alternateKm };
  const alt = pickAlternate(state, f.to, MODELS[ac.modelId], state.now);
  return alt && usable(alt.code) ? alt : null;
}

/** First departure of the aircraft that has not pushed back yet. */
function nextFlightOf(state: WorldState, ac: Aircraft): FlightInstance | undefined {
  return flightsOfAircraft(state, ac.id).find((g) => PRE_DEPARTURE.has(g.phase));
}

/**
 * Time of the aircraft's next departure: today's next flight, else the next
 * rotation start in its weekly schedule.
 */
export function nextDepartureAt(state: WorldState, ac: Aircraft): number {
  const g = nextFlightOf(state, ac);
  if (g) return g.std;
  if (!ac.rotations.length) return Infinity;
  const WEEK = 7 * 24 * 60;
  const mow = Math.floor((state.now - state.epochDay * 86_400_000) / MIN) % WEEK;
  const ahead = Math.min(...ac.rotations.map((r) => (r.startMinute - mow + WEEK) % WEEK || WEEK));
  return state.now + ahead * MIN;
}

/** After landing: tech-log defects and maintenance planning in the ground time. */
function afterLanding(state: WorldState, c: Company, ac: Aircraft): void {
  const d = rollDefect(state, ac, breakdownProbability(state, c, ac) * REPAIRS.defectRateFactor);
  if (d) handleDefect(state, c, ac, d);
  planMaintenance(state, c, ac, nextDepartureAt(state, ac), c.workforce.mxControllers?.headcount ?? 0);
}

// ------------------------------------------------------------------ Release

/** Why the aircraft cannot take a flight now (hangar work or airworthiness), or null. */
function aircraftProblem(state: WorldState, ac: Aircraft): string | null {
  if (ac.work) return `${workLabel(ac)} until ${hhmm(ac.work.doneAt)} UTC`;
  if (ac.status === 'maintenance') return 'Aircraft in maintenance';
  return airworthinessProblem(state, ac);
}

function releaseFlight(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance): void {
  const route = state.routes[f.routeId];
  const apFrom = state.airports[f.from];
  const apTo = state.airports[f.to];
  if (!route) return cancel(state, c, f, 'closed');
  if (ac.status === 'refit' || ac.status === 'delivering') return cancel(state, c, f, 'maintenance');
  if (ac.status === 'grounded' || (state.groundedModels[ac.modelId] ?? 0) > state.tick) return cancel(state, c, f, 'grounded');
  if (apFrom.closedUntil > state.tick || !apFrom.open || !apTo.open) return cancel(state, c, f, 'closed');
  if (chance(state.rng, c.ops.crewCancelRate)) return cancel(state, c, f, 'cabin');
  if (c.strikeUntilTick > state.tick && chance(state.rng, 0.6)) return cancel(state, c, f, 'strike');
  if (apFrom.strikeUntil > state.tick && chance(state.rng, 0.35)) return cancel(state, c, f, 'airportStrike');
  const problem = aircraftProblem(state, ac);
  if (problem) return aircraftIssue(state, c, ac, f, problem, 'release');
  if (apTo.closedUntil > state.tick && !f.diverted) return destinationIssue(state, c, ac, f);

  const rel = planFlight(state, c, ac, f, f.dispatch);
  if (!c.isAI) f.release = rel;
  if (!rel.legal) return cancel(state, c, f, 'dispatch', rel.blocks);
  f.ops = { airMin: rel.airMin, taxiOutMin: rel.taxiOutMin, taxiInMin: rel.taxiInMin, burnKg: rel.fuel.burn, lwRatio: rel.weights.lw / rel.weights.mlw };

  // Offload: refund, compensate (denied boarding) and drop the cargo revenue.
  const off = rel.offload;
  const offPax = off.pax.F + off.pax.J + off.pax.Y;
  if (offPax > 0 || off.cargoKg > 0) {
    const paxBefore = f.pax.F + f.pax.J + f.pax.Y;
    const fareWeight = (p: { F: number; J: number; Y: number }) => p.F * route.prices.F + p.J * route.prices.J + p.Y * route.prices.Y;
    const totalW = fareWeight(f.pax);
    if (offPax > 0 && totalW > 0) {
      const refund = Math.round((f.revenue * fareWeight(off.pax)) / totalW);
      f.revenue -= refund;
      f.ancillary = paxBefore > 0 ? Math.round((f.ancillary * (paxBefore - offPax)) / paxBefore) : 0;
      f.pax = { F: f.pax.F - off.pax.F, J: f.pax.J - off.pax.J, Y: f.pax.Y - off.pax.Y };
      book(c, 'compensation', -cents(offPax * compensationPerPax(f.distanceKm) * COMPENSATION.claimRate * state.economy.inflationIndex * 100));
      c.todayStats.satisfactionSum += offPax * 20;
      c.todayStats.cancelledPax = (c.todayStats.cancelledPax ?? 0) + offPax;
      addFeedback(c, 'cancellation', offPax * 52);
    }
    if (off.cargoKg > 0 && f.cargoKg > 0) {
      f.cargoRevenue = Math.round((f.cargoRevenue * (f.cargoKg - off.cargoKg)) / f.cargoKg);
      f.cargoKg -= off.cargoKg;
    }
    f.offload = { pax: (f.offload?.pax ?? 0) + offPax, cargoKg: (f.offload?.cargoKg ?? 0) + off.cargoKg };
  }
  f.phase = 'released';
  f.times.released ??= state.now;
  delete f.blocks;
  assignAircraft(state, c, ac, f, false);
}

/**
 * Decide what happens to a released flight with respect to its aircraft:
 * start the turnaround, keep waiting for it, or cancel when it can never
 * reach the departure airport. Returns true when the flight is settled
 * (turnaround planned, decision raised or cancelled).
 */
function assignAircraft(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance, fromWake: boolean): boolean {
  const earlierBusy = flightsOfAircraft(state, ac.id).some((g) => g !== f && g.std < f.std && (PRE_DEPARTURE.has(g.phase) || MOVING.has(g.phase)));
  if (earlierBusy || ac.inFlight) {
    f.waitingAircraft = true;
    return false;
  }
  f.waitingAircraft = false;
  const at = ac.loc ?? ac.base;
  // Stranded where its next flight departs (after a cancelled leg): wait for that flight instead of ferrying.
  const after = at !== f.from ? flightsOfAircraft(state, ac.id).find((g) => g.std > f.std && g.phase !== 'cancelled' && g.phase !== 'completed') : undefined;
  if (at !== f.from && (after?.from === at || !ferryAircraft(state, c, ac, f.from))) {
    cancel(state, c, f, 'position');
    if (!fromWake) wakeWaiting(state, ac);
    return true;
  }
  planTurnaround(state, c, ac, f);
  return true;
}

/**
 * Position an idle aircraft at the departure airport with an empty ferry
 * flight (what operations control does when an aircraft is stranded, for
 * example after a cancelled return leg or a diversion). Its crew goes along.
 * Returns false when out of range.
 */
function ferryAircraft(state: WorldState, c: Company, ac: Aircraft, to: string): boolean {
  const from = ac.loc ?? ac.base;
  const m = MODELS[ac.modelId];
  const a = AIRPORTS[from];
  const b = AIRPORTS[to];
  if (!a || !b) return false;
  const km = haversineKm(a.lat, a.lon, b.lat, b.lon);
  if (km > m.rangeKm) return false;
  const burn = estimateBurnKg(state, c, ac.modelId, aircraftAge(state, ac), km, 0);
  const fuel = cents(burn * fuelPriceFor(state, c, from) * 100);
  const fees = cents((AIRPORTS[to].landingFeePerTonne * m.mtowT + 0.07 * km * Math.sqrt(m.mtowT / 50)) * state.economy.inflationIndex * 100);
  book(c, 'fuel', -fuel);
  book(c, 'airportFees', -fees);
  const block = blockMinutes(km, m, from, to);
  ac.flightHours += block / 60;
  ac.cycles += 1;
  ac.hoursSinceA += block / 60;
  ac.hoursSinceC += block / 60;
  ac.cyclesSinceA = (ac.cyclesSinceA ?? 0) + 1;
  ac.cyclesSinceC = (ac.cyclesSinceC ?? 0) + 1;
  addPartWear(ac, block / 60);
  ac.brakeCoolMin = brakeCoolingMin(ac, 0.75, AIRPORTS[to].runwayM, weatherAt(state, to, state.now).tempC);
  ac.loc = to;
  ac.lastOnBlockAt = state.now + block * MIN;
  for (const t of teamsOf(c)) {
    if (t.aircraftId === ac.id && t.loc === from && !t.flightId) {
      t.loc = to;
      t.dutyEnd = Math.max(t.dutyEnd, ac.lastOnBlockAt + FTL.postFlightMin * MIN);
    }
  }
  if (!c.isAI) pushNews(state, { category: 'company', headline: `Ferry flight ${ac.registration} ${from}-${to}`, body: `Operations positioned the aircraft empty for its next departure (${Math.round(block)} min, about ${Math.round((fuel + fees) / 100).toLocaleString('en-US')} USD).`, companyId: c.id, private: true });
  return true;
}

/** Re-check flights waiting for an aircraft after it landed or a flight was cancelled. */
function wakeWaiting(state: WorldState, ac: Aircraft): void {
  const c = state.companies[ac.companyId];
  if (!c) return;
  for (const g of flightsOfAircraft(state, ac.id)) {
    if (!g.waitingAircraft || g.phase !== 'released' || g.issueId) continue;
    const settled = assignAircraft(state, c, ac, g, true);
    // Once one flight takes the aircraft, later ones wait for it.
    if (!settled || (g.phase as string) !== 'cancelled') break;
  }
}


// ------------------------------------------------------------------ Turnaround

function needsDeicing(state: WorldState, airport: string, at: number): boolean {
  const wx = weatherAt(state, airport, at);
  return wx.phenomenon === 'snow' || (wx.tempC <= 3 && (wx.phenomenon === 'rain' || wx.phenomenon === 'mist' || wx.phenomenon === 'fog'));
}

/**
 * Turnaround tasks before a departure, with dependencies. Durations are
 * shares of the aircraft's minimum turnaround time at this airport, so the
 * critical path equals the scheduled turnaround (estimates).
 */
export function turnaroundPlan(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance): { tasks: TurnTask[]; readyAt: number; boardStart: number } {
  const m = MODELS[ac.modelId];
  const T = turnaroundMinutes(state, c, m, f.from);
  const groundSince = ac.lastOnBlockAt ?? -Infinity;
  const fromArrival = groundSince > f.std - T * MIN;
  const anchor = Math.max(groundSince, f.std - T * MIN, state.now - T * MIN);
  // A late inbound aircraft gets a quick turn: the scheduled turnaround has slack,
  // so ground handling can compress it down to the minimum turn time.
  const k = fromArrival ? Math.max(FLIGHT_TIMING.minTurnRatio, Math.min(1, (f.std - anchor) / (T * MIN))) : 1;
  const tasks: TurnTask[] = [];
  const end = (key: string) => tasks.find((t) => t.key === key)?.end ?? anchor;
  const add = (key: string, label: string, share: number, after: string[], notBefore = 0) => {
    const start = Math.max(anchor, notBefore, ...after.map(end));
    tasks.push({ key, label, start, end: start + Math.round(share * T * k) * MIN, after });
  };
  const doorsShare = 0.05;
  // Brakes must cool after landing before the next take-off (not compressible).
  if (fromArrival && (ac.brakeCoolMin ?? 0) > 0) tasks.push({ key: 'brakes', label: 'Brake cooling', start: anchor, end: anchor + (ac.brakeCoolMin ?? 0) * MIN, after: [] });
  const wide = m.category === 'widebody' || m.category === 'jumbo';
  // Planned winter operations: de-icing is scheduled so it ends at departure time.
  const deiceMin = needsDeicing(state, f.from, f.std) ? (wide ? 15 : 10) : 0;
  let lastKeys: string[];
  if (m.freighter) {
    if (fromArrival) add('unload', 'Unload cargo', 0.45, []);
    add('fuel', 'Refuel', 0.35, []);
    add('load', 'Load cargo', 0.45, fromArrival ? ['unload'] : []);
    lastKeys = ['fuel', 'load'];
  } else {
    if (fromArrival) {
      add('deboard', 'Deboard passengers', 0.25, []);
      add('unload', 'Unload bags and cargo', 0.35, []);
    }
    const afterDeboard = fromArrival ? ['deboard'] : [];
    add('clean', 'Cabin cleaning', 0.3, afterDeboard);
    add('cater', 'Catering', 0.3, afterDeboard);
    add('fuel', 'Refuel', 0.35, afterDeboard);
    add('load', 'Load bags and cargo', 0.35, fromArrival ? ['unload'] : []);
    const boardMin = Math.round(0.4 * T * k);
    add('board', 'Boarding', 0.4, ['clean', 'cater'], f.std - (boardMin + Math.round(doorsShare * T * k) + deiceMin) * MIN);
    lastKeys = ['board', 'fuel', 'load'];
  }
  // Daily check by a certifying engineer when one is due (see data/maintenance.ts).
  if (dailyCheckDue(ac, anchor, fromArrival)) {
    // On an idle aircraft the engineer finishes it before the turnaround starts.
    const start = fromArrival ? (m.freighter ? anchor : end('deboard')) : Math.max(groundSince, anchor - CHECKS.dailyCheckMin * MIN);
    tasks.push({ key: 'daily', label: 'Daily check', start, end: start + CHECKS.dailyCheckMin * MIN, after: fromArrival && !m.freighter ? ['deboard'] : [] });
    lastKeys = [...lastKeys, 'daily'];
  }
  add('doors', 'Doors closed, paperwork', doorsShare, tasks.some((t) => t.key === 'brakes') ? [...lastKeys, 'brakes'] : lastKeys);
  let lastKey = 'doors';
  // APU inoperative (deferred defect): engines need ground power and an air start unit.
  const extraTurn = aircraftPerformance(ac).extraTurnMin;
  if (extraTurn > 0) {
    const start = end('doors');
    tasks.push({ key: 'airstart', label: 'Ground power and air start (APU inoperative)', start, end: start + extraTurn * MIN, after: ['doors'] });
    lastKey = 'airstart';
  }
  if (deiceMin > 0) {
    const start = end(lastKey);
    tasks.push({ key: 'deice', label: 'De-icing', start, end: start + deiceMin * MIN, after: [lastKey] });
  }
  const readyAt = tasks[tasks.length - 1].end;
  const boardStart = tasks.find((t) => t.key === 'board')?.start ?? end('doors') - Math.round(doorsShare * T * k) * MIN;
  return { tasks, readyAt, boardStart };
}

function planTurnaround(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance): void {
  const problem = aircraftProblem(state, ac);
  if (problem) return aircraftIssue(state, c, ac, f, problem, 'turn');
  const plan = turnaroundPlan(state, c, ac, f);
  f.readyAt = plan.readyAt;
  if (!c.isAI) f.turn = plan.tasks;
  const offBlock = Math.max(plan.readyAt, f.std, f.hold?.until ?? 0);
  if (!confirmDeparture(state, c, ac, f, offBlock, 'turn')) return;
  const daily = plan.tasks.find((t) => t.key === 'daily');
  if (daily) bookDailyCheck(state, c, ac, daily.end);
  // A held departure boards later by the same amount.
  const shift = Math.max(0, offBlock - Math.max(plan.readyAt, f.std));
  const boardAt = (MODELS[ac.modelId].freighter ? plan.readyAt - FLIGHT_TIMING.pushbackMin * MIN : plan.boardStart) + shift;
  queueFlight(state, f, 'board', boardAt);
}

function boardFlight(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance): void {
  const problem = aircraftProblem(state, ac);
  if (problem) return aircraftIssue(state, c, ac, f, problem, 'turn');
  f.phase = 'boarding';
  f.times.boarding = state.now;
  const ready = f.readyAt ?? state.now;
  const causes: { code: string; label: string; min: number }[] = [];
  const late = Math.max(0, Math.round((ready - f.std) / MIN));
  if (late > 0) {
    const deice = f.turn?.some((t) => t.key === 'deice') || needsDeicing(state, f.from, f.std);
    const fromArrival = (ac.lastOnBlockAt ?? -Infinity) > f.std - turnaroundMinutes(state, c, MODELS[ac.modelId], f.from) * MIN;
    if (fromArrival) causes.push({ code: '93', label: 'Late inbound aircraft (rotation)', min: late });
    else if (deice) causes.push({ code: '75', label: 'De-icing', min: late });
    else causes.push({ code: '89', label: 'Ground handling', min: late });
  }
  const held = f.hold?.code ? Math.max(0, Math.round((f.hold.until - Math.max(ready, f.std)) / MIN)) : 0;
  if (held > 0 && f.hold) causes.push({ code: f.hold.code, label: f.hold.label, min: held });
  // Primary delays: ATC flow control, weather and airport restrictions (IATA delay codes).
  if (chance(state.rng, delayProbability(state, c, f.from))) {
    // Skewed: most delays are short, a few are long (mean about 35 min, median about 20).
    const u = nextRandom(state.rng);
    const min = 5 + Math.round(u * u * u * 120);
    const wx = weatherAt(state, f.from, f.std);
    if (wx.phenomenon === 'thunderstorm' || wx.phenomenon === 'snow' || wx.category === 'LIMC') causes.push({ code: '71', label: 'Weather at departure', min });
    else if (state.airports[f.from].congestion > 0.5) causes.push({ code: '89', label: 'Airport restrictions (congestion)', min });
    else causes.push({ code: '81', label: 'ATC flow control', min });
  }
  if (weatherAt(state, f.to, f.sta).phenomenon === 'thunderstorm' && chance(state.rng, 0.5)) {
    causes.push({ code: '72', label: 'Weather at destination', min: 20 + randInt(state.rng, 0, 40) });
  }
  const extra = causes.filter((x) => ['71', '72', '81'].includes(x.code) || x.label === 'Airport restrictions (congestion)').reduce((s, x) => s + x.min, 0);
  let offBlock = Math.max(ready, f.std, f.hold?.until ?? 0) + extra * MIN;
  // A missed departure slot at a coordinated airport means waiting for a new one.
  if ((offBlock - f.std) / MIN > SLOTS.toleranceMin && state.airports[f.from].congestion >= SLOTS.coordinatedCongestion) {
    const add = randInt(state.rng, SLOTS.reslotMin[0], SLOTS.reslotMin[1]);
    causes.push({ code: '89', label: 'Missed departure slot, new slot allocated', min: add });
    offBlock += add * MIN;
  }
  if (causes.length) f.delayCauses = causes;
  if (confirmDeparture(state, c, ac, f, offBlock, 'board')) queueFlight(state, f, 'offblock', offBlock);
}

// ------------------------------------------------------------------ Pre-departure checks

/** Curfew, delay policy and crew checks before a push-back time. Returns true when the flight may go. */
function confirmDeparture(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance, offBlock: number, stage: 'turn' | 'board'): boolean {
  const cur = curfewConflict(state, f, offBlock);
  if (cur) {
    curfewIssue(state, c, ac, f, offBlock, cur, stage);
    return false;
  }
  const lateMin = (offBlock - f.std) / MIN;
  if (lateMin > policyOf(c).maxDelayMin && !(f.hold && offBlock <= f.hold.until + 30 * MIN)) {
    lateIssue(state, c, ac, f, offBlock, stage);
    return false;
  }
  return crewReady(state, c, ac, f, offBlock, stage);
}

function minutesUntil(toMin: number, localMin: number): number {
  return (toMin - localMin + 1440) % 1440;
}

/** A take-off or landing inside a night curfew: where, and the earliest push-back that avoids it. */
export function curfewConflict(state: WorldState, f: FlightInstance, offBlock: number): { airport: string; until: number; origin: boolean } | null {
  const o = CURFEWS[f.from];
  if (o) {
    const lm = localMinuteOfDay(f.from, offBlock);
    if (inCurfew(o, lm)) return { airport: f.from, until: offBlock + minutesUntil(o.to, lm) * MIN, origin: true };
  }
  const dest = f.diverted ?? f.to;
  const d = CURFEWS[dest];
  if (d) {
    const eta = offBlock + (f.ops ? f.ops.taxiOutMin + f.ops.airMin : Math.max(10, f.blockMin - 8)) * MIN;
    const lm = localMinuteOfDay(dest, eta);
    if (inCurfew(d, lm)) return { airport: dest, until: offBlock + minutesUntil(d.to, lm) * MIN, origin: false };
  }
  return null;
}

/** The aircraft's next sector out of this flight's destination, if it follows within six hours. */
function returnSector(state: WorldState, ac: Aircraft, f: FlightInstance): FlightInstance | undefined {
  const g = flightsOfAircraft(state, ac.id).find((x) => x.std > f.std && x.phase !== 'cancelled' && x.phase !== 'completed');
  return g && g.from === f.to && g.std - f.sta <= 6 * 3_600_000 ? g : undefined;
}

/** Minutes a crew pair would be over its duty limit for a push-back (discretion already granted counts). */
function assignedOverMin(c: Company, teamId: string, ac: Aircraft, f: FlightInstance, offBlock: number): number {
  const t = teamsOf(c).find((x) => x.id === teamId);
  if (!t) return Infinity;
  const block = flightBlockMin(f);
  const limit = fdpLimitMin(ac.modelId, t.dutyFrom, t.dutyStart, t.sectors, t.pilots, block) + (t.discretionMin ?? 0);
  return Math.round((offBlock + (block + FTL.postFlightMin) * MIN - t.dutyStart) / MIN - limit);
}

/** Make sure a legal crew is on the flight, or raise a crew decision. */
function crewReady(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance, offBlock: number, stage: 'turn' | 'board'): boolean {
  const assigned = (f.crew ?? []).filter((id) => teamsOf(c).find((t) => t.id === id)?.flightId === f.id);
  if (assigned.length && assigned.length === (f.crew ?? []).length) {
    const over = Math.max(...assigned.map((id) => assignedOverMin(c, id, ac, f, offBlock)));
    if (over <= 0) return true;
    crewIssue(state, c, ac, f, offBlock, stage, findCrew(state, c, ac, f, offBlock, new Set(assigned)), { over, teamIds: assigned });
    return false;
  }
  if (f.crew?.length) releaseCrew(state, c, f);
  const ret = returnSector(state, ac, f);
  let s = findCrew(state, c, ac, f, offBlock, undefined, ret);
  let sick = false;
  for (let tries = 0; s.line && tries < 2; tries++) {
    if (reportForDuty(state, s.line)) {
      assignTeams(state, c, s.line, f, ac, s.pilots);
      return true;
    }
    sick = true;
    s = findCrew(state, c, ac, f, offBlock, undefined, ret);
  }
  crewIssue(state, c, ac, f, offBlock, stage, s, sick ? { sick } : {});
  return false;
}

// ------------------------------------------------------------------ Decisions

function tooManyIssues(c: Company, f: FlightInstance): boolean {
  return issuesOf(c).filter((x) => x.flightId === f.id).length >= 4;
}

function raise(state: WorldState, c: Company, input: IssueInput, stage: OpsIssue['stage'], offBlock?: number): void {
  const issue = raiseIssue(state, c, input);
  issue.stage = stage;
  issue.offBlock = offBlock;
}

function cancelOption(state: WorldState, f: FlightInstance, liable: boolean): IssueOption {
  const pax = paxOf(f);
  return {
    key: 'cancel',
    label: 'Cancel the flight',
    detail: `${pax} passengers refunded${liable ? ' and compensated' : ' (extraordinary circumstances: no compensation)'}.`,
    cost: cancelCost(state, f, liable),
    delayMin: 0,
  };
}

function delayOption(state: WorldState, f: FlightInstance, until: number, label: string, detail: string): IssueOption {
  const d = Math.max(0, Math.round((until - f.std) / MIN));
  return { key: 'delay', label: `${label} (${fmtDelay(d)} late)`, detail, cost: delayCost(state, f, d), delayMin: d, until };
}

/** An idle aircraft at the departure airport that can take the flight: no flights left today, airworthy, enough seats, legal plan. */
function findSpare(state: WorldState, c: Company, f: FlightInstance, current: Aircraft): Aircraft | null {
  const m = MODELS[current.modelId];
  let best: Aircraft | null = null;
  let bestSurplus = Infinity;
  for (const ac of Object.values(state.aircraft)) {
    if (ac.companyId !== c.id || ac.id === current.id || ac.status !== 'active' || ac.work || ac.inFlight) continue;
    if ((ac.loc ?? ac.base) !== f.from || MODELS[ac.modelId].freighter !== m.freighter) continue;
    if (ac.config.F < f.pax.F || ac.config.J < f.pax.J || ac.config.Y < f.pax.Y) continue;
    if (airworthinessProblem(state, ac)) continue;
    if (flightsOfAircraft(state, ac.id).some((g) => PRE_DEPARTURE.has(g.phase) || MOVING.has(g.phase))) continue;
    const surplus = ac.config.F + ac.config.J + ac.config.Y - paxOf(f);
    if (surplus >= bestSurplus) continue;
    if (!planFlight(state, c, ac, f, f.dispatch).legal) continue;
    best = ac;
    bestSurplus = surplus;
  }
  return best;
}

function swapOption(state: WorldState, c: Company, f: FlightInstance, spare: Aircraft): IssueOption {
  const turn = Math.round(turnaroundMinutes(state, c, MODELS[spare.modelId], f.from) * FLIGHT_TIMING.minTurnRatio);
  const until = Math.max(f.std, state.now + turn * MIN);
  const d = Math.round((until - f.std) / MIN);
  return {
    key: 'swap',
    label: `Swap to ${spare.registration} (${MODELS[spare.modelId].name})${d > 0 ? `, ${fmtDelay(d)} late` : ''}`,
    detail: `Idle at ${f.from} with no flights left today; ready about ${hhmm(until)} UTC.`,
    cost: delayCost(state, f, d),
    delayMin: d,
    until,
    aircraftId: spare.id,
  };
}

function aircraftIssue(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance, problem: string, stage: 'release' | 'turn'): void {
  const planned = ac.work?.kind === 'check';
  if (tooManyIssues(c, f)) return cancel(state, c, f, planned ? 'maintenance' : 'tech');
  // Get the fix under way: a no-go defect is repaired, an overdue check starts where possible.
  if (!ac.work && !ac.inFlight && ac.status === 'active') {
    const nogo = (ac.defects ?? []).find((d) => !d.pending && (d.dueAt === undefined || d.dueAt <= state.now));
    if (nogo) startRepair(state, c, ac, nogo);
    else planMaintenance(state, c, ac, 0, 1);
  }
  const opts: IssueOption[] = [];
  if (ac.work && (ac.work.airport === f.from)) {
    const turn = Math.round(turnaroundMinutes(state, c, MODELS[ac.modelId], f.from) * FLIGHT_TIMING.minTurnRatio);
    const until = Math.max(f.std, ac.work.doneAt + turn * MIN);
    opts.push(delayOption(state, f, until, 'Delay until the aircraft is ready', `${workLabel(ac)} ends at ${hhmm(ac.work.doneAt)} UTC; then a quick turnaround.`));
  }
  const spare = findSpare(state, c, f, ac);
  if (spare) opts.push(swapOption(state, c, f, spare));
  opts.push(cancelOption(state, f, !planned));
  raise(state, c, { kind: 'aircraft', desk: 'maintenance', flight: f, title: `${flightLabel(f)}: ${ac.registration} not available`, detail: ac.work ? `${workLabel(ac)} until ${hhmm(ac.work.doneAt)} UTC.` : problem, options: opts }, stage);
}

function destinationIssue(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance): void {
  if (tooManyIssues(c, f)) return cancel(state, c, f, 'closed');
  const ap = state.airports[f.to];
  const opts: IssueOption[] = [];
  const reopen = tickToMs(ap.closedUntil, state.epochDay);
  const until = Math.max(f.std, reopen - Math.max(10, flightBlockMin(f) - 10) * MIN);
  opts.push(delayOption(state, f, until, `Delay until ${f.to} reopens`, `${f.to} is expected to reopen at ${hhmm(reopen)} UTC.`));
  const alt = pickAlternate(state, f.to, MODELS[ac.modelId], f.sta);
  if (alt && state.airports[alt.code].closedUntil <= state.tick && alt.code !== f.from) {
    const pax = paxOf(f);
    const each = alt.km <= DIVERSION.busMaxKm ? DIVERSION.busUsd : DIVERSION.rebookUsd;
    opts.push({ key: 'divert', label: `Operate to ${alt.code} instead`, detail: `${pax} passengers continue by ${alt.km <= DIVERSION.busMaxKm ? 'bus' : 'rebooked flights'} (${alt.km} km).`, cost: usd(state, pax * each), delayMin: 0, airport: alt.code });
  }
  opts.push(cancelOption(state, f, false));
  raise(state, c, { kind: 'destination', desk: 'dispatch', flight: f, title: `${flightLabel(f)}: ${f.to} closed`, detail: `The destination airport is closed until about ${hhmm(reopen)} UTC.`, options: opts }, 'release');
}

function curfewIssue(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance, offBlock: number, cur: { airport: string; until: number; origin: boolean }, stage: 'turn' | 'board'): void {
  if (tooManyIssues(c, f)) return cancel(state, c, f, 'curfew');
  const opts: IssueOption[] = [];
  opts.push(delayOption(state, f, cur.until, `Delay until the ${cur.airport} curfew ends`, `Night curfew at ${cur.airport}; earliest push-back ${hhmm(cur.until)} UTC. Passengers need care${cur.until - f.std > 6 * 3_600_000 ? ' and hotels' : ''}.`));
  if (!cur.origin) {
    const alt = pickAlternate(state, f.to, MODELS[ac.modelId], offBlock);
    if (alt && !CURFEWS[alt.code] && alt.code !== f.from && state.airports[alt.code].closedUntil <= state.tick) {
      const pax = paxOf(f);
      const each = alt.km <= DIVERSION.busMaxKm ? DIVERSION.busUsd : DIVERSION.rebookUsd;
      const d = Math.max(0, Math.round((offBlock - f.std) / MIN));
      opts.push({ key: 'divert', label: `Operate to ${alt.code} (no curfew)`, detail: `${pax} passengers continue by ${alt.km <= DIVERSION.busMaxKm ? 'bus' : 'rebooked flights'}.`, cost: usd(state, pax * each) + delayCost(state, f, d), delayMin: d, airport: alt.code });
    }
  }
  opts.push(cancelOption(state, f, true));
  raise(state, c, { kind: 'curfew', desk: 'dispatch', flight: f, title: `${flightLabel(f)}: curfew at ${cur.airport}`, detail: `${cur.origin ? 'Push-back' : 'Arrival'} would fall inside the ${cur.airport} night curfew.`, options: opts }, stage, offBlock);
}

function lateIssue(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance, offBlock: number, stage: 'turn' | 'board'): void {
  if (tooManyIssues(c, f)) return cancel(state, c, f, 'delay');
  const opts: IssueOption[] = [delayOption(state, f, offBlock, 'Accept the delay', `Expected push-back ${hhmm(offBlock)} UTC.`)];
  if (stage === 'turn') {
    const spare = findSpare(state, c, f, ac);
    if (spare) {
      const o = swapOption(state, c, f, spare);
      if (o.delayMin < opts[0].delayMin) opts.push(o);
    }
  }
  opts.push(cancelOption(state, f, true));
  raise(state, c, { kind: 'late', desk: 'dispatch', flight: f, title: `${flightLabel(f)}: ${fmtDelay(opts[0].delayMin)} delay`, detail: `Beyond your ${fmtDelay(policyOf(c).maxDelayMin)} delay limit.`, options: opts }, stage, offBlock);
}

function crewIssue(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance, offBlock: number, stage: 'turn' | 'board', s: CrewSearch, ctx: { over?: number; teamIds?: string[]; sick?: boolean }): void {
  if (tooManyIssues(c, f)) return cancel(state, c, f, 'crew');
  const lateMin = Math.max(0, Math.round((offBlock - f.std) / MIN));
  const opts: IssueOption[] = [];
  if (ctx.over !== undefined && ctx.teamIds) {
    const maxDisc = (f.pilots ?? 2) > 2 ? FTL.discretionAugmentedMin : FTL.discretionMin;
    const used = ctx.teamIds.some((id) => (teamsOf(c).find((t) => t.id === id)?.discretionMin ?? 0) > 0);
    if (ctx.over <= maxDisc && !used) {
      opts.push({ key: 'discretion', label: `Commander's discretion: extend the duty by ${ctx.over} min`, detail: `Legal up to ${maxDisc / 60} h. The captain decides and reports it to the authority; tired crews make delays and errors more likely.`, cost: delayCost(state, f, lateMin), delayMin: lateMin, teamIds: ctx.teamIds });
    }
  }
  const fresh = s.line ?? s.standby;
  if (fresh) {
    opts.push({
      key: 'standby',
      label: s.line ? `Replace with a rested crew at ${f.from}` : `Call standby crew at ${f.from}`,
      detail: `${fresh.teams.length === 2 ? 'Two pairs (augmented crew)' : 'One pair'} within duty and rest limits.`,
      cost: delayCost(state, f, lateMin),
      delayMin: lateMin,
      teamIds: fresh.teams.map((t) => t.id),
    });
  }
  if (s.earliestOff && s.delayed) opts.push({ ...delayOption(state, f, s.earliestOff, 'Delay until crew rest is complete', `A rested ${f.from} crew is legal for a push-back at ${hhmm(s.earliestOff)} UTC and is reserved for it.`), teamIds: s.delayed.teams.map((t) => t.id) });
  if (s.position) {
    const off = s.position.checks[0].earliestOff;
    const d = Math.max(0, Math.round((off - f.std) / MIN));
    opts.push({ key: 'position', label: `Position a crew from ${s.position.from} (${fmtDelay(d)} late)`, detail: `Tickets about ${Math.round(s.position.cost / 100).toLocaleString('en-US')} USD; the crew arrives at ${hhmm(s.position.arrival)} UTC.`, cost: s.position.cost + delayCost(state, f, d), delayMin: d, until: off, teamIds: s.position.teams.map((t) => t.id) });
  }
  opts.push(cancelOption(state, f, true));
  const title = ctx.sick ? 'a pilot reported sick' : ctx.over !== undefined ? `crew would exceed the duty limit by ${ctx.over} min` : 'no legal crew';
  const detail = ctx.over !== undefined ? `With push-back at ${hhmm(offBlock)} UTC the crew's flight duty period runs over its limit (EASA ORO.FTL).` : s.reason;
  raise(state, c, { kind: 'crew', desk: 'crew', flight: f, title: `${flightLabel(f)}: ${title}`, detail, options: opts }, stage, offBlock);
}

function handleDefect(state: WorldState, c: Company, ac: Aircraft, d: Defect): void {
  const def = defectDef(d);
  const at = ac.loc ?? ac.base;
  if (!def.mel) {
    // No-go item: the aircraft stays on the ground until repaired (AOG).
    const plan = startRepair(state, c, ac, d);
    c.stats.incidents += 1;
    c.reputation.safety = Math.max(0, c.reputation.safety - 0.3);
    if (!c.isAI) pushNews(state, { category: 'warning', headline: `AOG: ${ac.registration} ${def.name} at ${at}`, body: `${plan.partsShipped ? 'Parts are shipped as an AOG order' : 'Parts are in stock'}; ${plan.contractor ? 'contract engineers called out' : 'own engineers on it'}. Back in service about ${hhmm(plan.doneAt)} UTC (${Math.round(plan.cost / 100).toLocaleString('en-US')} USD).`, companyId: c.id, private: true });
    return;
  }
  d.pending = true;
  const next = nextFlightOf(state, ac);
  const plan = repairPlan(state, c, ac, d);
  const fixDelay = next ? Math.max(0, Math.round((plan.doneAt + 30 * MIN - next.std) / MIN)) : 0;
  const fx = def.effects;
  const limits = [fx.maxFL ? `max FL${fx.maxFL}` : '', fx.landingFactor ? `landing distance +${Math.round((fx.landingFactor - 1) * 100)}%` : '', fx.runwayFactor ? `take-off distance +${Math.round((fx.runwayFactor - 1) * 100)}%` : '', fx.extraTurnMin ? `+${fx.extraTurnMin} min per turnaround` : '', fx.noThunderstorm ? 'no dispatch into thunderstorms' : '', fx.satisfaction ? 'passenger satisfaction lower' : ''].filter(Boolean);
  const opts: IssueOption[] = [
    { key: 'defer', label: `Defer under MEL category ${def.mel} (${MEL_DAYS[def.mel]} days)`, detail: `Restrictions: ${limits.join(', ') || 'none'}. Maintenance control repairs it in later ground time.`, cost: usd(state, (fx.groundUsd ?? 0) * 6), delayMin: 0 },
    { key: 'fix', label: `Repair now at ${at}${fixDelay > 0 ? ` (next flight ${fmtDelay(fixDelay)} late)` : ''}`, detail: `${def.repairHours} h of work; ${plan.partsShipped ? 'parts shipped as AOG' : 'parts in stock'}, ${plan.contractor ? 'contract engineers' : 'own engineers'}. Ready ${hhmm(plan.doneAt)} UTC.`, cost: plan.cost + (next ? delayCost(state, next, fixDelay) : 0), delayMin: fixDelay },
  ];
  raiseIssue(state, c, {
    kind: 'defect',
    desk: 'maintenance',
    aircraftId: ac.id,
    defectId: d.id,
    title: `${ac.registration}: ${def.name}`,
    detail: `Written up in the tech log after landing at ${at} (ATA ${def.ata}).`,
    options: opts,
    deadline: next ? next.std - (FLIGHT_TIMING.releaseBeforeMin + 5) * MIN : undefined,
  });
}

const HOLD: Record<string, { code: string; label: string }> = {
  crew: { code: '64', label: 'Crew rest or duty limits' },
  aircraft: { code: '41', label: 'Aircraft defect or maintenance' },
  destination: { code: '87', label: 'Destination airport closed' },
  curfew: { code: '89', label: 'Night curfew' },
  late: { code: '', label: 'Delay accepted' },
};

function cancelReasonFor(issue: OpsIssue, ac: Aircraft): CancelReason {
  switch (issue.kind) {
    case 'crew':
      return 'crew';
    case 'aircraft':
      return ac.work?.kind === 'check' ? 'maintenance' : ac.work?.kind === 'mod' ? 'hangar' : 'tech';
    case 'destination':
      return 'closed';
    case 'curfew':
      return 'curfew';
    default:
      return 'delay';
  }
}

/** Continue the flight's lifecycle where the decision interrupted it. */
function resumeFlight(state: WorldState, c: Company, f: FlightInstance, issue: OpsIssue): void {
  const ac = state.aircraft[f.aircraftId];
  if (!ac) return cancel(state, c, f, 'closed');
  if (issue.stage === 'release') {
    f.phase = 'planned';
    releaseFlight(state, c, ac, f);
  } else if (issue.stage === 'turn') {
    if (ac.inFlight || (ac.loc ?? ac.base) !== f.from) {
      f.phase = 'released';
      if (!assignAircraft(state, c, ac, f, false)) return;
    } else planTurnaround(state, c, ac, f);
  } else {
    const off = Math.max(issue.offBlock ?? state.now, f.hold?.until ?? 0, state.now);
    if (confirmDeparture(state, c, ac, f, off, 'board')) queueFlight(state, f, 'offblock', off);
  }
}

function applySwap(state: WorldState, c: Company, f: FlightInstance, spare: Aircraft): void {
  const old = state.aircraft[f.aircraftId];
  releaseCrew(state, c, f);
  f.aircraftId = spare.id;
  f.seats = { ...spare.config };
  delete f.turn;
  delete f.readyAt;
  f.waitingAircraft = false;
  // The lookups by aircraft are cached per list: a new list rebuilds them.
  state.flightsToday = state.flightsToday.slice();
  f.phase = 'planned';
  releaseFlight(state, c, spare, f);
  if (old) wakeWaiting(state, old);
}

function applyIssue(state: WorldState, c: Company, issue: OpsIssue, o: IssueOption): void {
  if (issue.kind === 'defect') {
    const ac = issue.aircraftId ? state.aircraft[issue.aircraftId] : undefined;
    const d = ac?.defects?.find((x) => x.id === issue.defectId);
    if (!ac || !d) return;
    d.pending = false;
    if (o.key === 'defer' || ac.inFlight || ac.work) deferDefect(state, ac, d);
    else startRepair(state, c, ac, d);
    return;
  }
  const f = issue.flightId ? flightById(state, issue.flightId) : undefined;
  if (!f || f.phase === 'cancelled' || f.phase === 'completed' || f.issueId !== issue.id) return;
  delete f.issueId;
  const ac = state.aircraft[f.aircraftId];
  if (!ac) return cancel(state, c, f, 'closed');
  switch (o.key) {
    case 'cancel':
      cancel(state, c, f, cancelReasonFor(issue, ac));
      wakeWaiting(state, ac);
      return;
    case 'swap': {
      const spare = o.aircraftId ? state.aircraft[o.aircraftId] : undefined;
      if (spare && findSpare(state, c, f, ac)?.id === spare.id) return applySwap(state, c, f, spare);
      return resumeFlight(state, c, f, issue);
    }
    case 'delay': {
      const h = HOLD[issue.kind];
      f.hold = { until: o.until ?? state.now, code: h.code, label: h.label };
      if (issue.kind === 'crew') {
        // Reserve the rested pairs for the later push-back.
        releaseCrew(state, c, f);
        const s = findCrew(state, c, ac, f, f.hold.until);
        const offer = s.line ?? s.delayed;
        if (offer && (s.line || s.earliestOff === f.hold.until)) assignTeams(state, c, offer, f, ac, s.pilots);
      }
      if (issue.kind === 'aircraft' || issue.kind === 'destination') {
        // Release again once the aircraft or the airport is ready.
        f.phase = 'planned';
        f.waitingAircraft = false;
        const at = issue.kind === 'aircraft' && ac.work ? ac.work.doneAt : f.hold.until - FLIGHT_TIMING.releaseBeforeMin * MIN;
        queueFlight(state, f, 'release', Math.max(state.now, at));
        return;
      }
      return resumeFlight(state, c, f, issue);
    }
    case 'standby': {
      releaseCrew(state, c, f);
      const s = findCrew(state, c, ac, f, issue.offBlock ?? state.now);
      const offer = s.line ?? s.standby;
      if (offer) assignTeams(state, c, offer, f, ac, s.pilots);
      return resumeFlight(state, c, f, issue);
    }
    case 'position': {
      releaseCrew(state, c, f);
      const s = findCrew(state, c, ac, f, issue.offBlock ?? state.now);
      if (s.position) {
        positionTeams(state, c, s.position, f.from);
        assignTeams(state, c, s.position, f, ac, s.pilots, s.position.from);
        f.hold = { until: s.position.checks[0].earliestOff, code: '64', label: 'Crew positioning' };
      }
      return resumeFlight(state, c, f, issue);
    }
    case 'discretion': {
      for (const id of o.teamIds ?? []) {
        const t = teamsOf(c).find((x) => x.id === id);
        if (t) t.discretionMin = Math.max(1, assignedOverMin(c, id, ac, f, issue.offBlock ?? state.now) + (t.discretionMin ?? 0));
      }
      return resumeFlight(state, c, f, issue);
    }
    case 'divert':
      f.diverted = o.airport;
      return resumeFlight(state, c, f, issue);
    default:
      return resumeFlight(state, c, f, issue);
  }
}

issueHandlers.apply = applyIssue;
issueHandlers.pax = (state, issue) => {
  const f = issue.flightId ? flightById(state, issue.flightId) : undefined;
  return f ? paxOf(f) : 0;
};


// ------------------------------------------------------------------ Completion

function completeFlight(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance): void {
  const route = state.routes[f.routeId];
  const m = MODELS[ac.modelId];
  const mods = getModifiers(state, c);
  const day = dayOf(state.tick);
  const age = aircraftAge(state, ac);
  const seatsTotal = f.seats.F + f.seats.J + f.seats.Y;
  const costs = flightCosts(state, c, ac.modelId, age, ac.condition, f.from, f.diverted ?? f.to, f.distanceKm, f.blockMin, f.pax, seatsTotal, f.cargoKg, f.ops?.burnKg, aircraftPerformance(ac).maintenance);
  const paxTotal = f.pax.F + f.pax.J + f.pax.Y;

  // Arrival delay over 3 hours: EU261-style compensation (50% claim rate assumed).
  const arrDelay = (state.now - f.sta) / MIN;
  if (arrDelay >= COMPENSATION.delayEligibleMin && paxTotal > 0) book(c, 'compensation', -cents(paxTotal * COMPENSATION.delayUsd(f.distanceKm) * COMPENSATION.delayClaimRate * state.economy.inflationIndex * 100));
  // Diverted: passengers continue to the destination by bus or rebooked flights.
  if (f.diverted && f.diverted !== f.to && paxTotal > 0) {
    const a = AIRPORTS[f.diverted];
    const b = AIRPORTS[f.to];
    const km = haversineKm(a.lat, a.lon, b.lat, b.lon);
    book(c, 'compensation', -cents(paxTotal * (km <= DIVERSION.busMaxKm ? DIVERSION.busUsd : DIVERSION.rebookUsd) * state.economy.inflationIndex * 100));
    addFeedback(c, 'delay', paxTotal * 10);
    c.todayStats.satisfactionSum -= paxTotal * 10;
  }
  // Missed connections: onward passengers rebooked and cared for.
  const lost = f.diverted && f.diverted !== f.to ? 1 : lostConnectionShare(arrDelay);
  const missed = Math.round(f.paxConnecting * CONNECTIONS.onwardShare * lost);
  if (missed > 0) {
    book(c, 'compensation', -cents(missed * CONNECTIONS.rebookUsd * state.economy.inflationIndex * 100));
    addFeedback(c, 'delay', missed * 15);
    c.todayStats.satisfactionSum -= missed * 15;
  }
  const perf = aircraftPerformance(ac);
  if (perf.groundUsd > 0) book(c, 'handling', -cents(perf.groundUsd * state.economy.inflationIndex * 100));

  // Money
  const distribution = cents(f.revenue * DISTRIBUTION_RATE * (1 - mods.adminCost));
  book(c, 'ticketRevenue', f.revenue);
  book(c, 'cargoRevenue', f.cargoRevenue);
  book(c, 'ancillaryRevenue', f.ancillary);
  book(c, 'fuel', -costs.fuel);
  book(c, 'carbon', -costs.carbon);
  book(c, 'airportFees', -costs.airportFees);
  book(c, 'navigation', -costs.navigation);
  book(c, 'handling', -costs.handling);
  book(c, 'catering', -costs.catering);
  book(c, 'maintenance', -costs.maintenance);
  // Distribution: booking channels, card fees and commissions.
  book(c, 'distribution', -distribution);
  const revenue = f.revenue + f.cargoRevenue + f.ancillary;
  if (!c.isAI) {
    f.result = {
      revenue,
      costs: { fuel: costs.fuel, carbon: costs.carbon, airportFees: costs.airportFees, navigation: costs.navigation, handling: costs.handling, catering: costs.catering, maintenance: costs.maintenance, distribution },
      profit: revenue - costs.total - distribution,
    };
  }

  // Wear: hours and cycles from the actual block time.
  const blockMin = f.times.offblock !== undefined ? Math.max(1, Math.round((state.now - f.times.offblock) / MIN)) : f.blockMin;
  const hours = blockMin / 60;
  ac.flightHours += hours;
  ac.cycles += 1;
  addPartWear(ac, hours);
  ac.hoursSinceA += hours;
  ac.hoursSinceC += hours;
  ac.cyclesSinceA = (ac.cyclesSinceA ?? 0) + 1;
  ac.cyclesSinceC = (ac.cyclesSinceC ?? 0) + 1;
  const wear = 0.012 * hours * (1 + age / 25) * (POLICY_WEAR[c.maintenancePolicy] ?? 1) * (1 - mods.maintenanceCost * 0.5);
  ac.condition = Math.max(0, ac.condition - wear - 0.03);

  // Satisfaction
  const lounge = c.bases[f.from]?.facilities.lounge ?? 0;
  const premiumShare = paxTotal > 0 ? (f.pax.F + f.pax.J) / paxTotal : 0;
  const sat = clamp(
    72 + (SERVICE_SAT[c.positioning] ?? 0) + CABIN_Q[m.category] * 15 - age * 0.35 + mods.satisfaction + c.ops.serviceBonus + productEffects(c).sat +
      premiumShare * lounge * 2 + perf.satisfaction - (f.delayMin > 0 ? Math.min(25, f.delayMin / 8) : 0) - (ac.condition < 50 ? (50 - ac.condition) * 0.2 : 0),
    0,
    100,
  );
  c.todayStats.satisfactionSum += sat * paxTotal;
  if (paxTotal > 0) {
    if (f.delayMin > 0) addFeedback(c, 'delay', paxTotal * Math.min(25, f.delayMin / 8));
    if (ac.condition < 50) addFeedback(c, 'condition', paxTotal * (50 - ac.condition) * 0.2);
    addFeedback(c, 'cabin', paxTotal * age * 0.35);
    const serviceGap = Math.max(0, -productEffects(c).sat) + Math.max(0, -(SERVICE_SAT[c.positioning] ?? 0));
    if (serviceGap > 0) addFeedback(c, 'service', paxTotal * serviceGap);
  }
  if (route) route.satisfaction = route.satisfaction * 0.97 + sat * 0.03;

  // Stats
  const ts = c.todayStats;
  ts.pax += paxTotal;
  ts.cargoKg += f.cargoKg;
  ts.flights += 1;
  ts.seats += seatsTotal;
  ts.ask += seatsTotal * f.distanceKm;
  ts.rpk += paxTotal * f.distanceKm;
  c.stats.totalPax += paxTotal;
  c.stats.totalFlights += 1;
  c.stats.totalCargoKg += f.cargoKg;
  c.stats.totalRevenue += revenue;
  if (route) {
    const rs = dayStat(route, day);
    rs.pax += paxTotal;
    rs.paxConnecting += f.paxConnecting;
    rs.seats += seatsTotal;
    rs.revenue += revenue;
    rs.cost += costs.total;
    rs.fuel = (rs.fuel ?? 0) + costs.fuel + costs.carbon;
    rs.fees = (rs.fees ?? 0) + costs.airportFees + costs.navigation + costs.handling;
    rs.service = (rs.service ?? 0) + costs.catering;
    rs.maint = (rs.maint ?? 0) + costs.maintenance;
    rs.cargoKg += f.cargoKg;
    rs.flights += 1;
    rs.demand = Math.round(route.demandToday);
  }
  const p = perfStat(ac, day);
  p.revenue += revenue;
  p.cost += costs.total;
  p.flights += 1;
  p.pax += paxTotal;
  p.hours += hours;
}
