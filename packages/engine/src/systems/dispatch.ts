/**
 * Flight dispatch: flight level, winds, alternate, fuel plan, weight and
 * balance limits, ETOPS and the release decision.
 *
 * `planFlight` is pure: it reads the world but never changes it and never
 * draws from the RNG, so the UI can preview a plan and the simulation gets
 * the same answer. Rules and constants live in data/performance.ts.
 */
import type { Aircraft, Company, FlightInstance, WorldState } from '../types';
import type { CabinConfig } from '../data/aircraft';
import { MODELS, type AircraftModel } from '../data/aircraft';
import { AIRPORTS } from '../data/airports';
import { PERFORMANCE, DISPATCH, type PerfRow } from '../data/performance';
import { haversineKm } from '../core/util';
import { getModifiers, hasCapability } from './modifiers';
import { aircraftAge } from './fleet';
import { aircraftPerformance } from './mods';
import { LAND_MASK_B64 } from '../data/landmask';
import { weatherAt, routeWindKt, initialTrack, greatCirclePoints, type Weather } from './weather';

const KT_TO_KMH = 1.852;

export interface FuelPlan {
  taxi: number;
  trip: number;
  contingency: number;
  alternate: number;
  finalReserve: number;
  /** Discretionary and weather extra fuel. */
  extra: number;
  /** Total fuel on board at engine start. */
  block: number;
  /** Fuel burned from engine start to engine stop (taxi out + trip + taxi in). */
  burn: number;
}

export interface WeightPlan {
  oew: number;
  payload: number;
  paxKg: number;
  bagKg: number;
  cargoKg: number;
  zfw: number;
  tow: number;
  lw: number;
  /** Structural limits. */
  mzfw: number;
  mtow: number;
  mlw: number;
  /** Limits after runway length and temperature. */
  rtow: number;
  rlw: number;
  fuelCapacity: number;
  /** The limit that restricted payload, if any. */
  limiting: 'MZFW' | 'MTOW' | 'MLW' | 'FUEL' | null;
}

export interface DispatchOverrides {
  costIndex?: number;
  cruiseFL?: number;
  extraFuelKg?: number;
}

export interface FlightRelease {
  computedAt: number;
  costIndex: number;
  cruiseFL: number;
  optimumFL: number;
  track: number;
  windKt: number;
  tasKt: number;
  gsKt: number;
  airMin: number;
  taxiOutMin: number;
  taxiInMin: number;
  blockMin: number;
  alternate: string | null;
  alternateKm: number;
  isolated: boolean;
  etops: { needed: boolean; requiredMin: number; approvedMin: number };
  depWx: Weather;
  arrWx: Weather;
  fuel: FuelPlan;
  weights: WeightPlan;
  /** Passengers and cargo that cannot be carried within the limits. */
  offload: { pax: CabinConfig; cargoKg: number };
  /** Blocking reasons; a flight with any is not released. */
  blocks: string[];
  warnings: string[];
  legal: boolean;
}

// ------------------------------------------------------------------ Helpers

/** Cruise fuel flow in kg per minute at typical weight (estimate derived from average burn). */
export function cruiseFlowKgMin(m: AircraftModel): number {
  return (m.fuelKgPerKm * m.speedKmh) / 60;
}

/** Reference weight at which the average burn applies (estimate). */
function refWeightKg(m: AircraftModel, p: PerfRow): number {
  return (p.oewT + 0.6 * (m.mtowT - p.oewT)) * 1000;
}

/** Optimum cruise level for the sector length (hundreds of feet). */
export function optimumFL(m: AircraftModel, p: PerfRow, distanceKm: number): number {
  const cap = distanceKm < 250 ? 200 : distanceKm < 450 ? 280 : distanceKm < 700 ? 340 : 999;
  const ceiling = p.maxFL >= 370 ? p.maxFL - 20 : p.maxFL;
  return Math.min(cap, ceiling);
}

/**
 * Semicircular rule (ICAO Annex 2, RVSM): eastbound tracks (000-179) fly
 * odd thousands (FL350, 370), westbound tracks even thousands (FL340, 360).
 */
export function semicircularFL(fl: number, track: number): number {
  const east = track < 180;
  let k = Math.floor(fl / 10);
  if ((k % 2 === 1) !== east) k -= 1;
  return Math.max(east ? 30 : 40, k * 10);
}

