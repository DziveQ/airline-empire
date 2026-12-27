/**
 * AIManager. AI airlines observe the same information a player can see
 * (route estimator, their own finances) and act only through
 * executeCommand, so they obey exactly the same economic rules.
 */
import type { AIProfile, Company, Positioning, Route, WorldState } from '../types';
import { AIRPORT_LIST, AIRPORTS } from '../data/airports';
import { MODELS, presetConfig, type AircraftModel } from '../data/aircraft';
import { TECHS, UPGRADES, FACILITIES, facilityCost, type FacilityId } from '../data/progression';
import { cents } from '../core/money';
import { dayOf } from '../core/time';
import { nextRandom, pick, randInt, chance } from '../core/rng';
import { executeCommand, startCCheck, type Command } from '../commands';
import { estimateRoute } from './estimate';
import { pairBase, distanceBetween, referenceFares } from './demand';
import { hasCapability } from './modifiers';
import { balanceSheet, trailing, loanOffer } from './finance';
import { requirements, CATEGORIES } from './workforce';
import { leaseQuote, newPrice, cCheckDue, cCheckCost } from './fleet';
import { LONG_HAUL_KM, weeklyBusyMinutes, weeklyCapMinutes } from './schedule';
import { POSITIONING_PRICE } from './company';
import { pushNews } from './ledger';
import { attemptTakeover } from './corporate';

export interface Personality {
  id: string;
  label: string;
  positioning: Positioning;
  priceFactor: number;
  growth: number;
  maxDebtRatio: number;
  cashReserveDays: number;
  categories: string[];
  configPreset: AIProfile['configPreset'];
  minRouteKm: number;
  maxRouteKm: number;
  leasePreference: number;
  startTech: string[];
  cashM: [number, number];
  hubMinSize: number;
}

export const PERSONALITIES: Record<string, Personality> = {
  aggressive_lcc: { id: 'aggressive_lcc', label: 'Aggressive Low-Cost', positioning: 'ultra_low_cost', priceFactor: 0.82, growth: 0.9, maxDebtRatio: 0.75, cashReserveDays: 25, categories: ['narrowbody'], configPreset: 'high_density', minRouteKm: 250, maxRouteKm: 3500, leasePreference: 0.85, startTech: [], cashM: [120, 220], hubMinSize: 3 },
  premium_intl: { id: 'premium_intl', label: 'Premium International', positioning: 'premium', priceFactor: 1.1, growth: 0.55, maxDebtRatio: 0.6, cashReserveDays: 60, categories: ['widebody', 'narrowbody'], configPreset: 'business', minRouteKm: 900, maxRouteKm: 14000, leasePreference: 0.5, startTech: ['ops1', 'ops2', 'ps1'], cashM: [450, 800], hubMinSize: 5 },
  regional: { id: 'regional', label: 'Regional', positioning: 'standard', priceFactor: 1.0, growth: 0.45, maxDebtRatio: 0.5, cashReserveDays: 45, categories: ['turboprop', 'regional'], configPreset: 'economy', minRouteKm: 150, maxRouteKm: 1600, leasePreference: 0.6, startTech: [], cashM: [60, 110], hubMinSize: 2 },
  conservative: { id: 'conservative', label: 'Financially Conservative', positioning: 'standard', priceFactor: 1.03, growth: 0.3, maxDebtRatio: 0.35, cashReserveDays: 120, categories: ['narrowbody'], configPreset: 'economy', minRouteKm: 400, maxRouteKm: 5000, leasePreference: 0.3, startTech: [], cashM: [200, 350], hubMinSize: 4 },
  lcc: { id: 'lcc', label: 'Low-Cost', positioning: 'low_cost', priceFactor: 0.9, growth: 0.7, maxDebtRatio: 0.65, cashReserveDays: 35, categories: ['narrowbody'], configPreset: 'high_density', minRouteKm: 300, maxRouteKm: 4200, leasePreference: 0.75, startTech: [], cashM: [140, 240], hubMinSize: 3 },
  flag_carrier: { id: 'flag_carrier', label: 'Flag Carrier', positioning: 'standard', priceFactor: 1.04, growth: 0.55, maxDebtRatio: 0.6, cashReserveDays: 60, categories: ['narrowbody', 'widebody'], configPreset: 'balanced', minRouteKm: 400, maxRouteKm: 12000, leasePreference: 0.5, startTech: ['ops1', 'ops2'], cashM: [400, 700], hubMinSize: 4 },
  cargo: { id: 'cargo', label: 'Cargo Specialist', positioning: 'standard', priceFactor: 0.95, growth: 0.4, maxDebtRatio: 0.55, cashReserveDays: 50, categories: ['freighter'], configPreset: 'economy', minRouteKm: 800, maxRouteKm: 9000, leasePreference: 0.6, startTech: ['log1', 'ops1'], cashM: [150, 260], hubMinSize: 4 },
};

