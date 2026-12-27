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
import { TIMING } from '../data/timing';
import type { Aircraft, Company, FlightInstance, Route, WorldState, FeedbackCause, QueuedEvent, FlightEventPhase, TurnTask } from '../types';
import { schedule } from '../core/queue';
import { msToTick } from '../core/time';
import { BOARDING_MIN, FLIGHT_TIMING, DISPATCH } from '../data/performance';
import { planFlight, estimateBurnKg, paxMassKg } from './dispatch';
import { weatherAt } from './weather';
import { turnaroundMinutes, blockMinutes } from './schedule';

import { pushNews } from './ledger';
import { addPartWear, aircraftPerformance, brakeCoolingMin } from './mods';
import { MODELS } from '../data/aircraft';
import { AIRPORTS } from '../data/airports';
import { cents, type Cents } from '../core/money';
import { chance, randInt, nextRandom } from '../core/rng';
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

export type CancelReason = 'crew' | 'tech' | 'closed' | 'strike' | 'airportStrike' | 'grounded' | 'maintenance' | 'dispatch' | 'position' | 'delay' | 'hangar';

const CANCEL_TEXT: Record<CancelReason, string> = {
  crew: 'No crew available',
  tech: 'Technical fault found before departure',
  closed: 'Airport or route closed',
  strike: 'Staff strike',
  airportStrike: 'Airport ground staff strike',
  grounded: 'Aircraft grounded',
  maintenance: 'Aircraft in maintenance',
  dispatch: 'Not released by dispatch',
  position: 'Aircraft not at the departure airport',
  delay: `Delay over ${FLIGHT_TIMING.maxDelayMin / 60} h`,
  hangar: 'Aircraft taken into the hangar at short notice',
};

/** EU261-style compensation per passenger by distance (USD), before the 50% claim rate. */
function compensationPerPax(distanceKm: number): number {
  return distanceKm > 3500 ? 300 : distanceKm > 1500 ? 200 : 125;
}

function cancel(state: WorldState, c: Company, f: FlightInstance, reason: CancelReason, blocks?: string[]): void {
  f.status = 'cancelled';
  f.phase = 'cancelled';
  f.next = undefined;
  f.waitingAircraft = false;
  f.times.cancelled = state.now;
  f.cancelReason = CANCEL_TEXT[reason];
  if (blocks?.length) f.blocks = blocks;
  const paxTotal = f.pax.F + f.pax.J + f.pax.Y;
  // Regulatory compensation applies to short-notice, airline-caused
  // cancellations. Planned maintenance and recalls are rebooked in advance;
  // weather and airport strikes are extraordinary circumstances.
  const liable = reason === 'crew' || reason === 'tech' || reason === 'strike' || reason === 'dispatch' || reason === 'position' || reason === 'delay' || reason === 'hangar';
  if (liable && paxTotal > 0) book(c, 'compensation', -cents(paxTotal * compensationPerPax(f.distanceKm) * 0.5 * state.economy.inflationIndex * 100));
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
    if (f.phase === 'released') {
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
  f.next = undefined;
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
    case 'landed':
      f.phase = 'landed';
      f.times.landed = now;
      queueFlight(state, f, 'onblock', now + (f.ops?.taxiInMin ?? 6) * MIN);
      break;
    case 'onblock': {
      f.phase = 'onblock';
      f.times.onblock = now;
      f.status = 'landed';
      f.arrTick = msToTick(now, state.epochDay);
      ac.inFlight = null;
      ac.loc = f.to;
      ac.lastOnBlockAt = now;
      ac.brakeCoolMin = brakeCoolingMin(ac, f.ops?.lwRatio ?? 0.85, AIRPORTS[f.to].runwayM, weatherAt(state, f.to, now).tempC);
      completeFlight(state, c, ac, f);
      f.phase = 'turnaround';
      f.times.turnaround = now;
      queueFlight(state, f, 'done', now + turnaroundMinutes(state, c, MODELS[ac.modelId], f.to) * MIN);
      wakeWaiting(state, ac);
      break;
    }
    case 'done':
      f.phase = 'completed';
      f.times.completed = now;
      break;
  }
}

