/**
 * SimulationEngine. The world runs in real time: an event queue holds timed
 * events (UTC milliseconds) and advanceTo(now) processes every due event in
 * (at, seq) order. The hourly step is itself a queued event that reschedules
 * itself, so a world that was closed for eight hours and is then caught up in
 * one call ends in exactly the same state as one advanced second by second.
 * Nothing here reads the wall clock; the caller passes the time in.
 */
import type { Company, QueuedEvent, WorldState } from './types';
import { schedule, peekEvent, popEvent } from './core/queue';
import { MODELS } from './data/aircraft';
import { cents } from './core/money';
import { dayOf, hourOf, isMonthStartDay, tickToMs } from './core/time';
import { clamp, ema } from './core/util';
import { book, pushNews } from './systems/ledger';
import { getModifiers, hasCapability } from './systems/modifiers';
import { generateBookings, referenceFares } from './systems/demand';
import { runFlightEvent, scheduleNewFlights } from './systems/flights';
import { completeWork, planMaintenance } from './systems/maintenance';
import { runIssueEvent } from './systems/ops';
import { crewDaily } from './systems/crew';
import { nextDepartureAt } from './systems/flights';
import { attemptTakeover } from './systems/corporate';
import { closeDay, closeMonth, monthlyFinance, dailyFixedCosts, checkSolvency, declareBankruptcy, computeCreditRating } from './systems/finance';
import { workforceDaily, refreshStaffMarket, executivesMonthly } from './systems/workforce';
import { progressionDaily, progressionHourly } from './systems/progression';
import { economyDaily, eventsDaily, refreshCargoContracts, settleCargoContracts } from './systems/economy';
import { aiDaily } from './systems/ai';
import { refreshSlots } from './systems/schedule';
import { refreshUsedMarket, leaseQuote, aircraftAge } from './systems/fleet';
import { aircraftModelName } from './systems/finance';
import { commercialDaily, alliancesMonthly } from './systems/commercial';
import { missionsDaily } from './systems/missions';
import { ALLIANCE_RULES } from './data/commercial';

// ------------------------------------------------------------------ Event queue

export { schedule };

/** Make sure the self-rescheduling hourly event exists. */
export function ensureClock(state: WorldState): void {
  if (!state.queue.some((e) => e.kind === 'hour')) schedule(state, { at: tickToMs(state.tick + 1, state.epochDay), kind: 'hour' });
}

/** Process every event due at or before `nowMs` (UTC milliseconds), in order. */
export function advanceTo(state: WorldState, nowMs: number): void {
  ensureClock(state);
  for (let ev = peekEvent(state); ev && ev.at <= nowMs; ev = peekEvent(state)) {
    popEvent(state);
    if (ev.at > state.now) state.now = ev.at;
    runEvent(state, ev);
  }
  if (nowMs > state.now) state.now = nowMs;
}

function runEvent(state: WorldState, ev: QueuedEvent): void {
  switch (ev.kind) {
    case 'hour':
      step(state);
      schedule(state, { at: tickToMs(state.tick + 1, state.epochDay), kind: 'hour' });
      break;
    case 'flight':
      runFlightEvent(state, ev);
      break;
    case 'work':
      if (ev.aircraftId) completeWork(state, ev.aircraftId);
      break;
    case 'issue':
      runIssueEvent(state, ev);
      break;
  }
}

/** Advance the world by n hours (tests and tools). */
export function advance(state: WorldState, ticks: number): void {
  advanceTo(state, Math.max(state.now, tickToMs(state.tick + ticks, state.epochDay)));
}

/** One hour of simulation. Only the hourly queue event calls this. */
export function step(state: WorldState): void {
  state.tick += 1;
  if (hourOf(state.tick) === 0) {
    endDay(state, dayOf(state.tick) - 1);
    startDay(state);
  }
  for (const c of Object.values(state.companies)) {
    if (c.status !== 'active') continue;
    progressionHourly(state, c);
    constructionHourly(state, c);
  }
  aircraftStatus(state);
}

function aircraftStatus(state: WorldState): void {
  for (const ac of Object.values(state.aircraft)) {
    if (ac.status === 'active' || ac.statusUntilTick > state.tick || ac.work) continue;
    const wasDelivering = ac.status === 'delivering';
    ac.status = 'active';
    const c = state.companies[ac.companyId];
    if (wasDelivering && c && !c.isAI) {
      pushNews(state, { category: 'company', headline: `${aircraftModelName(ac.modelId)} ${ac.registration} delivered`, body: `The aircraft has arrived at ${ac.base}${ac.rotations.length ? ' and starts its schedule.' : '. Assign it to a route.'}`, companyId: c.id, private: true });
    }
  }
}

// ------------------------------------------------------------------ Day end

