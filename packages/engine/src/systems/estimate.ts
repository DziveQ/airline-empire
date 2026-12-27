/**
 * Route profitability estimator. Uses the same demand and cost formulas as
 * the live simulation, with weekly-average schedules. Shared by the player
 * UI and AI route planning (so AI has no information advantage).
 */
import type { CabinClass, Company, Route, WorldState } from '../types';
import { etopsBlock } from './dispatch';
import { MODELS, presetConfig, totalSeats, type CabinConfig } from '../data/aircraft';
import { AIRPORTS } from '../data/airports';
import { cents, type Cents } from '../core/money';
import { pairBase, dayDemand, shareMarket, companyCtx, distanceBetween, CABIN_Q, forecastNoise, SEGMENTS, type Offering, type CompanyCtx, type SegId } from './demand';
import { blockMinutes, rotationTiming, turnaroundMinutes, timeOfDayWeight } from './schedule';
import { flightCosts, DISTRIBUTION_RATE } from './flights';
import { leaseQuote, aircraftAge } from './fleet';
import { annualSalary } from './workforce';
import { defaultPrices } from './company';

export interface CompetitorOffer {
  companyId: string;
  name: string;
  code: string;
  color: string;
  weeklyFlights: number;
  seatsPerWeek: number;
  prices: { F: Cents; J: Cents; Y: Cents };
  isYou: boolean;
}

/** Weekly-average offerings on a directional market from all airlines' direct routes. */
export function marketOfferings(state: WorldState, from: string, to: string, excludeCompany?: string): { offerings: Offering[]; competitors: CompetitorOffer[] } {
  const offerings: Offering[] = [];
  const competitors: CompetitorOffer[] = [];
  for (const r of Object.values(state.routes)) {
    if (r.companyId === excludeCompany) continue;
    const forward = r.origin === from && r.destination === to;
    const backward = r.origin === to && r.destination === from;
    if (!forward && !backward) continue;
    const c = state.companies[r.companyId];
    if (!c || c.status !== 'active') continue;
    let weekly = 0;
    let seats = 0;
    let freqW = 0;
    let cabin = 0;
    let age = 0;
    let cargoCap = 0;
    let block = 0;
    const classes = { F: false, J: false, Y: false };
    for (const ac of Object.values(state.aircraft)) {
      if (ac.companyId !== c.id) continue;
      for (const rot of ac.rotations) {
        if (rot.routeId !== r.id) continue;
        const t = rotationTiming(state, c, ac, r, rot.startMinute);
        const dep = forward ? t.outDep : t.inDep;
        weekly++;
        seats += totalSeats(ac.config);
        freqW += timeOfDayWeight(dep % 1440);
        const m = MODELS[ac.modelId];
        cabin += CABIN_Q[m.category];
        age += aircraftAge(state, ac);
        cargoCap += m.freighter ? m.cargoKg : m.cargoKg * 0.75;
        block = t.block;
        if (ac.config.F) classes.F = true;
        if (ac.config.J) classes.J = true;
        if (ac.config.Y) classes.Y = true;
      }
    }
    if (weekly === 0) continue;
    offerings.push({
      companyId: c.id,
      kind: 'direct',
      legs: [r.id],
      legDistances: [r.distanceKm],
      price: { F: r.prices.F, J: r.prices.J, Y: r.prices.Y },
      cargoPrice: r.prices.cargo,
      elapsedMin: block,
      freq: freqW / 7,
      classes,
      cargoCapacity: cargoCap / 7,
      cabinQ: cabin / weekly,
      avgAge: age / weekly,
      lounge: c.bases[from]?.facilities.lounge ?? 0,
    });
    competitors.push({ companyId: c.id, name: c.name, code: c.code, color: c.color, weeklyFlights: weekly, seatsPerWeek: seats, prices: { ...r.prices }, isYou: false });
  }
  return { offerings, competitors };
}

export interface RouteEstimate {
  distanceKm: number;
  blockMin: number;
  rotationHours: number;
  feasible: boolean;
  reason?: string;
  marketDailyPax: number;
  segments: Record<SegId, number>;
  expectedDailyPax: number;
  seatsPerDay: number;
  loadFactor: number;
  revenueWeek: Cents;
  flightCostWeek: Cents;
  ownershipWeek: Cents;
  crewWeek: Cents;
  profitWeek: Cents;
  breakEvenLoadFactor: number;
  prices: Route['prices'];
  competitors: CompetitorOffer[];
  accuracy: number;
}

/**
 * Estimate weekly economics of flying `weeklyRoundTrips` with one aircraft
 * type on origin-destination.
 */
