import type { Aircraft, Company, Route, Rotation, WorldState } from '../types';
import { MODELS, type AircraftModel } from '../data/aircraft';
import { AIRPORTS } from '../data/airports';
import { MINUTES_PER_WEEK } from '../core/time';
import { GameError } from '../core/util';
import { getModifiers, hasCapability } from './modifiers';
import { DISPATCH } from '../data/performance';
import { etopsBlock } from './dispatch';
import { CURFEWS, inCurfew } from '../data/disruption';
import { localMinuteOfDay } from '../core/localtime';

const hhmmOf = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * A take-off or landing of the rotation inside a night curfew (data/disruption.ts),
 * in this week's local time. Returns a message, or null.
 */
export function rotationCurfewConflict(state: WorldState, route: Route, t: RotationTiming): string | null {
  const WEEK_MS = MINUTES_PER_WEEK * 60_000;
  const epoch = state.epochDay * 86_400_000;
  const week = epoch + Math.floor((state.now - epoch) / WEEK_MS) * WEEK_MS;
  const events: [string, number, string][] = [
    [route.origin, t.outDep, 'Departure from'],
    [route.destination, t.outArr, 'Arrival at'],
    [route.destination, t.inDep, 'Departure from'],
    [route.origin, t.inArr, 'Arrival at'],
  ];
  for (const [code, minute, what] of events) {
    const cf = CURFEWS[code];
    if (!cf) continue;
    const local = localMinuteOfDay(code, week + (((minute % MINUTES_PER_WEEK) + MINUTES_PER_WEEK) % MINUTES_PER_WEEK) * 60_000);
    if (inCurfew(cf, local)) return `${what} ${code} at ${hhmmOf(local)} local time falls inside its night curfew (${hhmmOf(cf.from)}-${hhmmOf(cf.to)}).`;
  }
  return null;
}

/** Share of each airport's slot capacity used by airlines outside the simulation. */
export const BACKGROUND_SLOT_SHARE: Record<number, number> = { 1: 0.15, 2: 0.3, 3: 0.45, 4: 0.6, 5: 0.74 };
export const LONG_HAUL_KM = 5500;
export const DEPARTURES_PER_GATE_DAY = 8;

/**
 * Scheduled block time in minutes: taxi out and in (by airport size,
 * averaged over both directions so one figure covers the rotation), climb
 * and approach allowance, and still-air cruise. Without airports the
 * overhead is 30 minutes. Actual times differ with winds and congestion.
 */
export function blockMinutes(distanceKm: number, model: AircraftModel, from?: string, to?: string): number {
  let overhead = 30;
  if (from && to && AIRPORTS[from] && AIRPORTS[to]) {
    const o = AIRPORTS[from].size;
    const d = AIRPORTS[to].size;
    overhead = (DISPATCH.taxiOutMin[o] + DISPATCH.taxiInMin[d] + DISPATCH.taxiOutMin[d] + DISPATCH.taxiInMin[o]) / 2 + DISPATCH.airborneAllowanceMin + DISPATCH.schedulePaddingMin;
  }
  return Math.round(overhead + (distanceKm / model.speedKmh) * 60);
}

function baseTurn(model: AircraftModel): number {
  if (model.freighter) return model.cargoKg > 60000 ? 90 : model.cargoKg > 20000 ? 60 : 40;
  const u = model.seatUnits;
  return u < 100 ? 30 : u < 200 ? 40 : u < 300 ? 55 : u < 500 ? 75 : 95;
}

const POSITIONING_TURN: Record<string, number> = { ultra_low_cost: 0.85, low_cost: 0.92, standard: 1, premium: 1.05, luxury: 1.1 };

/** Turnaround at an airport in minutes, after all bonuses. */
export function turnaroundMinutes(state: WorldState, c: Company, model: AircraftModel, airport: string): number {
  const mods = getModifiers(state, c);
  const gh = c.bases[airport]?.facilities.groundHandling ?? 0;
  const f = (1 - mods.turnaround - 0.04 * gh) * (POSITIONING_TURN[c.positioning] ?? 1);
  return Math.max(20, Math.round(baseTurn(model) * f));
}

export interface RotationTiming {
  outDep: number;
  outArr: number;
  inDep: number;
  inArr: number;
  /** Aircraft busy until (includes base turnaround). */
  end: number;
  block: number;
  turnOut: number;
  turnBase: number;
}