export function aiProfileFor(p: Personality, day: number): AIProfile {
  return {
    personality: p.id,
    priceFactor: p.priceFactor,
    growth: p.growth,
    maxDebtRatio: p.maxDebtRatio,
    cashReserveDays: p.cashReserveDays,
    categories: p.categories,
    configPreset: p.configPreset,
    minRouteKm: p.minRouteKm,
    maxRouteKm: p.maxRouteKm,
    leasePreference: p.leasePreference,
    lastExpansionDay: day,
    lastReviewDay: day,
  };
}

function run(state: WorldState, c: Company, cmd: Command) {
  return executeCommand(state, c.id, cmd);
}

function dailyBurn(c: Company): number {
  const t = trailing(c, 30);
  return t.days > 0 ? t.expenses / t.days : 0;
}

function candidateModels(state: WorldState, c: Company, dist: number): AircraftModel[] {
  const ai = c.ai!;
  const ok = Object.values(MODELS).filter((m) => {
    if (!ai.categories.includes(m.category)) return false;
    if (!m.inProduction) return false;
    if (m.rangeKm < dist * 1.03) return false;
    if (m.requires && !hasCapability(c, m.requires)) return false;
    if (m.category === 'jumbo') return false;
    return true;
  });
  // Keep the most efficient model per size class so the estimator runs a
  // bounded number of times however large the catalog grows.
  const best = new Map<string, { m: AircraftModel; cost: number }>();
  for (const m of ok) {
    const cap = m.freighter ? m.cargoKg / 100 : m.seatUnits;
    const key = `${m.freighter ? 'f' : 'p'}${Math.round(Math.log2(Math.max(8, cap)) * 2)}`;
    const cost = (m.fuelKgPerKm * 1.2 + m.maintPerHour / 1500 + m.priceM / 60) / cap / m.reliability;
    const cur = best.get(key);
    if (!cur || cost < cur.cost) best.set(key, { m, cost });
  }
  return ok.filter((m) => [...best.values()].some((b) => b.m === m));
}

interface Plan {
  origin: string;
  destination: string;
  modelId: string;
  freq: number;
  profit: number;
}

