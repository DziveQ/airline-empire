/**
 * PassengerEngine: origin-destination demand, passenger segments and the
 * multinomial-logit choice model shared by daily bookings and estimates.
 *
 * Formulas (documented in docs/ARCHITECTURE.md section 5):
 *   D = 260 * sqrt(popA*popB) * sqrt(econA*econB) * distFactor(d) * border
 *   U = -a*price/ref - b*(time/ideal - 1) + 0.35 ln(1+freq) + rep + awareness + quality (+ connection penalty)
 *   share = exp(U) / (exp(U0) + sum exp(U)),  U0 = -a - 1.143
 */
import type { CabinClass, Company, FlightInstance, WorldState, Aircraft } from '../types';
import { AIRPORTS, type AirportStatic } from '../data/airports';
import { COUNTRIES } from '../data/countries';
import { MODELS, type AircraftCategory } from '../data/aircraft';
import { haversineKm, clamp } from '../core/util';
import { toDate, MINUTES_PER_WEEK, HOURS_PER_DAY, dayOf, tickToMs } from '../core/time';
import { cents, type Cents } from '../core/money';
import { getModifiers, hasCapability } from './modifiers';
import { blockMinutes, rotationTiming, timeOfDayWeight } from './schedule';
import { aircraftAge } from './fleet';
import { productEffects, campaignCtx } from './commercial';
import { hashString } from '../core/rng';

export type SegId = 'premium' | 'businessJ' | 'leisureJ' | 'businessY' | 'leisureY' | 'budget';

export interface Segment {
  id: SegId;
  cls: CabinClass;
  /** price sensitivity */
  a: number;
  /** time sensitivity */
  b: number;
  /** quality weight */
  q: number;
  /** reputation weight */
  rep: number;
  label: string;
}

export const SEGMENTS: Segment[] = [
  { id: 'premium', cls: 'F', a: 0.8, b: 1.0, q: 1.4, rep: 1.2, label: 'Premium travelers' },
  { id: 'businessJ', cls: 'J', a: 1.1, b: 1.2, q: 1.1, rep: 1.0, label: 'Business travelers (J)' },
  { id: 'leisureJ', cls: 'J', a: 1.6, b: 0.6, q: 1.0, rep: 0.9, label: 'Premium leisure (J)' },
  { id: 'businessY', cls: 'Y', a: 1.5, b: 1.1, q: 0.9, rep: 0.9, label: 'Business travelers (Y)' },
  { id: 'leisureY', cls: 'Y', a: 2.4, b: 0.6, q: 0.6, rep: 0.8, label: 'Leisure travelers' },
  { id: 'budget', cls: 'Y', a: 3.6, b: 0.4, q: 0.25, rep: 0.5, label: 'Budget travelers' },
];

export interface PairBase {
  from: string;
  to: string;
  distanceKm: number;
  domestic: boolean;
  segs: Record<SegId, number>;
  cargoKg: number;
  /** Reference fares in USD (before inflation). */
  ref: { F: number; J: number; Y: number; cargo: number };
  /**
   * Daily departures by airlines outside the simulation ("incumbents") on
   * this market. They compete for passengers at reference fares, so even a
   * market with one simulated airline is never a pure monopoly.
   */
  bgFreq: number;
}

const pairCache = new Map<string, PairBase>();

/** Share of each market's natural capacity flown by airlines outside the simulation. */
export const INCUMBENT_SHARE = 0.6;

export function distanceBetween(a: string, b: string): number {
  const A = AIRPORTS[a];
  const B = AIRPORTS[b];
  return haversineKm(A.lat, A.lon, B.lat, B.lon);
}

function distFactor(d: number): number {
  if (d < 150) return 0.04;
  if (d < 700) return 0.04 + ((d - 150) / 550) * 0.96;
  if (d <= 2000) return 1;
  return Math.pow(2000 / d, 0.6);
}

/** Reference one-way fares (USD, before inflation): taper per km on long sectors. */
export function referenceFares(d: number): PairBase['ref'] {
  const Y = 30 + 0.16 * Math.pow(d, 0.85);
  const long = Math.min(1, d / 6000);
  return { Y, J: Y * (1.8 + 1.2 * long), F: Y * (4 + 1.5 * long), cargo: 0.3 + 0.0003 * d };
}

