/**
 * Corporate actions between airlines: a healthy AI airline can take over a
 * rival that is about to fail. The buyer pays a distressed price, assumes the
 * target's cash position and debt, and absorbs its fleet, routes, bases,
 * staff and cargo contracts.
 */
import type { Company, WorldState } from '../types';
import { cents, type Cents } from '../core/money';
import { CATEGORIES } from './workforce';
import { balanceSheet, trailing, valuation } from './finance';
import { moveCash, pushNews } from './ledger';
import { leaveAlliance } from './commercial';

/** Combined fleet above which no takeover happens, so one airline cannot swallow the field. */
export const TAKEOVER_MAX_FLEET = 80;

function fleetSize(state: WorldState, id: string): number {
  let n = 0;
  for (const a of Object.values(state.aircraft)) if (a.companyId === id) n++;
  return n;
}

function burnPerDay(c: Company): number {
  const t = trailing(c, 30);
  return t.days > 0 ? t.expenses / t.days : 0;
}

/** Price a buyer pays for a distressed airline: 30% of its book equity, never negative. */
export function takeoverPrice(state: WorldState, target: Company): Cents {
  return cents(Math.max(0, balanceSheet(state, target).equity) * 0.3);
}

/** The AI airline best placed to buy the target, or null. Deterministic: most cash wins. */
export function findAcquirer(state: WorldState, target: Company): Company | null {
  const price = takeoverPrice(state, target);
  const targetFleet = fleetSize(state, target.id);
  const targetValue = valuation(state, target);
  const candidates = Object.values(state.companies).filter((a) => {
    if (a.id === target.id || !a.isAI || a.status !== 'active') return false;
    if (a.ai?.personality === 'cargo') return false;
    const reserve = burnPerDay(a) * 60;
    if (a.cash - price + Math.min(0, target.cash) < reserve) return false;
    if (valuation(state, a) < Math.max(1, targetValue) * 1.5) return false;
    return fleetSize(state, a.id) + targetFleet <= TAKEOVER_MAX_FLEET;
  });
  candidates.sort((x, y) => y.cash - x.cash || x.id.localeCompare(y.id));
  return candidates[0] ?? null;
}

/** Merge the target into the buyer. The target ceases to exist as an operator. */
export function mergeCompanies(state: WorldState, buyer: Company, target: Company, price: Cents): void {
  const pairKey = (o: string, d: string) => `${o}>${d}`;
  const buyerRoutes = new Map<string, string>();
  for (const r of Object.values(state.routes)) if (r.companyId === buyer.id) buyerRoutes.set(pairKey(r.origin, r.destination), r.id);
  // Routes: duplicates fold into the buyer's existing route.
  const remap = new Map<string, string>();
  let routes = 0;
  for (const r of Object.values(state.routes)) {
    if (r.companyId !== target.id) continue;
    const existing = buyerRoutes.get(pairKey(r.origin, r.destination));
    if (existing) {
      remap.set(r.id, existing);
      delete state.routes[r.id];
    } else {
      r.companyId = buyer.id;
      routes++;
    }
  }
  let aircraft = 0;
  for (const ac of Object.values(state.aircraft)) {
    if (ac.companyId !== target.id) continue;
    ac.companyId = buyer.id;
    aircraft++;
    for (const rot of ac.rotations) rot.routeId = remap.get(rot.routeId) ?? rot.routeId;
  }
  for (const f of state.flightsToday) {
    if (f.companyId !== target.id) continue;
    f.companyId = buyer.id;
    f.routeId = remap.get(f.routeId) ?? f.routeId;
  }
  for (const l of Object.values(state.loans)) if (l.companyId === target.id) l.companyId = buyer.id;
  for (const ct of state.cargoContracts) if (ct.companyId === target.id) ct.companyId = buyer.id;
  for (const [code, b] of Object.entries(target.bases)) if (!buyer.bases[code]) buyer.bases[code] = b;
  // Staff: headcount adds up; skill, morale and pay become headcount-weighted averages.
  for (const k of CATEGORIES) {
    const a = buyer.workforce[k];
    const t = target.workforce[k];
    const n = a.headcount + t.headcount;
    if (n > 0) {
      const avg = (x: number, y: number) => (x * a.headcount + y * t.headcount) / n;
      a.skill = avg(a.skill, t.skill);
      a.morale = avg(a.morale, t.morale);
      a.fatigue = avg(a.fatigue, t.fatigue);
      a.experience = avg(a.experience, t.experience);
      a.salaryLevel = +avg(a.salaryLevel, t.salaryLevel).toFixed(3);
    }
    a.headcount = n;
    a.pipeline = [...a.pipeline, ...t.pipeline];
  }
  // Money: the buyer takes over the target's cash (or overdraft) and pays the price.
  moveCash(buyer, target.cash);
  moveCash(buyer, -price);
  target.cash = 0;
  if (target.allianceId) leaveAlliance(state, target, 'leaves after its takeover,');
  target.status = 'bankrupt';
  target.acquiredBy = buyer.id;
  target.bases = {};
  pushNews(state, {
    category: 'competitor',
    headline: `${buyer.name} acquires ${target.name}`,
    body: `The struggling ${target.name} (${target.code}) joins ${buyer.name} for ${(price / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })} USD. ${aircraft} aircraft and ${routes} routes change hands.`,
    companyId: buyer.id,
  });
}

/** Try to sell a failing AI airline to a rival. Returns true when a takeover happened. */
export function attemptTakeover(state: WorldState, target: Company): boolean {
  if (!target.isAI || target.status !== 'active') return false;
  const buyer = findAcquirer(state, target);
  if (!buyer) return false;
  mergeCompanies(state, buyer, target, takeoverPrice(state, target));
  return true;
}