// ------------------------------------------------------------------ Release

function releaseFlight(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance): void {
  const route = state.routes[f.routeId];
  const apFrom = state.airports[f.from];
  const apTo = state.airports[f.to];
  const m = MODELS[ac.modelId];
  if (!route) return cancel(state, c, f, 'closed');
  if (ac.status === 'maintenance' || ac.status === 'refit' || ac.status === 'delivering') return cancel(state, c, f, 'maintenance');
  if (ac.status === 'grounded' || (state.groundedModels[ac.modelId] ?? 0) > state.tick) return cancel(state, c, f, 'grounded');
  if (apFrom.closedUntil > state.tick || apTo.closedUntil > state.tick || !apFrom.open || !apTo.open) return cancel(state, c, f, 'closed');
  if (chance(state.rng, c.ops.crewCancelRate)) return cancel(state, c, f, 'crew');
  if (c.strikeUntilTick > state.tick && chance(state.rng, 0.6)) return cancel(state, c, f, 'strike');
  if (apFrom.strikeUntil > state.tick && chance(state.rng, 0.35)) return cancel(state, c, f, 'airportStrike');
  if (chance(state.rng, breakdownProbability(state, c, ac))) {
    // Technical failure found on the pre-flight check: aircraft on ground (AOG) for repairs.
    const hours = randInt(state.rng, TIMING.breakdownHours[0], TIMING.breakdownHours[1]);
    ac.status = 'grounded';
    ac.statusUntilTick = state.tick + hours;
    book(c, 'maintenance', -cents(m.maintPerHour * 25 * state.economy.inflationIndex * 100));
    c.stats.incidents += 1;
    c.reputation.safety = Math.max(0, c.reputation.safety - 0.6);
    return cancel(state, c, f, 'tech');
  }

  const rel = planFlight(state, c, ac, f, f.dispatch);
  if (!c.isAI) f.release = rel;
  if (!rel.legal) return cancel(state, c, f, 'dispatch', rel.blocks);
  f.ops = { airMin: rel.airMin, taxiOutMin: rel.taxiOutMin, taxiInMin: rel.taxiInMin, burnKg: rel.fuel.burn };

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
      book(c, 'compensation', -cents(offPax * compensationPerPax(f.distanceKm) * 0.5 * state.economy.inflationIndex * 100));
      c.todayStats.satisfactionSum += offPax * 20;
      c.todayStats.cancelledPax = (c.todayStats.cancelledPax ?? 0) + offPax;
      addFeedback(c, 'cancellation', offPax * 52);
    }
    if (off.cargoKg > 0 && f.cargoKg > 0) {
      f.cargoRevenue = Math.round((f.cargoRevenue * (f.cargoKg - off.cargoKg)) / f.cargoKg);
      f.cargoKg -= off.cargoKg;
    }
    f.offload = { pax: offPax, cargoKg: off.cargoKg };
  }
  f.phase = 'released';
  f.times.released = state.now;
  f.blocks = undefined;
  assignAircraft(state, c, ac, f, false);
}

/**
 * Decide what happens to a released flight with respect to its aircraft:
 * start the turnaround, keep waiting for it, or cancel when it can never
 * reach the departure airport. Returns true when the flight is settled
 * (turnaround planned or cancelled).
 */
function assignAircraft(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance, fromWake: boolean): boolean {
  const earlierBusy = flightsOfAircraft(state, ac.id).some((g) => g !== f && g.std < f.std && (PRE_DEPARTURE.has(g.phase) || MOVING.has(g.phase)));
  if (earlierBusy || ac.inFlight) {
    f.waitingAircraft = true;
    return false;
  }
  f.waitingAircraft = false;
  if ((ac.loc ?? ac.base) !== f.from && !ferryAircraft(state, c, ac, f.from)) {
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
 * example after a cancelled return leg). Returns false when out of range.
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
  addPartWear(ac, block / 60);
  ac.brakeCoolMin = brakeCoolingMin(ac, 0.75, AIRPORTS[to].runwayM, weatherAt(state, to, state.now).tempC);
  ac.loc = to;
  ac.lastOnBlockAt = state.now + block * MIN;
  if (!c.isAI) pushNews(state, { category: 'company', headline: `Ferry flight ${ac.registration} ${from}-${to}`, body: `Operations positioned the aircraft empty for its next departure (${Math.round(block)} min, about ${Math.round((fuel + fees) / 100).toLocaleString('en-US')} USD).`, companyId: c.id, private: true });
  return true;
}