/** Find the best new route from the company's bases using the shared estimator. */
export function findExpansion(state: WorldState, c: Company, maxCandidates = 10): Plan | null {
  const ai = c.ai!;
  const own = new Set(Object.values(state.routes).filter((r) => r.companyId === c.id).map((r) => `${r.origin}-${r.destination}`));
  let best: Plan | null = null;
  const maxKm = hasCapability(c, 'longHaul') ? ai.maxRouteKm : Math.min(ai.maxRouteKm, LONG_HAUL_KM);
  for (const base of Object.keys(c.bases)) {
    const cands: { code: string; score: number; d: number }[] = [];
    for (const a of AIRPORT_LIST) {
      if (a.code === base || !state.airports[a.code].open) continue;
      if (own.has(`${base}-${a.code}`)) continue;
      const d = distanceBetween(base, a.code);
      if (d < ai.minRouteKm || d > maxKm) continue;
      const pb = pairBase(base, a.code);
      const total = Object.values(pb.segs).reduce((s, x) => s + x, 0) + (ai.categories.includes('freighter') ? pb.cargoKg / 50 : 0);
      // Prefer markets without heavy existing competition.
      const competitors = Object.values(state.routes).filter((r) => (r.origin === base && r.destination === a.code) || (r.origin === a.code && r.destination === base)).length;
      cands.push({ code: a.code, score: (total / (1 + competitors * 0.8)) * (0.85 + nextRandom(state.rng) * 0.3), d });
    }
    cands.sort((x, y) => y.score - x.score);
    for (const cand of cands.slice(0, maxCandidates)) {
      for (const m of candidateModels(state, c, cand.d)) {
        if (AIRPORTS[cand.code].runwayM < m.runwayM || AIRPORTS[base].runwayM < m.runwayM) continue;
        const config = presetConfig(m, ai.configPreset);
        const ref = referenceFares(cand.d);
        const f = ai.priceFactor * state.economy.inflationIndex;
        const prices = { F: cents(ref.F * f * 100), J: cents(ref.J * f * 100), Y: cents(ref.Y * f * 100), cargo: cents(ref.cargo * ai.priceFactor * 100) };
        const blockH = (30 + (cand.d / m.speedKmh) * 60) / 60;
        const rotH = blockH * 2 + 1.5;
        const maxFreq = Math.max(1, Math.min(21, Math.floor(120 / rotH)));
        for (const freq of [...new Set([Math.min(7, maxFreq), maxFreq])]) {
          const est = estimateRoute(state, c, base, cand.code, m.id, freq, { prices, config });
          if (!est.feasible) continue;
          if (est.loadFactor < 0.55) continue;
          const score = est.profitWeek;
          if (!best || score > best.profit) best = { origin: base, destination: cand.code, modelId: m.id, freq, profit: score };
        }
      }
    }
  }
  return best && best.profit > 0 ? best : null;
}

function acquire(state: WorldState, c: Company, model: AircraftModel, base: string, instant: boolean): string | null {
  const ai = c.ai!;
  const price = newPrice(state, model);
  const bs = balanceSheet(state, c);
  const debtRatio = bs.totalAssets > 0 ? bs.totalLiabilities / bs.totalAssets : 1;
  const reserve = dailyBurn(c) * ai.cashReserveDays;
  let res;
  const wantLease = nextRandom(state.rng) < ai.leasePreference;
  if (!wantLease && c.cash - price > reserve) {
    res = run(state, c, { type: 'fleet.buyNew', modelId: model.id, preset: ai.configPreset, base, financing: 'cash' });
  } else if (!wantLease && debtRatio < ai.maxDebtRatio && c.cash - price * 0.2 > reserve && loanOffer(state, c).maxAmount > price) {
    res = run(state, c, { type: 'fleet.buyNew', modelId: model.id, preset: ai.configPreset, base, financing: 'loan', downPaymentPct: 0.2 });
  } else {
    res = run(state, c, { type: 'fleet.lease', modelId: model.id, leaseType: 'operating', termMonths: 96, preset: ai.configPreset, base });
  }
  if (!res.ok) return null;
  const id = res.data?.aircraftId as string;
  if (instant && id) {
    const ac = state.aircraft[id];
    ac.status = 'active';
    ac.statusUntilTick = state.tick;
    // Established airlines start with a mixed-age fleet.
    const age = randInt(state.rng, 0, 12);
    ac.builtDay -= age * 365;
    ac.condition = Math.max(60, 98 - age * 2);
    if (ac.lease) ac.lease.startDay = dayOf(state.tick);
  }
  return id;
}

