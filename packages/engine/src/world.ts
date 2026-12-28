/**
 * World creation: initial state, AI airlines and human companies.
 */
import type { AirportState, Difficulty, Positioning, WorldState, Company, FlightInstance } from './types';
import { scheduleNewFlights } from './systems/flights';
import { AIRPORT_LIST, AIRPORTS } from './data/airports';
import { REGIONS, type RegionId } from './data/countries';
import { cents } from './core/money';
import { pick, randInt, nextRandom } from './core/rng';
import { GameError } from './core/util';
import { initialEconomy, refreshCargoContracts } from './systems/economy';
import { refreshUsedMarket } from './systems/fleet';
import { refreshStaffMarket, CATEGORIES, newWorkforce } from './systems/workforce';
import { syncCrew, planSlipCrews } from './systems/crew';
import { DEFAULT_POLICY } from './systems/ops';
import { CHECK_INTERVALS } from './data/maintenance';
import { MODELS } from './data/aircraft';
import { applyStartingPackage, createCompany, staffToRequirements, DIFFICULTY_CASH, STARTING_PACKAGES, type StartingPackage } from './systems/company';
import { PERSONALITIES, aiProfileFor, aiExpand } from './systems/ai';
import { refreshSlots } from './systems/schedule';
import { computeCreditRating } from './systems/finance';
import { startDay, ensureClock } from './simulation';
import { newAlliances } from './systems/commercial';
import { emptyMissionBoard } from './systems/missions';
import { DEFAULT_PRODUCT } from './data/commercial';
import { dayOf, HOUR_MS, mondayEpochDay, monthIndexOfDay, msToTick, tickToMs } from './core/time';

export const STATE_VERSION = 6;

/** Default world start for tests and tools: Monday 5 January 2026 00:00 UTC. */
export const DEFAULT_START_MS = Date.UTC(2026, 0, 5);

function newAirportState(): AirportState {
  return { open: true, feeMultiplier: 1, tourismBoost: 1, fuelMultiplier: 1, closedUntil: 0, slotsUsed: 0, congestion: 0, strikeUntil: 0 };
}

export interface CreateWorldOptions {
  id: string;
  name: string;
  seed: number;
  /** Real UTC time the world is created at. The server passes Date.now(). */
  nowMs?: number;
  difficulty?: Difficulty;
}

export function createWorld(opts: CreateWorldOptions): WorldState {
  const airports: Record<string, AirportState> = {};
  for (const a of AIRPORT_LIST) {
    airports[a.code] = newAirportState();
  }
  const nowMs = opts.nowMs ?? DEFAULT_START_MS;
  const epochDay = mondayEpochDay(nowMs);
  const state: WorldState = {
    version: STATE_VERSION,
    id: opts.id,
    name: opts.name,
    seed: opts.seed,
    rng: { s: opts.seed | 0 },
    tick: msToTick(nowMs, epochDay),
    epochDay,
    now: nowMs,
    queue: [],
    queueSeq: 0,
    difficulty: opts.difficulty ?? 'normal',
    nextId: 0,
    economy: initialEconomy(),
    airports,
    companies: {},
    aircraft: {},
    routes: {},
    loans: {},
    usedMarket: [],
    staffMarket: [],
    cargoContracts: [],
    productionDelay: {},
    groundedModels: {},
    events: [],
    news: [],
    flightsToday: [],
    marketHistory: [],
    alliances: newAlliances(),
  };
  // A handful of small airports open later as "new airports".
  const small = AIRPORT_LIST.filter((a) => a.size <= 2);
  for (let i = 0; i < 8; i++) airports[pick(state.rng, small).code].open = false;
  refreshUsedMarket(state);
  refreshStaffMarket(state);
  refreshCargoContracts(state);
  ensureClock(state);
  return state;
}

export interface NewCompanyOptions {
  name: string;
  code: string;
  color: string;
  hqAirport: string;
  ownerUserId: string;
  startingPackage: StartingPackage;
}

