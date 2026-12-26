/**
 * Missions: optional objectives offered to human airlines. Each mission has
 * a measurable goal, a deadline and a cash + XP reward. Targets scale with
 * the airline's recent traffic so missions stay relevant as it grows.
 */
import type { Company, Mission, MissionBoard, WorldState } from '../types';
import { MISSION_TITLES, type MissionKind } from '../data/commercial';
import { AIRPORTS, AIRPORT_LIST } from '../data/airports';
import { cents } from '../core/money';
import { dayOf } from '../core/time';
import { assert } from '../core/util';
import { pick, randInt, randRange } from '../core/rng';
import { book, newId, pushNews } from './ledger';
import { addXp } from './progression';
import { trailing } from './finance';

const OFFERS = 4;
const MAX_ACTIVE = 3;
const REFRESH_DAYS = 30;

const DIFFICULTY: Record<MissionKind, number> = {
  pax: 1, flights: 0.8, cargo: 1, revenue: 1.2, routes: 1, fleet: 1.4, destination: 0.8, otp: 1.1, satisfaction: 1.2, awareness: 0.9, countries: 1,
};

export function emptyMissionBoard(day: number): MissionBoard {
  return { offers: [], active: [], log: [], completed: 0, failed: 0, nextRefreshDay: day };
}

function nice(n: number): number {
  if (n < 100) return Math.ceil(n);
  const p = Math.pow(10, Math.floor(Math.log10(n)) - 1);
  return Math.ceil(n / p) * p;
}

interface Snapshot {
  routes: number;
  fleet: number;
  countries: number;
  served: Set<string>;
}

function snapshot(state: WorldState, c: Company): Snapshot {
  const served = new Set<string>();
  const countries = new Set<string>();
  let routes = 0;
  for (const r of Object.values(state.routes)) {
    if (r.companyId !== c.id) continue;
    routes++;
    for (const code of [r.origin, r.destination]) {
      served.add(code);
      countries.add(AIRPORTS[code].country);
    }
  }
  const fleet = Object.values(state.aircraft).filter((a) => a.companyId === c.id).length;
  return { routes, fleet, countries: countries.size, served };
}

function counter(state: WorldState, c: Company, m: Mission, snap: Snapshot): number {
  switch (m.kind) {
    case 'pax': return c.stats.totalPax - m.baseline;
    case 'flights': return c.stats.totalFlights - m.baseline;
    case 'cargo': return c.stats.totalCargoKg - m.baseline;
    case 'revenue': return c.stats.totalRevenue - m.baseline;
    case 'routes': return snap.routes;
    case 'fleet': return snap.fleet;
    case 'destination': return m.airport && snap.served.has(m.airport) ? 1 : 0;
    case 'otp': return Math.round(c.reputation.punctuality);
    case 'satisfaction': return Math.round(c.satisfaction);
    case 'awareness': return Math.round(c.awareness);
    case 'countries': return snap.countries;
  }
}

function baselineFor(c: Company, kind: MissionKind): number {
  if (kind === 'pax') return c.stats.totalPax;
  if (kind === 'flights') return c.stats.totalFlights;
  if (kind === 'cargo') return c.stats.totalCargoKg;
  if (kind === 'revenue') return c.stats.totalRevenue;
  return 0;
}