/** Static (unconstrained, average-day) demand between two airports, one direction. */
export function pairBase(from: string, to: string): PairBase {
  const key = `${from}>${to}`;
  const hit = pairCache.get(key);
  if (hit) return hit;
  const A = AIRPORTS[from];
  const B = AIRPORTS[to];
  const cA = COUNTRIES[A.country];
  const cB = COUNTRIES[B.country];
  const d = haversineKm(A.lat, A.lon, B.lat, B.lon);
  const border = A.country === B.country ? 1 : cA.region === cB.region ? 0.75 : 0.5;
  const D = 260 * Math.sqrt(A.pop * B.pop) * Math.sqrt(cA.econ * cB.econ) * distFactor(d) * border;
  const long = Math.min(1, d / 6000);
  const business = D * 0.28 * Math.sqrt(A.business * B.business);
  const leisure = D * 0.72 * (0.4 + 0.6 * B.tourism);
  const premium = business * (0.03 + 0.07 * long) * Math.sqrt(Math.min(1.3, cA.econ));
  const businessJ = business * (0.25 + 0.35 * Math.min(1, d / 5000));
  const businessY = Math.max(0, business - premium - businessJ);
  const leisureJ = leisure * 0.03 * Math.min(1.3, cA.econ) * (0.4 + long);
  const budgetShare = clamp(0.55 - 0.3 * cA.econ, 0.15, 0.5);
  const budget = (leisure - leisureJ) * budgetShare;
  const leisureY = leisure - leisureJ - budget;
  const cargoDist = d < 300 ? 0.2 : d < 1000 ? 0.6 : 1;
  const cargoKg = 6000 * Math.sqrt(A.pop * B.pop) * Math.sqrt(cA.econ * cB.econ) * cargoDist * (border > 0.5 ? 0.9 : 1.1) * Math.sqrt(A.business * B.business);
  const pb: PairBase = {
    from,
    to,
    distanceKm: d,
    domestic: A.country === B.country,
    segs: { premium, businessJ, leisureJ, businessY, leisureY, budget },
    cargoKg,
    ref: referenceFares(d),
    bgFreq: (INCUMBENT_SHARE * (premium + businessJ + businessY + leisureJ + leisureY + budget)) / 160,
  };
  pairCache.set(key, pb);
  return pb;
}

const BUS_WEEKDAY = [1.15, 1.1, 1.1, 1.15, 1.1, 0.55, 0.85];
const LEI_WEEKDAY = [0.9, 0.85, 0.85, 0.95, 1.2, 1.05, 1.2];

/** Demand multipliers for a given day (season, weekday, economy, events). */
export function dayDemand(state: WorldState, pb: PairBase, tick: number | 'average'): Record<SegId, number> {
  const A = AIRPORTS[pb.from];
  const B = AIRPORTS[pb.to];
  const apA = state.airports[pb.from];
  const apB = state.airports[pb.to];
  if (!apA.open || !apB.open) return { premium: 0, businessJ: 0, leisureJ: 0, businessY: 0, leisureY: 0, budget: 0 };
  const eco = state.economy;
  const regional = eco.regionDemand[A.region] * Math.pow(eco.fx[A.region], 0.3) * (0.5 + 0.5 * eco.regionDemand[B.region]);
  const macro = eco.cycleIndex * regional;
  let bus = macro;
  let lei = macro * apB.tourismBoost;
  if (tick !== 'average') {
    const date = toDate(tick, state.epochDay);
    const peak = B.hemisphere === 1 ? 6 : 0;
    const amp = clamp(0.12 + 0.12 * (B.tourism - 1), 0.05, 0.3);
    lei *= (1 + amp * Math.cos((2 * Math.PI * (date.month - peak)) / 12)) * LEI_WEEKDAY[date.weekday];
    bus *= (date.month === 7 || date.month === 11 ? 0.85 : 1) * BUS_WEEKDAY[date.weekday];
  }
  const s = pb.segs;
  return {
    premium: s.premium * bus,
    businessJ: s.businessJ * bus,
    businessY: s.businessY * bus,
    leisureJ: s.leisureJ * lei,
    leisureY: s.leisureY * lei,
    budget: s.budget * lei,
  };
}