export function flAllowed(fl: number, track: number, p: PerfRow): string | null {
  if (!Number.isInteger(fl) || fl % 10 !== 0) return 'Flight levels are in steps of 1,000 ft (e.g. FL350).';
  if (fl < 100 && p.maxFL > 150) return 'Minimum flight level is FL100.';
  if (fl > p.maxFL) return `Above the type's maximum certified level (FL${p.maxFL}).`;
  const east = track < 180;
  if ((Math.floor(fl / 10) % 2 === 1) !== east) return east ? 'Eastbound flights fly odd levels (FL330, 350, 370...).' : 'Westbound flights fly even levels (FL340, 360, 380...).';
  return null;
}

function speedFactor(ci: number): number {
  return 1 + (ci - DISPATCH.defaultCostIndex) * 0.0004;
}
function ciFuelFactor(ci: number): number {
  return 1 + (ci - DISPATCH.defaultCostIndex) * 0.0005;
}
function levelFactor(fl: number, opt: number): number {
  const d = (fl - opt) / 10;
  return 1 + (d < 0 ? -d * DISPATCH.levelPenaltyBelow : d * DISPATCH.levelPenaltyAbove);
}

export function taxiMinutes(state: WorldState, code: string, out: boolean): number {
  const ap = AIRPORTS[code];
  const base = (out ? DISPATCH.taxiOutMin : DISPATCH.taxiInMin)[ap.size];
  return Math.round(base * (1 + 0.3 * (state.airports[code]?.congestion ?? 0)));
}

// ------------------------------------------------------------------ Alternates and ETOPS

const altCandidates = new Map<string, { code: string; km: number }[]>();

/** Airports near `dest` with a long enough runway, nearest first (static data, cached). */
function alternateCandidates(dest: string, minRunway: number): { code: string; km: number }[] {
  const key = `${dest}|${minRunway}`;
  let list = altCandidates.get(key);
  if (!list) {
    const d = AIRPORTS[dest];
    list = Object.values(AIRPORTS)
      .filter((a) => a.code !== dest && a.runwayM >= minRunway && a.size >= 2)
      .map((a) => ({ code: a.code, km: haversineKm(d.lat, d.lon, a.lat, a.lon) }))
      .filter((x) => x.km >= 30 && x.km <= DISPATCH.maxAlternateKm)
      .sort((a, b) => a.km - b.km || (a.code < b.code ? -1 : 1));
    altCandidates.set(key, list);
  }
  return list;
}

/** Nearest usable alternate: open, not closed, weather not below landing minima. */
export function pickAlternate(state: WorldState, dest: string, m: AircraftModel, atMs: number): { code: string; km: number } | null {
  const minRunway = Math.round(m.runwayM * DISPATCH.landingFieldRatio);
  for (const c of alternateCandidates(dest, minRunway)) {
    const st = state.airports[c.code];
    if (!st || !st.open || st.closedUntil > state.tick) continue;
    if (weatherAt(state, c.code, atMs).category === 'LIMC') continue;
    return c;
  }
  return null;
}

let landBits: Uint8Array | null = null;

/** True when a point is on land in the coarse 1-degree mask. */
export function isOverLand(lat: number, lon: number): boolean {
  if (!landBits) landBits = Uint8Array.from(atob(LAND_MASK_B64), (ch) => ch.charCodeAt(0));
  const y = Math.min(179, Math.max(0, Math.floor(90 - lat)));
  const x = ((Math.floor(lon + 180) % 360) + 360) % 360;
  const i = y * 360 + x;
  return (landBits[i >> 3] & (1 << (i & 7))) !== 0;
}

const gapCache = new Map<string, number>();

/**
 * Largest distance (km) from the over-water part of the route to the
 * nearest adequate airport. Simplification: the game lists 665 airports,
 * far fewer than real diversion airports, so overland segments are assumed
 * to be within reach of one and only over-water segments count.
 */
export function routeMaxGapKm(from: string, to: string, minRunway: number): number {
  const key = from < to ? `${from}|${to}|${minRunway}` : `${to}|${from}|${minRunway}`;
  const hit = gapCache.get(key);
  if (hit !== undefined) return hit;
  const a = AIRPORTS[from];
  const b = AIRPORTS[to];
  const dist = haversineKm(a.lat, a.lon, b.lat, b.lon);
  const pts = greatCirclePoints(a, b, Math.max(2, Math.ceil(dist / 100)));
  const adequate = Object.values(AIRPORTS).filter((x) => x.runwayM >= minRunway);
  let worst = 0;
  for (const p of pts) {
    if (isOverLand(p.lat, p.lon)) continue;
    let best = Infinity;
    for (const ap of adequate) {
      const d = haversineKm(p.lat, p.lon, ap.lat, ap.lon);
      if (d < best) best = d;
      if (best < 100) break;
    }
    if (best > worst) worst = best;
  }
  gapCache.set(key, worst);
  return worst;
}