/** Try to grow by one route + aircraft. Returns true on success. */
export function aiExpand(state: WorldState, c: Company, instant = false): boolean {
  const plan = findExpansion(state, c, instant ? 14 : 8);
  if (!plan) return false;
  const model = MODELS[plan.modelId];
  const quote = leaseQuote(state, c, model, 0, 100, 'operating', 96);
  if (c.cash < quote.deposit * 1.5 + dailyBurn(c) * 10) return false;
  const routeRes = run(state, c, { type: 'route.open', origin: plan.origin, destination: plan.destination });
  if (!routeRes.ok) return false;
  const routeId = routeRes.data!.routeId as string;
  const ref = referenceFares(distanceBetween(plan.origin, plan.destination));
  const f = c.ai!.priceFactor * state.economy.inflationIndex;
  run(state, c, { type: 'route.setPrices', routeId, F: cents(ref.F * f * 100), J: cents(ref.J * f * 100), Y: cents(ref.Y * f * 100), cargo: cents(ref.cargo * c.ai!.priceFactor * 100) });
  const acId = acquire(state, c, model, plan.origin, instant);
  if (!acId) {
    run(state, c, { type: 'route.close', routeId });
    return false;
  }
  const sch = run(state, c, { type: 'schedule.add', aircraftId: acId, routeId, count: plan.freq, preferredHour: randInt(state.rng, 6, 9) });
  if (!sch.ok) {
    run(state, c, { type: 'route.close', routeId });
  }
  return true;
}

/** How much an AI airline cuts its economy fare when a rival undercuts it, by personality. */
const FARE_WAR_TARGET: Record<string, number> = { aggressive_lcc: 0.97, lcc: 0.99, regional: 1.03, flag_carrier: 1.1, premium_intl: 1.15, conservative: 1.05, cargo: 1.1 };

/** The cheapest rival on the same airport pair, if it undercuts us enough to answer. */
export function fareResponse(state: WorldState, c: Company, r: Route, lf: number): { k: number; rival: Company; rivalY: number } | null {
  let best: Route | null = null;
  for (const o of Object.values(state.routes)) {
    if (o.companyId === c.id || state.companies[o.companyId]?.status !== 'active') continue;
    const same = (o.origin === r.origin && o.destination === r.destination) || (o.origin === r.destination && o.destination === r.origin);
    if (same && (!best || o.prices.Y < best.prices.Y || (o.prices.Y === best.prices.Y && o.id < best.id))) best = o;
  }
  if (!best || best.prices.Y >= r.prices.Y * 0.92 || lf >= 0.85) return null;
  const personality = c.ai?.personality ?? 'regional';
  if (personality === 'conservative' && lf >= 0.7) return null;
  const target = best.prices.Y * (FARE_WAR_TARGET[personality] ?? 1.03);
  if (target >= r.prices.Y) return null;
  // At most a 15% cut per weekly review.
  return { k: Math.max(0.85, target / r.prices.Y), rival: state.companies[best.companyId], rivalY: best.prices.Y };
}

/** News when an AI airline prices at or below a rival on a shared route (at most every 60 days per pair). */
function announceFareWar(state: WorldState, c: Company, r: Route, rival: Company, y: number, rivalY: number): void {
  const ai = c.ai!;
  const key = [r.origin, r.destination].sort().join('-');
  const day = dayOf(state.tick);
  ai.fareWars ??= {};
  if (day - (ai.fareWars[key] ?? -999) < 60) return;
  ai.fareWars[key] = day;
  pushNews(state, { category: 'competitor', headline: `${c.name} starts a fare war on ${key}`, body: `${c.name} cuts economy fares to ${Math.round(y / 100)} USD, matching or beating ${rival.name} at ${Math.round(rivalY / 100)} USD.`, companyId: c.id });
}

