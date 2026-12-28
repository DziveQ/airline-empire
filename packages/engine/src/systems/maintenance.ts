/**
 * Line and base maintenance: daily checks folded into turnarounds, A and C
 * checks by flight hours, cycles and calendar time, tech-log defects that may
 * be deferred under the MEL with time limits, and repairs that need parts and
 * engineers (aircraft on ground until done).
 *
 * Checks and repairs reuse the hangar workflow of systems/mods.ts: the
 * aircraft gets `work`, status 'maintenance' and a 'work' queue event.
 * Maintenance controllers plan checks and deferred repairs into ground time
 * before they are due; without them a check starts only when due.
 */
import type { Aircraft, Company, Defect, WorldState } from '../types';
import { MODELS } from '../data/aircraft';
import { AIRPORTS } from '../data/airports';
import { TIMING } from '../data/timing';
import { CHECKS, CHECK_INTERVALS, DEFECTS, DEFECT_BY_ID, MEL_DAYS, REPAIRS, type CheckType, type DefectDef } from '../data/maintenance';
import { MOD_BY_ID } from '../data/aircraftMods';
import { schedule } from '../core/queue';
import { msToTick, dayOf } from '../core/time';
import { cents, type Cents } from '../core/money';
import { nextRandom } from '../core/rng';
import { book, pushNews, newId } from './ledger';
import { getModifiers } from './modifiers';
import { aircraftAge, cCheckCost } from './fleet';
import { completeMod, hangarSlots, spareEngineers } from './mods';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

// ------------------------------------------------------------------ Checks

export function checkInterval(ac: Aircraft, type: CheckType) {
  return CHECK_INTERVALS[type][MODELS[ac.modelId].category];
}

/** Share of the check interval used (1 = due), by the most limiting of hours, cycles and days. */
export function checkDueShare(state: WorldState, ac: Aircraft, type: CheckType): number {
  const iv = checkInterval(ac, type);
  const fh = type === 'A' ? ac.hoursSinceA : ac.hoursSinceC;
  const fc = (type === 'A' ? ac.cyclesSinceA : ac.cyclesSinceC) ?? 0;
  const last = (type === 'A' ? ac.lastAAt : ac.lastCAt) ?? state.now;
  return Math.max(fh / iv.fh, fc / iv.fc, (state.now - last) / DAY / iv.days);
}

/** Days or hours left, by the most limiting measure, in plain words. */
export function checkDueText(state: WorldState, ac: Aircraft, type: CheckType): string {
  const iv = checkInterval(ac, type);
  const fh = iv.fh - (type === 'A' ? ac.hoursSinceA : ac.hoursSinceC);
  const fc = iv.fc - ((type === 'A' ? ac.cyclesSinceA : ac.cyclesSinceC) ?? 0);
  const days = iv.days - (state.now - ((type === 'A' ? ac.lastAAt : ac.lastCAt) ?? state.now)) / DAY;
  const shares = [1 - fh / iv.fh, 1 - fc / iv.fc, 1 - days / iv.days];
  const k = shares.indexOf(Math.max(...shares));
  return k === 0 ? `${Math.round(fh)} FH left` : k === 1 ? `${Math.round(fc)} cycles left` : `${Math.round(days)} days left`;
}

export interface MaintenanceSite {
  airport: string;
  /** Third-party MRO (no own hangar slot free). */
  third: boolean;
}

/** Where a check or repair can be done at an airport: an own hangar slot, else a third-party MRO at larger airports. */
export function siteAt(state: WorldState, c: Company, airport: string, engineers: number): MaintenanceSite | null {
  const slots = hangarSlots(state, c, airport);
  if (slots.total > slots.used && spareEngineers(state, c) >= engineers) return { airport, third: false };
  if ((AIRPORTS[airport]?.size ?? 0) >= CHECKS.mroMinAirportSize) return { airport, third: true };
  return null;
}

export function checkHours(state: WorldState, c: Company, ac: Aircraft, type: CheckType, third: boolean): number {
  const mods = getModifiers(state, c);
  const hangar = third ? 0 : c.bases[ac.loc ?? ac.base]?.facilities.maintenance ?? 0;
  const t = TIMING.cCheckHours;
  const base = type === 'A' ? TIMING.aCheckHours : MODELS[ac.modelId].category === 'widebody' || MODELS[ac.modelId].category === 'jumbo' ? t.widebody : t.narrowbody;
  const h = base * (1 - mods.maintenanceDowntime) * (1 - 0.08 * hangar) * (third ? CHECKS.mroTimeFactor : 1);
  return Math.max(type === 'A' ? 4 : t.minimum, Math.round(h));
}

export function checkCost(state: WorldState, ac: Aircraft, type: CheckType, third: boolean): Cents {
  const base = type === 'A' ? cents(CHECKS.aCheckUsd[MODELS[ac.modelId].category] * state.economy.inflationIndex * state.economy.maintenanceCostIndex * 100) : cCheckCost(state, ac);
  return cents(base * (third ? CHECKS.mroCostFactor : 1));
}

function checkEngineers(type: CheckType): number {
  return type === 'A' ? CHECKS.aCheckEngineers : CHECKS.cCheckEngineers;
}