export function estimateRoute(
  state: WorldState,
  c: Company,
  origin: string,
  destination: string,
  modelId: string,
  weeklyRoundTrips: number,
  opts: { prices?: Route['prices']; config?: CabinConfig; ownRouteId?: string } = {},
): RouteEstimate {
  const model = MODELS[modelId];
  const d = distanceBetween(origin, destination);
  const block = blockMinutes(d, model, origin, destination);
  const turn = turnaroundMinutes(state, c, model, destination) + turnaroundMinutes(state, c, model, origin);
  const config = opts.config ?? presetConfig(model, 'economy');
  const prices = opts.prices ?? defaultPrices(state, c, origin, destination);
  const seats = totalSeats(config);
  const ctxs = new Map<string, CompanyCtx>();
  for (const co of Object.values(state.companies)) if (co.status === 'active') ctxs.set(co.id, companyCtx(state, co));
  let feasible = true;
  let reason: string | undefined;
  if (model.rangeKm < d) {
    feasible = false;
    reason = `Out of range (${model.rangeKm} km)`;
  } else if (AIRPORTS[origin].runwayM < model.runwayM || AIRPORTS[destination].runwayM < model.runwayM) {
    feasible = false;
    reason = 'Runway too short';
  } else {
    const e = etopsBlock(c, model, origin, destination);
    if (e) {
      feasible = false;
      reason = e;
    }
  }
  const freq = weeklyRoundTrips / 7;
  const cabinQ = CABIN_Q[model.category];
  const classes = { F: config.F > 0, J: config.J > 0, Y: config.Y > 0 };
  let paxDay = 0;
  let revenueDay = 0;
  let cargoKgDay = 0;
  let marketDaily = 0;
  const segTotals: Record<SegId, number> = { premium: 0, businessJ: 0, leisureJ: 0, businessY: 0, leisureY: 0, budget: 0 };
  let competitors: CompetitorOffer[] = [];
  for (const [from, to] of [[origin, destination], [destination, origin]] as const) {
    const pb = pairBase(from, to);
    const seg = dayDemand(state, pb, 'average');
    for (const s of SEGMENTS) {
      segTotals[s.id] += seg[s.id];
      marketDaily += seg[s.id];
    }
    const { offerings, competitors: comp } = marketOfferings(state, from, to, opts.ownRouteId ? c.id : undefined);
    if (from === origin) competitors = comp.map((x) => ({ ...x, isYou: x.companyId === c.id }));
    const mine: Offering = {
      companyId: c.id,
      kind: 'direct',
      legs: ['est'],
      legDistances: [d],
      price: { F: prices.F, J: prices.J, Y: prices.Y },
      cargoPrice: prices.cargo,
      elapsedMin: block,
      freq: freq * 1.05,
      classes,
      cargoCapacity: (model.freighter ? model.cargoKg : model.cargoKg * 0.75) * freq,
      cabinQ,
      avgAge: 0,
      lounge: c.bases[from]?.facilities.lounge ?? 0,
    };
    const all = [...offerings.filter((o) => o.companyId !== c.id || !opts.ownRouteId), mine];
    const dem = shareMarket(state, pb, seg, all, ctxs)[all.length - 1];
    for (const cls of ['F', 'J', 'Y'] as CabinClass[]) {
      const cap = config[cls] * freq;
      const pax = Math.min(dem[cls], cap);
      paxDay += pax;
      revenueDay += pax * prices[cls] * (1 + ctxs.get(c.id)!.yieldBonus);
    }
    const kg = Math.min(dem.cargo, mine.cargoCapacity);
    cargoKgDay += kg;
    revenueDay += kg * prices.cargo;
  }
  const noise = forecastNoise(state, c, `${origin}-${destination}-${modelId}`);
  paxDay *= noise.factor;
  revenueDay *= noise.factor;
  const seatsPerDay = seats * freq * 2;
  // Freighters are judged on cargo load factor.
  const cargoCapDay = (model.freighter ? model.cargoKg : model.cargoKg * 0.75) * freq * 2;
  const lf = model.freighter
    ? cargoCapDay > 0 ? Math.min(1, cargoKgDay / cargoCapDay) : 0
    : seatsPerDay > 0 ? Math.min(1, paxDay / seatsPerDay) : 0;
  const legsWeek = weeklyRoundTrips * 2;
  const paxPerLeg = seats * lf;
  const perLegPax = { F: config.F * lf, J: config.J * lf, Y: config.Y * lf };
  const legCost = flightCosts(state, c, modelId, 0, 95, origin, destination, d, block, perLegPax, seats, (cargoKgDay / Math.max(1, freq * 2)));
  const flightCostWeek = cents(legCost.total * legsWeek + revenueDay * 7 * 1.03 * DISTRIBUTION_RATE);
  const rotationHours = (2 * block + turn) / 60;
  const lease = leaseQuote(state, c, model, 0, 100, 'operating', 72);
  const utilShare = Math.min(1, (rotationHours * weeklyRoundTrips) / 100);
  const ownershipWeek = cents(((lease.monthlyPayment * 12) / 52) * Math.max(utilShare, 0.25));
  const crewSets = (2 * block * weeklyRoundTrips) / 60 / 17;
  const cabinPer = model.freighter ? 0 : Math.max(1, Math.ceil(seats / 50));
  const crewYear = crewSets * (annualSalary(state, c, 'pilots') + annualSalary(state, c, 'firstOfficers') + cabinPer * annualSalary(state, c, 'cabinCrew'));
  const crewWeek = cents(crewYear / 52);
  const revenueWeek = cents(revenueDay * 7 * 1.03);
  const profitWeek = revenueWeek - flightCostWeek - ownershipWeek - crewWeek;
  const revPerLfPoint = lf > 0 ? revenueWeek / lf : revenueWeek;
  const breakEven = revPerLfPoint > 0 ? Math.min(2, (flightCostWeek + ownershipWeek + crewWeek) / revPerLfPoint) : 1;
  void paxPerLeg;
  return {
    distanceKm: d,
    blockMin: block,
    rotationHours,
    feasible,
    reason,
    marketDailyPax: marketDaily,
    segments: segTotals,
    expectedDailyPax: paxDay,
    seatsPerDay,
    loadFactor: lf,
    revenueWeek,
    flightCostWeek,
    ownershipWeek,
    crewWeek,
    profitWeek,
    breakEvenLoadFactor: breakEven,
    prices,
    competitors,
    accuracy: 1 - noise.spread,
  };
}
