/**
 * Aircraft part modifications: effective performance with installed mods,
 * part wear (engine hours since shop visit, gear cycles since overhaul),
 * brake cooling, and the hangar workflow (requirements, grounding, completion).
 *
 * Installing takes research, money, spare engineers and a hangar slot at the
 * airport where the aircraft is parked, and grounds the aircraft until a queue
 * event completes the work. AI airlines would use the same command.
 */
import type { Aircraft, Company, WorldState } from '../types';
import { MODELS } from '../data/aircraft';
import { PERFORMANCE, type PerfRow } from '../data/performance';
import { MOD_BY_ID, MOD_OPTIONS, PART_LIFE, BRAKE_COOLING, type ModOption, type PartGroup } from '../data/aircraftMods';
import { DEFECT_BY_ID } from '../data/maintenance';
import { schedule } from '../core/queue';
import { msToTick } from '../core/time';
import { book, pushNews } from './ledger';
import { cents } from '../core/money';
import { requirements } from './workforce';
import { GameError } from '../core/util';

const MIN = 60_000;
const HOUR = 3_600_000;

export interface AircraftPerformance extends PerfRow {
  /** Cargo hold capacity, kg. */
  cargoKg: number;
  /** Fuel burn multiplier from mods and engine wear. */
  burnFactor: number;
  /** Take-off runway multiplier. */
  runwayFactor: number;
  /** Engine wear per flight hour multiplier. */
  wearFactor: number;
  /** Brake cooling time multiplier. */
  brakeCoolFactor: number;
  /** Maintenance cost change, fraction. */
  maintenance: number;
  /** Engine fuel burn deterioration from wear, fraction. */
  engineDeterioration: number;
  /** Landing distance multiplier (deferred defects). */
  landingFactor: number;
  /** Extra turnaround minutes and ground equipment cost per turnaround, USD (deferred defects). */
  extraTurnMin: number;
  groundUsd: number;
  /** No dispatch into forecast thunderstorms (weather radar inoperative). */
  noThunderstorm: boolean;
  /** Passenger satisfaction points (deferred cabin defects). */
  satisfaction: number;
  /** Certified maximum level of the type, before MEL restrictions. */
  typeMaxFL: number;
  /** Names of deferred defects that restrict operations. */
  restrictions: string[];
}

export function installedMods(ac: Aircraft): ModOption[] {
  return (ac.mods ?? []).map((id) => MOD_BY_ID[id]).filter(Boolean);
}

/** Options that exist for this aircraft's type. */
export function modsForModel(modelId: string): ModOption[] {
  return MOD_OPTIONS.filter((o) => o.models.includes(modelId));
}

/** Engine equivalent flight hours since the last shop visit. */
export function engineHours(ac: Aircraft): number {
  return ac.engineWearFH ?? ac.flightHours % PART_LIFE.engineShopVisitFH;
}

/** Landing gear cycles since overhaul. */
export function gearCycles(ac: Aircraft): number {
  return ac.gearCycles ?? ac.cycles % PART_LIFE.gearOverhaulCycles;
}

export function engineDeterioration(ac: Aircraft): number {
  return Math.min(PART_LIFE.engineDeteriorationMax, (engineHours(ac) / PART_LIFE.engineDeteriorationFH) * 0.01);
}