/** Re-check flights waiting for an aircraft after it landed or a flight was cancelled. */
function wakeWaiting(state: WorldState, ac: Aircraft): void {
  const c = state.companies[ac.companyId];
  if (!c) return;
  for (const g of flightsOfAircraft(state, ac.id)) {
    if (!g.waitingAircraft || g.phase !== 'released') continue;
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
  add('doors', 'Doors closed, paperwork', doorsShare, tasks.some((t) => t.key === 'brakes') ? [...lastKeys, 'brakes'] : lastKeys);
  if (deiceMin > 0) {
    const start = end('doors');
    tasks.push({ key: 'deice', label: 'De-icing', start, end: start + deiceMin * MIN, after: ['doors'] });
  }
  const readyAt = tasks[tasks.length - 1].end;
  const boardStart = tasks.find((t) => t.key === 'board')?.start ?? end('doors') - Math.round(doorsShare * T * k) * MIN;
  return { tasks, readyAt, boardStart };
}

function planTurnaround(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance): void {
  const plan = turnaroundPlan(state, c, ac, f);
  f.readyAt = plan.readyAt;
  if (!c.isAI) f.turn = plan.tasks;
  if (plan.readyAt - f.std > FLIGHT_TIMING.maxDelayMin * MIN) {
    cancel(state, c, f, 'delay');
    wakeWaiting(state, ac);
    return;
  }
  const boardAt = MODELS[ac.modelId].freighter ? plan.readyAt - FLIGHT_TIMING.pushbackMin * MIN : plan.boardStart;
  queueFlight(state, f, 'board', boardAt);
}

function boardFlight(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance): void {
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
  const extra = causes.filter((x) => x.code !== '93' && x.code !== '75' && !(x.code === '89' && x.label === 'Ground handling')).reduce((s, x) => s + x.min, 0);
  const offBlock = Math.max(ready, f.std) + extra * MIN;
  if (causes.length) f.delayCauses = causes;
  if (offBlock - f.std > FLIGHT_TIMING.maxDelayMin * MIN) {
    cancel(state, c, f, 'delay');
    wakeWaiting(state, ac);
    return;
  }
  queueFlight(state, f, 'offblock', offBlock);
}

// ------------------------------------------------------------------ Completion

function completeFlight(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance): void {
  const route = state.routes[f.routeId];
  const m = MODELS[ac.modelId];
  const mods = getModifiers(state, c);
  const day = dayOf(state.tick);
  const age = aircraftAge(state, ac);
  const seatsTotal = f.seats.F + f.seats.J + f.seats.Y;
  const costs = flightCosts(state, c, ac.modelId, age, ac.condition, f.from, f.to, f.distanceKm, f.blockMin, f.pax, seatsTotal, f.cargoKg, f.ops?.burnKg, aircraftPerformance(ac).maintenance);
  const paxTotal = f.pax.F + f.pax.J + f.pax.Y;

  // Arrival delay over 3 hours: EU261-style compensation (50% claim rate assumed).
  const arrDelay = (state.now - f.sta) / MIN;
  if (arrDelay >= 180 && paxTotal > 0) book(c, 'compensation', -cents(paxTotal * (f.distanceKm > 3500 ? 150 : 80) * 0.4 * state.economy.inflationIndex * 100));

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
  const wear = 0.012 * hours * (1 + age / 25) * (POLICY_WEAR[c.maintenancePolicy] ?? 1) * (1 - mods.maintenanceCost * 0.5);
  ac.condition = Math.max(0, ac.condition - wear - 0.03);

  // Satisfaction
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
