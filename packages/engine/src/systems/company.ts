/**
 * AirlineManager helpers: company creation, starting packages, default
 * prices and cost formulas for bases and routes.
 */
import type { Aircraft, Base, Company, Positioning, Route, WorldState, Workforce, WorkforceCategory } from '../types';
import { AIRPORTS } from '../data/airports';
import { MODELS, presetConfig, type ConfigPreset, type CabinConfig } from '../data/aircraft';
import type { FacilityId } from '../data/progression';
import { cents, type Cents } from '../core/money';
import { dayOf } from '../core/time';
import { GameError } from '../core/util';
import { newId, moveCash } from './ledger';
import { newWorkforce, requirements, CATEGORIES, computeOps } from './workforce';
import { leaseQuote, makeRegistration, newPrice, marketValueFor } from './fleet';
import { referenceFares, distanceBetween } from './demand';
import { slotUtilization } from './schedule';
import { DEFAULT_PRODUCT } from '../data/commercial';
import { DEFAULT_POLICY } from './ops';
import { emptyMissionBoard } from './missions';

export const POSITIONING_PRICE: Record<Positioning, number> = { ultra_low_cost: 0.75, low_cost: 0.88, standard: 1, premium: 1.08, luxury: 1.18 };
export const POSITIONING_CONFIG: Record<Positioning, ConfigPreset> = { ultra_low_cost: 'high_density', low_cost: 'high_density', standard: 'economy', premium: 'balanced', luxury: 'business' };
export const POSITIONING_LABEL: Record<Positioning, string> = { ultra_low_cost: 'Ultra-low-cost', low_cost: 'Low-cost', standard: 'Standard', premium: 'Premium', luxury: 'Luxury' };

export function emptyFacilities(): Record<FacilityId, number> {
  return { terminal: 1, maintenance: 0, lounge: 0, cargo: 0, groundHandling: 0, checkin: 0, baggage: 0 };
}

/** Cost to open a base (non-hub bases cost 35%). */
export function baseOpenCost(state: WorldState, airport: string, hub: boolean): Cents {
  const size = AIRPORTS[airport].size;
  return cents(0.8e8 * Math.pow(size, 1.5) * (hub ? 1 : 0.35) * state.economy.inflationIndex);
}

/** One-off route launch cost: landing rights, slot and marketing launch. */
export function routeOpenCost(state: WorldState, origin: string, destination: string): Cents {
  const s = AIRPORTS[origin].size + AIRPORTS[destination].size;
  const congestion = Math.max(0, slotUtilization(state, origin) - 0.8) + Math.max(0, slotUtilization(state, destination) - 0.8);
  return cents(1e6 * ((s * s) / 2) * (1 + congestion * 10) * state.economy.inflationIndex);
}

export function defaultPrices(state: WorldState, c: Company, origin: string, destination: string): Route['prices'] {
  const d = distanceBetween(origin, destination);
  const ref = referenceFares(d);
  const f = POSITIONING_PRICE[c.positioning] * state.economy.inflationIndex;
  return {
    F: cents(Math.round(ref.F * f) * 100),
    J: cents(Math.round(ref.J * f) * 100),
    Y: cents(Math.round(ref.Y * f) * 100),
    cargo: cents(Math.round(ref.cargo * 100 * (c.positioning === 'ultra_low_cost' ? 0.9 : 1))),
  };
}

export function newBase(state: WorldState, airport: string, hub: boolean): Base {
  return { airport, isHub: hub, openedDay: dayOf(state.tick), facilities: emptyFacilities(), construction: [] };
}

export interface CreateCompanyInput {
  name: string;
  code: string;
  color: string;
  hqAirport: string;
  ownerUserId: string | null;
  isAI: boolean;
  positioning: Positioning;
  cash: Cents;
}