/** Add a human-controlled airline. Several humans can share a world. */
export function addHumanCompany(state: WorldState, o: NewCompanyOptions): Company {
  const pkg = STARTING_PACKAGES[o.startingPackage];
  if (!pkg) throw new GameError('Unknown starting strategy.');
  if (!AIRPORTS[o.hqAirport]) throw new GameError('Unknown airport.');
  if (AIRPORTS[o.hqAirport].size < 2 && o.startingPackage !== 'regional') throw new GameError('This airport is too small for a jet operation. Choose the Regional strategy or a larger airport.');
  const cash = cents(DIFFICULTY_CASH[state.difficulty] * 100);
  const c = createCompany(state, { name: o.name, code: o.code, color: o.color, hqAirport: o.hqAirport, ownerUserId: o.ownerUserId, isAI: false, positioning: pkg.positioning, cash });
  applyStartingPackage(state, c, o.startingPackage);
  staffToRequirements(state, c, 1.0);
  // Initial crew for the starting fleet at average utilization.
  const fleet = Object.values(state.aircraft).filter((a) => a.companyId === c.id);
  const crewSets = fleet.length * 5;
  const cabin = fleet.reduce((s, a) => {
    const seats = a.config.F + a.config.J + a.config.Y;
    return s + (seats > 0 ? 5 * Math.ceil(seats / 50) : 0);
  }, 0);
  c.workforce.pilots.headcount = crewSets;
  c.workforce.firstOfficers.headcount = crewSets;
  c.workforce.cabinCrew.headcount = cabin;
  c.workforce.groundStaff.headcount = 8 + fleet.length * 3;
  c.creditRating = computeCreditRating(state, c);
  return c;
}

interface AIName {
  name: string;
  code: string;
  color: string;
  personality: string;
}

const AI_NAMES: AIName[] = [
  { name: 'Skyward Express', code: 'SKX', color: '#f97316', personality: 'aggressive_lcc' },
  { name: 'Meridian Airways', code: 'MRA', color: '#a855f7', personality: 'premium_intl' },
  { name: 'Coastal Connect', code: 'CCX', color: '#14b8a6', personality: 'regional' },
  { name: 'Continental Crest', code: 'CCR', color: '#eab308', personality: 'conservative' },
  { name: 'Horizon Jet', code: 'HZJ', color: '#ef4444', personality: 'lcc' },
  { name: 'Aurora Air', code: 'AUR', color: '#22c55e', personality: 'flag_carrier' },
  { name: 'Atlas Pacific', code: 'ATP', color: '#06b6d4', personality: 'premium_intl' },
  { name: 'Global Freight Lines', code: 'GFL', color: '#94a3b8', personality: 'cargo' },
  { name: 'Zephyr Airlines', code: 'ZPH', color: '#ec4899', personality: 'lcc' },
  { name: 'Northwind Regional', code: 'NWR', color: '#84cc16', personality: 'regional' },
  { name: 'Sovereign Air', code: 'SOV', color: '#f59e0b', personality: 'flag_carrier' },
  { name: 'Kestrel Airways', code: 'KST', color: '#8b5cf6', personality: 'conservative' },
];

const AI_COUNT: Record<Difficulty, number> = { easy: 6, normal: 8, hard: 10 };

/**
 * Create AI airlines. A few are placed in the player's home region for
 * direct competition, the rest across the world. Each builds its starting
 * network through the normal command path.
 */
