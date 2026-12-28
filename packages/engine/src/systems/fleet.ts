import { TIMING } from '../data/timing';
import type { Aircraft, Company, WorldState } from '../types';
import { MODELS, type AircraftModel } from '../data/aircraft';
import { cents, annuityPayment, type Cents } from '../core/money';
import { dayOf } from '../core/time';
import { nextRandom, randInt, pick } from '../core/rng';
import { getModifiers } from './modifiers';
import { CHECK_INTERVALS } from '../data/maintenance';
import { clamp } from '../core/util';

export const LIFE_YEARS = 25;
export const RESIDUAL_FRACTION = 0.15;

export function today(state: WorldState): number {
  return dayOf(state.tick);
}

export function aircraftAge(state: WorldState, ac: Aircraft): number {
  return Math.max(0, (today(state) - ac.builtDay) / 365);
}

/** Airlines pay roughly half of list price after discounts. */
export const MARKET_PRICE_FACTOR = 0.5;

/** New aircraft market price in cents, inflation adjusted. */
export function newPrice(state: WorldState, model: AircraftModel): Cents {
  return cents(model.priceM * 1e8 * MARKET_PRICE_FACTOR * state.economy.inflationIndex);
}

/**
 * Market value: exponential decay ~6.5%/year, condition and the current
 * economic cycle move the price.
 */
export function marketValueFor(state: WorldState, model: AircraftModel, ageYears: number, condition: number): Cents {
  const age = Math.pow(0.935, ageYears);
  const cond = 0.7 + 0.3 * (condition / 100);
  const cycle = 0.85 + 0.15 * state.economy.cycleIndex * state.economy.leaseMarket;
  return cents(newPrice(state, model) * age * cond * Math.min(1.1, cycle));
}

export function marketValue(state: WorldState, ac: Aircraft): Cents {
  return marketValueFor(state, MODELS[ac.modelId], aircraftAge(state, ac), ac.condition);
}

/** Straight-line monthly depreciation for an owned aircraft. */
export function monthlyDepreciation(ac: Aircraft, ageAtAcquisition: number): Cents {
  const life = Math.max(8, LIFE_YEARS - ageAtAcquisition);
  return cents((ac.purchasePrice * (1 - RESIDUAL_FRACTION)) / (life * 12));
}

export interface LeaseQuote {
  type: 'operating' | 'finance';
  monthlyPayment: Cents;
  deposit: Cents;
  termMonths: number;
  value: Cents;
  residual: Cents;
  earlyReturnPenaltyMonths: number;
}

/**
 * Operating lease: 0.68%/month of value (new) scaled by lease market
 * tightness, minus financing skills. Deposit 2 months.
 * Finance lease: annuity over the term at base rate + 2.5%; ownership
 * transfers at the end.
 */
export function leaseQuote(state: WorldState, c: Company, model: AircraftModel, ageYears: number, condition: number, type: 'operating' | 'finance', termMonths: number): LeaseQuote {
  const mods = getModifiers(state, c);
  const value = marketValueFor(state, model, ageYears, condition);
  if (type === 'operating') {
    const rate = 0.0068 * state.economy.leaseMarket * (1 - mods.financingFees) * (ageYears > 10 ? 1.1 : 1);
    const monthly = cents(value * rate);
    return { type, monthlyPayment: monthly, deposit: monthly * 2, termMonths, value, residual: 0, earlyReturnPenaltyMonths: 0.5 };
  }
  const annual = (state.economy.baseRate + 0.025 + ratingSpread(c.creditRating)) * (1 - mods.financingFees);
  const monthly = annuityPayment(value, annual / 12, termMonths);
  return { type, monthlyPayment: monthly, deposit: cents(value * 0.05), termMonths, value, residual: 0, earlyReturnPenaltyMonths: 0.5 };
}

export function ratingSpread(rating: string): number {
  const t: Record<string, number> = { AAA: 0.008, AA: 0.012, A: 0.018, BBB: 0.026, BB: 0.038, B: 0.055, CCC: 0.09, D: 0.15 };
  return t[rating] ?? 0.04;
}

/** Hours until a newly ordered aircraft is delivered (see TIMING). */
export function deliveryHours(state: WorldState, model: AircraftModel): number {
  return Math.max(1, Math.round((model.leadDays + (state.productionDelay[model.id] ?? 0)) * TIMING.newDeliveryHoursPerLeadDay));
}

/** Hours until a new aircraft leased from a lessor is delivered. */
export function lessorDeliveryHours(state: WorldState, model: AircraftModel): number {
  return TIMING.lessorDeliveryHours + Math.round(deliveryHours(state, model) / 4);
}