function adjustPrices(state: WorldState, c: Company): void {
  for (const r of Object.values(state.routes)) {
    if (r.companyId !== c.id) continue;
    const h = r.history.slice(-7);
    if (h.length < 5) continue;
    const pax = h.reduce((s, x) => s + x.pax, 0);
    const seats = h.reduce((s, x) => s + x.seats, 0);
    if (seats === 0) continue;
    const lf = pax / seats;
    const ref = referenceFares(r.distanceKm);
    const infl = state.economy.inflationIndex;
    let k = 1;
    if (lf > 0.93) k = 1.04;
    else if (lf > 0.86) k = 1.015;
    else if (lf < 0.6) k = 0.95;
    else if (lf < 0.72) k = 0.98;
    // Competitive response: a rival undercutting us on the same airport pair.
    const war = fareResponse(state, c, r, lf);
    const kY = war ? Math.min(k, war.k) : k;
    if (k === 1 && kY === 1) continue;
    const kPremium = kY < k ? Math.min(k, Math.sqrt(kY)) : k;
    const bound = (cls: 'F' | 'J' | 'Y', v: number) => Math.max(ref[cls] * infl * 100 * 0.55, Math.min(ref[cls] * infl * 100 * 1.5, v));
    const Y = cents(bound('Y', r.prices.Y * kY));
    executeCommand(state, c.id, { type: 'route.setPrices', routeId: r.id, F: cents(bound('F', r.prices.F * kPremium)), J: cents(bound('J', r.prices.J * kPremium)), Y });
    if (war && Y <= war.rivalY) announceFareWar(state, c, r, war.rival, Y, war.rivalY);
  }
}

function reviewNetwork(state: WorldState, c: Company): void {
  const day = dayOf(state.tick);
  for (const r of Object.values(state.routes)) {
    if (r.companyId !== c.id || day - r.openedDay < 45) continue;
    const h = r.history.slice(-30);
    if (h.length < 20) continue;
    const profit = h.reduce((s, x) => s + x.revenue - x.cost, 0);
    const seats = h.reduce((s, x) => s + x.seats, 0);
    const lf = seats > 0 ? h.reduce((s, x) => s + x.pax + x.cargoKg / 100, 0) / seats : 0;
    if (profit < 0 && lf < 0.6) run(state, c, { type: 'route.close', routeId: r.id });
  }
  shrinkToFit(state, c);
}

function useIdleAircraft(state: WorldState, c: Company): void {
  for (const ac of Object.values(state.aircraft)) {
    if (ac.companyId !== c.id || ac.rotations.length > 0 || ac.status === 'delivering') continue;
    // Add frequency on the best existing route from its base with high load factor.
    const routes = Object.values(state.routes).filter((r) => r.companyId === c.id && r.origin === ac.base);
    let placed = false;
    routes.sort((a, b) => {
      const lf = (r: typeof a) => {
        const h = r.history.slice(-14);
        const s = h.reduce((x, y) => x + y.seats, 0);
        return s ? h.reduce((x, y) => x + y.pax, 0) / s : 0.8;
      };
      return lf(b) - lf(a);
    });
    for (const r of routes.slice(0, 4)) {
      const res = run(state, c, { type: 'schedule.add', aircraftId: ac.id, routeId: r.id, count: 7 });
      if (res.ok) {
        placed = true;
        break;
      }
    }
    if (!placed) {
      const plan = findExpansion(state, c, 6);
      if (plan && plan.origin === ac.base) {
        const rr = run(state, c, { type: 'route.open', origin: plan.origin, destination: plan.destination });
        if (rr.ok) {
          const s = run(state, c, { type: 'schedule.add', aircraftId: ac.id, routeId: rr.data!.routeId as string, count: plan.freq });
          if (!s.ok) run(state, c, { type: 'route.close', routeId: rr.data!.routeId as string });
          else placed = true;
        }
      }
    }
    // Still idle for long: get rid of it.
    if (!placed && dayOf(state.tick) - ac.acquiredDay > 30) {
      if (ac.ownership === 'owned') run(state, c, { type: 'fleet.sell', aircraftId: ac.id });
      else run(state, c, { type: 'fleet.returnLease', aircraftId: ac.id });
    }
  }
}