export function rotationTiming(state: WorldState, c: Company, ac: Aircraft, route: Route, startMinute: number): RotationTiming {
  const model = MODELS[ac.modelId];
  const block = blockMinutes(route.distanceKm, model, route.origin, route.destination);
  const turnOut = turnaroundMinutes(state, c, model, route.destination);
  const turnBase = turnaroundMinutes(state, c, model, route.origin);
  const outDep = startMinute;
  const outArr = outDep + block;
  const inDep = outArr + turnOut;
  const inArr = inDep + block;
  return { outDep, outArr, inDep, inArr, end: inArr + turnBase, block, turnOut, turnBase };
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  // Intervals on a circular week; compare all wrap-around shifts.
  for (const shift of [-MINUTES_PER_WEEK, 0, MINUTES_PER_WEEK]) {
    if (aStart < bEnd + shift && bStart + shift < aEnd) return true;
  }
  return false;
}

export function weeklyBusyMinutes(state: WorldState, c: Company, ac: Aircraft, extra?: { route: Route; start: number }): number {
  let total = 0;
  for (const r of ac.rotations) {
    const route = state.routes[r.routeId];
    if (!route) continue;
    const t = rotationTiming(state, c, ac, route, r.startMinute);
    total += t.end - t.outDep;
  }
  if (extra) {
    const t = rotationTiming(state, c, ac, extra.route, extra.start);
    total += t.end - t.outDep;
  }
  return total;
}

export function weeklyBlockHours(state: WorldState, c: Company, ac: Aircraft): number {
  let total = 0;
  for (const r of ac.rotations) {
    const route = state.routes[r.routeId];
    if (!route) continue;
    total += 2 * blockMinutes(route.distanceKm, MODELS[ac.modelId], route.origin, route.destination);
  }
  return total / 60;
}

/** Hours per week an aircraft may be scheduled (rest reserved for line maintenance). */
export function weeklyCapMinutes(state: WorldState, c: Company): number {
  return (140 + getModifiers(state, c).utilizationCap) * 60;
}

/** Validate that a model can operate a route at all (range, runways, licences). */
export function checkRouteFeasible(state: WorldState, c: Company, model: AircraftModel, route: Route): void {
  if (model.rangeKm < route.distanceKm) throw new GameError(`${model.name} range ${model.rangeKm} km is shorter than the route (${Math.round(route.distanceKm)} km).`);
  for (const code of [route.origin, route.destination]) {
    const ap = AIRPORTS[code];
    if (ap.runwayM < model.runwayM) throw new GameError(`${model.name} needs ${model.runwayM} m of runway; ${code} has ${ap.runwayM} m.`);
  }
  if (route.distanceKm > LONG_HAUL_KM && !hasCapability(c, 'longHaul')) throw new GameError('Routes over 5,500 km require Long-Haul Operations (ETOPS) research.');
  const etops = etopsBlock(c, model, route.origin, route.destination);
  if (etops) throw new GameError(etops);
}

export function gateCapacityPerDay(state: WorldState, c: Company, airport: string): number {
  const base = c.bases[airport];
  if (!base) return 0;
  const mods = getModifiers(state, c);
  const gates = (2 + 3 * base.facilities.terminal) * (1 + mods.hubCapacity);
  return Math.floor(gates * DEPARTURES_PER_GATE_DAY);
}

/** Departures from a base per weekday for a company. */
export function baseDeparturesByDay(state: WorldState, c: Company, airport: string, extra?: { ac: Aircraft; route: Route; start: number }): number[] {
  const days = [0, 0, 0, 0, 0, 0, 0];
  const addRot = (ac: Aircraft, route: Route, start: number) => {
    if (route.origin !== airport) return;
    days[Math.floor((((start % MINUTES_PER_WEEK) + MINUTES_PER_WEEK) % MINUTES_PER_WEEK) / 1440)] += 1;
  };
  for (const ac of Object.values(state.aircraft)) {
    if (ac.companyId !== c.id) continue;
    for (const r of ac.rotations) {
      const route = state.routes[r.routeId];
      if (route) addRot(ac, route, r.startMinute);
    }
  }
  if (extra) addRot(extra.ac, extra.route, extra.start);
  return days;
}

/** Weekly movements (departures + arrivals) per airport across all companies. */
export function computeSlotUsage(state: WorldState): Record<string, number> {
  const used: Record<string, number> = {};
  for (const ac of Object.values(state.aircraft)) {
    for (const r of ac.rotations) {
      const route = state.routes[r.routeId];
      if (!route) continue;
      used[route.origin] = (used[route.origin] ?? 0) + 2;
      used[route.destination] = (used[route.destination] ?? 0) + 2;
    }
  }
  return used;
}

export function refreshSlots(state: WorldState): void {
  const used = computeSlotUsage(state);
  for (const [code, ap] of Object.entries(state.airports)) {
    ap.slotsUsed = used[code] ?? 0;
    const st = AIRPORTS[code];
    const util = slotUtilization(state, code);
    ap.congestion = Math.max(0, Math.min(1, (util - 0.6) / 0.4));
    void st;
  }
}