// ------------------------------------------------------------------ Choice model

export interface CompanyCtx {
  company: Company;
  repU: number; // (rep-50)/50
  awarenessU: number;
  baseQuality: number;
  premiumBonus: number;
  demandBonus: number;
  connBonus: number;
  loyaltyU: number;
  yieldBonus: number;
  budgetAffinity: number;
  serviceQ: number;
  ancillaryMult: number;
  routeBonus: Record<string, number>;
  hasRouteBonus: boolean;
  businessBonus: number;
  leisureBonus: number;
}

const SERVICE_Q: Record<string, number> = { ultra_low_cost: -0.45, low_cost: -0.2, standard: 0, premium: 0.25, luxury: 0.45 };
const BUDGET_AFFINITY: Record<string, number> = { ultra_low_cost: 0.35, low_cost: 0.18, standard: 0, premium: -0.1, luxury: -0.2 };
export const CABIN_Q: Record<AircraftCategory, number> = { turboprop: -0.3, regional: -0.1, narrowbody: 0, widebody: 0.15, jumbo: 0.25, freighter: 0 };

export function companyCtx(state: WorldState, c: Company): CompanyCtx {
  const mods = getModifiers(state, c);
  const pe = productEffects(c);
  const cc = campaignCtx(state, c);
  return {
    company: c,
    repU: (c.reputation.overall - 50) / 50,
    awarenessU: (c.awareness - 50) / 50,
    baseQuality: (c.satisfaction - 70) / 40 + (c.reputation.punctuality - 70) / 50,
    premiumBonus: mods.premiumDemand + pe.premiumUtility,
    demandBonus: mods.demandUtility + pe.utility + cc.globalBonus,
    connBonus: mods.connectionUtility,
    loyaltyU: hasCapability(c, 'loyaltyProgram') ? 0.6 * (c.loyalty / 100) : 0.15 * (c.loyalty / 100),
    yieldBonus: mods.yieldBonus,
    budgetAffinity: BUDGET_AFFINITY[c.positioning] ?? 0,
    serviceQ: SERVICE_Q[c.positioning] ?? 0,
    ancillaryMult: pe.ancillaryMult,
    routeBonus: cc.routeBonus,
    hasRouteBonus: cc.hasRouteBonus,
    businessBonus: cc.businessBonus,
    leisureBonus: cc.leisureBonus,
  };
}

export interface Offering {
  companyId: string;
  kind: 'direct' | 'connect';
  /** Leg keys `${routeId}:${dir}` where dir is o (origin->destination) or i. */
  legs: string[];
  legDistances: number[];
  price: { F: Cents; J: Cents; Y: Cents };
  cargoPrice: Cents;
  elapsedMin: number;
  /** Departures per day, weighted by time-of-day attractiveness. */
  freq: number;
  classes: { F: boolean; J: boolean; Y: boolean };
  cargoCapacity: number;
  cabinQ: number;
  avgAge: number;
  lounge: number;
}

export interface OfferingDemand {
  F: number;
  J: number;
  Y: number;
  cargo: number;
}

function utility(seg: Segment, o: Offering, ctx: CompanyCtx, ref: number, ideal: number, cls: CabinClass, distanceKm: number): number {
  const price = o.price[cls] / 100;
  const longF = Math.min(1.5, 0.5 + distanceKm / 4000);
  const premiumCls = cls !== 'Y';
  const quality =
    o.cabinQ * longF - 0.012 * o.avgAge + ctx.serviceQ * (premiumCls ? 1.3 : 1) + ctx.baseQuality + (premiumCls ? 0.07 * o.lounge : 0);
  let u =
    -seg.a * (price / ref) -
    seg.b * Math.max(0, o.elapsedMin / ideal - 1) +
    0.35 * Math.log(1 + o.freq) +
    0.9 * seg.rep * ctx.repU +
    0.6 * ctx.awarenessU +
    seg.q * quality +
    ctx.demandBonus;
  if (premiumCls) u += ctx.premiumBonus;
  if (seg.id === 'businessJ' || seg.id === 'businessY' || seg.id === 'premium') u += ctx.loyaltyU;
  else u += ctx.loyaltyU * 0.4;
  if (seg.id === 'budget' || seg.id === 'leisureY') u += ctx.budgetAffinity * (seg.id === 'budget' ? 1 : 0.4);
  if (o.kind === 'connect') u += -0.9 + ctx.connBonus;
  if (seg.id === 'businessJ' || seg.id === 'businessY') u += ctx.businessBonus;
  else if (seg.id === 'leisureY' || seg.id === 'budget' || seg.id === 'leisureJ') u += ctx.leisureBonus;
  if (ctx.hasRouteBonus) {
    let b = 0;
    for (const leg of o.legs) {
      const v = ctx.routeBonus[leg.slice(0, leg.lastIndexOf(':'))];
      if (v !== undefined && v > b) b = v;
    }
    u += b;
  }
  return u;
}