export function createCompany(state: WorldState, input: CreateCompanyInput): Company {
  const ap = AIRPORTS[input.hqAirport];
  if (!ap) throw new GameError('Unknown headquarters airport.');
  if (!state.airports[input.hqAirport].open) throw new GameError('That airport is not open yet.');
  const code = input.code.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,3}$/.test(code)) throw new GameError('Airline code must be 2-3 letters or digits.');
  if (Object.values(state.companies).some((c) => c.code === code && c.status === 'active')) throw new GameError(`Code ${code} is already used by another airline.`);
  const name = input.name.trim();
  if (name.length < 3 || name.length > 40) throw new GameError('Airline name must be 3-40 characters.');
  const day = dayOf(state.tick);
  const workforce = {} as Record<WorkforceCategory, Workforce>;
  for (const k of CATEGORIES) workforce[k] = newWorkforce(0);
  const c: Company = {
    id: newId(state, 'co'),
    name,
    code,
    color: input.color,
    ownerUserId: input.ownerUserId,
    isAI: input.isAI,
    hqCountry: ap.country,
    status: 'active',
    foundedDay: day,
    positioning: input.positioning,
    cash: input.cash,
    reputation: { overall: 50, punctuality: 75, safety: 80, service: 60, value: 60, cabin: 60, employees: 65 },
    awareness: 15,
    satisfaction: 70,
    loyalty: 0,
    bases: { [input.hqAirport]: newBase(state, input.hqAirport, true) },
    workforce,
    executives: [],
    xp: 0,
    level: 1,
    skillPoints: 1,
    skills: {},
    research: { completed: [], active: [], budgetPerDay: cents(2000 * 100), points: 0 },
    upgrades: {},
    marketingPerDay: cents(3000 * 100),
    maintenancePolicy: 'standard',
    ledger: {},
    todayStats: { pax: 0, cargoKg: 0, flights: 0, seats: 0, ask: 0, rpk: 0, delayed: 0, cancelled: 0, satisfactionSum: 0 },
    history: [],
    months: [],
    monthAcc: {},
    monthStats: { pax: 0, ask: 0, rpk: 0 },
    taxLossCarry: 0,
    creditRating: 'BBB',
    negativeCashDays: 0,
    stats: { totalPax: 0, totalFlights: 0, totalCargoKg: 0, totalRevenue: 0, peakFleet: 0, incidents: 0, onTime: 0, delayed: 0, cancelled: 0 },
    achievements: {},
    ops: { groundFactor: 1, crewCancelRate: 0, delayAdd: 0, engineeringFactor: 1, serviceBonus: 0, adminFactor: 1, marketingFactor: 1 },
    strikeUntilTick: 0,
    labor: null,
    product: { ...DEFAULT_PRODUCT[input.positioning] },
    campaigns: [],
    campaignsLaunched: 0,
    missions: emptyMissionBoard(day + 3),
    allianceId: null,
    allianceCooldownDay: 0,
    crew: [],
    opsPolicy: { ...DEFAULT_POLICY },
    issues: [],
  };
  state.companies[c.id] = c;
  return c;
}

/** Add an aircraft directly (used by commands after payment, and world setup). */
export function addAircraft(
  state: WorldState,
  c: Company,
  modelId: string,
  opts: { base: string; config: CabinConfig; ageYears: number; condition: number; ownership: 'owned' | 'leased'; purchasePrice: Cents; deliveryHours: number; lease?: Aircraft['lease']; flightHours?: number },
): Aircraft {
  const day = dayOf(state.tick);
  const model = MODELS[modelId];
  const ac: Aircraft = {
    id: newId(state, 'ac'),
    companyId: c.id,
    modelId,
    registration: makeRegistration(state, c.hqCountry),
    name: '',
    builtDay: day - Math.round(opts.ageYears * 365),
    acquiredDay: day,
    ownership: opts.ownership,
    lease: opts.lease,
    config: opts.config,
    base: opts.base,
    status: opts.deliveryHours > 0 ? 'delivering' : 'active',
    statusUntilTick: state.tick + opts.deliveryHours,
    condition: opts.condition,
    flightHours: opts.flightHours ?? Math.round(opts.ageYears * 3000),
    cycles: Math.round((opts.flightHours ?? opts.ageYears * 3000) / 2),
    hoursSinceA: 0,
    hoursSinceC: opts.ageYears > 0 ? Math.round(((opts.ageYears * 3000) % 6000) * 0.5) : 0,
    lastCDay: day - (opts.ageYears > 0 ? 200 : 0),
    cyclesSinceA: 0,
    cyclesSinceC: opts.ageYears > 0 ? Math.round(((opts.ageYears * 3000) % 6000) * 0.25) : 0,
    lastAAt: state.now,
    lastCAt: state.now - (opts.ageYears > 0 ? 200 * 86_400_000 : 0),
    lastDailyAt: state.now,
    defects: [],
    purchasePrice: opts.purchasePrice,
    bookValue: opts.purchasePrice,
    rotations: [],
    loc: opts.base,
    inFlight: null,
    mods: [],
    perf: [],
  };
  void model;
  state.aircraft[ac.id] = ac;
  return ac;
}