/** ETOPS requirement for a model on a route (minutes at one-engine-inoperative speed). */
export function etopsRequirement(m: AircraftModel, from: string, to: string): { needed: boolean; requiredMin: number; approvedMin: number } {
  const p = PERFORMANCE[m.id];
  const minRunway = Math.min(DISPATCH.adequateRunwayM, Math.round(m.runwayM * DISPATCH.landingFieldRatio));
  const gap = routeMaxGapKm(from, to, minRunway);
  const requiredMin = Math.round((gap / (m.speedKmh * DISPATCH.oeiSpeedRatio)) * 60);
  const needed = p.etopsMin !== -1 && requiredMin > DISPATCH.etopsThresholdMin;
  return { needed, requiredMin, approvedMin: p.etopsMin };
}

/** Why a company may not fly a model on a route under ETOPS rules, or null. */
export function etopsBlock(c: Company, m: AircraftModel, from: string, to: string, req?: ReturnType<typeof etopsRequirement>): string | null {
  const e = req ?? etopsRequirement(m, from, to);
  if (!e.needed) return null;
  if (e.approvedMin < e.requiredMin) {
    return e.approvedMin === 0
      ? `ETOPS: the route is up to ${e.requiredMin} min from a diversion airport; the ${m.name} is not ETOPS approved (limit 60 min).`
      : `ETOPS: the route needs ${e.requiredMin} min; the ${m.name} is approved for ${e.approvedMin} min.`;
  }
  if (!hasCapability(c, 'longHaul')) return `ETOPS: the route is up to ${e.requiredMin} min from a diversion airport; your airline needs ETOPS approval (Long-Haul Operations research).`;
  return null;
}

// ------------------------------------------------------------------ Payload

export function paxMassKg(distanceKm: number): { pax: number; bag: number } {
  return { pax: DISPATCH.paxMassKg, bag: DISPATCH.bagMassKg * DISPATCH.bagsPerPax(distanceKm) };
}

function paxCount(p: CabinConfig): number {
  return p.F + p.J + p.Y;
}

// ------------------------------------------------------------------ Planner

interface Ctx {
  m: AircraftModel;
  p: PerfRow;
  flow: number;
  burnFactor: number;
  refW: number;
  airMin: number;
  taxiOutMin: number;
  taxiInMin: number;
  altKm: number;
  isolated: boolean;
  extraHoldMin: number;
  manualExtra: number;
}

/** Fuel plan for a zero-fuel weight, iterating because burn depends on weight. */
function fuelFor(ctx: Ctx, zfwKg: number, withExtra: boolean): FuelPlan & { tow: number; lw: number } {
  const { m, flow, refW } = ctx;
  const hold = flow * DISPATCH.holdFlowRatio;
  const taxi = Math.round(ctx.taxiOutMin * flow * DISPATCH.taxiFlowRatio);
  const taxiIn = Math.round(ctx.taxiInMin * flow * DISPATCH.taxiFlowRatio);
  const alternate = ctx.isolated ? 0 : Math.round(m.fuelKgPerKm * ctx.altKm * 1.1 + flow * DISPATCH.alternateAllowanceMin);
  const finalReserve = Math.round(ctx.isolated ? flow * DISPATCH.isolatedReserveMin : hold * DISPATCH.finalReserveMin);
  const extra = withExtra ? Math.round(hold * ctx.extraHoldMin + ctx.manualExtra) : 0;
  let trip = flow * (ctx.airMin + DISPATCH.climbPenaltyMin) * ctx.burnFactor;
  let tow = zfwKg + trip;
  for (let i = 0; i < 4; i++) {
    const contingency = Math.max(trip * DISPATCH.contingencyPct, hold * DISPATCH.contingencyMinHoldMin);
    tow = zfwKg + trip + contingency + alternate + finalReserve + extra;
    const avgW = tow - trip / 2;
    const wf = 1 + DISPATCH.weightSensitivity * (avgW / refW - 1);
    trip = flow * (ctx.airMin + DISPATCH.climbPenaltyMin) * ctx.burnFactor * wf;
  }
  const tripR = Math.round(trip);
  const contingency = Math.round(Math.max(trip * DISPATCH.contingencyPct, hold * DISPATCH.contingencyMinHoldMin));
  const block = taxi + tripR + contingency + alternate + finalReserve + extra;
  const towR = zfwKg + block - taxi;
  return { taxi, trip: tripR, contingency, alternate, finalReserve, extra, block, burn: taxi + tripR + taxiIn, tow: towR, lw: towR - tripR };
}