const REG_PREFIX: Record<string, string> = {
  US: 'N', CA: 'C-', MX: 'XA-', GB: 'G-', IE: 'EI-', FR: 'F-', DE: 'D-', NL: 'PH-', BE: 'OO-', CH: 'HB-',
  AT: 'OE-', ES: 'EC-', PT: 'CS-', IT: 'I-', DK: 'OY-', SE: 'SE-', NO: 'LN-', FI: 'OH-', PL: 'SP-',
  TR: 'TC-', RU: 'RA-', AE: 'A6-', QA: 'A7-', SA: 'HZ-', CN: 'B-', HK: 'B-', JP: 'JA', KR: 'HL',
  SG: '9V-', MY: '9M-', TH: 'HS-', ID: 'PK-', IN: 'VT-', AU: 'VH-', NZ: 'ZK-', BR: 'PR-', AR: 'LV-',
  CL: 'CC-', ZA: 'ZS-', EG: 'SU-', KE: '5Y-', ET: 'ET-', NG: '5N-', MA: 'CN-', IL: '4X-',
};

export function makeRegistration(state: WorldState, country: string): string {
  const prefix = REG_PREFIX[country] ?? `${country}-`;
  const letters = 'ABCDEFGHJKLMNPRSTUVWXYZ';
  const used = new Set(Object.values(state.aircraft).map((a) => a.registration));
  for (let i = 0; i < 50; i++) {
    let r = prefix;
    if (prefix === 'N') r += `${randInt(state.rng, 100, 999)}${letters[randInt(state.rng, 0, letters.length - 1)]}${letters[randInt(state.rng, 0, letters.length - 1)]}`;
    else if (prefix === 'JA' || prefix === 'HL') r += randInt(state.rng, 1000, 9999);
    else for (let k = 0; k < 4 - Math.max(0, prefix.length - 2); k++) r += letters[Math.floor(nextRandom(state.rng) * letters.length)];
    if (!used.has(r)) return r;
  }
  return `${prefix}${state.nextId}`;
}

const SELLERS = ['AeroLease Capital', 'Skyline Asset Partners', 'Orion Aviation Finance', 'Northbridge Leasing', 'Pacific Aircraft Trading', 'Helix Air Assets'];

/** Refresh the used aircraft market: drop stale listings, add new ones. */
export function refreshUsedMarket(state: WorldState): void {
  const day = today(state);
  state.usedMarket = state.usedMarket.filter((l) => day - l.listedDay < 75);
  const candidates = Object.values(MODELS);
  const target = 34;
  while (state.usedMarket.length < target) {
    const model = pick(state.rng, candidates);
    // Out-of-production models are more common on the used market.
    if (model.inProduction && nextRandom(state.rng) < 0.35) continue;
    const ageYears = model.inProduction ? randInt(state.rng, 2, 14) : randInt(state.rng, 6, 24);
    const condition = clamp(Math.round(95 - ageYears * 1.6 + (nextRandom(state.rng) - 0.5) * 20), 35, 98);
    const value = marketValueFor(state, model, ageYears, condition);
    const price = cents(value * (0.9 + nextRandom(state.rng) * 0.2));
    state.usedMarket.push({
      id: `ul${state.nextId++}`,
      modelId: model.id,
      ageYears,
      condition,
      flightHours: Math.round(ageYears * randInt(state.rng, 2600, 4200)),
      price,
      seller: pick(state.rng, SELLERS),
      listedDay: day,
    });
  }
}

/** C-check due: every 6000 FH or 24 months. */
/** C-check due soon (90% of its interval by hours, cycles or calendar; see data/maintenance.ts). */
export function cCheckDue(state: WorldState, ac: Aircraft): boolean {
  const iv = CHECK_INTERVALS.C[MODELS[ac.modelId].category];
  const last = ac.lastCAt ?? state.now - (today(state) - ac.lastCDay) * 86_400_000;
  return Math.max(ac.hoursSinceC / iv.fh, (ac.cyclesSinceC ?? 0) / iv.fc, (state.now - last) / 86_400_000 / iv.days) >= 0.9;
}

export function cCheckCost(state: WorldState, ac: Aircraft): Cents {
  const model = MODELS[ac.modelId];
  return cents(newPrice(state, model) * 0.006 * (1 + aircraftAge(state, ac) * 0.03) * state.economy.maintenanceCostIndex);
}

export function cCheckHours(state: WorldState, c: Company, ac: Aircraft): number {
  const mods = getModifiers(state, c);
  const hangar = c.bases[ac.base]?.facilities.maintenance ?? 0;
  const t = TIMING.cCheckHours;
  const base = ac.modelId && MODELS[ac.modelId].category === 'widebody' ? t.widebody : t.narrowbody;
  return Math.max(t.minimum, Math.round(base * (1 - mods.maintenanceDowntime) * (1 - 0.08 * hangar)));
}