/**
 * Split a market's demand across offerings. Returns unconstrained demand per
 * offering and class. Demand for classes nobody offers spills down a class.
 */
export function shareMarket(
  state: WorldState,
  pb: PairBase,
  segDemand: Record<SegId, number>,
  offerings: Offering[],
  ctxs: Map<string, CompanyCtx>,
): OfferingDemand[] {
  const out: OfferingDemand[] = offerings.map(() => ({ F: 0, J: 0, Y: 0, cargo: 0 }));
  if (offerings.length === 0) return out;
  const infl = state.economy.inflationIndex;
  const ideal = blockIdeal(pb.distanceKm);
  const anyF = offerings.some((o) => o.classes.F);
  const anyJ = offerings.some((o) => o.classes.J);
  for (const seg of SEGMENTS) {
    let demand = segDemand[seg.id];
    if (demand <= 0) continue;
    let cls: CabinClass = seg.cls;
    if (cls === 'F' && !anyF) {
      cls = anyJ ? 'J' : 'Y';
      demand *= 0.8;
    }
    if (cls === 'J' && !anyJ) {
      cls = 'Y';
      demand *= 0.65;
    }
    const ref = pb.ref[cls] * infl;
    const u0 = -seg.a - 1.143;
    let denom = Math.exp(u0) + Math.exp(incumbentUtility(seg, pb, cls));
    const ex: number[] = offerings.map((o) => {
      if (!o.classes[cls] || o.price[cls] <= 0) return 0;
      const ctx = ctxs.get(o.companyId)!;
      const e = Math.exp(utility(seg, o, ctx, ref, ideal, cls, pb.distanceKm));
      denom += e;
      return e;
    });
    for (let i = 0; i < offerings.length; i++) {
      if (ex[i] > 0) out[i][cls] += (demand * ex[i]) / denom;
    }
  }
  // Cargo: logit on price, frequency and reputation.
  const refC = pb.ref.cargo * infl;
  const cargoD = pb.cargoKg * state.economy.cycleIndex;
  let denom = Math.exp(-2 - 1.143) + Math.exp(-2 + 0.3 * Math.log(1 + pb.bgFreq) - 0.3);
  const ex = offerings.map((o) => {
    if (o.cargoCapacity <= 0 || o.cargoPrice <= 0) return 0;
    const ctx = ctxs.get(o.companyId)!;
    const u = -2 * (o.cargoPrice / 100 / refC) + 0.3 * Math.log(1 + o.freq) + 0.5 * ctx.repU + (o.kind === 'connect' ? -0.5 : 0);
    const e = Math.exp(u);
    denom += e;
    return e;
  });
  for (let i = 0; i < offerings.length; i++) if (ex[i] > 0) out[i].cargo = (cargoD * ex[i]) / denom;
  return out;
}

/** Utility of the incumbent airlines' combined offer: reference fares, average product. */
function incumbentUtility(seg: Segment, pb: PairBase, cls: CabinClass): number {
  const d = pb.distanceKm;
  // Incumbents on long thin markets mostly sell connections.
  const connect = d > 4000 ? 0.5 : 0;
  const noFirst = cls === 'F' && d < 3000 ? 1.5 : 0;
  return -seg.a + 0.35 * Math.log(1 + pb.bgFreq) - connect - noFirst - 0.1;
}