export function populateAI(state: WorldState, homeAirport: string): void {
  const count = AI_COUNT[state.difficulty];
  const homeRegion = AIRPORTS[homeAirport].region;
  const others = (Object.keys(REGIONS) as RegionId[]).filter((r) => r !== homeRegion);
  const usedHubs = new Set<string>([homeAirport]);
  const hardF = state.difficulty === 'hard' ? 1.25 : state.difficulty === 'easy' ? 0.8 : 1;
  for (let i = 0; i < count; i++) {
    const n = AI_NAMES[i % AI_NAMES.length];
    const p = PERSONALITIES[n.personality];
    const region = i < 3 ? homeRegion : others[(i - 3) % others.length];
    let options = AIRPORT_LIST.filter((a) => a.region === region && a.size >= p.hubMinSize && !usedHubs.has(a.code) && state.airports[a.code].open);
    if (options.length === 0) options = AIRPORT_LIST.filter((a) => a.size >= 3 && !usedHubs.has(a.code));
    // Weighted towards bigger airports.
    options.sort((a, b) => b.pop * b.size - a.pop * a.size);
    const hub = options[Math.min(options.length - 1, Math.floor(nextRandom(state.rng) * Math.min(6, options.length)))];
    usedHubs.add(hub.code);
    const cashM = randInt(state.rng, p.cashM[0], p.cashM[1]) * hardF;
    const c = createCompany(state, { name: n.name, code: n.code, color: n.color, hqAirport: hub.code, ownerUserId: null, isAI: true, positioning: p.positioning as Positioning, cash: cents(cashM * 1e8) });
    c.ai = aiProfileFor(p, 0);
    if (state.difficulty === 'hard') {
      c.ai.priceFactor *= 0.96;
      c.ai.growth = Math.min(1, c.ai.growth * 1.25);
    }
    c.research.completed.push(...p.startTech);
    c.awareness = randInt(state.rng, 35, 65);
    c.reputation.overall = randInt(state.rng, 48, 62);
    c.level = randInt(state.rng, 2, 5);
    c.bases[hub.code].facilities.terminal = randInt(state.rng, 2, 4);
    c.bases[hub.code].facilities.groundHandling = randInt(state.rng, 0, 2);
    if (p.positioning === 'premium') c.bases[hub.code].facilities.lounge = 2;
    const target = Math.round((cashM / 30) * (0.6 + p.growth)) + 2;
    let fails = 0;
    let built = 0;
    while (built < Math.min(14, target) && fails < 5) {
      if (aiExpand(state, c, true)) built++;
      else fails++;
    }
    staffToRequirements(state, c, 1.08);
    c.creditRating = computeCreditRating(state, c);
  }
  refreshSlots(state);
}

/** Final step after companies exist: build day-0 bookings. */
export function finalizeWorld(state: WorldState): void {
  refreshSlots(state);
  startDay(state, true);
  // Today's departures that are already in the past never fly.
  state.flightsToday = state.flightsToday.filter((f) => f.std > state.now);
}

/**
 * Bring a saved world from an older version up to the current state shape.
 * Safe to call on current worlds (it only fills what is missing).
 */
export function upgradeState(state: WorldState, nowMs: number = DEFAULT_START_MS): WorldState {
  if (state.version < 3) migrateToRealTime(state, nowMs);
  if (state.version < 4) migrateFlightLifecycle(state);
  // v5: aircraft modifications. New fields are optional; wear counters start from the
  // aircraft's hours and cycles (see systems/mods.ts) and update after each flight.
  if (state.version < 5) for (const ac of Object.values(state.aircraft)) ac.mods ??= [];
  if (state.version < 6) migrateCrewAndMaintenance(state);
  for (const a of AIRPORT_LIST) if (!state.airports[a.code]) state.airports[a.code] = newAirportState();
  if (!state.alliances) state.alliances = newAlliances();
  const day = dayOf(state.tick);
  for (const c of Object.values(state.companies)) {
    if (!c.product) c.product = { ...DEFAULT_PRODUCT[c.positioning] };
    if (!c.campaigns) c.campaigns = [];
    if (c.campaignsLaunched === undefined) c.campaignsLaunched = 0;
    if (!c.missions) c.missions = emptyMissionBoard(day + 1);
    if (c.allianceId === undefined) c.allianceId = null;
    if (c.allianceCooldownDay === undefined) c.allianceCooldownDay = 0;
    if (c.labor === undefined) c.labor = null;
  }
  ensureClock(state);
  state.version = STATE_VERSION;
  return state;
}

/**
 * v5 -> v6: crew pairs with duty limits, operations control desks and
 * decisions, A/C/daily checks by hours, cycles and calendar, and MEL defects.
 * Check clocks are estimated from the hours since each check; crews are
 * formed from the pilot headcount and placed as in steady operation.
 */