function endDay(state: WorldState, day: number): void {
  for (const c of Object.values(state.companies)) {
    if (c.status !== 'active') continue;
    updateReputation(state, c);
    closeDay(state, c, day);
    c.todayStats = { pax: 0, cargoKg: 0, flights: 0, seats: 0, ask: 0, rpk: 0, delayed: 0, cancelled: 0, satisfactionSum: 0, feedback: {}, cancelledPax: 0 };
  }
  if (day % 7 === 0) recordMarketShares(state, day);
}

function updateReputation(state: WorldState, c: Company): void {
  const t = c.todayStats;
  const r = c.reputation;
  const mods = getModifiers(state, c);
  const ops = t.flights + t.cancelled;
  if (ops > 0) {
    const otp = 1 - (t.delayed * 0.6 + t.cancelled) / ops;
    r.punctuality = ema(r.punctuality, otp * 100, 0.04);
  }
  if (t.pax > 0) {
    // Cancelled passengers count too: their (low) scores are in satisfactionSum.
    const sat = t.satisfactionSum / Math.max(1, t.pax + (t.cancelledPax ?? 0));
    c.satisfaction = ema(c.satisfaction, sat, 0.05);
    r.service = ema(r.service, c.satisfaction, 0.04);
  }
  // Value perception: average economy fare against reference.
  const routes = Object.values(state.routes).filter((x) => x.companyId === c.id);
  if (routes.length) {
    const ratio = routes.reduce((s, x) => s + x.prices.Y / 100 / (referenceFares(x.distanceKm).Y * state.economy.inflationIndex), 0) / routes.length;
    r.value = ema(r.value, clamp(100 - (ratio - 0.75) * 110, 0, 100), 0.03);
  }
  const fleet = Object.values(state.aircraft).filter((a) => a.companyId === c.id);
  if (fleet.length) {
    const age = fleet.reduce((s, a) => s + aircraftAge(state, a), 0) / fleet.length;
    const posQ: Record<string, number> = { ultra_low_cost: -12, low_cost: -6, standard: 0, premium: 8, luxury: 14 };
    r.cabin = ema(r.cabin, clamp(82 - age * 1.8 + (posQ[c.positioning] ?? 0) + mods.satisfaction, 0, 100), 0.03);
  }
  r.safety = ema(r.safety, 90, 0.004);
  r.overall = clamp(0.25 * r.punctuality + 0.15 * r.safety + 0.25 * r.service + 0.15 * r.value + 0.1 * r.cabin + 0.1 * r.employees, 0, 100);
  // Brand awareness from marketing, word of mouth and decay.
  const spend = c.marketingPerDay / 100 / state.economy.inflationIndex;
  const gain = Math.sqrt(Math.max(0, spend) / 1000) * 0.06 * (1 + mods.marketingEfficiency) * c.ops.marketingFactor;
  const wom = Math.min(0.3, t.pax / 20000) * (c.satisfaction > 65 ? 1 : 0.3);
  c.awareness = clamp(c.awareness + (gain + wom) * (1 - c.awareness / 100) - 0.06, 0, 100);
  // Loyalty
  const target = hasCapability(c, 'loyaltyProgram') ? clamp((c.satisfaction - 50) * 2, 0, 100) : clamp((c.satisfaction - 60) * 0.8, 0, 25);
  c.loyalty = ema(c.loyalty, target, 0.004 * (1 + mods.loyalty + (c.allianceId ? ALLIANCE_RULES.loyaltyBonus : 0)));
}

function recordMarketShares(state: WorldState, day: number): void {
  const shares: Record<string, number> = {};
  let total = 0;
  for (const c of Object.values(state.companies)) {
    const h = c.history.slice(-7);
    const rpk = h.reduce((s, x) => s + x.rpk, 0);
    shares[c.id] = rpk;
    total += rpk;
  }
  if (total > 0) for (const k in shares) shares[k] = shares[k] / total;
  state.marketHistory.push({ day, shares });
  if (state.marketHistory.length > 260) state.marketHistory.shift();
}

// ------------------------------------------------------------------ Day start

export function startDay(state: WorldState, initial = false): void {
  const day = dayOf(state.tick);
  if (day > 0 && isMonthStartDay(day, state.epochDay)) startMonth(state, day);
  economyDaily(state);
  eventsDaily(state);
  for (const c of Object.values(state.companies)) {
    if (c.status !== 'active') continue;
    workforceDaily(state, c);
    dailyFixedCosts(state, c);
    progressionDaily(state, c);
    maintenanceDaily(state, c);
    commercialDaily(state, c);
    missionsDaily(state, c);
    if (day % 7 === 3) autoPricing(state, c);
  }
  for (const c of Object.values(state.companies)) if (c.isAI && c.status === 'active') aiDaily(state, c);
  for (const c of Object.values(state.companies)) {
    // A failing AI airline may still be bought by a rival instead of liquidated.
    if (c.status === 'active' && checkSolvency(state, c) && !attemptTakeover(state, c)) declareBankruptcy(state, c);
  }
  if (day % 7 === 0) settleCargoContracts(state);
  refreshSlots(state);
  // Flights still under way from yesterday stay in the list until they finish.
  const carry = state.flightsToday.filter((f) => f.phase !== 'completed' && f.phase !== 'cancelled');
  const fresh = generateBookings(state);
  state.flightsToday = [...carry, ...fresh];
  scheduleNewFlights(state, fresh);
  // Crew and maintenance planning against today's flights, the same for every airline.
  for (const c of Object.values(state.companies)) {
    if (c.status !== 'active') continue;
    crewDaily(state, c, fresh, initial);
    maintenancePlanning(state, c);
  }
}