function blockIdeal(d: number): number {
  return 30 + (d / 850) * 60;
}

// ------------------------------------------------------------------ Daily bookings

interface LegInfo {
  key: string;
  companyId: string;
  routeId: string;
  from: string;
  to: string;
  distanceKm: number;
  flights: FlightInstance[];
}

/** Minimum connection time at a hub in minutes. */
export function minConnectionTime(state: WorldState, c: Company, hub: string, international: boolean): number {
  const mods = getModifiers(state, c);
  const bag = c.bases[hub]?.facilities.baggage ?? 0;
  return Math.round((45 + (international ? 20 : 0)) * (1 - mods.connectionTime) * (1 - 0.04 * bag));
}

const ANCILLARY_PER_PAX: Record<string, number> = { ultra_low_cost: 19, low_cost: 12, standard: 6, premium: 3, luxury: 1 };

/** Build today's flight instances from all aircraft rotations. */
export function buildFlightsToday(state: WorldState): FlightInstance[] {
  const day = dayOf(state.tick);
  const dow = day % 7;
  const dayStart = day * HOURS_PER_DAY;
  const flights: FlightInstance[] = [];
  for (const ac of Object.values(state.aircraft)) {
    const c = state.companies[ac.companyId];
    if (!c || c.status !== 'active') continue;
    if (ac.status === 'delivering') continue;
    for (const rot of ac.rotations) {
      const route = state.routes[rot.routeId];
      if (!route) continue;
      const t = rotationTiming(state, c, ac, route, rot.startMinute);
      const legs: [string, string, number, 'o' | 'i'][] = [
        [route.origin, route.destination, t.outDep, 'o'],
        [route.destination, route.origin, t.inDep, 'i'],
      ];
      for (const [from, to, depMin, dir] of legs) {
        const m = ((depMin % MINUTES_PER_WEEK) + MINUTES_PER_WEEK) % MINUTES_PER_WEEK;
        if (Math.floor(m / 1440) !== dow) continue;
        const minuteInDay = m - dow * 1440;
        const depTick = dayStart + Math.floor(minuteInDay / 60);
        const std = tickToMs(dayStart, state.epochDay) + minuteInDay * 60_000;
        flights.push({
          id: `${ac.id}.${rot.id}.${dir}.${day}`,
          companyId: c.id,
          aircraftId: ac.id,
          routeId: route.id,
          rotationId: rot.id,
          from,
          to,
          depTick,
          arrTick: depTick + Math.max(1, Math.round(t.block / 60)),
          blockMin: t.block,
          distanceKm: route.distanceKm,
          seats: { ...ac.config },
          pax: { F: 0, J: 0, Y: 0 },
          paxConnecting: 0,
          revenue: 0,
          cargoKg: 0,
          cargoRevenue: 0,
          ancillary: 0,
          status: 'scheduled',
          delayMin: 0,
          std,
          sta: std + t.block * 60_000,
          phase: 'scheduled',
          times: {},
          // dir encoded in id
        });
      }
    }
  }
  flights.sort((a, b) => a.std - b.std || (a.id < b.id ? -1 : 1));
  return flights;
}

function cargoCapacityOf(ac: Aircraft): number {
  const m = MODELS[ac.modelId];
  return m.freighter ? m.cargoKg : m.cargoKg * 0.75;
}

function minuteOfDay(tick: number): number {
  return (tick % HOURS_PER_DAY) * 60;
}

/**
 * Generate today's flights and fill them with passengers and cargo using the
 * market model. Called once per game day at 00:00.
 */