/** Workforce sized to current requirements (used for starting airlines). */
export function staffToRequirements(state: WorldState, c: Company, buffer = 1.1): void {
  const req = requirements(state, c);
  for (const k of CATEGORIES) c.workforce[k].headcount = Math.ceil(req[k] * buffer);
  c.ops = computeOps(state, c, req);
}

export type StartingPackage = 'regional' | 'low_cost' | 'full_service' | 'premium' | 'cargo';

export const STARTING_PACKAGES: Record<StartingPackage, { label: string; description: string; positioning: Positioning; aircraft: { model: string; count: number; age: number; preset: ConfigPreset }[]; tech?: string[] }> = {
  regional: { label: 'Regional Operator', description: 'Three leased ATR 72-600 turboprops for short, thin routes from small airports.', positioning: 'standard', aircraft: [{ model: 'atr72', count: 3, age: 6, preset: 'high_density' }] },
  low_cost: { label: 'Low-Cost Carrier', description: 'Two leased high-density A320ceo jets. Cheap fares, high utilization.', positioning: 'low_cost', aircraft: [{ model: 'a320ceo', count: 2, age: 10, preset: 'high_density' }] },
  full_service: { label: 'Full-Service Airline', description: 'Two leased new A320neo with a small business cabin.', positioning: 'standard', aircraft: [{ model: 'a320neo', count: 2, age: 0, preset: 'economy' }] },
  premium: { label: 'Premium Boutique', description: 'Two leased A220-300 with large business cabins for high-yield routes.', positioning: 'premium', aircraft: [{ model: 'a220', count: 2, age: 2, preset: 'business' }] },
  cargo: { label: 'Cargo Specialist', description: 'A leased 737-800 freighter plus an ATR 72, with the cargo certificate already granted.', positioning: 'standard', aircraft: [{ model: 'b738f', count: 1, age: 12, preset: 'high_density' }, { model: 'atr72', count: 1, age: 8, preset: 'high_density' }], tech: ['log1'] },
};

export const DIFFICULTY_CASH: Record<string, number> = { easy: 60e6, normal: 35e6, hard: 20e6 };

/** Give a new company its starting fleet (operating leases, deposits paid). */
export function applyStartingPackage(state: WorldState, c: Company, pkg: StartingPackage): void {
  const p = STARTING_PACKAGES[pkg];
  if (p.tech) c.research.completed.push(...p.tech);
  const hq = Object.keys(c.bases)[0];
  for (const a of p.aircraft) {
    const model = MODELS[a.model];
    for (let i = 0; i < a.count; i++) {
      const q = leaseQuote(state, c, model, a.age, 90 - a.age, 'operating', 72);
      const day = dayOf(state.tick);
      moveCash(c, -q.deposit);
      addAircraft(state, c, a.model, {
        base: hq,
        config: presetConfig(model, a.preset),
        ageYears: a.age,
        condition: 92 - a.age,
        ownership: 'leased',
        purchasePrice: marketValueFor(state, model, a.age, 90),
        deliveryHours: 0,
        lease: { type: 'operating', monthlyPayment: q.monthlyPayment, deposit: q.deposit, startDay: day, endDay: day + 72 * 30, termMonths: 72, residual: 0 },
      });
    }
  }
  void newPrice;
}