/**
 * Plan a flight. `std` is the scheduled departure (UTC ms). The plan keeps
 * passengers ahead of cargo: if a limit is exceeded, discretionary extra
 * fuel goes first, then cargo, then economy, business and first passengers.
 */
export function planFlight(state: WorldState, c: Company, ac: Aircraft, f: FlightInstance, overrides: DispatchOverrides = {}): FlightRelease {
  const m = MODELS[ac.modelId];
  // Type figures with this aircraft's modifications and engine wear.
  const p = aircraftPerformance(ac);
  const mods = getModifiers(state, c);
  const blocks: string[] = [];
  const warnings: string[] = [];
  const std = f.std;
  const ci = Math.max(0, Math.min(100, Math.round(overrides.costIndex ?? c.dispatch?.costIndex ?? DISPATCH.defaultCostIndex)));
  const track = initialTrack(f.from, f.to);
  const optFL = semicircularFL(optimumFL(m, p, f.distanceKm), track);
  let fl = optFL;
  if (overrides.cruiseFL !== undefined) {
    const err = flAllowed(overrides.cruiseFL, track, p);
    if (err) warnings.push(`Requested FL${overrides.cruiseFL} not used: ${err}`);
    else fl = overrides.cruiseFL;
  }
  const windKt = routeWindKt(state, f.from, f.to, std, fl);
  const tasKmh = m.speedKmh * speedFactor(ci);
  const gsKmh = Math.max(tasKmh * 0.5, tasKmh + windKt * KT_TO_KMH);
  const airMin = Math.round((f.distanceKm / gsKmh) * 60 + DISPATCH.airborneAllowanceMin);
  const taxiOutMin = taxiMinutes(state, f.from, true);
  const taxiInMin = taxiMinutes(state, f.to, false);
  const sta = std + (taxiOutMin + airMin) * 60_000;
  const depWx = weatherAt(state, f.from, std);
  const arrWx = weatherAt(state, f.to, sta);
  const alt = pickAlternate(state, f.to, m, sta);
  const isolated = !alt;
  if (isolated) warnings.push(`No alternate within ${DISPATCH.maxAlternateKm} km of ${f.to}: isolated-aerodrome reserve (2 h of cruise fuel) planned.`);

  // Extra fuel: company policy plus weather at the destination.
  let extraHoldMin = c.dispatch?.extraFuelMin ?? 0;
  if (arrWx.phenomenon === 'thunderstorm') {
    extraHoldMin += 15;
    warnings.push(`Thunderstorms forecast at ${f.to}: 15 min extra fuel for holding.`);
  } else if (arrWx.category === 'IMC' || arrWx.category === 'LIMC') {
    extraHoldMin += 10;
    warnings.push(`${arrWx.category === 'LIMC' ? 'Low visibility' : 'Instrument conditions'} forecast at ${f.to}: 10 min extra fuel.`);
  }
  const manualExtra = Math.max(0, Math.round(overrides.extraFuelKg ?? 0));
  const ctx: Ctx = {
    m,
    p,
    flow: cruiseFlowKgMin(m),
    burnFactor: (1 + 0.005 * aircraftAge(state, ac)) * (1 - mods.fuelEfficiency) * ciFuelFactor(ci) * levelFactor(fl, optimumFL(m, { ...p, maxFL: p.typeMaxFL }, f.distanceKm)) * p.burnFactor,
    refW: refWeightKg(m, p),
    airMin,
    taxiOutMin,
    taxiInMin,
    altKm: alt?.km ?? 0,
    isolated,
    extraHoldMin,
    manualExtra,
  };

  // Runway-limited weights (take-off distance grows with weight squared, landing distance with weight).
  const reqTo = m.runwayM * p.runwayFactor * (1 + Math.max(0, depWx.tempC - 15) * DISPATCH.runwayTempFactor);
  const rwDep = AIRPORTS[f.from].runwayM;
  const rwArr = AIRPORTS[f.to].runwayM;
  const mtow = m.mtowT * 1000;
  const mlw = p.mlwT * 1000;
  const mzfw = p.mzfwT * 1000;
  const oew = p.oewT * 1000;
  const rtow = Math.round(rwDep >= reqTo ? mtow : mtow * Math.sqrt(rwDep / reqTo));
  const reqLd = m.runwayM * DISPATCH.landingFieldRatio * p.landingFactor;
  const rlw = Math.round(rwArr >= reqLd ? mlw : mlw * (rwArr / reqLd));
  if (rwDep < reqTo * DISPATCH.minTakeoffRunwayRatio) blocks.push(`Runway at ${f.from} (${rwDep} m) is too short: the ${m.name} needs about ${Math.round(reqTo)} m at ${depWx.tempC} C.`);
  if (rwArr < m.runwayM * DISPATCH.minLandingRunwayRatio) blocks.push(`Runway at ${f.to} (${rwArr} m) is too short to land the ${m.name}.`);
  if (rtow < mtow) warnings.push(`Take-off weight limited to ${(rtow / 1000).toFixed(1)} t by runway length at ${depWx.tempC} C.`);

  // Deferred defects (MEL restrictions)
  if (p.noThunderstorm && (depWx.phenomenon === 'thunderstorm' || arrWx.phenomenon === 'thunderstorm')) blocks.push(`Weather radar inoperative (MEL): no dispatch with thunderstorms forecast at ${depWx.phenomenon === 'thunderstorm' ? f.from : f.to}.`);
  if (p.restrictions.length) warnings.push(`Deferred defects: ${p.restrictions.join(', ')}.`);

  // ETOPS
  const etops = etopsRequirement(m, f.from, f.to);
  const eb = etopsBlock(c, m, f.from, f.to, etops);
  if (eb) blocks.push(eb);

  // Booked payload
  const mass = paxMassKg(f.distanceKm);
  const perPax = mass.pax + mass.bag;
  const bookedPax = { ...f.pax };
  // Cargo beyond the hold (smaller with additional centre tanks) stays behind.
  const holdCut = Math.max(0, Math.round(f.cargoKg) - Math.round(p.cargoKg));
  const bookedCargo = Math.round(f.cargoKg) - holdCut;
  if (holdCut > 0) warnings.push(`Cargo hold holds ${Math.round(p.cargoKg).toLocaleString('en-US')} kg with the installed fuel tanks: ${holdCut.toLocaleString('en-US')} kg of cargo stays behind.`);
  const payloadOf = (pax: CabinConfig, cargo: number) => Math.round(paxCount(pax) * perPax + cargo);
  const check = (payload: number, withExtra: boolean) => {
    const zfw = oew + payload;
    const fp = fuelFor(ctx, zfw, withExtra);
    const fails: WeightPlan['limiting'][] = [];
    if (zfw > mzfw) fails.push('MZFW');
    if (fp.tow > rtow) fails.push('MTOW');
    if (fp.lw > rlw) fails.push('MLW');
    if (fp.block > p.fuelKg) fails.push('FUEL');
    return { zfw, fp, fails };
  };

  const booked = payloadOf(bookedPax, bookedCargo);
  let withExtra = true;
  let r = check(booked, true);
  if (r.fails.length && (extraHoldMin > 0 || manualExtra > 0)) {
    const r2 = check(booked, false);
    if (r2.fails.length < r.fails.length || !r2.fails.length) {
      withExtra = false;
      r = r2;
      warnings.push('Extra fuel removed to stay within limits.');
    }
  }
  let payload = booked;
  let limiting: WeightPlan['limiting'] = null;
  if (r.fails.length) {
    limiting = r.fails[0];
    const zero = check(0, withExtra);
    if (zero.fails.length) {
      for (const lim of zero.fails) {
        if (lim === 'FUEL') blocks.push(`Beyond range: needs ${zero.fp.block.toLocaleString('en-US')} kg of fuel; the tanks hold ${p.fuelKg.toLocaleString('en-US')} kg.`);
        else if (lim === 'MTOW') blocks.push(`Fuel alone exceeds the take-off weight limit (${(rtow / 1000).toFixed(1)} t).`);
        else if (lim === 'MLW') blocks.push(`Landing weight would exceed ${(rlw / 1000).toFixed(1)} t even without payload.`);
      }
      payload = 0;
    } else {
      // Largest payload within all limits (every limit grows with payload).
      let lo = 0;
      let hi = booked;
      while (hi - lo > 10) {
        const mid = Math.floor((lo + hi) / 2);
        if (check(mid, withExtra).fails.length) hi = mid;
        else lo = mid;
      }
      payload = lo;
    }
    r = check(payload, withExtra);
  }

  // Offload: cargo first, then economy, business, first.
  let excess = booked - payload;
  const cargoCut = Math.min(bookedCargo, excess);
  excess -= cargoCut;
  const offPax: CabinConfig = { F: 0, J: 0, Y: 0 };
  for (const k of ['Y', 'J', 'F'] as const) {
    if (excess <= 0) break;
    const n = Math.min(bookedPax[k], Math.ceil(excess / perPax));
    offPax[k] = n;
    excess -= n * perPax;
  }
  const carriedPax = { F: bookedPax.F - offPax.F, J: bookedPax.J - offPax.J, Y: bookedPax.Y - offPax.Y };
  const carriedCargo = bookedCargo - cargoCut;
  const finalPayload = payloadOf(carriedPax, carriedCargo);
  r = check(finalPayload, withExtra);
  const offN = paxCount(offPax);
  if (blocks.length === 0 && (offN > 0 || cargoCut > 0)) {
    warnings.push(`${limiting ?? 'Weight'} limit: offloading ${cargoCut > 0 ? `${cargoCut.toLocaleString('en-US')} kg cargo` : ''}${cargoCut > 0 && offN > 0 ? ' and ' : ''}${offN > 0 ? `${offN} passengers` : ''}.`);
  }
  const scheduledBlock = f.blockMin;
  const blockMin = taxiOutMin + airMin + taxiInMin;
  if (blockMin > scheduledBlock + 15) warnings.push(`Planned block time ${blockMin} min is ${blockMin - scheduledBlock} min over schedule (${windKt < 0 ? `${-windKt} kt headwind` : 'taxi and routing'}).`);
  if (arrWx.category === 'LIMC' && AIRPORTS[f.to].size < 4) warnings.push(`Low visibility at ${f.to}; approach may need CAT II/III equipment.`);

  return {
    computedAt: state.now,
    costIndex: ci,
    cruiseFL: fl,
    optimumFL: optFL,
    track: Math.round(track),
    windKt,
    tasKt: Math.round(tasKmh / KT_TO_KMH),
    gsKt: Math.round(gsKmh / KT_TO_KMH),
    airMin,
    taxiOutMin,
    taxiInMin,
    blockMin,
    alternate: alt?.code ?? null,
    alternateKm: Math.round(alt?.km ?? 0),
    isolated,
    etops,
    depWx,
    arrWx,
    fuel: { taxi: r.fp.taxi, trip: r.fp.trip, contingency: r.fp.contingency, alternate: r.fp.alternate, finalReserve: r.fp.finalReserve, extra: r.fp.extra, block: r.fp.block, burn: r.fp.burn },
    weights: {
      oew,
      payload: finalPayload,
      paxKg: Math.round(paxCount(carriedPax) * mass.pax),
      bagKg: Math.round(paxCount(carriedPax) * mass.bag),
      cargoKg: carriedCargo,
      zfw: r.zfw,
      tow: r.fp.tow,
      lw: r.fp.lw,
      mzfw,
      mtow,
      mlw,
      rtow,
      rlw,
      fuelCapacity: p.fuelKg,
      limiting,
    },
    offload: { pax: offPax, cargoKg: cargoCut + holdCut },
    blocks,
    warnings,
    legal: blocks.length === 0,
  };
}

/**
 * Still-air fuel burn estimate (engine start to stop) for costs and route
 * estimates when no flight plan exists.
 */
export function estimateBurnKg(state: WorldState, c: Company, modelId: string, ageYears: number, distanceKm: number, payloadKg: number): number {
  const m = MODELS[modelId];
  const p = PERFORMANCE[modelId];
  const mods = getModifiers(state, c);
  const flow = cruiseFlowKgMin(m);
  const airMin = (distanceKm / m.speedKmh) * 60 + DISPATCH.airborneAllowanceMin;
  const ctx: Ctx = {
    m,
    p,
    flow,
    burnFactor: (1 + 0.005 * ageYears) * (1 - mods.fuelEfficiency),
    refW: refWeightKg(m, p),
    airMin,
    taxiOutMin: DISPATCH.taxiOutMin[3],
    taxiInMin: DISPATCH.taxiInMin[3],
    altKm: 200,
    isolated: false,
    extraHoldMin: 0,
    manualExtra: 0,
  };
  return fuelFor(ctx, p.oewT * 1000 + payloadKg, false).burn;
}