export function slotUtilization(state: WorldState, code: string, extra = 0): number {
  const st = AIRPORTS[code];
  const ap = state.airports[code];
  const bg = BACKGROUND_SLOT_SHARE[st.size] * st.slotCapacityWeek;
  return (bg + ap.slotsUsed + extra) / st.slotCapacityWeek;
}

/**
 * Full validation for adding one weekly rotation. Throws GameError with a
 * player-readable reason when impossible.
 */
export function validateRotation(state: WorldState, c: Company, ac: Aircraft, route: Route, startMinute: number, ignoreRotationId?: string): void {
  const model = MODELS[ac.modelId];
  if (route.companyId !== c.id || ac.companyId !== c.id) throw new GameError('Aircraft and route must belong to your airline.');
  if (ac.base !== route.origin) throw new GameError(`${ac.registration} is based at ${ac.base}; this route departs ${route.origin}.`);
  if (model.freighter && route.prices.cargo <= 0) throw new GameError('Set a cargo rate before assigning a freighter.');
  checkRouteFeasible(state, c, model, route);
  if (startMinute < 0 || startMinute >= MINUTES_PER_WEEK) throw new GameError('Invalid departure time.');
  const t = rotationTiming(state, c, ac, route, startMinute);
  for (const r of ac.rotations) {
    if (r.id === ignoreRotationId) continue;
    const other = state.routes[r.routeId];
    if (!other) continue;
    const o = rotationTiming(state, c, ac, other, r.startMinute);
    if (overlaps(t.outDep, t.end, o.outDep, o.end)) {
      throw new GameError(`${ac.registration} is already flying at that time (conflicts with ${other.origin}-${other.destination}).`);
    }
  }
  if (t.end - t.outDep > MINUTES_PER_WEEK) throw new GameError('Rotation longer than a week.');
  const curfew = rotationCurfewConflict(state, route, t);
  if (curfew) throw new GameError(curfew);
  const busy = weeklyBusyMinutes(state, c, ac) + (t.end - t.outDep);
  const cap = weeklyCapMinutes(state, c);
  if (busy > cap) throw new GameError(`${ac.registration} would be scheduled ${Math.round(busy / 60)} h/week; maximum is ${Math.round(cap / 60)} h (rest is reserved for maintenance).`);
  const deps = baseDeparturesByDay(state, c, route.origin, { ac, route, start: startMinute });
  const gateCap = gateCapacityPerDay(state, c, route.origin);
  if (Math.max(...deps) > gateCap) throw new GameError(`Gate capacity at ${route.origin} is ${gateCap} departures/day. Expand the terminal.`);
  for (const code of [route.origin, route.destination]) {
    if (!state.airports[code].open) throw new GameError(`${code} is not open to traffic.`);
    if (slotUtilization(state, code, 2) > 1) throw new GameError(`No slots available at ${code}.`);
  }
}

/** Departure-time desirability (passengers dislike night departures). */
export function timeOfDayWeight(minuteOfDay: number): number {
  const h = minuteOfDay / 60;
  if (h >= 6 && h < 10) return 1.15;
  if (h >= 10 && h < 16) return 1.0;
  if (h >= 16 && h < 21) return 1.1;
  if (h >= 21 || h < 1) return 0.85;
  return 0.6;
}

/**
 * Find start minutes for `count` new weekly rotations, spread evenly over
 * the week and preferring daytime departures. Returns as many as fit.
 */
export function autoPlaceRotations(state: WorldState, c: Company, ac: Aircraft, route: Route, count: number, preferredHour = 7): number[] {
  const placed: number[] = [];
  const temp: Rotation[] = [];
  const perDay = count / 7;
  for (let i = 0; i < count; i++) {
    let target: number;
    if (perDay >= 1) {
      const day = i % 7;
      const k = Math.floor(i / 7);
      const spacing = Math.floor((16 * 60) / Math.max(1, Math.ceil(perDay)));
      target = day * 1440 + preferredHour * 60 + k * spacing;
    } else {
      target = Math.round((i * 7) / count) * 1440 + preferredHour * 60;
    }
    let found = -1;
    for (let step = 0; step <= 96 && found < 0; step++) {
      for (const dir of step === 0 ? [0] : [1, -1]) {
        const cand = (((target + dir * step * 15) % MINUTES_PER_WEEK) + MINUTES_PER_WEEK) % MINUTES_PER_WEEK;
        const rounded = cand - (cand % 5);
        try {
          ac.rotations.push(...temp);
          validateRotation(state, c, ac, route, rounded);
          found = rounded;
        } catch {
          // try next candidate
        } finally {
          ac.rotations.splice(ac.rotations.length - temp.length, temp.length);
        }
        if (found >= 0) break;
      }
    }
    if (found < 0) break;
    placed.push(found);
    temp.push({ id: `tmp${i}`, routeId: route.id, startMinute: found });
  }
  return placed;
}