function migrateCrewAndMaintenance(state: WorldState): void {
  const now = state.now;
  const DAY = 86_400_000;
  for (const ac of Object.values(state.aircraft)) {
    const fhPerCycle = ac.cycles > 0 ? ac.flightHours / ac.cycles : 1.5;
    const cat = MODELS[ac.modelId].category;
    ac.cyclesSinceA ??= Math.round(ac.hoursSinceA / fhPerCycle);
    ac.cyclesSinceC ??= Math.round(ac.hoursSinceC / fhPerCycle);
    // About 9 flight hours a day, never older than 80% of the calendar interval.
    ac.lastAAt ??= now - Math.min(CHECK_INTERVALS.A[cat].days * 0.8, ac.hoursSinceA / 9) * DAY;
    ac.lastCAt ??= Math.max(now - CHECK_INTERVALS.C[cat].days * 0.8 * DAY, tickToMs(ac.lastCDay * 24, state.epochDay));
    ac.lastDailyAt ??= now;
    ac.defects ??= [];
    if (ac.work && !ac.work.kind) ac.work.kind = 'mod';
  }
  for (const c of Object.values(state.companies)) {
    for (const k of CATEGORIES) c.workforce[k] ??= newWorkforce(0);
    c.opsPolicy ??= { ...DEFAULT_POLICY };
    c.issues ??= [];
    c.crew ??= [];
    if (c.status !== 'active') continue;
    syncCrew(state, c);
    planSlipCrews(state, c, state.flightsToday, true);
  }
}

/**
 * v3 -> v4: flights became event-driven with exact times. v3 booked money at
 * departure, so flights already flown or under way are closed without
 * booking again; aircraft are placed where their last flight went.
 */
function migrateFlightLifecycle(state: WorldState): void {
  const pending: FlightInstance[] = [];
  for (const f of state.flightsToday) {
    if (f.phase) continue;
    f.std = tickToMs(f.depTick, state.epochDay);
    f.sta = f.std + f.blockMin * 60_000;
    f.times = {};
    if (f.status === 'cancelled') f.phase = 'cancelled';
    else if (f.status === 'airborne' || f.status === 'landed') {
      f.phase = 'completed';
      f.status = 'landed';
    } else {
      f.phase = 'scheduled';
      pending.push(f);
    }
  }
  const sorted = [...state.flightsToday].sort((a, b) => a.std - b.std);
  for (const ac of Object.values(state.aircraft)) {
    ac.loc = ac.base;
    ac.inFlight = null;
    for (const f of sorted) {
      if (f.aircraftId !== ac.id || f.phase !== 'completed') continue;
      ac.loc = f.to;
      ac.lastOnBlockAt = f.sta;
    }
  }
  state.queue = state.queue.filter((e) => e.kind !== 'flight');
  scheduleNewFlights(state, pending);
}

const OLD_MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Month index of a day in the pre-v3 calendar (365-day years from the world start). */
function oldMonthIndex(absDay: number): number {
  const year = Math.floor(absDay / 365);
  let rest = absDay % 365;
  let month = 0;
  while (month < 11 && rest >= OLD_MONTH_DAYS[month]) rest -= OLD_MONTH_DAYS[month++];
  return year * 12 + month;
}

/**
 * v2 -> v3: the world moves from a fictional calendar (tick 0 = Monday
 * 1 January of startYear, 365-day years) to real UTC time. Tick numbers are
 * kept; only the epoch is chosen. The epoch is the latest Monday that puts the
 * world's current hour at or before `nowMs`, so weekdays and schedules stay
 * the same and the world catches up less than seven days on its next load.
 */
function migrateToRealTime(state: WorldState, nowMs: number): void {
  const legacy = state as WorldState & { startYear?: number };
  const epochDay = mondayEpochDay(nowMs - state.tick * HOUR_MS);
  state.epochDay = epochDay;
  state.now = tickToMs(state.tick, epochDay);
  state.queue = [];
  state.queueSeq = 0;
  delete legacy.startYear;
  const day = dayOf(state.tick);
  const shift = monthIndexOfDay(day, epochDay) - oldMonthIndex(day);
  for (const c of Object.values(state.companies)) {
    for (const m of c.months ?? []) m.month += shift;
    for (const b of Object.values(c.bases)) {
      for (const x of b.construction as ({ doneTick: number } & { doneDay?: number })[]) {
        if (x.doneDay !== undefined) x.doneTick = x.doneDay * 24;
        delete x.doneDay;
      }
    }
    for (const sk of Object.values(c.skills) as ({ trainingUntilTick?: number } & { trainingUntilDay?: number })[]) {
      if (sk.trainingUntilDay !== undefined) sk.trainingUntilTick = sk.trainingUntilDay * 24;
      delete sk.trainingUntilDay;
    }
    for (const u of Object.values(c.upgrades) as ({ doneTick?: number } & { doneDay?: number })[]) {
      if (u.doneDay !== undefined) u.doneTick = u.doneDay * 24;
      delete u.doneDay;
    }
  }
}
