/**
 * Read models for the UI. Pure functions of the world state; money in cents.
 */
import { TIMING, levelHours } from './data/timing';
import { airportTimeZone } from './data/timezones';
import { CARGO_KINDS, cargoKindBlocker } from './systems/economy';
import type { Company, WorldState, CabinClass, Route, FlightInstance, LedgerCategory, FeedbackCause, Aircraft } from './types';
import { REVENUE_CATEGORIES } from './types';
import { AIRPORTS, AIRPORT_LIST } from './data/airports';
import { COUNTRIES, REGIONS } from './data/countries';
import { MODELS, AIRCRAFT_MODELS, totalSeats } from './data/aircraft';
import { TECHS, TECH_BY_ID, SKILLS, UPGRADES, FACILITIES, CAPABILITY_LABELS, facilityCost, skillCost, type FacilityId } from './data/progression';
import { dayOf, hourOf, formatDate, toDate, MINUTES_PER_WEEK, monthLabel , tickToMs } from './core/time';
import { cents } from './core/money';
import { getModifiers, getCapabilities } from './systems/modifiers';
import { balanceSheet, valuation, loanOffer, trailing, operatingProfitOf } from './systems/finance';
import { requirements, CATEGORIES, CATEGORY_INFO, annualSalary, TRAINING_COST_PER_HEAD_DAY, EXEC_ROLES } from './systems/workforce';
import { ACHIEVEMENTS, xpForLevel, maxBases, researchPointsPerHour, researchSlots, skillSlots } from './systems/progression';
import { aircraftAge, marketValue, newPrice, leaseQuote, deliveryHours, lessorDeliveryHours, cCheckDue, marketValueFor } from './systems/fleet';
import { turnaroundMinutes, rotationTiming, weeklyBusyMinutes, weeklyCapMinutes, weeklyBlockHours, gateCapacityPerDay, baseDeparturesByDay, slotUtilization } from './systems/schedule';
import { breakdownProbability, flightCosts, turnaroundPlan, aircraftCommitted } from './systems/flights';
import { aircraftPerformance, brakeCoolingMin, checkMod, engineHours, gearCycles, modCost, modsForModel, spareEngineers, PART_GROUPS } from './systems/mods';
import { MOD_BY_ID, PART_LIFE, type PartGroup } from './data/aircraftMods';
import { cruiseFlowKgMin } from './systems/dispatch';
import { policyOf, issuesOf, deskQuality, responseMin } from './systems/ops';
import { teamsOf, restEnd, duty7Min, crewPairsTarget } from './systems/crew';
import { checkDueShare, checkDueText, checkCost, checkHours, siteAt, defectDef, workLabel, repairPlan } from './systems/maintenance';
import { CHECKS, MEL_DAYS } from './data/maintenance';
import { DESK_STAFF } from './systems/workforce';
import type { OpsDesk, CrewTeam } from './types';
import { GameError, clamp } from './core/util';
import { planFlight } from './systems/dispatch';
import { PERFORMANCE, DISPATCH, FLIGHT_TIMING } from './data/performance';
import { baseOpenCost, routeOpenCost, POSITIONING_LABEL, STARTING_PACKAGES } from './systems/company';
import { referenceFares, pairBase, dayDemand, SEGMENTS } from './systems/demand';
import { marketOfferings } from './systems/estimate';
import { productEffects, allianceEligibility, allianceDues, partnerAirports } from './systems/commercial';
import { PRODUCT_DEFS, DEFAULT_PRODUCT, CAMPAIGNS, CAMPAIGN_BY_ID, ALLIANCE_RULES } from './data/commercial';

function co(state: WorldState, cid: string): Company {
  const c = state.companies[cid];
  if (!c) throw new Error('Company not found');
  return c;
}

export function clock(state: WorldState) {
  const d = toDate(state.tick, state.epochDay);
  return { tick: state.tick, now: state.now, label: formatDate(state.tick, state.epochDay), ...d };
}

function sumDays(c: Company, days: number) {
  const h = c.history.slice(-days);
  return {
    revenue: h.reduce((s, x) => s + x.revenue, 0),
    expenses: h.reduce((s, x) => s + x.expenses, 0),
    pax: h.reduce((s, x) => s + x.pax, 0),
    ask: h.reduce((s, x) => s + x.ask, 0),
    rpk: h.reduce((s, x) => s + x.rpk, 0),
    flights: h.reduce((s, x) => s + x.flights, 0),
    cargoKg: h.reduce((s, x) => s + x.cargoKg, 0),
    days: h.length,
  };
}

export type AlertLevel = 'critical' | 'warning' | 'info';
export interface Alert {
  level: AlertLevel;
  text: string;
  section: string;
  param?: string;
}