/** Type performance with this aircraft's installed modifications and engine wear. */
export function aircraftPerformance(ac: Aircraft): AircraftPerformance {
  const base = PERFORMANCE[ac.modelId];
  const m = MODELS[ac.modelId];
  let oewKg = base.oewT * 1000;
  let fuelKg = base.fuelKg;
  let cargoKg = m.cargoKg;
  let burnFactor = 1;
  let runwayFactor = 1;
  let wearFactor = 1;
  let brakeCoolFactor = 1;
  let maintenance = 0;
  for (const o of installedMods(ac)) {
    const e = o.effects;
    oewKg += e.oewKg ?? 0;
    fuelKg += e.fuelKg ?? 0;
    cargoKg += e.cargoKg ?? 0;
    burnFactor *= e.burnFactor ?? 1;
    runwayFactor *= e.runwayFactor ?? 1;
    wearFactor *= e.wearFactor ?? 1;
    brakeCoolFactor *= e.brakeCoolFactor ?? 1;
    maintenance += e.maintenance ?? 0;
  }
  let maxFL = base.maxFL;
  let landingFactor = 1;
  let extraTurnMin = 0;
  let groundUsd = 0;
  let noThunderstorm = false;
  let satisfaction = 0;
  const restrictions: string[] = [];
  for (const d of ac.defects ?? []) {
    const def = DEFECT_BY_ID[d.code];
    if (!def || d.dueAt === undefined) continue;
    const e = def.effects;
    if (e.maxFL) maxFL = Math.min(maxFL, e.maxFL);
    runwayFactor *= e.runwayFactor ?? 1;
    landingFactor *= e.landingFactor ?? 1;
    brakeCoolFactor *= e.brakeCoolFactor ?? 1;
    extraTurnMin += e.extraTurnMin ?? 0;
    groundUsd += e.groundUsd ?? 0;
    noThunderstorm ||= !!e.noThunderstorm;
    satisfaction += e.satisfaction ?? 0;
    restrictions.push(def.name);
  }
  const engineDet = engineDeterioration(ac);
  return {
    ...base,
    maxFL,
    typeMaxFL: base.maxFL,
    oewT: oewKg / 1000,
    fuelKg,
    cargoKg: Math.max(0, cargoKg),
    burnFactor: burnFactor * (1 + engineDet),
    runwayFactor,
    wearFactor,
    brakeCoolFactor,
    maintenance,
    engineDeterioration: engineDet,
    landingFactor,
    extraTurnMin,
    groundUsd,
    noThunderstorm,
    satisfaction,
    restrictions,
  };
}

/** Add one flight's wear to the engines and gear. */
export function addPartWear(ac: Aircraft, hours: number): void {
  const p = aircraftPerformance(ac);
  ac.engineWearFH = engineHours(ac) + hours * p.wearFactor;
  ac.gearCycles = gearCycles(ac) + 1;
}

/**
 * Minutes the brakes need to cool after a landing (estimate). Heavier landings,
 * short runways and hot days need longer; fans and carbon brakes help.
 */
export function brakeCoolingMin(ac: Aircraft, lwRatio: number, runwayM: number, tempC: number): number {
  const b = BRAKE_COOLING;
  let min = b.baseMin + Math.max(0, lwRatio - 0.75) * 10 * b.perTenthAboveMin;
  if (runwayM < b.shortRunwayM) min *= b.shortRunwayFactor;
  if (tempC > b.hotC) min *= b.hotFactor;
  return Math.round(min * aircraftPerformance(ac).brakeCoolFactor);
}

// ------------------------------------------------------------------ Hangar workflow

/** Engineers committed to hangar work in progress. */
export function engineersBusy(state: WorldState, c: Company): number {
  let n = 0;
  for (const ac of Object.values(state.aircraft)) {
    if (ac.companyId === c.id && ac.work) n += ac.work.engineers ?? MOD_BY_ID[ac.work.optionId]?.engineers ?? 0;
  }
  return n;
}

export function spareEngineers(state: WorldState, c: Company): number {
  return c.workforce.engineers.headcount - requirements(state, c).engineers - engineersBusy(state, c);
}

/** Hangar slots at an airport (maintenance hangar level) and how many are in use. */
export function hangarSlots(state: WorldState, c: Company, airport: string): { total: number; used: number } {
  const total = c.bases[airport]?.facilities.maintenance ?? 0;
  let used = 0;
  for (const ac of Object.values(state.aircraft)) {
    if (ac.companyId === c.id && ac.work && ac.work.airport === airport && !ac.work.third) used++;
  }
  return { total, used };
}

export interface ModCheck {
  ok: boolean;
  /** Per requirement: label, met, detail. */
  requirements: { key: 'type' | 'installed' | 'research' | 'cash' | 'engineers' | 'hangar' | 'aircraft'; label: string; met: boolean; detail: string }[];
}