/** Start a check at the aircraft's airport. The caller makes sure the aircraft is on the ground and free. */
export function startCheck(state: WorldState, c: Company, ac: Aircraft, type: CheckType, site: MaintenanceSite): { doneAt: number; cost: Cents } {
  const cost = checkCost(state, ac, type, site.third);
  book(c, 'maintenance', -cost);
  const doneAt = state.now + checkHours(state, c, ac, type, site.third) * HOUR;
  ac.work = { kind: 'check', optionId: type, airport: site.airport, startAt: state.now, doneAt, engineers: site.third ? 0 : checkEngineers(type), third: site.third };
  ac.status = 'maintenance';
  ac.statusUntilTick = msToTick(doneAt - 1, state.epochDay) + 1;
  schedule(state, { at: doneAt, kind: 'work', aircraftId: ac.id });
  return { doneAt, cost };
}

function finishCheck(state: WorldState, ac: Aircraft, type: CheckType): void {
  ac.hoursSinceA = 0;
  ac.cyclesSinceA = 0;
  ac.lastAAt = state.now;
  ac.lastDailyAt = state.now;
  if (type === 'A') ac.condition = Math.min(100, ac.condition + 2);
  else {
    ac.hoursSinceC = 0;
    ac.cyclesSinceC = 0;
    ac.lastCAt = state.now;
    ac.lastCDay = dayOf(state.tick);
    ac.condition = Math.max(ac.condition, Math.min(98, 97 - aircraftAge(state, ac) * 0.6));
  }
  // Deferred defects are cleared during a check.
  ac.defects = (ac.defects ?? []).filter((d) => d.dueAt === undefined);
}

// ------------------------------------------------------------------ Defects

export function defectDef(d: Defect): DefectDef {
  return DEFECT_BY_ID[d.code];
}

/** Draw a tech-log defect after a flight, or null. `p` is the per-flight probability. */
export function rollDefect(state: WorldState, ac: Aircraft, p: number): Defect | null {
  if (nextRandom(state.rng) >= p) return null;
  const total = DEFECTS.reduce((s, d) => s + d.weight, 0);
  let x = nextRandom(state.rng) * total;
  let def = DEFECTS[DEFECTS.length - 1];
  for (const d of DEFECTS) {
    x -= d.weight;
    if (x < 0) {
      def = d;
      break;
    }
  }
  if ((ac.defects ?? []).some((d) => d.code === def.id)) return null;
  const d: Defect = { id: newId(state, 'df'), code: def.id, foundAt: state.now, airport: ac.loc ?? ac.base };
  (ac.defects ??= []).push(d);
  return d;
}

export function deferDefect(state: WorldState, ac: Aircraft, d: Defect): void {
  const def = defectDef(d);
  if (!def?.mel) return;
  d.dueAt = state.now + MEL_DAYS[def.mel] * DAY;
}

export interface RepairPlan {
  airport: string;
  start: number;
  doneAt: number;
  cost: Cents;
  engineers: number;
  contractor: boolean;
  partsShipped: boolean;
}

/** How a repair would go at the aircraft's airport: parts, engineers, time and cost. */
export function repairPlan(state: WorldState, c: Company, ac: Aircraft, d: Defect): RepairPlan {
  const def = defectDef(d);
  const airport = ac.loc ?? ac.base;
  const ownHangar = (c.bases[airport]?.facilities.maintenance ?? 0) > 0;
  const stocked = def.partUsd <= REPAIRS.stockedPartUsd && (AIRPORTS[airport]?.size ?? 0) >= 3;
  const partsShipped = !ownHangar && !stocked;
  const partsAt = state.now + (partsShipped ? REPAIRS.partsShipHours * HOUR : 0);
  const contractor = !c.bases[airport] || spareEngineers(state, c) < def.engineers;
  const crewAt = state.now + (contractor ? REPAIRS.contractorCallOutHours * HOUR : 0);
  const start = Math.max(partsAt, crewAt);
  const doneAt = start + def.repairHours * HOUR;
  const labour = def.repairHours * def.engineers * REPAIRS.labourUsdPerHour * (contractor ? REPAIRS.contractorCostFactor : 1);
  const usd = def.partUsd + labour + (partsShipped ? REPAIRS.aogShipUsd : 0);
  return { airport, start, doneAt, cost: cents(usd * state.economy.inflationIndex * state.economy.maintenanceCostIndex * 100), engineers: contractor ? 0 : def.engineers, contractor, partsShipped };
}

export function startRepair(state: WorldState, c: Company, ac: Aircraft, d: Defect, plan = repairPlan(state, c, ac, d)): RepairPlan {
  book(c, 'maintenance', -plan.cost);
  ac.work = { kind: 'repair', optionId: d.id, airport: plan.airport, startAt: state.now, doneAt: plan.doneAt, engineers: plan.engineers, third: plan.contractor };
  ac.status = 'maintenance';
  ac.statusUntilTick = msToTick(plan.doneAt - 1, state.epochDay) + 1;
  schedule(state, { at: plan.doneAt, kind: 'work', aircraftId: ac.id });
  return plan;
}