function handleDistress(state: WorldState, c: Company): void {
  const burn = dailyBurn(c);
  if (c.cash > burn * 7) return;
  // 1) borrow if banks allow
  const offer = loanOffer(state, c);
  const need = Math.max(cents(burn * 45), cents(5e6 * 100));
  if (offer.maxAmount > need) {
    if (run(state, c, { type: 'finance.loan', amount: need, termMonths: 36 }).ok) return;
  }
  // 2) overdrawn for days with no bank willing to lend: a stronger rival may buy the airline
  if (c.cash < 0 && c.negativeCashDays >= 3 && attemptTakeover(state, c)) return;
  // 3) shed worst performing aircraft
  const fleet = Object.values(state.aircraft).filter((a) => a.companyId === c.id);
  fleet.sort((a, b) => a.perf.reduce((s, p) => s + p.revenue - p.cost, 0) - b.perf.reduce((s, p) => s + p.revenue - p.cost, 0));
  const worst = fleet[0];
  if (worst && fleet.length > 1) {
    if (worst.ownership === 'owned') run(state, c, { type: 'fleet.sell', aircraftId: worst.id });
    else run(state, c, { type: 'fleet.returnLease', aircraftId: worst.id });
    pushRestructure(state, c);
  }
  shrinkToFit(state, c);
}

/** After shrinking: close routes nobody flies and lay off staff well above requirements. */
function shrinkToFit(state: WorldState, c: Company): void {
  const flown = new Set<string>();
  for (const ac of Object.values(state.aircraft)) if (ac.companyId === c.id) for (const rot of ac.rotations) flown.add(rot.routeId);
  for (const r of Object.values(state.routes)) if (r.companyId === c.id && !flown.has(r.id)) run(state, c, { type: 'route.close', routeId: r.id });
  const req = requirements(state, c);
  for (const k of CATEGORIES) {
    const excess = c.workforce[k].headcount - Math.ceil(req[k] * 1.15);
    if (excess > 0) run(state, c, { type: 'staff.fire', category: k, count: excess });
  }
}

function pushRestructure(state: WorldState, c: Company): void {
  if (chance(state.rng, 0.3)) {
    state.news.push({ id: `n${state.nextId++}`, tick: state.tick, category: 'competitor', headline: `${c.name} restructures amid cash crunch`, body: `${c.name} is shrinking its fleet to preserve liquidity.`, companyId: c.id });
  }
}

function investments(state: WorldState, c: Company): void {
  const burn = dailyBurn(c);
  const surplus = c.cash - burn * (c.ai!.cashReserveDays + 30);
  if (surplus <= 0) return;
  const day = dayOf(state.tick);
  // Research: cheapest available tech.
  if (c.research.active.length === 0) {
    const avail = TECHS.filter((t) => !c.research.completed.includes(t.id) && t.requires.every((r) => c.research.completed.includes(r)));
    avail.sort((a, b) => a.costM - b.costM);
    const t = avail[0];
    if (t && t.costM * 1e8 < surplus * 0.2) run(state, c, { type: 'research.start', techId: t.id });
  }
  // Upgrades: only when the next level costs a small share of the surplus.
  if (chance(state.rng, 0.3)) {
    const u = pick(state.rng, UPGRADES);
    const next = u.levels[c.upgrades[u.id]?.level ?? 0];
    if (next && next.costM * 1e8 * state.economy.inflationIndex < surplus * 0.15) run(state, c, { type: 'upgrade.buy', upgradeId: u.id });
  }
  // Executives
  for (const role of ['COO', 'CFO', 'CMO', 'CTO'] as const) {
    if (!c.executives.some((e) => e.role === role)) {
      const cand = state.staffMarket.filter((s) => s.role === role).sort((a, b) => b.skill - a.skill)[0];
      if (cand && cand.salary * 2 < surplus) run(state, c, { type: 'exec.hire', candidateId: cand.id });
    }
  }
  // Hub facilities: one affordable project per review at most.
  let facilityBudget = surplus * 0.1;
  for (const b of Object.values(c.bases)) {
    if (!chance(state.rng, 0.4)) continue;
    const fac = pick(state.rng, Object.keys(FACILITIES) as FacilityId[]);
    if (fac === 'cargo' && !c.ai!.categories.includes('freighter')) continue;
    const cost = facilityCost(fac, (b.facilities[fac] ?? 0) + 1, AIRPORTS[b.airport].size).cost * state.economy.inflationIndex;
    if (cost > facilityBudget) continue;
    if (run(state, c, { type: 'base.upgrade', airport: b.airport, facility: fac }).ok) facilityBudget -= cost;
  }
  // New base
  if (c.ai!.growth > 0.4 && chance(state.rng, 0.1) && surplus > 50e6 * 100) {
    const options = AIRPORT_LIST.filter((a) => a.size >= 3 && a.region === AIRPORTS[Object.keys(c.bases)[0]].region && !c.bases[a.code] && state.airports[a.code].open);
    if (options.length) run(state, c, { type: 'base.open', airport: pick(state.rng, options).code, hub: chance(state.rng, 0.5) });
  }
  // Marketing scales with size
  const fleet = Object.values(state.aircraft).filter((a) => a.companyId === c.id).length;
  run(state, c, { type: 'company.budgets', marketingPerDay: cents((1500 + fleet * 900) * state.economy.inflationIndex * 100), researchPerDay: cents((1000 + fleet * 400) * state.economy.inflationIndex * 100) });
  void day;
}

