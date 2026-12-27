/**
 * Flight execution: operational outcome (cancellation, breakdown, delay),
 * revenue, per-flight costs, aircraft wear and statistics.
 */
import type { Aircraft, Company, FlightInstance, Route, WorldState, FeedbackCause } from '../types';
import { MODELS } from '../data/aircraft';
import { AIRPORTS } from '../data/airports';
import { cents, type Cents } from '../core/money';
import { chance, randInt, nextRandom } from '../core/rng';
import { dayOf, toDate } from '../core/time';
import { clamp } from '../core/util';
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
): FlightCosts {
  const m = MODELS[modelId];
  const mods = getModifiers(state, c);
  const infl = state.economy.inflationIndex;
  const paxTotal = pax.F + pax.J + pax.Y;
  const lf = seatsTotal > 0 ? paxTotal / seatsTotal : m.freighter ? Math.min(1, cargoKg / m.cargoKg) : 0;
  const fuelKg =
    m.fuelKgPerKm * distanceKm * (1 + 0.005 * ageYears) * (1 - mods.fuelEfficiency) * (0.92 + 0.08 * lf) +
    m.fuelKgPerKm * m.speedKmh * 0.4 * (1 - mods.fuelEfficiency);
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
      state.economy.maintenanceCostIndex * infl * 100,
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
  const month = toDate(state.tick, state.startYear).month;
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

function cancel(state: WorldState, c: Company, f: FlightInstance, reason: 'crew' | 'tech' | 'closed' | 'strike' | 'airportStrike' | 'grounded' | 'maintenance'): void {
  f.status = 'cancelled';
  const paxTotal = f.pax.F + f.pax.J + f.pax.Y;
  const perPax = f.distanceKm > 3500 ? 300 : f.distanceKm > 1500 ? 200 : 125;
  // Regulatory compensation applies to short-notice, airline-caused
  // cancellations. Planned maintenance and recalls are rebooked in advance;
  // weather and airport strikes are extraordinary circumstances.
  const liable = reason === 'crew' || reason === 'tech' || reason === 'strike';
  if (liable && paxTotal > 0) book(c, 'compensation', -cents(paxTotal * perPax * 0.5 * state.economy.inflationIndex * 100));
  c.todayStats.cancelled += 1;
  c.stats.cancelled += 1;
  c.todayStats.satisfactionSum += paxTotal * (liable ? 20 : 45);
  c.todayStats.cancelledPax = (c.todayStats.cancelledPax ?? 0) + paxTotal;
  addFeedback(c, 'cancellation', paxTotal * (72 - (liable ? 20 : 45)));
  c.todayStats.pax += 0;
  f.pax = { F: 0, J: 0, Y: 0 };
  f.revenue = 0;
  f.cargoRevenue = 0;
  f.ancillary = 0;
}

/** Execute every flight departing at the current tick. */
export function executeFlights(state: WorldState): void {
  const day = dayOf(state.tick);
  for (const f of state.flightsToday) {
    if (f.depTick !== state.tick || f.status !== 'scheduled') continue;
    const c = state.companies[f.companyId];
    const ac = state.aircraft[f.aircraftId];
    if (!c || c.status !== 'active' || !ac) {
      f.status = 'cancelled';
      continue;
    }
    executeFlight(state, c, ac, f, day);
  }
  // Landing transitions for the live map.
  for (const f of state.flightsToday) {
    if (f.status === 'airborne' && f.arrTick <= state.tick) f.status = 'landed';
  }
}

function executeFlight(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance, day: number): void {
  const route = state.routes[f.routeId];
  const m = MODELS[ac.modelId];
  const mods = getModifiers(state, c);
  const apFrom = state.airports[f.from];
  const apTo = state.airports[f.to];
  if (!route) return cancel(state, c, f, 'closed');
  if (ac.status === 'maintenance' || ac.status === 'refit') return cancel(state, c, f, 'maintenance');
  if (ac.status === 'grounded' || (state.groundedModels[ac.modelId] ?? 0) > state.tick) return cancel(state, c, f, 'grounded');
  if (ac.status === 'delivering') return cancel(state, c, f, 'maintenance');
  if (apFrom.closedUntil > state.tick || apTo.closedUntil > state.tick || !apFrom.open || !apTo.open) return cancel(state, c, f, 'closed');
  if (chance(state.rng, c.ops.crewCancelRate)) return cancel(state, c, f, 'crew');
  if (c.strikeUntilTick > state.tick && chance(state.rng, 0.6)) return cancel(state, c, f, 'strike');
  if (apFrom.strikeUntil > state.tick && chance(state.rng, 0.35)) return cancel(state, c, f, 'airportStrike');
  if (chance(state.rng, breakdownProbability(state, c, ac))) {
    // Technical failure: aircraft grounded for repairs.
    const hours = randInt(state.rng, 18, 72);
    ac.status = 'grounded';
    ac.statusUntilTick = state.tick + hours;
    book(c, 'maintenance', -cents(m.maintPerHour * 25 * state.economy.inflationIndex * 100));
    c.stats.incidents += 1;
    c.reputation.safety = Math.max(0, c.reputation.safety - 0.6);
    return cancel(state, c, f, 'tech');
  }

  const age = aircraftAge(state, ac);
  const seatsTotal = f.seats.F + f.seats.J + f.seats.Y;
  const costs = flightCosts(state, c, ac.modelId, age, ac.condition, f.from, f.to, f.distanceKm, f.blockMin, f.pax, seatsTotal, f.cargoKg);

  // Delay
  if (chance(state.rng, delayProbability(state, c, f.from))) {
    f.status = 'airborne';
    f.delayMin = 15 + Math.round(nextRandom(state.rng) * nextRandom(state.rng) * 240);
    c.todayStats.delayed += 1;
    c.stats.delayed += 1;
    if (f.delayMin >= 180) {
      const paxTotal = f.pax.F + f.pax.J + f.pax.Y;
      book(c, 'compensation', -cents(paxTotal * (f.distanceKm > 3500 ? 150 : 80) * 0.4 * state.economy.inflationIndex * 100));
    }
  } else {
    f.status = 'airborne';
    c.stats.onTime += 1;
  }
  f.arrTick = f.depTick + Math.max(1, Math.round((f.blockMin + f.delayMin) / 60));

  // Money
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
  book(c, 'distribution', -cents(f.revenue * DISTRIBUTION_RATE * (1 - mods.adminCost)));

  // Wear
  const hours = f.blockMin / 60;
  ac.flightHours += hours;
  ac.cycles += 1;
  ac.hoursSinceA += hours;
  ac.hoursSinceC += hours;
  const wear = 0.012 * hours * (1 + age / 25) * (POLICY_WEAR[c.maintenancePolicy] ?? 1) * (1 - mods.maintenanceCost * 0.5);
  ac.condition = Math.max(0, ac.condition - wear - 0.03);

  // Satisfaction
  const paxTotal = f.pax.F + f.pax.J + f.pax.Y;
  const lounge = c.bases[f.from]?.facilities.lounge ?? 0;
  const premiumShare = paxTotal > 0 ? (f.pax.F + f.pax.J) / paxTotal : 0;
  const sat = clamp(
    72 + (SERVICE_SAT[c.positioning] ?? 0) + CABIN_Q[m.category] * 15 - age * 0.35 + mods.satisfaction + c.ops.serviceBonus + productEffects(c).sat +
      premiumShare * lounge * 2 - (f.delayMin > 0 ? Math.min(25, f.delayMin / 8) : 0) - (ac.condition < 50 ? (50 - ac.condition) * 0.2 : 0),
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
  route.satisfaction = route.satisfaction * 0.97 + sat * 0.03;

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
  const revenue = f.revenue + f.cargoRevenue + f.ancillary;
  c.stats.totalRevenue += revenue;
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
  const p = perfStat(ac, day);
  p.revenue += revenue;
  p.cost += costs.total;
  p.flights += 1;
  p.pax += paxTotal;
  p.hours += hours;
}
