/**
 * World creation: initial state, AI airlines and human companies.
 */
import type { AirportState, Difficulty, Positioning, WorldState, Company } from './types';
import { AIRPORT_LIST, AIRPORTS } from './data/airports';
import { REGIONS, type RegionId } from './data/countries';
import { cents } from './core/money';
import { pick, randInt, nextRandom } from './core/rng';
import { GameError } from './core/util';
import { initialEconomy, refreshCargoContracts } from './systems/economy';
import { refreshUsedMarket } from './systems/fleet';
import { refreshStaffMarket } from './systems/workforce';
import { applyStartingPackage, createCompany, staffToRequirements, DIFFICULTY_CASH, STARTING_PACKAGES, type StartingPackage } from './systems/company';
import { PERSONALITIES, aiProfileFor, aiExpand } from './systems/ai';
import { refreshSlots } from './systems/schedule';
import { computeCreditRating } from './systems/finance';
import { startDay } from './simulation';
import { newAlliances } from './systems/commercial';
import { emptyMissionBoard } from './systems/missions';
import { DEFAULT_PRODUCT } from './data/commercial';
import { dayOf } from './core/time';

export const STATE_VERSION = 2;

function newAirportState(): AirportState {
  return { open: true, feeMultiplier: 1, tourismBoost: 1, fuelMultiplier: 1, closedUntil: 0, slotsUsed: 0, congestion: 0, strikeUntil: 0 };
}

export interface CreateWorldOptions {
  id: string;
  name: string;
  seed: number;
  startYear?: number;
  difficulty?: Difficulty;
}

export function createWorld(opts: CreateWorldOptions): WorldState {
  const airports: Record<string, AirportState> = {};
  for (const a of AIRPORT_LIST) {
    airports[a.code] = newAirportState();
  }
  const state: WorldState = {
    version: STATE_VERSION,
    id: opts.id,
    name: opts.name,
    seed: opts.seed,
    rng: { s: opts.seed | 0 },
    tick: 0,
    startYear: opts.startYear ?? 2026,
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
  startDay(state);
}

/**
 * Bring a saved world from an older version up to the current state shape.
 * Safe to call on current worlds (it only fills what is missing).
 */
export function upgradeState(state: WorldState): WorldState {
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
  state.version = STATE_VERSION;
  return state;
}