function maintenance(state: WorldState, c: Company): void {
  for (const ac of Object.values(state.aircraft)) {
    if (ac.companyId !== c.id || ac.status !== 'active') continue;
    if (cCheckDue(state, ac) && c.cash > cCheckCost(state, ac)) startCCheck(state, c, ac);
  }
}

function staffing(state: WorldState, c: Company): void {
  const req = requirements(state, c);
  let short = false;
  for (const k of CATEGORIES) {
    const w = c.workforce[k];
    const pending = w.pipeline.reduce((s, p) => s + p.count, 0);
    if (w.headcount + pending < req[k]) short = true;
    if (w.morale < 45 && w.salaryLevel < 1.3) run(state, c, { type: 'staff.setSalary', category: k, level: Math.round((w.salaryLevel + 0.05) * 100) / 100 });
  }
  if (short) run(state, c, { type: 'staff.autoHire' });
}

/** Daily AI turn for one company. */
export function aiDaily(state: WorldState, c: Company): void {
  if (!c.ai || c.status !== 'active') return;
  const day = dayOf(state.tick);
  const ai = c.ai;
  if (c.labor) executeCommand(state, c.id, { type: 'labor.respond', accept: c.cash > 0 && trailing(c, 30).operating > 0 });
  staffing(state, c);
  maintenance(state, c);
  handleDistress(state, c);
  if (day % 7 === hashDay(c.id, 7)) adjustPrices(state, c);
  if (day - ai.lastReviewDay >= 14) {
    ai.lastReviewDay = day;
    reviewNetwork(state, c);
    useIdleAircraft(state, c);
    investments(state, c);
  }
  const interval = Math.round(45 - ai.growth * 30);
  if (day - ai.lastExpansionDay >= interval) {
    ai.lastExpansionDay = day;
    const bs = balanceSheet(state, c);
    const debtRatio = bs.totalAssets > 0 ? bs.totalLiabilities / bs.totalAssets : 0;
    const reserve = dailyBurn(c) * ai.cashReserveDays;
    const recent = trailing(c, 30);
    const healthy = recent.operating >= 0 || recent.days < 20;
    if (debtRatio < ai.maxDebtRatio && c.cash > reserve && healthy) aiExpand(state, c);
  }
}

function hashDay(id: string, mod: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % mod;
}

export { POSITIONING_PRICE, weeklyBusyMinutes, weeklyCapMinutes };