function makeOffer(state: WorldState, c: Company, kind: MissionKind, snap: Snapshot): Mission | null {
  const r = state.rng;
  const day = dayOf(state.tick);
  const h = c.history.slice(-30);
  const days = Math.max(1, h.length);
  const paxD = h.reduce((s, x) => s + x.pax, 0) / days;
  const fltD = h.reduce((s, x) => s + x.flights, 0) / days;
  const cargoD = h.reduce((s, x) => s + x.cargoKg, 0) / days;
  const revD = trailing(c, 30).revenue / days;
  let dur = randInt(r, 45, 90);
  let target = 0;
  let description = '';
  let airport: string | undefined;
  switch (kind) {
    case 'pax':
      target = nice(Math.max(3000, paxD * dur * randRange(r, 1.1, 1.35)));
      description = `Carry ${target.toLocaleString()} passengers within ${dur} days.`;
      break;
    case 'flights':
      target = nice(Math.max(80, fltD * dur * randRange(r, 1.08, 1.25)));
      description = `Operate ${target.toLocaleString()} flights within ${dur} days.`;
      break;
    case 'cargo':
      if (cargoD < 500) return null;
      target = nice(Math.max(200_000, cargoD * dur * randRange(r, 1.15, 1.4)));
      description = `Carry ${Math.round(target / 1000).toLocaleString()} tonnes of cargo within ${dur} days.`;
      break;
    case 'revenue':
      target = nice(Math.max(50_000_000, revD * dur * randRange(r, 1.1, 1.3)));
      description = `Earn ${(target / 100).toLocaleString()} USD of revenue within ${dur} days.`;
      break;
    case 'routes':
      dur = randInt(r, 60, 120);
      target = snap.routes + randInt(r, 2, 5);
      description = `Operate ${target} routes within ${dur} days.`;
      break;
    case 'fleet':
      dur = randInt(r, 90, 150);
      target = snap.fleet + randInt(r, 1, 3);
      description = `Grow the fleet to ${target} aircraft within ${dur} days.`;
      break;
    case 'destination': {
      const regions = new Set(Object.keys(c.bases).map((b) => AIRPORTS[b].region));
      const options = AIRPORT_LIST.filter((a) => regions.has(a.region) && a.size >= 2 && !snap.served.has(a.code) && state.airports[a.code].open);
      if (!options.length) return null;
      const a = pick(r, options);
      airport = a.code;
      dur = 60;
      target = 1;
      description = `The ${a.city} tourism and trade board wants a link: open a route to ${a.name} (${a.code}) within ${dur} days.`;
      break;
    }
    case 'otp':
      if (c.reputation.punctuality >= 93) return null;
      target = Math.min(97, Math.max(80, Math.round(c.reputation.punctuality + 4)));
      dur = 60;
      description = `Raise your punctuality rating to ${target} within ${dur} days.`;
      break;
    case 'satisfaction':
      if (c.satisfaction >= 88) return null;
      target = Math.min(92, Math.round(c.satisfaction + 4));
      dur = 90;
      description = `Raise passenger satisfaction to ${target} within ${dur} days.`;
      break;
    case 'awareness':
      if (c.awareness >= 88) return null;
      target = Math.min(95, Math.round(c.awareness + 8));
      dur = 90;
      description = `Raise brand awareness to ${target}% within ${dur} days.`;
      break;
    case 'countries':
      dur = 90;
      target = snap.countries + randInt(r, 1, 3);
      description = `Serve ${target} countries within ${dur} days.`;
      break;
  }
  const scale = Math.max(300_000, (revD * 30 * 0.12) / 100);
  const reward = Math.min(30_000_000, scale * DIFFICULTY[kind] * randRange(r, 0.85, 1.2) * (dur / 60));
  const rewardCash = cents(Math.round(reward / 1000) * 1000 * 100);
  return {
    id: newId(state, 'ms'),
    kind,
    title: MISSION_TITLES[kind],
    description,
    target,
    baseline: 0,
    progress: 0,
    durationDays: dur,
    offerExpiresDay: day + REFRESH_DAYS,
    airport,
    rewardCash,
    rewardXp: Math.min(2500, Math.round(150 + reward / 20_000)),
  };
}

function refreshOffers(state: WorldState, c: Company): void {
  const day = dayOf(state.tick);
  const b = c.missions;
  b.offers = b.offers.filter((o) => o.offerExpiresDay > day);
  const snap = snapshot(state, c);
  const kinds = Object.keys(MISSION_TITLES) as MissionKind[];
  let tries = 0;
  while (b.offers.length < OFFERS && tries++ < 20) {
    const kind = pick(state.rng, kinds);
    if (b.offers.some((o) => o.kind === kind) || b.active.some((o) => o.kind === kind)) continue;
    const m = makeOffer(state, c, kind, snap);
    if (m) b.offers.push(m);
  }
  b.nextRefreshDay = day + REFRESH_DAYS;
}

export function acceptMission(state: WorldState, c: Company, id: string): Mission {
  const b = c.missions;
  const i = b.offers.findIndex((o) => o.id === id);
  assert(i >= 0, 'That mission is no longer offered.');
  assert(b.active.length < MAX_ACTIVE, `At most ${MAX_ACTIVE} missions can be active.`);
  const m = b.offers[i];
  const day = dayOf(state.tick);
  b.offers.splice(i, 1);
  m.acceptedDay = day;
  m.deadlineDay = day + m.durationDays;
  m.baseline = baselineFor(c, m.kind);
  m.progress = counter(state, c, m, snapshot(state, c));
  b.active.push(m);
  return m;
}

export function abandonMission(c: Company, id: string): void {
  const b = c.missions;
  const i = b.active.findIndex((o) => o.id === id);
  assert(i >= 0, 'Mission not found.');
  const [m] = b.active.splice(i, 1);
  b.failed += 1;
  b.log.push({ title: m.title, day: m.acceptedDay ?? 0, success: false, rewardCash: 0 });
  if (b.log.length > 30) b.log.shift();
}

export function missionsDaily(state: WorldState, c: Company): void {
  if (c.isAI) return;
  const day = dayOf(state.tick);
  const b = c.missions;
  if (b.active.length) {
    const snap = snapshot(state, c);
    for (const m of [...b.active]) {
      m.progress = counter(state, c, m, snap);
      const done = m.progress >= m.target;
      const late = !done && day >= (m.deadlineDay ?? day);
      if (!done && !late) continue;
      b.active = b.active.filter((x) => x.id !== m.id);
      if (done) {
        book(c, 'otherIncome', m.rewardCash);
        addXp(state, c, m.rewardXp);
        b.completed += 1;
        pushNews(state, { category: 'achievement', headline: `Mission complete: ${m.title}`, body: `${m.description} Reward: ${(m.rewardCash / 100).toLocaleString()} USD and ${m.rewardXp} XP.`, companyId: c.id, private: true });
      } else {
        b.failed += 1;
        pushNews(state, { category: 'warning', headline: `Mission failed: ${m.title}`, body: `${m.description} The deadline passed.`, companyId: c.id, private: true });
      }
      b.log.push({ title: m.title, day, success: done, rewardCash: done ? m.rewardCash : 0 });
      if (b.log.length > 30) b.log.shift();
    }
  }
  if (day >= b.nextRefreshDay && c.history.length >= 3) refreshOffers(state, c);
}