/** Whether an option can be installed now, with every requirement spelled out. */
export function checkMod(state: WorldState, c: Company, ac: Aircraft, o: ModOption, flightsBoarding = false): ModCheck {
  const reqs: ModCheck['requirements'] = [];
  const installed = ac.mods ?? [];
  reqs.push({ key: 'type', label: 'Aircraft type', met: o.models.includes(ac.modelId), detail: o.models.includes(ac.modelId) ? 'Suitable for this type' : 'Not available for this type' });
  const missing = (o.requires ?? []).filter((r) => !installed.includes(r));
  const clash = (o.excludes ?? []).filter((r) => installed.includes(r));
  const already = !o.effects.resetEngine && installed.includes(o.id);
  reqs.push({
    key: 'installed',
    label: 'Configuration',
    met: !already && !missing.length && !clash.length,
    detail: already ? 'Already installed' : missing.length ? `Needs ${missing.map((r) => MOD_BY_ID[r]?.name ?? r).join(', ')} first` : clash.length ? `Conflicts with ${clash.map((r) => MOD_BY_ID[r]?.name ?? r).join(', ')}` : 'Compatible',
  });
  if (o.research) {
    const done = c.research.completed.includes(o.research);
    reqs.push({ key: 'research', label: 'Research', met: done, detail: done ? 'Completed' : 'Not researched' });
  }
  const cost = modCost(state, o);
  reqs.push({ key: 'cash', label: 'Money', met: c.cash >= cost, detail: `${Math.round(cost / 100).toLocaleString('en-US')} USD` });
  const spare = spareEngineers(state, c);
  reqs.push({ key: 'engineers', label: 'Engineers', met: spare >= o.engineers, detail: `${o.engineers} needed, ${Math.max(0, spare)} spare beyond fleet requirements` });
  const at = ac.inFlight ? null : ac.loc ?? ac.base;
  const slots = at ? hangarSlots(state, c, at) : { total: 0, used: 0 };
  reqs.push({
    key: 'hangar',
    label: 'Hangar slot',
    met: !!at && slots.total > slots.used,
    detail: !at ? 'Aircraft is flying' : slots.total === 0 ? `No maintenance hangar of yours at ${at}` : `${slots.total - slots.used} of ${slots.total} free at ${at}`,
  });
  const busy = ac.work ? 'Hangar work already in progress' : ac.status !== 'active' ? `Aircraft is ${ac.status}` : ac.inFlight ? 'Aircraft is flying' : flightsBoarding ? 'Passengers are boarding' : '';
  reqs.push({ key: 'aircraft', label: 'Aircraft available', met: !busy, detail: busy || 'On the ground and free' });
  return { ok: reqs.every((r) => r.met), requirements: reqs };
}

export function modCost(state: WorldState, o: ModOption): number {
  return cents(o.costUsd * state.economy.inflationIndex * 100);
}

/**
 * Start hangar work. The caller cancels flights released for the aircraft.
 * Throws GameError with the first unmet requirement.
 */
export function startMod(state: WorldState, c: Company, ac: Aircraft, o: ModOption, flightsBoarding: boolean): { doneAt: number; cost: number } {
  const chk = checkMod(state, c, ac, o, flightsBoarding);
  const fail = chk.requirements.find((r) => !r.met);
  if (fail) throw new GameError(`${fail.label}: ${fail.detail}.`);
  const cost = modCost(state, o);
  book(c, 'maintenance', -cost);
  const doneAt = state.now + o.downtimeHours * HOUR;
  ac.work = { kind: 'mod', optionId: o.id, airport: ac.loc ?? ac.base, startAt: state.now, doneAt, engineers: o.engineers };
  ac.status = 'maintenance';
  ac.statusUntilTick = msToTick(doneAt - 1, state.epochDay) + 1;
  schedule(state, { at: doneAt, kind: 'work', aircraftId: ac.id });
  return { doneAt, cost };
}

/** Queue event: hangar work finished. */
export function completeMod(state: WorldState, aircraftId: string): void {
  const ac = state.aircraft[aircraftId];
  if (!ac?.work || ac.work.doneAt > state.now) return;
  const o = MOD_BY_ID[ac.work.optionId];
  delete ac.work;
  if (o) {
    if (o.effects.resetEngine) ac.engineWearFH = 0;
    else ac.mods = [...(ac.mods ?? []), o.id];
  }
  if (ac.status === 'maintenance') {
    ac.status = 'active';
    ac.statusUntilTick = state.tick;
  }
  const c = state.companies[ac.companyId];
  if (c && !c.isAI && o) pushNews(state, { category: 'company', headline: `${o.name} completed on ${ac.registration}`, body: `The aircraft is back in service at ${ac.loc ?? ac.base}.`, companyId: c.id, private: true });
}

/** Part groups for one aircraft type, in display order. */
export const PART_GROUPS: { id: PartGroup; label: string }[] = [
  { id: 'gear', label: 'Landing gear and brakes' },
  { id: 'engine', label: 'Engines' },
  { id: 'tank', label: 'Fuel tanks' },
];

export { MIN };