export function generateBookings(state: WorldState): FlightInstance[] {
  const flights = buildFlightsToday(state);
  for (const r of Object.values(state.routes)) r.demandToday = 0;
  const legs = new Map<string, LegInfo>();
  for (const f of flights) {
    const dir = f.id.split('.')[2];
    const key = `${f.routeId}:${dir}`;
    let leg = legs.get(key);
    if (!leg) {
      leg = { key, companyId: f.companyId, routeId: f.routeId, from: f.from, to: f.to, distanceKm: f.distanceKm, flights: [] };
      legs.set(key, leg);
    }
    leg.flights.push(f);
  }

  const ctxs = new Map<string, CompanyCtx>();
  for (const c of Object.values(state.companies)) if (c.status === 'active') ctxs.set(c.id, companyCtx(state, c));

  // ---- Offerings per market
  const markets = new Map<string, Offering[]>();
  const addOffering = (from: string, to: string, o: Offering) => {
    const k = `${from}>${to}`;
    let arr = markets.get(k);
    if (!arr) markets.set(k, (arr = []));
    arr.push(o);
  };

  const legOffering = (leg: LegInfo): Offering => {
    const route = state.routes[leg.routeId];
    const c = state.companies[leg.companyId];
    let freq = 0;
    let cargoCap = 0;
    let ageSum = 0;
    let cabinSum = 0;
    const classes = { F: false, J: false, Y: false };
    for (const f of leg.flights) {
      const ac = state.aircraft[f.aircraftId];
      freq += timeOfDayWeight(minuteOfDay(f.depTick));
      cargoCap += cargoCapacityOf(ac);
      ageSum += aircraftAge(state, ac);
      cabinSum += CABIN_Q[MODELS[ac.modelId].category];
      if (f.seats.F > 0) classes.F = true;
      if (f.seats.J > 0) classes.J = true;
      if (f.seats.Y > 0) classes.Y = true;
    }
    const n = leg.flights.length;
    return {
      companyId: leg.companyId,
      kind: 'direct',
      legs: [leg.key],
      legDistances: [leg.distanceKm],
      price: { F: route.prices.F, J: route.prices.J, Y: route.prices.Y },
      cargoPrice: route.prices.cargo,
      elapsedMin: leg.flights[0].blockMin,
      freq,
      classes,
      cargoCapacity: cargoCap,
      cabinQ: cabinSum / n,
      avgAge: ageSum / n,
      lounge: c.bases[leg.from]?.facilities.lounge ?? 0,
    };
  };

  const direct = new Map<string, Offering>();
  for (const leg of legs.values()) {
    const o = legOffering(leg);
    direct.set(leg.key, o);
    addOffering(leg.from, leg.to, o);
  }

  // ---- Connections through hubs
  for (const c of Object.values(state.companies)) {
    if (c.status !== 'active') continue;
    for (const base of Object.values(c.bases)) {
      if (!base.isHub) continue;
      const hub = base.airport;
      const inbound = [...legs.values()].filter((l) => l.companyId === c.id && l.to === hub);
      const outbound = [...legs.values()].filter((l) => l.companyId === c.id && l.from === hub);
      if (inbound.length === 0 || outbound.length === 0) continue;
      for (const li of inbound) {
        for (const lo of outbound) {
          if (li.from === lo.to) continue;
          const dXY = distanceBetween(li.from, lo.to);
          if (dXY < 250) continue;
          if (li.distanceKm + lo.distanceKm > dXY * 1.45 + 250) continue;
          const intl = AIRPORTS[li.from].country !== AIRPORTS[lo.to].country;
          const mct = minConnectionTime(state, c, hub, intl);
          // Average best wait over inbound flights.
          let waitSum = 0;
          let feasible = 0;
          for (const fi of li.flights) {
            const arrMin = fi.depTick * 60 + fi.blockMin;
            let best = Infinity;
            for (const fo of lo.flights) {
              const w = fo.depTick * 60 - arrMin;
              if (w >= mct && w < best) best = w;
            }
            if (best <= 600) {
              waitSum += best;
              feasible++;
            }
          }
          if (feasible === 0) continue;
          const avgWait = waitSum / feasible;
          const oi = direct.get(li.key)!;
          const oo = direct.get(lo.key)!;
          const classes = { F: oi.classes.F && oo.classes.F, J: oi.classes.J && oo.classes.J, Y: oi.classes.Y && oo.classes.Y };
          addOffering(li.from, lo.to, {
            companyId: c.id,
            kind: 'connect',
            legs: [li.key, lo.key],
            legDistances: [li.distanceKm, lo.distanceKm],
            price: {
              F: cents((oi.price.F + oo.price.F) * 0.8),
              J: cents((oi.price.J + oo.price.J) * 0.8),
              Y: cents((oi.price.Y + oo.price.Y) * 0.8),
            },
            cargoPrice: cents((oi.cargoPrice + oo.cargoPrice) * 0.75),
            elapsedMin: oi.elapsedMin + avgWait + oo.elapsedMin,
            freq: Math.min(feasible, oo.freq),
            classes,
            cargoCapacity: Math.min(oi.cargoCapacity, oo.cargoCapacity) * 0.5,
            cabinQ: (oi.cabinQ + oo.cabinQ) / 2,
            avgAge: (oi.avgAge + oo.avgAge) / 2,
            lounge: oi.lounge,
          });
        }
      }
    }
  }

  // ---- Demand per offering
  interface LegLoad {
    cap: { F: number; J: number; Y: number; cargo: number };
    local: { F: number; J: number; Y: number; cargo: number };
    rev: number;
    cargoRev: number;
    conn: number;
    demand: number;
  }
  const loads = new Map<string, LegLoad>();
  for (const leg of legs.values()) {
    const cap = { F: 0, J: 0, Y: 0, cargo: 0 };
    for (const f of leg.flights) {
      cap.F += f.seats.F;
      cap.J += f.seats.J;
      cap.Y += f.seats.Y;
      cap.cargo += cargoCapacityOf(state.aircraft[f.aircraftId]);
    }
    loads.set(leg.key, { cap, local: { F: 0, J: 0, Y: 0, cargo: 0 }, rev: 0, cargoRev: 0, conn: 0, demand: 0 });
  }

  interface Flow {
    o: Offering;
    cls: CabinClass;
    pax: number;
  }
  const flows: Flow[] = [];
  const cargoFlows: { o: Offering; kg: number }[] = [];

  for (const [mk, offers] of markets) {
    const [from, to] = mk.split('>');
    const pb = pairBase(from, to);
    const segD = dayDemand(state, pb, state.tick);
    const dem = shareMarket(state, pb, segD, offers, ctxs);
    offers.forEach((o, i) => {
      const d = dem[i];
      if (o.kind === 'direct') {
        const L = loads.get(o.legs[0])!;
        for (const cls of ['F', 'J', 'Y'] as CabinClass[]) {
          const want = d[cls];
          const take = Math.min(want, L.cap[cls] - L.local[cls]);
          L.local[cls] += Math.max(0, take);
          L.rev += Math.max(0, take) * o.price[cls] * (1 + ctxs.get(o.companyId)!.yieldBonus);
          L.demand += want;
        }
        const kg = Math.min(d.cargo, L.cap.cargo - L.local.cargo);
        L.local.cargo += Math.max(0, kg);
        L.cargoRev += Math.max(0, kg) * o.cargoPrice;
      } else {
        for (const cls of ['F', 'J', 'Y'] as CabinClass[]) if (d[cls] > 0) flows.push({ o, cls, pax: d[cls] });
        if (d.cargo > 0) cargoFlows.push({ o, kg: d.cargo });
        for (const lk of o.legs) loads.get(lk)!.demand += (d.F + d.J + d.Y) / 2;
      }
    });
  }

  // Cargo contracts get priority on their market.
  for (const ct of state.cargoContracts) {
    if (!ct.companyId) continue;
    const leg = [...legs.values()].find((l) => l.companyId === ct.companyId && l.from === ct.origin && l.to === ct.destination);
    if (!leg) continue;
    const L = loads.get(leg.key)!;
    const want = ct.kgPerWeek / 7;
    // Contract volume displaces spot cargo if needed.
    const free = L.cap.cargo - L.local.cargo;
    const take = Math.max(0, Math.min(want, L.cap.cargo));
    if (take > free) {
      const displaced = take - free;
      const route = state.routes[leg.routeId];
      L.local.cargo -= displaced;
      L.cargoRev -= displaced * route.prices.cargo;
    }
    L.local.cargo += take;
    L.cargoRev += take * ct.ratePerKg;
    ct.deliveredThisWeek = (ct.deliveredThisWeek ?? 0) + take;
  }

  // Connecting flows fill remaining capacity, best fares first.
  flows.sort((a, b) => b.o.price[b.cls] - a.o.price[a.cls]);
  for (const fl of flows) {
    const L1 = loads.get(fl.o.legs[0])!;
    const L2 = loads.get(fl.o.legs[1])!;
    const room = Math.min(L1.cap[fl.cls] - L1.local[fl.cls], L2.cap[fl.cls] - L2.local[fl.cls]);
    const take = Math.max(0, Math.min(fl.pax, room));
    if (take <= 0) continue;
    const fare = fl.o.price[fl.cls] * (1 + ctxs.get(fl.o.companyId)!.yieldBonus);
    const total = fl.o.legDistances[0] + fl.o.legDistances[1];
    [L1, L2].forEach((L, idx) => {
      L.local[fl.cls] += take;
      L.conn += take;
      L.rev += take * fare * (fl.o.legDistances[idx] / total);
    });
  }
  for (const cf of cargoFlows) {
    const L1 = loads.get(cf.o.legs[0])!;
    const L2 = loads.get(cf.o.legs[1])!;
    const room = Math.min(L1.cap.cargo - L1.local.cargo, L2.cap.cargo - L2.local.cargo);
    const take = Math.max(0, Math.min(cf.kg, room));
    if (take <= 0) continue;
    const total = cf.o.legDistances[0] + cf.o.legDistances[1];
    [L1, L2].forEach((L, idx) => {
      L.local.cargo += take;
      L.cargoRev += take * cf.o.cargoPrice * (cf.o.legDistances[idx] / total);
    });
  }

  // ---- Distribute each leg's load over its flights
  for (const leg of legs.values()) {
    const L = loads.get(leg.key)!;
    const c = state.companies[leg.companyId];
    const mods = getModifiers(state, c);
    const weights = leg.flights.map((f) => timeOfDayWeight(minuteOfDay(f.depTick)));
    const wsum = (cls: CabinClass) => leg.flights.reduce((s, f, i) => s + f.seats[cls] * weights[i], 0);
    const totals = { F: wsum('F'), J: wsum('J'), Y: wsum('Y') };
    const totalPax = L.local.F + L.local.J + L.local.Y;
    const capTotal = leg.flights.reduce((s, f) => s + cargoCapacityOf(state.aircraft[f.aircraftId]), 0);
    leg.flights.forEach((f, i) => {
      for (const cls of ['F', 'J', 'Y'] as CabinClass[]) {
        const share = totals[cls] > 0 ? (f.seats[cls] * weights[i]) / totals[cls] : 0;
        f.pax[cls] = Math.min(f.seats[cls], Math.round(L.local[cls] * share));
      }
      const paxF = f.pax.F + f.pax.J + f.pax.Y;
      const frac = totalPax > 0 ? paxF / totalPax : 0;
      f.revenue = cents(L.rev * frac);
      f.paxConnecting = Math.round(L.conn * frac);
      const cargoShare = capTotal > 0 ? cargoCapacityOf(state.aircraft[f.aircraftId]) / capTotal : 0;
      f.cargoKg = Math.round(L.local.cargo * cargoShare);
      f.cargoRevenue = cents(L.cargoRev * cargoShare * (1 + mods.cargoRevenue));
      const longF = 0.6 + 0.4 * Math.min(1, f.distanceKm / 2000);
      f.ancillary = cents(f.pax.Y * (ANCILLARY_PER_PAX[c.positioning] ?? 5) * 100 * longF * (1 + mods.ancillary) * ctxAncillary(c) * state.economy.inflationIndex);
    });
    // Remember unconstrained demand for route analytics.
    state.routes[leg.routeId].demandToday += L.demand;
  }
  return flights;
}

/** Deterministic estimate noise for a company: smaller with forecasting bonuses. */
export function forecastNoise(state: WorldState, c: Company, key: string): { factor: number; spread: number } {
  const acc = getModifiers(state, c).forecastAccuracy;
  const spread = 0.3 * (1 - Math.min(0.9, acc));
  const week = Math.floor(dayOf(state.tick) / 7);
  const h = hashString(`${c.id}|${key}|${week}`) / 4294967296;
  return { factor: 1 + (h - 0.5) * 2 * spread, spread };
}

export function airportOf(code: string): AirportStatic {
  return AIRPORTS[code];
}
export { blockMinutes };

function ctxAncillary(c: Company): number {
  return productEffects(c).ancillaryMult;
}