function startMonth(state: WorldState, day: number): void {
  for (const c of Object.values(state.companies)) {
    if (c.status !== 'active') continue;
    closeMonth(state, c, day);
    monthlyFinance(state, c);
    executivesMonthly(state, c);
    leaseExpiries(state, c, day);
    c.creditRating = computeCreditRating(state, c);
  }
  alliancesMonthly(state);
  refreshStaffMarket(state);
  refreshUsedMarket(state);
  refreshCargoContracts(state);
}

function leaseExpiries(state: WorldState, c: Company, day: number): void {
  for (const ac of Object.values(state.aircraft)) {
    if (ac.companyId !== c.id || !ac.lease || ac.lease.endDay > day) continue;
    if (ac.lease.type === 'finance') {
      ac.ownership = 'owned';
      delete ac.lease;
      pushNews(state, { category: 'company', headline: `${ac.registration} is now fully owned`, body: 'The finance lease has ended and ownership transferred to your airline.', companyId: c.id, private: true });
    } else {
      const q = leaseQuote(state, c, MODELS[ac.modelId], aircraftAge(state, ac), ac.condition, 'operating', 12);
      ac.lease.monthlyPayment = q.monthlyPayment;
      ac.lease.endDay = day + 365;
      ac.lease.termMonths = 12;
      pushNews(state, { category: 'company', headline: `Lease of ${ac.registration} extended 12 months`, body: `New rate ${(q.monthlyPayment / 100).toLocaleString()} USD/month. Early return penalties apply to the remaining months.`, companyId: c.id, private: true });
    }
  }
}

function constructionHourly(state: WorldState, c: Company): void {
  for (const b of Object.values(c.bases)) {
    const done = b.construction.filter((x) => x.doneTick <= state.tick);
    for (const d of done) {
      b.facilities[d.facility] = Math.max(b.facilities[d.facility], d.level);
      if (!c.isAI) pushNews(state, { category: 'company', headline: `Construction complete at ${b.airport}`, body: `${d.facility} level ${d.level} is now operational.`, companyId: c.id, private: true });
    }
    if (done.length) b.construction = b.construction.filter((x) => x.doneTick > state.tick);
  }
}

const POLICY_RECOVERY: Record<string, number> = { minimal: 0, standard: 0.02, intensive: 0.06 };

function maintenanceDaily(state: WorldState, c: Company): void {
  for (const ac of Object.values(state.aircraft)) {
    if (ac.companyId !== c.id || ac.status === 'delivering') continue;
    ac.condition = Math.min(100, ac.condition + (POLICY_RECOVERY[c.maintenancePolicy] ?? 0));
  }
}

/** Checks and deferred repairs for aircraft on the ground, planned against today's departures (systems/maintenance.ts). */
function maintenancePlanning(state: WorldState, c: Company): void {
  const controllers = c.workforce.mxControllers?.headcount ?? 0;
  for (const ac of Object.values(state.aircraft)) {
    if (ac.companyId !== c.id || ac.status !== 'active' || ac.inFlight || ac.work) continue;
    const what = planMaintenance(state, c, ac, nextDepartureAt(state, ac), controllers);
    if (what && !c.isAI) pushNews(state, { category: 'company', headline: `${ac.registration}: ${what} started at ${ac.loc ?? ac.base}`, body: controllers ? 'Maintenance control planned it into ground time.' : 'Started because it was due. With maintenance controllers, checks are planned into ground time before they fall due.', companyId: c.id, private: true });
  }
}

/** Automatic pricing for routes with the feature enabled (target load factor ~85%). */
function autoPricing(state: WorldState, c: Company): void {
  if (c.isAI || !hasCapability(c, 'autoPricing')) return;
  for (const r of Object.values(state.routes)) {
    if (r.companyId !== c.id || !r.autoPricing) continue;
    const h = r.history.slice(-7);
    const seats = h.reduce((s, x) => s + x.seats, 0);
    if (seats === 0) continue;
    const lf = h.reduce((s, x) => s + x.pax, 0) / seats;
    const k = lf > 0.92 ? 1.05 : lf > 0.87 ? 1.02 : lf < 0.65 ? 0.95 : lf < 0.78 ? 0.98 : 1;
    if (k === 1) continue;
    r.prices = { ...r.prices, F: cents(r.prices.F * k), J: cents(r.prices.J * k), Y: cents(r.prices.Y * k) };
  }
}