// ------------------------------------------------------------------ Airworthiness

/** Why the aircraft may not fly now, or null. Checks may run 10% over before grounding (MPD tolerance, simplified). */
export function airworthinessProblem(state: WorldState, ac: Aircraft): string | null {
  for (const d of ac.defects ?? []) {
    const def = defectDef(d);
    if (!def || d.pending) continue;
    if (d.dueAt === undefined) return `${def.name} (no-go item, repair needed)`;
    if (d.dueAt <= state.now) return `${def.name}: MEL ${def.mel} repair interval expired`;
  }
  for (const type of ['C', 'A'] as CheckType[]) if (checkDueShare(state, ac, type) >= 1.1) return `${type}-check overdue`;
  return null;
}

// ------------------------------------------------------------------ Work completion

/** Queue event: hangar work (modification, check or repair) finished. */
export function completeWork(state: WorldState, aircraftId: string): void {
  const ac = state.aircraft[aircraftId];
  if (!ac?.work || ac.work.doneAt > state.now) return;
  const w = ac.work;
  if (!w.kind || w.kind === 'mod') return completeMod(state, aircraftId);
  delete ac.work;
  const c = state.companies[ac.companyId];
  let what = '';
  if (w.kind === 'check') {
    finishCheck(state, ac, w.optionId as CheckType);
    what = `${w.optionId}-check`;
  } else {
    const d = (ac.defects ?? []).find((x) => x.id === w.optionId);
    what = d ? `Repair (${defectDef(d)?.name ?? d.code})` : 'Repair';
    ac.defects = (ac.defects ?? []).filter((x) => x.id !== w.optionId);
  }
  if (ac.status === 'maintenance') {
    ac.status = 'active';
    ac.statusUntilTick = state.tick;
  }
  if (c && !c.isAI) pushNews(state, { category: 'company', headline: `${what} completed on ${ac.registration}`, body: `The aircraft is back in service at ${ac.loc ?? ac.base}.`, companyId: c.id, private: true });
}

/** Label of hangar work for views. */
export function workLabel(ac: Aircraft): string {
  const w = ac.work;
  if (!w) return '';
  if (!w.kind || w.kind === 'mod') return MOD_BY_ID[w.optionId]?.name ?? w.optionId;
  if (w.kind === 'check') return `${w.optionId}-check${w.third ? ' (third-party MRO)' : ''}`;
  const d = (ac.defects ?? []).find((x) => x.id === w.optionId);
  return `Repair: ${d ? defectDef(d)?.name ?? d.code : 'defect'}`;
}

// ------------------------------------------------------------------ Planning

/** Ground time until the aircraft's next departure that has not been released yet (Infinity if none today). */
export type NextDeparture = (ac: Aircraft) => number;

/**
 * Maintenance planning for an aircraft on the ground: start a check or a
 * deferred repair that fits before the next departure. Controllers plan
 * from 85% of the interval; without them a check starts only when due, even
 * if that grounds the aircraft over its next flights. Returns what started.
 */
export function planMaintenance(state: WorldState, c: Company, ac: Aircraft, nextDep: number, controllers: number): string | null {
  if (ac.work || ac.inFlight || ac.status !== 'active') return null;
  const airport = ac.loc ?? ac.base;
  const gap = nextDep - state.now;
  const from = controllers > 0 ? CHECKS.planFromShare : CHECKS.unplannedShare;
  for (const type of ['C', 'A'] as CheckType[]) {
    const share = checkDueShare(state, ac, type);
    if (share < from) continue;
    const site = siteAt(state, c, airport, checkEngineers(type));
    if (!site) continue;
    const need = checkHours(state, c, ac, type, site.third) * HOUR + 30 * MIN;
    if (gap >= need || share >= 1) {
      startCheck(state, c, ac, type, site);
      return `${type}-check`;
    }
  }
  // Deferred defects: repair in ground time (controllers), or when the MEL interval is about to run out.
  for (const d of ac.defects ?? []) {
    if (d.dueAt === undefined) continue;
    const plan = repairPlan(state, c, ac, d);
    const fits = plan.doneAt + 30 * MIN <= state.now + gap;
    const expiring = d.dueAt - state.now < 12 * HOUR;
    if ((controllers > 0 && fits) || expiring) {
      startRepair(state, c, ac, d, plan);
      return `repair of ${defectDef(d)?.name ?? d.code}`;
    }
  }
  return null;
}

/** Daily check due in a turnaround starting at `anchor`? Long ground time takes it early, a quick turn only when it must. */
export function dailyCheckDue(ac: Aircraft, anchor: number, quickTurn: boolean): boolean {
  return anchor - (ac.lastDailyAt ?? -Infinity) >= (quickTurn ? CHECKS.dailyForceAfterH : CHECKS.dailyPlanAfterH) * HOUR;
}

export function bookDailyCheck(state: WorldState, c: Company, ac: Aircraft, doneAt: number): void {
  ac.lastDailyAt = doneAt;
  book(c, 'maintenance', -cents(CHECKS.dailyCheckUsd * state.economy.inflationIndex * 100));
}