/** Operational alerts for a company, most severe first. */
export function companyAlerts(state: WorldState, c: Company): Alert[] {
  const out: Alert[] = [];
  const fleetList = Object.values(state.aircraft).filter((a) => a.companyId === c.id);
  if (c.cash < 0) out.push({ level: 'critical', text: `Overdrawn for ${c.negativeCashDays} day(s): bankruptcy risk`, section: 'finance' });
  else {
    const h = c.history.slice(-14);
    const avgExp = h.length ? h.reduce((s, x) => s + x.expenses, 0) / h.length : 0;
    if (avgExp > 0 && c.cash < avgExp * 10) out.push({ level: 'warning', text: `Low cash reserves: about ${Math.max(0, Math.floor(c.cash / avgExp))} days of expenses`, section: 'finance' });
  }
  if (c.labor) out.push({ level: 'critical', text: `Unions demand a ${Math.round(c.labor.pct * 100)}% pay rise: strike in ${Math.max(0, Math.ceil((c.labor.deadlineTick - state.tick) / 24))} day(s)`, section: 'employees' });
  if (c.strikeUntilTick > state.tick) out.push({ level: 'critical', text: 'Crew strike in progress: most flights are cancelled', section: 'employees' });
  const req = requirements(state, c);
  for (const k of CATEGORIES) {
    const w = c.workforce[k];
    const pending = w.pipeline.reduce((s2, p) => s2 + p.count, 0);
    if (w.headcount + pending < req[k]) out.push({ level: 'critical', text: `Understaffed: ${CATEGORY_INFO[k].label} ${w.headcount}/${req[k]}`, section: 'employees' });
  }
  if (c.todayStats.cancelled > 0) out.push({ level: 'warning', text: `${c.todayStats.cancelled} flight(s) cancelled today`, section: 'operations' });
  const asks = issuesOf(c).filter((i) => !i.resolved && i.waiting === 'player').length;
  if (asks) out.push({ level: 'critical', text: `${asks} operations decision(s) waiting for you`, section: 'opscontrol' });
  const aog = fleetList.filter((a) => a.work?.kind === 'repair' || (a.defects ?? []).some((d) => d.dueAt === undefined && !d.pending));
  if (aog.length) out.push({ level: 'warning', text: `${aog.length} aircraft on the ground for repairs (AOG)`, section: 'opscontrol' });
  const melSoon = fleetList.filter((a) => (a.defects ?? []).some((d) => d.dueAt !== undefined && d.dueAt - state.now < 24 * 3_600_000));
  if (melSoon.length) out.push({ level: 'warning', text: `${melSoon.length} aircraft with a deferred defect due within 24 h`, section: 'opscontrol' });
  const idle = fleetList.filter((a) => a.rotations.length === 0 && a.status === 'active');
  if (idle.length) out.push({ level: 'warning', text: `${idle.length} aircraft without a schedule`, section: 'fleet' });
  const worn = fleetList.filter((a) => a.status === 'active' && !a.work && (a.condition < 55 || checkDueShare(state, a, 'A') >= 1 || checkDueShare(state, a, 'C') >= 1));
  if (worn.length) out.push({ level: 'warning', text: `${worn.length} aircraft need maintenance (low condition or a check due)`, section: 'opscontrol' });
  const losing = Object.values(state.routes).filter((r) => r.companyId === c.id && r.history.length >= 7 && r.history.slice(-7).reduce((s, x) => s + x.revenue - x.cost, 0) < 0);
  if (losing.length) out.push({ level: 'warning', text: `${losing.length} route(s) lost money in the last 7 days`, section: 'routes' });
  const day = dayOf(state.tick);
  const ending = fleetList.filter((a) => a.lease && a.lease.endDay - day <= 90 && a.lease.endDay >= day);
  if (ending.length) out.push({ level: 'info', text: `${ending.length} aircraft lease(s) end within 90 days`, section: 'finance' });
  for (const b of Object.keys(c.bases)) {
    const u = slotUtilization(state, b);
    if (u > 0.9) out.push({ level: 'warning', text: `${b} slots ${Math.round(u * 100)}% used: little room to grow`, section: 'hubs' });
  }
  if (c.history.length >= 7 && c.satisfaction < 60) out.push({ level: 'warning', text: `Passenger satisfaction is low (${Math.round(c.satisfaction)})`, section: 'experience' });
  const rank = { critical: 0, warning: 1, info: 2 } as const;
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

export function companyHeader(state: WorldState, cid: string) {
  const c = co(state, cid);
  const last = c.history[c.history.length - 1];
  const alerts = companyAlerts(state, c);
  return {
    activeFlights: state.flightsToday.filter((f) => f.companyId === c.id && f.status === 'airborne').length,
    yesterdayProfit: last ? last.revenue - last.expenses : null,
    alerts,
    id: c.id,
    name: c.name,
    code: c.code,
    color: c.color,
    cash: c.cash,
    status: c.status,
    level: c.level,
    xp: c.xp,
    xpNext: xpForLevel(c.level),
    skillPoints: c.skillPoints,
    reputation: c.reputation.overall,
    negativeCashDays: c.negativeCashDays,
    positioning: c.positioning,
    positioningLabel: POSITIONING_LABEL[c.positioning],
    hq: Object.keys(c.bases)[0],
  };
}

export function dashboard(state: WorldState, cid: string) {
  const c = co(state, cid);
  const day = dayOf(state.tick);
  const last = c.history[c.history.length - 1];
  const s30 = sumDays(c, 30);
  const fleet = Object.values(state.aircraft).filter((a) => a.companyId === c.id);
  const routes = Object.values(state.routes).filter((r) => r.companyId === c.id);
  const active = state.flightsToday.filter((f) => f.companyId === c.id && f.status === 'airborne').length;
  const loans = Object.values(state.loans).filter((l) => l.companyId === c.id);
  const leases = fleet.filter((a) => a.lease).reduce((s, a) => s + (a.lease!.monthlyPayment), 0);
  const notifications = state.news.filter((n) => n.companyId === c.id && (n.private || n.category === 'warning')).slice(-8).reverse();
  const history = c.history.slice(-120).map((h) => ({
    day: h.day,
    label: formatDate(h.day * 24, state.epochDay, false),
    revenue: h.revenue,
    expenses: h.expenses,
    profit: h.revenue - h.expenses,
    pax: h.pax,
    fleet: h.fleet,
    valuation: h.valuation,
    cash: h.cash,
  }));
  const share = state.marketHistory.slice(-52).map((m) => ({ day: m.day, label: formatDate(m.day * 24, state.epochDay, false), share: (m.shares[c.id] ?? 0) * 100 }));
  const research = c.research.active.map((a) => ({ id: a.techId, name: TECHS.find((t) => t.id === a.techId)!.name, progress: a.progress / TECHS.find((t) => t.id === a.techId)!.rp }));
  const warnings: string[] = [];
  const req = requirements(state, c);
  for (const k of CATEGORIES) {
    const w = c.workforce[k];
    const pending = w.pipeline.reduce((s2, p) => s2 + p.count, 0);
    if (w.headcount + pending < req[k]) warnings.push(`Understaffed: ${CATEGORY_INFO[k].label} ${w.headcount}/${req[k]}`);
  }
  const idle = fleet.filter((a) => a.rotations.length === 0 && a.status !== 'delivering');
  if (idle.length) warnings.push(`${idle.length} aircraft without a schedule`);
  if (c.cash < 0) warnings.push(`Overdrawn for ${c.negativeCashDays} day(s) - bankruptcy risk`);
  return {
    header: companyHeader(state, cid),
    valuation: valuation(state, c),
    cash: c.cash,
    yesterday: last ? { revenue: last.revenue, expenses: last.expenses, profit: last.revenue - last.expenses, pax: last.pax, flights: last.flights } : null,
    today: { revenue: Object.entries(c.ledger).filter(([k]) => ['ticketRevenue', 'cargoRevenue', 'ancillaryRevenue', 'otherIncome'].includes(k)).reduce((s2, [, v]) => s2 + (v ?? 0), 0), pax: c.todayStats.pax, flights: c.todayStats.flights },
    last30: { ...s30, profit: s30.revenue - s30.expenses, loadFactor: s30.ask > 0 ? s30.rpk / s30.ask : 0 },
    activeFlights: active,
    scheduledToday: state.flightsToday.filter((f) => f.companyId === c.id).length,
    aircraftCount: fleet.length,
    routeCount: routes.length,
    reputation: c.reputation,
    awareness: c.awareness,
    satisfaction: c.satisfaction,
    research,
    loanOutstanding: loans.reduce((s2, l) => s2 + l.outstanding, 0),
    loanMonthly: loans.reduce((s2, l) => s2 + l.monthlyPayment, 0),
    leaseMonthly: leases,
    creditRating: c.creditRating,
    notifications,
    warnings,
    history,
    share,
    day,
    alerts: companyAlerts(state, c),
    ops: opsSummary(state, c),
    newsFeed: state.news.filter((n) => !n.private || n.companyId === c.id).slice(-10).reverse().map((n) => ({ ...n, date: formatDate(n.tick, state.epochDay), own: n.companyId === c.id })),
    destinations: new Set(routes.flatMap((r) => [r.origin, r.destination])).size,
    hqCity: AIRPORTS[Object.keys(c.bases)[0]]?.city ?? '',
    market: marketPosition(state, c),
    lfHistory: c.history.slice(-120).map((h) => ({ label: formatDate(h.day * 24, state.epochDay, false), loadFactor: h.ask > 0 ? (h.rpk / h.ask) * 100 : 0, fleet: h.fleet, pax: h.pax })),
    expenses30: expenseBreakdown(c, 30),
  };
}

function expenseBreakdown(c: Company, days: number) {
  const acc: Partial<Record<LedgerCategory, number>> = {};
  for (const h of c.history.slice(-days)) {
    for (const [k, v] of Object.entries(h.byCategory) as [LedgerCategory, number][]) {
      if (REVENUE_CATEGORIES.includes(k) || k === 'assetSales') continue;
      acc[k] = (acc[k] ?? 0) - (v ?? 0);
    }
  }
  return Object.entries(acc)
    .filter(([, v]) => (v ?? 0) > 0)
    .map(([k, v]) => ({ id: k, value: v as number }))
    .sort((a, b) => b.value - a.value);
}

function marketPosition(state: WorldState, c: Company) {
  const last = state.marketHistory[state.marketHistory.length - 1];
  const active = Object.values(state.companies).filter((x) => x.status === 'active');
  if (!last) return { rank: null as number | null, of: active.length, share: 0 };
  const ranked = active.map((x) => ({ id: x.id, share: last.shares[x.id] ?? 0 })).sort((a, b) => b.share - a.share);
  return { rank: ranked.findIndex((x) => x.id === c.id) + 1 || null, of: ranked.length, share: last.shares[c.id] ?? 0 };
}

// ------------------------------------------------------------------ Flight operations

const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(Math.floor(min % 60)).padStart(2, '0')}`;

function flightNumber(code: string, f: FlightInstance): string {
  let h = 0;
  for (const ch of f.routeId + f.from) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `${code} ${100 + (h % 900)}`;
}

const utcHHMM = (ms: number) => new Date(ms).toISOString().slice(11, 16);

/** Estimated (or actual) times of a flight's movement phases, UTC ms. */
export function flightTimes(f: FlightInstance) {
  const MIN = 60_000;
  const ops = f.ops ?? { taxiOutMin: 12, airMin: Math.max(10, f.blockMin - 20), taxiInMin: 8, burnKg: 0 };
  const offblock = f.times.offblock ?? Math.max(f.std, f.readyAt ?? f.std);
  const airborne = f.times.airborne ?? offblock + (FLIGHT_TIMING.pushbackMin + ops.taxiOutMin) * MIN;
  const landed = f.times.landed ?? airborne + ops.airMin * MIN;
  const onblock = f.times.onblock ?? landed + ops.taxiInMin * MIN;
  return { offblock, airborne, landed, onblock };
}

const PHASE_LABEL: Record<string, string> = {
  scheduled: 'Scheduled', planned: 'Planned', released: 'Released', boarding: 'Boarding', offblock: 'Off-block', taxi: 'Taxi',
  airborne: 'Airborne', landed: 'Landed', onblock: 'On-block', turnaround: 'Turnaround', completed: 'Completed', cancelled: 'Cancelled',
};

function flightRow(state: WorldState, c: Company, f: FlightInstance) {
  const a = state.aircraft[f.aircraftId];
  const t = flightTimes(f);
  const progress = f.phase === 'airborne' ? Math.min(1, Math.max(0, (state.now - t.airborne) / Math.max(1, t.landed - t.airborne))) : f.phase === 'landed' || f.phase === 'onblock' || f.phase === 'turnaround' || f.phase === 'completed' ? 1 : 0;
  return {
    id: f.id,
    flightNo: flightNumber(c.code, f),
    routeId: f.routeId,
    aircraftId: f.aircraftId,
    registration: a?.registration ?? '',
    model: a ? MODELS[a.modelId].name : '',
    from: f.from,
    to: f.to,
    fromCity: AIRPORTS[f.from]?.city ?? f.from,
    toCity: AIRPORTS[f.to]?.city ?? f.to,
    std: utcHHMM(f.std),
    etd: utcHHMM(t.offblock),
    sta: utcHHMM(f.sta),
    eta: utcHHMM(t.onblock),
    stdAt: f.std,
    etdAt: t.offblock,
    staAt: f.sta,
    etaAt: t.onblock,
    phase: f.phase,
    phaseLabel: f.waitingAircraft ? 'Waiting for aircraft' : PHASE_LABEL[f.phase] ?? f.phase,
    waitingAircraft: !!f.waitingAircraft,
    cancelReason: f.cancelReason ?? null,
    depTick: f.depTick,
    arrTick: f.arrTick,
    status: f.status,
    delayMin: f.delayMin,
    seats: f.seats.F + f.seats.J + f.seats.Y,
    pax: f.pax.F + f.pax.J + f.pax.Y,
    cargoKg: f.cargoKg,
    distanceKm: f.distanceKm,
    progress,
    offloaded: f.offload ? f.offload.pax : 0,
  };
}

function opsSummary(state: WorldState, c: Company) {
  const mine = state.flightsToday.filter((f) => f.companyId === c.id);
  const fleetList = Object.values(state.aircraft).filter((a) => a.companyId === c.id);
  const airborneIds = new Set(mine.filter((f) => f.status === 'airborne').map((f) => f.aircraftId));
  const rows = mine.map((f) => flightRow(state, c, f));
  return {
    aircraft: {
      airborne: airborneIds.size,
      ground: fleetList.filter((a) => a.status === 'active' && !airborneIds.has(a.id)).length,
      maintenance: fleetList.filter((a) => a.status === 'maintenance' || a.status === 'refit' || a.status === 'grounded').length,
      delivering: fleetList.filter((a) => a.status === 'delivering').length,
    },
    today: {
      total: mine.length,
      scheduled: mine.filter((f) => f.status === 'scheduled').length,
      airborne: mine.filter((f) => f.status === 'airborne').length,
      landed: mine.filter((f) => f.status === 'landed').length,
      delayed: mine.filter((f) => f.delayMin > 0 && f.status !== 'cancelled').length,
      cancelled: mine.filter((f) => f.status === 'cancelled').length,
    },
    departures: rows.filter((f) => f.status === 'scheduled' || f.status === 'delayed').sort((a, b) => a.etdAt - b.etdAt).slice(0, 8),
    arrivals: rows.filter((f) => f.status === 'airborne').sort((a, b) => a.etaAt - b.etaAt).slice(0, 8),
  };
}

export function operations(state: WorldState, cid: string) {
  const c = co(state, cid);
  const rows = state.flightsToday
    .filter((f) => f.companyId === c.id)
    .map((f) => flightRow(state, c, f))
    .sort((a, b) => a.stdAt - b.stdAt || a.flightNo.localeCompare(b.flightNo));
  const s = c.stats;
  return {
    clock: clock(state),
    summary: opsSummary(state, c),
    flights: rows,
    onTimeRate: s.onTime + s.delayed > 0 ? s.onTime / (s.onTime + s.delayed) : 1,
    todayDelayed: c.todayStats.delayed,
    todayCancelled: c.todayStats.cancelled,
    bases: Object.keys(c.bases),
    dispatchPolicy: c.dispatch ?? { costIndex: DISPATCH.defaultCostIndex, extraFuelMin: 0 },
  };
}

// ------------------------------------------------------------------ Fleet

function aircraftLocations(state: WorldState, cid: string) {
  const loc = new Map<string, { state: 'air' | 'ground'; at: string; from?: string; to?: string; progress?: number }>();
  const byId = new Map(state.flightsToday.map((f) => [f.id, f]));
  for (const a of Object.values(state.aircraft)) {
    if (a.companyId !== cid) continue;
    const f = a.inFlight ? byId.get(a.inFlight) : undefined;
    if (f) {
      const t = flightTimes(f);
      loc.set(a.id, { state: 'air', at: f.to, from: f.from, to: f.to, progress: Math.min(1, Math.max(0, (state.now - t.airborne) / Math.max(1, t.landed - t.airborne))) });
    } else loc.set(a.id, { state: 'ground', at: a.loc ?? a.base });
  }
  return loc;
}

export function fleet(state: WorldState, cid: string) {
  const c = co(state, cid);
  const locs = aircraftLocations(state, c.id);
  return Object.values(state.aircraft)
    .filter((a) => a.companyId === c.id)
    .map((a) => {
      const m = MODELS[a.modelId];
      const busy = weeklyBusyMinutes(state, c, a);
      const perf = a.perf.reduce((s, p) => ({ revenue: s.revenue + p.revenue, cost: s.cost + p.cost, flights: s.flights + p.flights, pax: s.pax + p.pax }), { revenue: 0, cost: 0, flights: 0, pax: 0 });
      const routeIds = [...new Set(a.rotations.map((r) => r.routeId))];
      return {
        id: a.id,
        registration: a.registration,
        name: a.name,
        modelId: a.modelId,
        model: m.name,
        category: m.category,
        age: aircraftAge(state, a),
        status: a.status,
        statusUntil: a.status !== 'active' ? formatDate(a.statusUntilTick, state.epochDay) : null,
        base: a.base,
        ownership: a.ownership,
        leaseType: a.lease?.type ?? null,
        config: a.config,
        seats: totalSeats(a.config),
        cargoKg: m.cargoKg,
        condition: a.condition,
        utilization: busy / MINUTES_PER_WEEK,
        weeklyHours: busy / 60,
        capHours: weeklyCapMinutes(state, c) / 60,
        routes: routeIds.map((id) => state.routes[id]).filter(Boolean).map((r) => `${r.origin}-${r.destination}`),
        rotations: a.rotations.length,
        profit30: perf.revenue - perf.cost,
        revenue30: perf.revenue,
        flights30: perf.flights,
        value: marketValue(state, a),
        bookValue: a.bookValue,
        cCheckDue: cCheckDue(state, a),
        hoursSinceC: a.hoursSinceC,
        manufacturer: m.manufacturer,
        family: m.family,
        rangeKm: m.rangeKm,
        speedKmh: m.speedKmh,
        fuelKgPerKm: m.fuelKgPerKm,
        freighter: m.freighter,
        location: locs.get(a.id) ?? { state: 'ground' as const, at: a.base },
      };
    })
    .sort((x, y) => x.registration.localeCompare(y.registration));
}

export function aircraftDetail(state: WorldState, cid: string, id: string) {
  const c = co(state, cid);
  const a = state.aircraft[id];
  if (!a || a.companyId !== c.id) throw new Error('Aircraft not found');
  const m = MODELS[a.modelId];
  const rotations = a.rotations.map((r) => {
    const route = state.routes[r.routeId];
    const t = rotationTiming(state, c, a, route, r.startMinute);
    return { id: r.id, routeId: r.routeId, route: `${route.origin}-${route.destination}`, origin: route.origin, destination: route.destination, start: t.outDep, outArr: t.outArr, inDep: t.inDep, inArr: t.inArr, end: t.end };
  });
  const loan = a.loanId ? state.loans[a.loanId] : undefined;
  return {
    ...fleet(state, cid).find((f) => f.id === id)!,
    manufacturer: m.manufacturer,
    rangeKm: m.rangeKm,
    speedKmh: m.speedKmh,
    seatUnits: m.seatUnits,
    freighter: m.freighter,
    flightHours: a.flightHours,
    cycles: a.cycles,
    hoursSinceA: a.hoursSinceA,
    lastCDay: formatDate(a.lastCDay * 24, state.epochDay, false),
    breakdownRisk: breakdownProbability(state, c, a),
    lease: a.lease ? { ...a.lease, endDate: formatDate(a.lease.endDay * 24, state.epochDay, false) } : null,
    loan: loan ? { outstanding: loan.outstanding, monthly: loan.monthlyPayment } : null,
    rotationsDetail: rotations,
    weeklyBlockHours: weeklyBlockHours(state, c, a),
    perf: a.perf,
    purchasePrice: a.purchasePrice,
  };
}

// ------------------------------------------------------------------ Routes

function routeRow(state: WorldState, c: Company, r: Route) {
  const h = r.history.slice(-7);
  const pax = h.reduce((s, x) => s + x.pax, 0);
  const seats = h.reduce((s, x) => s + x.seats, 0);
  const revenue = h.reduce((s, x) => s + x.revenue, 0);
  const cost = h.reduce((s, x) => s + x.cost, 0);
  let weekly = 0;
  const aircraft = new Set<string>();
  for (const a of Object.values(state.aircraft)) {
    if (a.companyId !== c.id) continue;
    for (const rot of a.rotations) {
      if (rot.routeId === r.id) {
        weekly++;
        aircraft.add(a.id);
      }
    }
  }
  const competitors = Object.values(state.routes).filter((x) => x.companyId !== c.id && ((x.origin === r.origin && x.destination === r.destination) || (x.origin === r.destination && x.destination === r.origin))).length;
  return {
    id: r.id,
    origin: r.origin,
    destination: r.destination,
    originCity: AIRPORTS[r.origin].city,
    destinationCity: AIRPORTS[r.destination].city,
    distanceKm: r.distanceKm,
    prices: r.prices,
    autoPricing: r.autoPricing,
    weeklyFlights: weekly,
    aircraft: aircraft.size,
    pax7: pax,
    seats7: seats,
    loadFactor: seats > 0 ? pax / seats : 0,
    revenue7: revenue,
    cost7: cost,
    profit7: revenue - cost,
    competitors,
    satisfaction: r.satisfaction,
    openedDay: r.openedDay,
  };
}

export function routes(state: WorldState, cid: string) {
  const c = co(state, cid);
  return Object.values(state.routes).filter((r) => r.companyId === c.id).map((r) => routeRow(state, c, r));
}

export function routeDetail(state: WorldState, cid: string, id: string) {
  const c = co(state, cid);
  const r = state.routes[id];
  if (!r || r.companyId !== c.id) throw new Error('Route not found');
  const ref = referenceFares(r.distanceKm);
  const infl = state.economy.inflationIndex;
  const segOut = dayDemand(state, pairBase(r.origin, r.destination), 'average');
  const segIn = dayDemand(state, pairBase(r.destination, r.origin), 'average');
  const { competitors } = marketOfferings(state, r.origin, r.destination);
  const assigned = Object.values(state.aircraft).filter((a) => a.companyId === c.id && a.rotations.some((x) => x.routeId === r.id)).map((a) => ({ id: a.id, registration: a.registration, model: MODELS[a.modelId].name, rotations: a.rotations.filter((x) => x.routeId === r.id).length }));
  return {
    ...routeRow(state, c, r),
    reference: { F: cents(ref.F * infl * 100), J: cents(ref.J * infl * 100), Y: cents(ref.Y * infl * 100), cargo: cents(ref.cargo * infl * 100) },
    segments: SEGMENTS.map((s) => ({ id: s.id, label: s.label, cls: s.cls as CabinClass, daily: segOut[s.id] + segIn[s.id] })),
    cargoDailyKg: pairBase(r.origin, r.destination).cargoKg + pairBase(r.destination, r.origin).cargoKg,
    competitors: competitors.map((x) => ({ ...x, isYou: x.companyId === c.id })),
    history: r.history.map((h) => ({ ...h, label: formatDate(h.day * 24, state.epochDay, false), loadFactor: h.seats > 0 ? h.pax / h.seats : 0, profit: h.revenue - h.cost })),
    assigned,
    costs30: (() => {
      const h = r.history.slice(-30);
      const sum = (k: 'fuel' | 'fees' | 'service' | 'maint') => h.reduce((s, x) => s + (x[k] ?? 0), 0);
      const total = h.reduce((s, x) => s + x.cost, 0);
      const fuel = sum('fuel'), fees = sum('fees'), service = sum('service'), maint = sum('maint');
      return { fuel, fees, service, maint, other: Math.max(0, total - fuel - fees - service - maint), total, revenue: h.reduce((s, x) => s + x.revenue, 0), days: h.length };
    })(),
    blockMin: Math.round((r.distanceKm / (assigned[0] ? MODELS[state.aircraft[assigned[0].id].modelId].speedKmh : 820)) * 60 + 30),
  };
}

// ------------------------------------------------------------------ Airports & map

export function airports(state: WorldState, cid: string) {
  const presence = new Map<string, { own: number; others: number }>();
  for (const r of Object.values(state.routes)) {
    for (const code of [r.origin, r.destination]) {
      const p = presence.get(code) ?? { own: 0, others: 0 };
      if (r.companyId === cid) p.own++;
      else p.others++;
      presence.set(code, p);
    }
  }
  return AIRPORT_LIST.map((a) => {
    const st = state.airports[a.code];
    return {
      code: a.code,
      name: a.name,
      city: a.city,
      country: a.country,
      countryName: COUNTRIES[a.country].name,
      region: a.region,
      tz: airportTimeZone(a.code, a.country),
      lat: a.lat,
      lon: a.lon,
      size: a.size,
      runwayM: a.runwayM,
      pop: a.pop,
      tourism: a.tourism * st.tourismBoost,
      business: a.business,
      open: st.open,
      closed: st.closedUntil > state.tick,
      strike: st.strikeUntil > state.tick,
      landingFee: a.landingFeePerTonne * st.feeMultiplier,
      paxFee: a.paxFee * st.feeMultiplier,
      slotUtilization: slotUtilization(state, a.code),
      congestion: st.congestion,
      weatherRisk: a.weatherRisk,
      gates: a.gates,
      ownRoutes: presence.get(a.code)?.own ?? 0,
      competitorRoutes: presence.get(a.code)?.others ?? 0,
      isBase: !!state.companies[cid]?.bases[a.code],
    };
  });
}

export function airportDetail(state: WorldState, cid: string, code: string) {
  const c = co(state, cid);
  const a = AIRPORTS[code];
  if (!a) throw new Error('Airport not found');
  const st = state.airports[code];
  const airlines = new Map<string, { name: string; code: string; color: string; routes: number }>();
  for (const r of Object.values(state.routes)) {
    if (r.origin !== code && r.destination !== code) continue;
    const o = state.companies[r.companyId];
    const e = airlines.get(o.id) ?? { name: o.name, code: o.code, color: o.color, routes: 0 };
    e.routes++;
    airlines.set(o.id, e);
  }
  // Top unserved destinations by base demand from this airport.
  const opportunities = AIRPORT_LIST.filter((x) => x.code !== code && state.airports[x.code].open)
    .map((x) => {
      const out = pairBase(code, x.code);
      const back = pairBase(x.code, code);
      const daily = Object.values(out.segs).reduce((s, v) => s + v, 0) + Object.values(back.segs).reduce((s, v) => s + v, 0);
      const competitors = Object.values(state.routes).filter((r) => (r.origin === code && r.destination === x.code) || (r.origin === x.code && r.destination === code)).length;
      return { code: x.code, city: x.city, country: x.country, distanceKm: out.distanceKm, dailyDemand: daily * state.economy.cycleIndex, competitors };
    })
    .filter((x) => x.distanceKm >= 150)
    .sort((x, y) => y.dailyDemand - x.dailyDemand)
    .slice(0, 25);
  return {
    ...airports(state, cid).find((x) => x.code === code)!,
    terminalCapacity: a.terminalCapacityPaxDay,
    slotCapacityWeek: a.slotCapacityWeek,
    slotsUsedSim: st.slotsUsed,
    fuelMultiplier: st.fuelMultiplier,
    airlines: [...airlines.values()].sort((x, y) => y.routes - x.routes),
    opportunities,
    baseCost: baseOpenCost(state, code, true),
    baseCostSmall: baseOpenCost(state, code, false),
    canOpenBase: Object.keys(c.bases).length < maxBases(c) && !c.bases[code],
    routeCostFrom: Object.keys(c.bases).map((b) => ({ base: b, cost: b === code ? 0 : routeOpenCost(state, b, code) })),
  };
}

export function mapData(state: WorldState, cid: string) {
  const airborneRoutes = new Set(state.flightsToday.filter((f) => f.status === 'airborne').map((f) => f.routeId));
  const routesOut = Object.values(state.routes).map((r) => {
    const c = state.companies[r.companyId];
    const h = r.history.slice(-7);
    const profit = h.reduce((s, x) => s + x.revenue - x.cost, 0);
    const seats = h.reduce((s, x) => s + x.seats, 0);
    return { id: r.id, companyId: c.id, companyName: c.name, companyCode: c.code, color: c.color, own: c.id === cid, origin: r.origin, destination: r.destination, distanceKm: r.distanceKm, profit7: c.id === cid ? profit : null, loadFactor: c.id === cid && seats ? h.reduce((s, x) => s + x.pax, 0) / seats : null, active: airborneRoutes.has(r.id) };
  });
  const flights = state.flightsToday
    .filter((f) => f.status === 'airborne')
    .map((f) => {
      const t = flightTimes(f);
      return { id: f.id, routeId: f.routeId, own: f.companyId === cid, color: state.companies[f.companyId]?.color ?? '#888', from: f.from, to: f.to, phase: f.phase, progress: Math.min(1, Math.max(0, (state.now - t.airborne) / Math.max(1, t.landed - t.airborne))), depAt: t.airborne, arrAt: t.landed };
    });
  const bases = Object.values(state.companies).filter((c) => c.status === 'active').flatMap((c) => Object.values(c.bases).map((b) => ({ airport: b.airport, companyId: c.id, color: c.color, isHub: b.isHub, own: c.id === cid })));
  return { routes: routesOut, flights, bases };
}

// ------------------------------------------------------------------ Hubs

export function hubs(state: WorldState, cid: string) {
  const c = co(state, cid);
  return {
    maxBases: maxBases(c),
    level: c.level,
    bases: Object.values(c.bases).map((b) => {
      const ap = AIRPORTS[b.airport];
      const deps = baseDeparturesByDay(state, c, b.airport);
      const based = Object.values(state.aircraft).filter((a) => a.companyId === c.id && a.base === b.airport).length;
      const manager = c.executives.find((e) => e.role === 'HubManager' && e.base === b.airport);
      return {
        airport: b.airport,
        name: ap.name,
        city: ap.city,
        size: ap.size,
        isHub: b.isHub,
        openedDay: b.openedDay,
        facilities: (Object.keys(FACILITIES) as FacilityId[]).map((f) => {
          const lvl = b.facilities[f];
          const next = lvl < FACILITIES[f].maxLevel ? facilityCost(f, lvl + 1, ap.size) : null;
          return { id: f, name: FACILITIES[f].name, description: FACILITIES[f].description, level: lvl, maxLevel: b.isHub ? FACILITIES[f].maxLevel : Math.min(2, FACILITIES[f].maxLevel), nextCost: next ? cents(next.cost * state.economy.inflationIndex) : null, nextHours: next?.hours ?? null, upkeepK: lvl > 0 ? facilityCost(f, lvl, ap.size).upkeepK : 0, building: b.construction.find((x) => x.facility === f) ? formatDate(b.construction.find((x) => x.facility === f)!.doneTick, state.epochDay) : null };
        }),
        gateCapacity: gateCapacityPerDay(state, c, b.airport),
        departuresPeak: Math.max(...deps),
        departuresWeek: deps.reduce((s, x) => s + x, 0),
        basedAircraft: based,
        manager: manager ? { name: manager.name, skill: manager.skill } : null,
        hubUpgradeCost: b.isHub ? null : baseOpenCost(state, b.airport, true) - baseOpenCost(state, b.airport, false),
        slotUtilization: slotUtilization(state, b.airport),
      };
    }),
  };
}

// ------------------------------------------------------------------ Employees

export function employees(state: WorldState, cid: string) {
  const c = co(state, cid);
  const req = requirements(state, c);
  return {
    labor: c.labor ? { pct: c.labor.pct, deadline: formatDate(c.labor.deadlineTick, state.epochDay), daysLeft: Math.max(0, Math.ceil((c.labor.deadlineTick - state.tick) / 24)) } : null,
    strikeUntil: c.strikeUntilTick > state.tick ? formatDate(c.strikeUntilTick, state.epochDay) : null,
    categories: CATEGORIES.map((k) => {
      const w = c.workforce[k];
      return {
        id: k,
        label: CATEGORY_INFO[k].label,
        hireDays: TIMING.hireDays[k],
        headcount: w.headcount,
        required: req[k],
        pipeline: w.pipeline.reduce((s, p) => s + p.count, 0),
        skill: w.skill,
        morale: w.morale,
        fatigue: w.fatigue,
        experience: w.experience,
        salaryLevel: w.salaryLevel,
        trainingLevel: w.trainingLevel,
        annualSalary: annualSalary(state, c, k),
        trainingCostDay: cents(TRAINING_COST_PER_HEAD_DAY[w.trainingLevel] * state.economy.inflationIndex * 100),
        hireFee: cents(CATEGORY_INFO[k].hireFee * state.economy.inflationIndex * 100),
        promotions: (w.promotions ?? []).reduce((s, p) => s + p.count, 0),
      };
    }),
    executives: c.executives.map((e) => ({ ...e, title: EXEC_ROLES[e.role], contractEnd: formatDate(e.contractEndDay * 24, state.epochDay, false) })),
    candidates: state.staffMarket.map((s) => ({ ...s, title: EXEC_ROLES[s.role] })),
    ops: c.ops,
    bases: Object.keys(c.bases),
  };
}

// ------------------------------------------------------------------ Finance

export function finance(state: WorldState, cid: string) {
  const c = co(state, cid);
  const bs = balanceSheet(state, c);
  const t365 = trailing(c, 365);
  const t30 = trailing(c, 30);
  const s30 = sumDays(c, 30);
  const offer = loanOffer(state, c);
  const leases = Object.values(state.aircraft)
    .filter((a) => a.companyId === c.id && a.lease)
    .map((a) => ({ aircraftId: a.id, registration: a.registration, model: MODELS[a.modelId].name, type: a.lease!.type, monthly: a.lease!.monthlyPayment, deposit: a.lease!.deposit, endDate: formatDate(a.lease!.endDay * 24, state.epochDay, false), monthsLeft: Math.max(0, Math.ceil((a.lease!.endDay - dayOf(state.tick)) / 30.4)) }));
  return {
    cash: c.cash,
    valuation: valuation(state, c),
    balance: bs,
    creditRating: c.creditRating,
    loanOffer: offer,
    loans: Object.values(state.loans).filter((l) => l.companyId === c.id).map((l) => ({ ...l, startDate: formatDate(l.startDay * 24, state.epochDay, false), remainingMonths: l.termMonths - l.monthsPaid })),
    leases,
    months: c.months.slice(-24).map((m) => ({ ...m, label: monthLabel(m.month) })),
    currentMonth: { byCategory: c.monthAcc, revenue: Object.entries(c.monthAcc).filter(([k]) => ['ticketRevenue', 'cargoRevenue', 'ancillaryRevenue', 'otherIncome'].includes(k)).reduce((s, [, v]) => s + (v ?? 0), 0) },
    kpis: {
      revenue30: t30.revenue,
      operating30: t30.operating,
      ebitda30: t30.ebitda,
      operatingMargin: t30.revenue > 0 ? t30.operating / t30.revenue : 0,
      netAnnual: t365.revenue - t365.expenses,
      debtToEquity: bs.equity > 0 ? (bs.loans + bs.financeLeases) / bs.equity : null,
      rask: s30.ask > 0 ? s30.revenue / s30.ask : 0,
      cask: s30.ask > 0 ? s30.expenses / s30.ask : 0,
      loadFactor: s30.ask > 0 ? s30.rpk / s30.ask : 0,
      yield: s30.rpk > 0 ? s30.revenue / s30.rpk : 0,
      taxLossCarry: c.taxLossCarry,
    },
    budgets: { marketingPerDay: c.marketingPerDay, researchPerDay: c.research.budgetPerDay, maintenancePolicy: c.maintenancePolicy },
    daily: c.history.slice(-90).map((h) => ({ label: formatDate(h.day * 24, state.epochDay, false), revenue: h.revenue, expenses: h.expenses, profit: h.revenue - h.expenses, operating: operatingProfitOf(h.byCategory), cash: h.cash })),
    negativeCashDays: c.negativeCashDays,
  };
}

// ------------------------------------------------------------------ Progression

export function progression(state: WorldState, cid: string) {
  const c = co(state, cid);
  const caps = getCapabilities(c);
  const mods = getModifiers(state, c);
  return {
    level: c.level,
    xp: c.xp,
    xpNext: xpForLevel(c.level),
    skillPoints: c.skillPoints,
    researchBudget: c.research.budgetPerDay,
    rpPerHour: researchPointsPerHour(state, c),
    researchSlots: researchSlots(c),
    skillSlots: skillSlots(c),
    techs: TECHS.map((t) => {
      const active = c.research.active.find((a) => a.techId === t.id);
      return { ...t, cost: cents(t.costM * 1e8 * state.economy.inflationIndex), status: c.research.completed.includes(t.id) ? 'done' : active ? 'active' : t.requires.every((r) => c.research.completed.includes(r)) ? 'available' : 'locked', progress: active ? active.progress / t.rp : 0 };
    }),
    skills: SKILLS.map((s) => {
      const cur = c.skills[s.id];
      const level = cur?.level ?? 0;
      const next = level < s.maxLevel ? skillCost(s, level + 1) : null;
      return { ...s, level, pending: cur?.pendingLevel ?? null, trainingUntil: cur?.trainingUntilTick ? formatDate(cur.trainingUntilTick, state.epochDay) : null, nextPoints: next?.points ?? null, nextCost: next ? cents(next.costK * 1e5 * state.economy.inflationIndex) : null, nextHours: next?.hours ?? null, available: s.requires.every((r) => (c.skills[r.id]?.level ?? 0) >= r.level) };
    }),
    upgrades: UPGRADES.map((u) => {
      const cur = c.upgrades[u.id];
      const level = cur?.level ?? 0;
      const next = u.levels[level];
      return { id: u.id, name: u.name, description: u.description, level, maxLevel: u.levels.length, installing: cur?.installingLevel ?? null, doneDate: cur?.doneTick ? formatDate(cur.doneTick, state.epochDay) : null, nextCost: next ? cents(next.costM * 1e8 * state.economy.inflationIndex) : null, nextUpkeepK: next?.upkeepK ?? null, nextHours: next ? levelHours(TIMING.upgradeInstallHours, level + 1) : null, nextEffects: next?.effects ?? null, nextUnlocks: next?.unlocks ?? null, requiresTech: u.requiresTech ?? null, requiresCapability: u.requiresCapability ?? null, levels: u.levels };
    }),
    capabilities: Object.entries(CAPABILITY_LABELS).map(([k, label]) => ({ id: k, label, unlocked: !!caps[k as keyof typeof caps] })),
    modifiers: mods,
    achievements: ACHIEVEMENTS.map((a) => ({ id: a.id, name: a.name, description: a.description, xp: a.xp, unlocked: c.achievements[a.id] !== undefined ? formatDate(c.achievements[a.id], state.epochDay, false) : null })),
  };
}

// ------------------------------------------------------------------ Market

export function market(state: WorldState, cid: string) {
  const c = co(state, cid);
  const caps = getCapabilities(c);
  return {
    newAircraft: AIRCRAFT_MODELS.map((m) => {
      const lease = leaseQuote(state, c, m, 0, 100, 'operating', 72);
      const fin = leaseQuote(state, c, m, 0, 100, 'finance', 120);
      return { ...m, price: newPrice(state, m), leaseMonthly: lease.monthlyPayment, leaseDeposit: lease.deposit, financeLeaseMonthly: fin.monthlyPayment, deliveryHours: deliveryHours(state, m), leaseDeliveryHours: lessorDeliveryHours(state, m), allowed: !m.requires || !!caps[m.requires], grounded: (state.groundedModels[m.id] ?? 0) > state.tick };
    }),
    used: state.usedMarket.map((l) => {
      const m = MODELS[l.modelId];
      const lease = leaseQuote(state, c, m, l.ageYears, l.condition, 'operating', 48);
      return { ...l, model: m.name, category: m.category, seatUnits: m.seatUnits, rangeKm: m.rangeKm, cargoKg: m.cargoKg, leaseMonthly: lease.monthlyPayment, leaseDeposit: lease.deposit, newPrice: newPrice(state, m), allowed: !m.requires || !!caps[m.requires], fairValue: marketValueFor(state, m, l.ageYears, l.condition) };
    }),
    bases: Object.keys(c.bases),
  };
}

// ------------------------------------------------------------------ Competitors

export function competitors(state: WorldState, cid: string) {
  return Object.values(state.companies).map((c) => {
    const fleetN = Object.values(state.aircraft).filter((a) => a.companyId === c.id).length;
    const routesN = Object.values(state.routes).filter((r) => r.companyId === c.id).length;
    const s30 = sumDays(c, 30);
    const bs = c.status === 'active' ? balanceSheet(state, c) : null;
    const share = state.marketHistory[state.marketHistory.length - 1]?.shares[c.id] ?? 0;
    return {
      id: c.id,
      name: c.name,
      code: c.code,
      color: c.color,
      isYou: c.id === cid,
      isAI: c.isAI,
      personality: c.ai?.personality ?? null,
      positioning: POSITIONING_LABEL[c.positioning],
      status: c.status,
      acquiredBy: c.acquiredBy ? (state.companies[c.acquiredBy]?.name ?? null) : null,
      hubs: Object.keys(c.bases),
      region: REGIONS[AIRPORTS[Object.keys(c.bases)[0]]?.region ?? 'NA']?.name,
      fleet: fleetN,
      routes: routesN,
      pax30: s30.pax,
      revenue30: s30.revenue,
      profit30: s30.revenue - s30.expenses,
      reputation: c.reputation.overall,
      awareness: c.awareness,
      level: c.level,
      creditRating: c.creditRating,
      valuation: c.status === 'active' ? valuation(state, c) : 0,
      debt: bs ? bs.loans + bs.financeLeases : 0,
      cash: c.cash,
      marketShare: share,
      loadFactor: s30.ask > 0 ? s30.rpk / s30.ask : 0,
      overlap: c.id === cid ? [] : routeOverlap(state, c.id, cid),
    };
  });
}

/** Weekly round trips scheduled on a route. */
function weeklyFrequency(state: WorldState, routeId: string): number {
  let n = 0;
  for (const a of Object.values(state.aircraft)) for (const rot of a.rotations) if (rot.routeId === routeId) n++;
  return n;
}

/** Airport pairs both airlines serve, with weekly frequencies and economy fares. */
function routeOverlap(state: WorldState, otherId: string, cid: string) {
  const key = (a: string, b: string) => [a, b].sort().join('-');
  const mine = new Map<string, Route>();
  for (const r of Object.values(state.routes)) if (r.companyId === cid) mine.set(key(r.origin, r.destination), r);
  const out: { pair: string; theirY: number; yourY: number; theirWeekly: number; yourWeekly: number; distanceKm: number }[] = [];
  for (const r of Object.values(state.routes)) {
    if (r.companyId !== otherId) continue;
    const m = mine.get(key(r.origin, r.destination));
    if (!m) continue;
    out.push({ pair: `${m.origin}-${m.destination}`, theirY: r.prices.Y, yourY: m.prices.Y, theirWeekly: weeklyFrequency(state, r.id), yourWeekly: weeklyFrequency(state, m.id), distanceKm: r.distanceKm });
  }
  return out.sort((a, b) => a.pair.localeCompare(b.pair));
}

// ------------------------------------------------------------------ Cargo

export function cargo(state: WorldState, cid: string) {
  const c = co(state, cid);
  const caps = getCapabilities(c);
  const cargoRoutes = routes(state, cid).map((r) => {
    const h = state.routes[r.id].history.slice(-7);
    return { id: r.id, origin: r.origin, destination: r.destination, cargoKg7: h.reduce((s, x) => s + x.cargoKg, 0), rate: r.prices.cargo };
  });
  return {
    certified: !!caps.cargoOps,
    contracts: state.cargoContracts.filter((x) => x.companyId === cid || (!x.companyId && x.expiresDay > dayOf(state.tick))).map((x) => ({ ...x, kind: x.kind ?? 'general', kindLabel: CARGO_KINDS[x.kind ?? 'general'].label, blocker: x.companyId ? null : cargoKindBlocker(c, x.kind ?? 'general', x.origin), mine: x.companyId === cid, distanceKm: pairBase(x.origin, x.destination).distanceKm, expires: formatDate(x.expiresDay * 24, state.epochDay, false), routeOpen: Object.values(state.routes).some((r) => r.companyId === cid && r.origin === x.origin && r.destination === x.destination) })),
    routes: cargoRoutes,
    totalCargoKg: c.stats.totalCargoKg,
    freighters: Object.values(state.aircraft).filter((a) => a.companyId === cid && MODELS[a.modelId].freighter).length,
  };
}

// ------------------------------------------------------------------ News, stats, economy

export function news(state: WorldState, cid: string, limit = 150) {
  return state.news
    .filter((n) => !n.private || n.companyId === cid)
    .slice(-limit)
    .reverse()
    .map((n) => ({ ...n, date: formatDate(n.tick, state.epochDay), own: n.companyId === cid }));
}

export function statistics(state: WorldState, cid: string) {
  const c = co(state, cid);
  return {
    totals: c.stats,
    onTimeRate: c.stats.onTime + c.stats.delayed > 0 ? c.stats.onTime / (c.stats.onTime + c.stats.delayed) : 1,
    daily: c.history.map((h) => ({ label: formatDate(h.day * 24, state.epochDay, false), pax: h.pax, flights: h.flights, fleet: h.fleet, loadFactor: h.ask > 0 ? h.rpk / h.ask : 0, revenue: h.revenue, expenses: h.expenses, valuation: h.valuation, cargoKg: h.cargoKg })),
    months: c.months.map((m) => ({ label: monthLabel(m.month), revenue: m.revenue, expenses: m.expenses, operatingProfit: m.operatingProfit, netProfit: m.netProfit, pax: m.pax, loadFactor: m.ask > 0 ? m.rpk / m.ask : 0 })),
    marketShare: state.marketHistory.map((m) => ({ label: formatDate(m.day * 24, state.epochDay, false), ...Object.fromEntries(Object.entries(m.shares).map(([k, v]) => [state.companies[k]?.code ?? k, +(v * 100).toFixed(2)])) })),
    companies: Object.values(state.companies).map((x) => ({ code: x.code, color: x.color, name: x.name })),
  };
}

export function economy(state: WorldState) {
  const e = state.economy;
  return {
    fuelPrice: e.fuelPrice * e.inflationIndex,
    inflationRate: e.inflationRate,
    inflationIndex: e.inflationIndex,
    baseRate: e.baseRate,
    phase: e.phase,
    cycleIndex: e.cycleIndex,
    fx: e.fx,
    regionDemand: e.regionDemand,
    carbonPrice: e.carbonPrice,
    leaseMarket: e.leaseMarket,
    maintenanceCostIndex: e.maintenanceCostIndex,
    history: e.history.slice(-365).map((h) => ({ ...h, label: formatDate(h.day * 24, state.epochDay, false) })),
    events: state.events.map((ev) => ({ ...ev, ends: formatDate(ev.endTick, state.epochDay, false) })),
  };
}

export function setupOptions() {
  return {
    packages: Object.entries(STARTING_PACKAGES).map(([id, p]) => ({ id, label: p.label, description: p.description, positioning: POSITIONING_LABEL[p.positioning] })),
    airports: AIRPORT_LIST.filter((a) => a.size >= 1).map((a) => ({ code: a.code, name: a.name, city: a.city, country: a.country, countryName: COUNTRIES[a.country].name, size: a.size, region: a.region })),
  };
}

// ------------------------------------------------------------------ Commercial (product, marketing, missions, alliances)

const FEEDBACK_LABEL: Record<FeedbackCause, string> = { delay: 'Delays', cancellation: 'Cancellations', cabin: 'Ageing cabins', condition: 'Worn aircraft', service: 'Onboard service' };

/** Lost satisfaction by cause over the last n days, with the points lost per passenger. */
function feedbackSummary(c: Company, n: number) {
  const h = c.history.slice(-n);
  const pax = h.reduce((s, x) => s + x.pax, 0);
  const sum: Partial<Record<FeedbackCause, number>> = {};
  for (const d of h) for (const [k, v] of Object.entries(d.feedback ?? {})) sum[k as FeedbackCause] = (sum[k as FeedbackCause] ?? 0) + (v ?? 0);
  return (Object.keys(FEEDBACK_LABEL) as FeedbackCause[])
    .map((k) => ({ id: k, label: FEEDBACK_LABEL[k], points: sum[k] ?? 0, perPax: pax > 0 ? (sum[k] ?? 0) / pax : 0 }))
    .sort((a, b) => b.points - a.points);
}

export function commercial(state: WorldState, cid: string) {
  const c = co(state, cid);
  const infl = state.economy.inflationIndex;
  const pe = productEffects(c);
  const paxFleet = Object.values(state.aircraft).filter((a) => a.companyId === cid && !MODELS[a.modelId].freighter).length;
  const day = dayOf(state.tick);
  const ownRoutes = Object.values(state.routes).filter((r) => r.companyId === cid);
  const served = [...new Set(ownRoutes.flatMap((r) => [r.origin, r.destination]))].sort();
  return {
    positioning: c.positioning,
    positioningLabel: POSITIONING_LABEL[c.positioning],
    product: c.product,
    defaults: DEFAULT_PRODUCT[c.positioning],
    productDefs: PRODUCT_DEFS,
    effects: { ...pe, dailyCost: Math.round(pe.perAircraftDay * paxFleet * infl) },
    paxFleet,
    refitPerItem: { seats: Math.round(60_000 * paxFleet * infl), ifeStep: Math.round(90_000 * paxFleet * infl), wifiInstall: Math.round(120_000 * paxFleet * infl) },
    satisfaction: c.satisfaction,
    satHistory: c.history.slice(-90).filter((h) => h.sat !== undefined).map((h) => ({ label: formatDate(h.day * 24, state.epochDay, false), satisfaction: h.sat! })),
    feedback30: feedbackSummary(c, 30),
    awareness: c.awareness,
    loyalty: c.loyalty,
    marketingPerDay: c.marketingPerDay,
    level: c.level,
    campaignsLaunched: c.campaignsLaunched,
    catalog: CAMPAIGNS.map((d) => ({ ...d, costPerDay: cents(d.costKPerDay * 1000 * infl * 100), setupCost: cents(d.costKPerDay * 1000 * infl * 100) * 7, locked: c.level < d.minLevel })),
    active: c.campaigns.map((cp) => {
      const def = CAMPAIGN_BY_ID[cp.defId];
      const route = cp.kind === 'route' && cp.target ? state.routes[cp.target] : undefined;
      return {
        ...cp,
        name: def?.name ?? cp.defId,
        targetLabel: route ? `${route.origin}-${route.destination}` : cp.target ? `${AIRPORTS[cp.target]?.city ?? cp.target} (${cp.target})` : 'Whole network',
        daysLeft: cp.endDay - day,
        progress: (day - cp.startDay) / Math.max(1, cp.endDay - cp.startDay),
      };
    }),
    routes: ownRoutes.map((r) => ({ id: r.id, label: `${r.origin}-${r.destination}` })),
    airports: served.map((code) => ({ code, label: `${AIRPORTS[code].city} (${code})` })),
  };
}

export function missions(state: WorldState, cid: string) {
  const c = co(state, cid);
  const day = dayOf(state.tick);
  const b = c.missions;
  const fmt = (m: (typeof b.active)[number]) => ({ ...m, daysLeft: m.deadlineDay !== undefined ? m.deadlineDay - day : m.offerExpiresDay - day, ratio: m.target > 0 ? Math.min(1, Math.max(0, m.progress / m.target)) : 1 });
  return {
    offers: b.offers.map(fmt),
    active: b.active.map(fmt),
    log: [...b.log].reverse().map((l) => ({ ...l, date: formatDate(l.day * 24, state.epochDay, false) })),
    completed: b.completed,
    failed: b.failed,
    nextRefreshIn: Math.max(0, b.nextRefreshDay - day),
    maxActive: 3,
  };
}

export function alliances(state: WorldState, cid: string) {
  const c = co(state, cid);
  const day = dayOf(state.tick);
  const reasons = allianceEligibility(state, c);
  return {
    mine: c.allianceId,
    eligible: reasons.length === 0,
    reasons,
    rules: { ...ALLIANCE_RULES, joinFee: Math.round(ALLIANCE_RULES.joinFee * state.economy.inflationIndex) },
    myDues: allianceDues(state, c),
    cooldownDays: Math.max(0, c.allianceCooldownDay - day),
    partnerBases: [...partnerAirports(state, c)].sort(),
    alliances: state.alliances.map((al) => {
      const members = al.members
        .map((m) => state.companies[m])
        .filter(Boolean)
        .map((m) => {
          const fleet = Object.values(state.aircraft).filter((a) => a.companyId === m.id).length;
          const routes = Object.values(state.routes).filter((r) => r.companyId === m.id).length;
          return { id: m.id, name: m.name, code: m.code, color: m.color, isAI: m.isAI, fleet, routes, bases: Object.keys(m.bases), reputation: m.reputation.overall, joinedDay: al.joined[m.id] ?? 0, joined: formatDate((al.joined[m.id] ?? 0) * 24, state.epochDay, false) };
        });
      const airports = new Set<string>();
      for (const r of Object.values(state.routes)) if (al.members.includes(r.companyId)) { airports.add(r.origin); airports.add(r.destination); }
      return {
        id: al.id,
        name: al.name,
        color: al.color,
        motto: al.motto,
        members,
        full: al.members.length >= ALLIANCE_RULES.maxMembers,
        fleet: members.reduce((s, m) => s + m.fleet, 0),
        routes: members.reduce((s, m) => s + m.routes, 0),
        destinations: airports.size,
      };
    }),
  };
}

// ------------------------------------------------------------------ Flight detail (dispatch release)

const PHASE_ORDER = ['scheduled', 'planned', 'released', 'boarding', 'offblock', 'taxi', 'airborne', 'landed', 'onblock', 'turnaround'] as const;

export function flightDetail(state: WorldState, cid: string, flightId: string) {
  const c = co(state, cid);
  const f = state.flightsToday.find((x) => x.id === flightId);
  if (!f || f.companyId !== c.id) throw new GameError('Flight not found (only today\'s flights are kept).');
  const ac = state.aircraft[f.aircraftId];
  const m = ac ? MODELS[ac.modelId] : undefined;
  const MIN = 60_000;
  const editable = f.phase === 'scheduled' || f.phase === 'planned';
  // Before release the plan is a live preview; after it, the stored release.
  const release = f.release && !editable ? f.release : ac ? planFlight(state, c, ac, f, f.dispatch) : null;
  const turn = f.turn ?? (ac && editable ? turnaroundPlan(state, c, ac, f).tasks : null);
  const t = flightTimes(f);
  const turnMin = ac ? turnaroundMinutes(state, c, MODELS[ac.modelId], f.to) : 0;
  const plannedAt: Record<string, number> = {
    scheduled: f.std - FLIGHT_TIMING.planBeforeMin * MIN - 1,
    planned: f.std - FLIGHT_TIMING.planBeforeMin * MIN,
    released: f.std - FLIGHT_TIMING.releaseBeforeMin * MIN,
    boarding: turn?.find((x) => x.key === 'board')?.start ?? f.std - 30 * MIN,
    offblock: t.offblock,
    taxi: t.offblock + FLIGHT_TIMING.pushbackMin * MIN,
    airborne: t.airborne,
    landed: t.landed,
    onblock: t.onblock,
    turnaround: t.onblock,
  };
  const reached = f.phase === 'cancelled' ? -1 : f.phase === 'completed' ? PHASE_ORDER.length : PHASE_ORDER.indexOf(f.phase as (typeof PHASE_ORDER)[number]);
  const phases = PHASE_ORDER.map((p, i) => ({
    key: p,
    label: PHASE_LABEL[p],
    at: f.times[p] ?? (p === 'scheduled' ? null : plannedAt[p]),
    actual: f.times[p] !== undefined,
    state: (i < reached ? 'done' : i === reached ? 'current' : 'pending') as 'done' | 'current' | 'pending',
  }));
  const turnaroundDone = f.times.completed ?? t.onblock + turnMin * MIN;
  const seats = f.seats.F + f.seats.J + f.seats.Y;
  const pax = f.pax.F + f.pax.J + f.pax.Y;
  const age = ac ? aircraftAge(state, ac) : 0;
  const est = ac && !f.result ? flightCosts(state, c, ac.modelId, age, ac.condition, f.from, f.to, f.distanceKm, f.blockMin, f.pax, seats, f.cargoKg, release?.fuel.burn) : null;
  const revenue = f.revenue + f.cargoRevenue + f.ancillary;
  const distribution = est ? cents(f.revenue * 0.09 * (1 - getModifiers(state, c).adminCost)) : 0;
  return {
    id: f.id,
    flightNo: flightNumber(c.code, f),
    from: f.from,
    to: f.to,
    fromName: AIRPORTS[f.from]?.name ?? f.from,
    toName: AIRPORTS[f.to]?.name ?? f.to,
    fromCity: AIRPORTS[f.from]?.city ?? f.from,
    toCity: AIRPORTS[f.to]?.city ?? f.to,
    distanceKm: Math.round(f.distanceKm),
    registration: ac?.registration ?? '',
    model: m?.name ?? '',
    modelId: ac?.modelId ?? '',
    perfSource: ac ? PERFORMANCE[ac.modelId].src : 'e',
    perfNote: ac ? PERFORMANCE[ac.modelId].note ?? null : null,
    aircraftAt: ac ? (ac.inFlight ? 'in flight' : ac.loc ?? ac.base) : null,
    std: f.std,
    sta: f.sta,
    etd: t.offblock,
    eta: t.onblock,
    blockMin: f.blockMin,
    phase: f.phase,
    phaseLabel: f.waitingAircraft ? 'Waiting for aircraft' : PHASE_LABEL[f.phase],
    waitingAircraft: !!f.waitingAircraft,
    status: f.status,
    delayMin: f.delayMin,
    delayCauses: f.delayCauses ?? [],
    cancelReason: f.cancelReason ?? null,
    blocks: f.blocks ?? [],
    hold: f.hold ?? null,
    diverted: f.diverted ?? null,
    issue: f.issueId ? (() => { const i = issuesOf(c).find((x) => x.id === f.issueId); return i ? { id: i.id, title: i.title, waiting: i.waiting, decideBy: i.decideBy } : null; })() : null,
    crew: {
      pilots: f.pilots ?? null,
      pairs: (f.crew ?? []).map((id) => {
        const t = teamsOf(c).find((x) => x.id === id);
        return t ? { id: t.id, base: t.base, rating: t.rating, dutyStart: t.dutyStart || null, sectors: t.sectors, discretionMin: t.discretionMin ?? 0 } : { id, base: '', rating: '', dutyStart: null, sectors: 0, discretionMin: 0 };
      }),
    },
    restrictions: ac ? aircraftPerformance(ac).restrictions : [],
    phases,
    turnaroundDone,
    editable,
    dispatch: f.dispatch ?? {},
    policy: c.dispatch ?? { costIndex: DISPATCH.defaultCostIndex, extraFuelMin: 0 },
    maxFL: ac ? PERFORMANCE[ac.modelId].maxFL : 0,
    release,
    turn,
    load: { seats, pax, paxByClass: f.pax, seatsByClass: f.seats, cargoKg: Math.round(f.cargoKg), offload: f.offload ?? null },
    money: f.result
      ? { final: true, revenue: f.result.revenue, costs: f.result.costs, profit: f.result.profit }
      : est
        ? {
            final: false,
            revenue,
            costs: { fuel: est.fuel, carbon: est.carbon, airportFees: est.airportFees, navigation: est.navigation, handling: est.handling, catering: est.catering, maintenance: est.maintenance, distribution },
            profit: revenue - est.total - distribution,
          }
        : null,
    rules: {
      paxMassKg: DISPATCH.paxMassKg,
      bagMassKg: DISPATCH.bagMassKg,
      contingencyPct: DISPATCH.contingencyPct,
      finalReserveMin: DISPATCH.finalReserveMin,
      lateMin: DISPATCH.lateMin,
    },
  };
}

// ------------------------------------------------------------------ Aircraft parts (3D view)

type PartStat = { key: string; label: string; value: number; unit: string; better: 'lower' | 'higher' | 'none' };

/** Numbers shown for a part group; the same list gives before/after for an option. */
function partStats(state: WorldState, ac: Aircraft, part: PartGroup): PartStat[] {
  const p = aircraftPerformance(ac);
  const m = MODELS[ac.modelId];
  if (part === 'gear') {
    return [
      { key: 'cycles', label: 'Cycles since gear overhaul', value: Math.round(gearCycles(ac)), unit: `/ ${PART_LIFE.gearOverhaulCycles.toLocaleString('en-US')}`, better: 'lower' },
      { key: 'cool', label: 'Brake cooling after a heavy landing', value: brakeCoolingMin(ac, 0.95, 3000, 15), unit: 'min', better: 'lower' },
      { key: 'oew', label: 'Operating empty weight', value: Math.round(p.oewT * 1000), unit: 'kg', better: 'lower' },
      { key: 'maint', label: 'Maintenance cost per flight', value: Math.round(p.maintenance * 1000) / 10, unit: '% vs standard', better: 'lower' },
    ];
  }
  if (part === 'engine') {
    return [
      { key: 'hours', label: 'Hours since shop visit', value: Math.round(engineHours(ac)), unit: `/ ${PART_LIFE.engineShopVisitFH.toLocaleString('en-US')}`, better: 'lower' },
      { key: 'burn', label: 'Fuel burn vs new standard engines', value: Math.round((p.burnFactor - 1) * 1000) / 10, unit: '%', better: 'lower' },
      { key: 'runway', label: 'Take-off runway needed (MTOW, 15 C)', value: Math.round(m.runwayM * p.runwayFactor), unit: 'm', better: 'lower' },
      { key: 'wear', label: 'Engine wear rate', value: Math.round(p.wearFactor * 100), unit: '% of standard', better: 'lower' },
    ];
  }
  return [
    { key: 'fuel', label: 'Usable fuel', value: Math.round(p.fuelKg), unit: 'kg', better: 'higher' },
    { key: 'cargo', label: 'Cargo hold capacity', value: Math.round(p.cargoKg), unit: 'kg', better: 'higher' },
    { key: 'oew', label: 'Operating empty weight', value: Math.round(p.oewT * 1000), unit: 'kg', better: 'lower' },
    { key: 'endurance', label: 'Endurance with full tanks (cruise)', value: Math.round((p.fuelKg / (cruiseFlowKgMin(m) * p.burnFactor)) / 6) / 10, unit: 'h', better: 'higher' },
  ];
}

function partCondition(ac: Aircraft, part: PartGroup): number | null {
  if (part === 'engine') return clamp(1 - engineHours(ac) / PART_LIFE.engineShopVisitFH, 0, 1);
  if (part === 'gear') return clamp(1 - gearCycles(ac) / PART_LIFE.gearOverhaulCycles, 0, 1);
  return null;
}

/** Parts, condition, installed modifications and options for one aircraft. */
export function aircraftParts(state: WorldState, cid: string, aircraftId: string) {
  const c = state.companies[cid];
  const ac = state.aircraft[aircraftId];
  if (!c || !ac || ac.companyId !== cid) throw new GameError('Aircraft not found.');
  const options = modsForModel(ac.modelId);
  const installed = ac.mods ?? [];
  const committed = aircraftCommitted(state, ac);
  const work = ac.work ? { ...ac.work, name: MOD_BY_ID[ac.work.optionId]?.name ?? workLabel(ac), part: MOD_BY_ID[ac.work.optionId]?.part ?? null } : null;
  return {
    id: ac.id,
    registration: ac.registration,
    modelId: ac.modelId,
    model: MODELS[ac.modelId].name,
    color: c.color,
    status: ac.status,
    location: ac.inFlight ? null : ac.loc ?? ac.base,
    inFlight: !!ac.inFlight,
    flightHours: Math.round(ac.flightHours),
    cycles: ac.cycles,
    work,
    supported: options.length > 0,
    engineers: { spare: Math.max(0, spareEngineers(state, c)), headcount: c.workforce.engineers.headcount },
    parts: PART_GROUPS.map((g) => {
      const stats = partStats(state, ac, g.id);
      const mine = options.filter((o) => o.part === g.id);
      return {
        id: g.id,
        label: g.label,
        condition: partCondition(ac, g.id),
        level: 1 + mine.filter((o) => installed.includes(o.id)).length,
        maxLevel: 1 + mine.filter((o) => !o.effects.resetEngine).length,
        installed: mine.filter((o) => installed.includes(o.id)).map((o) => o.name),
        stats,
        options: mine.map((o) => {
          const trial: Aircraft = o.effects.resetEngine ? { ...ac, engineWearFH: 0 } : { ...ac, mods: [...installed, o.id] };
          const after = partStats(state, trial, g.id);
          const chk = checkMod(state, c, ac, o, committed);
          const tech = o.research ? TECH_BY_ID[o.research] : null;
          return {
            id: o.id,
            name: o.name,
            description: o.description,
            service: !!o.effects.resetEngine,
            installed: !o.effects.resetEngine && installed.includes(o.id),
            inProgress: ac.work?.optionId === o.id,
            cost: modCost(state, o),
            downtimeHours: o.downtimeHours,
            engineers: o.engineers,
            research: tech ? { id: tech.id, name: tech.name, done: c.research.completed.includes(tech.id) } : null,
            changes: stats.map((s, i) => ({ label: s.label, unit: s.unit, before: s.value, after: after[i].value, better: s.better })).filter((x) => x.before !== x.after),
            requirements: chk.requirements,
            canInstall: chk.ok,
            src: o.src,
            note: o.note,
          };
        }),
      };
    }),
  };
}

// ------------------------------------------------------------------ Operations control

const DESK_LABEL: Record<OpsDesk, string> = { dispatch: 'Dispatch', crew: 'Crew control', maintenance: 'Maintenance control' };

function teamState(t: CrewTeam, now: number): { key: string; label: string } {
  if (t.status === 'training') return { key: 'training', label: 'Type rating course' };
  if (t.status === 'off') return { key: 'off', label: 'Sick or off' };
  if (t.flightId) return { key: 'duty', label: 'On duty' };
  if (restEnd(t) > now) return { key: 'rest', label: 'Resting' };
  if (t.status === 'standby') return { key: 'standby', label: 'Standby' };
  return { key: 'ready', label: 'Available' };
}

/** Decisions, crew, maintenance and desk staffing for the Operations Control screen. */
export function opsControl(state: WorldState, cid: string) {
  const c = co(state, cid);
  const now = state.now;
  const req = requirements(state, c);
  const flightNo = (id?: string) => {
    const f = id ? state.flightsToday.find((x) => x.id === id) : undefined;
    return f ? { flightId: f.id, flightNo: flightNumber(c.code, f), route: `${f.from}-${f.to}`, std: f.std } : null;
  };
  const issues = issuesOf(c)
    .slice()
    .sort((a, b) => (a.resolved ? 1 : 0) - (b.resolved ? 1 : 0) || (a.resolved ? b.createdAt - a.createdAt : a.decideBy - b.decideBy))
    .slice(0, 60)
    .map((i) => ({
      id: i.id,
      kind: i.kind,
      desk: i.desk,
      deskLabel: DESK_LABEL[i.desk],
      title: i.title,
      detail: i.detail,
      createdAt: i.createdAt,
      decideBy: i.decideBy,
      waiting: i.waiting,
      flight: flightNo(i.flightId),
      registration: i.aircraftId ? state.aircraft[i.aircraftId]?.registration ?? '' : '',
      options: i.options.map((o) => ({ key: o.key, label: o.label, detail: o.detail, cost: o.cost, delayMin: o.delayMin, recommended: !!o.recommended })),
      resolved: i.resolved ?? null,
    }));
  const desks = (Object.keys(DESK_STAFF) as OpsDesk[]).map((d) => {
    const cat = DESK_STAFF[d];
    const w = c.workforce[cat];
    const q = deskQuality(state, c, d);
    return { desk: d, label: DESK_LABEL[d], category: cat, staffLabel: CATEGORY_INFO[cat].label, headcount: w?.headcount ?? 0, required: req[cat], skill: Math.round(w?.skill ?? 0), quality: q, responseMin: q > 0 ? responseMin(q) : null };
  });
  // Crew pairs grouped by base and type rating.
  const teams = teamsOf(c);
  const groups = new Map<string, { base: string; rating: string; total: number; ready: number; standby: number; duty: number; rest: number; training: number; off: number; away: number }>();
  for (const t of teams) {
    const k = `${t.base}|${t.rating}`;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { base: t.base, rating: t.rating, total: 0, ready: 0, standby: 0, duty: 0, rest: 0, training: 0, off: 0, away: 0 }));
    g.total++;
    g[teamState(t, now).key as 'ready' | 'standby' | 'duty' | 'rest' | 'training' | 'off']++;
    if (t.loc !== t.base) g.away++;
  }
  const pairs = teams
    .slice()
    .sort((a, b) => (a.base < b.base ? -1 : a.base > b.base ? 1 : a.rating < b.rating ? -1 : a.rating > b.rating ? 1 : a.id < b.id ? -1 : 1))
    .slice(0, 300)
    .map((t) => {
      const st = teamState(t, now);
      return {
        id: t.id,
        base: t.base,
        rating: t.rating,
        loc: t.loc,
        state: st.key,
        stateLabel: st.label,
        registration: t.aircraftId ? state.aircraft[t.aircraftId]?.registration ?? '' : '',
        flight: flightNo(t.flightId),
        dutyStart: t.dutyStart || null,
        dutyEnd: t.dutyEnd || null,
        sectors: t.sectors,
        pilots: t.pilots,
        discretionMin: t.discretionMin ?? 0,
        restUntil: restEnd(t) > now ? restEnd(t) : null,
        freeAt: t.freeAt > now ? t.freeAt : null,
        duty7h: Math.round(duty7Min(t, now) / 6) / 10,
      };
    });
  // Maintenance: checks, defects and work per aircraft.
  const fleetRows = Object.values(state.aircraft)
    .filter((a) => a.companyId === c.id && a.status !== 'delivering')
    .sort((a, b) => (a.registration < b.registration ? -1 : 1))
    .map((ac) => {
      const at = ac.loc ?? ac.base;
      const check = (type: 'A' | 'C') => {
        const site = ac.inFlight ? null : siteAt(state, c, at, type === 'A' ? CHECKS.aCheckEngineers : CHECKS.cCheckEngineers);
        return {
          share: Math.round(checkDueShare(state, ac, type) * 1000) / 1000,
          text: checkDueText(state, ac, type),
          site: site ? { third: site.third, cost: checkCost(state, ac, type, site.third), hours: checkHours(state, c, ac, type, site.third) } : null,
        };
      };
      return {
        id: ac.id,
        registration: ac.registration,
        model: MODELS[ac.modelId].name,
        location: ac.inFlight ? null : at,
        inFlight: !!ac.inFlight,
        status: ac.status,
        flightHours: Math.round(ac.flightHours),
        cycles: ac.cycles,
        a: check('A'),
        c: check('C'),
        lastDailyAt: ac.lastDailyAt ?? null,
        work: ac.work ? { kind: ac.work.kind ?? 'mod', label: workLabel(ac), airport: ac.work.airport, startAt: ac.work.startAt, doneAt: ac.work.doneAt, third: !!ac.work.third } : null,
        defects: (ac.defects ?? []).map((d) => {
          const def = defectDef(d);
          const plan = !ac.inFlight && !ac.work && !d.pending ? repairPlan(state, c, ac, d) : null;
          return {
            id: d.id,
            name: def?.name ?? d.code,
            ata: def?.ata ?? '',
            mel: def?.mel ?? null,
            melDays: def?.mel ? MEL_DAYS[def.mel] : null,
            foundAt: d.foundAt,
            airport: d.airport,
            dueAt: d.dueAt ?? null,
            pending: !!d.pending,
            repair: plan ? { cost: plan.cost, doneAt: plan.doneAt, partsShipped: plan.partsShipped, contractor: plan.contractor } : null,
          };
        }),
      };
    });
  return {
    now,
    policy: policyOf(c),
    desks,
    issues,
    waiting: issues.filter((i) => !i.resolved && i.waiting === 'player').length,
    crew: {
      pilots: c.workforce.pilots.headcount,
      firstOfficers: c.workforce.firstOfficers.headcount,
      pairsTarget: crewPairsTarget(c),
      pairs: teams.length,
      groups: [...groups.values()].sort((a, b) => b.total - a.total || (a.base < b.base ? -1 : 1)),
      list: pairs,
    },
    maintenance: {
      engineers: { headcount: c.workforce.engineers.headcount, spare: Math.max(0, spareEngineers(state, c)) },
      fleet: fleetRows,
    },
  };
}
