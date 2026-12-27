/**
 * EconomyEngine and EventManager: business cycle, fuel, inflation, interest
 * rates, currencies, random world events and cargo contract offers.
 */
import type { ActiveEvent, EconomyState, WorldState, Company, CargoKind } from '../types';
import type { RegionId } from '../data/countries';
import { REGIONS } from '../data/countries';
import { AIRPORT_LIST, AIRPORTS } from '../data/airports';
import { MODELS } from '../data/aircraft';
import { cents } from '../core/money';
import { chance, gaussian, nextRandom, pick, randInt, randRange } from '../core/rng';
import { clamp } from '../core/util';
import { dayOf, HOURS_PER_DAY, toDate } from '../core/time';
import { book, newId, pushNews } from './ledger';
import { referenceFares, distanceBetween } from './demand';

const REGION_IDS = Object.keys(REGIONS) as RegionId[];

export function initialEconomy(): EconomyState {
  const fx = {} as Record<RegionId, number>;
  const rd = {} as Record<RegionId, number>;
  const carbon = {} as Record<RegionId, number>;
  for (const r of REGION_IDS) {
    fx[r] = 1;
    rd[r] = 1;
    carbon[r] = r === 'EU' ? 50 : 0;
  }
  return {
    fuelPrice: 0.75,
    fuelMean: 0.75,
    inflationIndex: 1,
    inflationRate: 0.025,
    baseRate: 0.035,
    phase: 'expansion',
    phaseDays: 200,
    cycleIndex: 1.02,
    fx,
    regionDemand: rd,
    leaseMarket: 1,
    maintenanceCostIndex: 1,
    carbonPrice: carbon,
    history: [],
  };
}

const PHASE: Record<EconomyState['phase'], { target: number; minDays: number; meanDays: number; next: EconomyState['phase']; label: string }> = {
  expansion: { target: 1.06, minDays: 600, meanDays: 1500, next: 'peak', label: 'The global economy has peaked' },
  peak: { target: 1.1, minDays: 120, meanDays: 250, next: 'recession', label: 'Recession hits the global economy' },
  recession: { target: 0.86, minDays: 200, meanDays: 420, next: 'recovery', label: 'Economic recovery under way' },
  recovery: { target: 0.97, minDays: 250, meanDays: 500, next: 'expansion', label: 'Economic expansion returns' },
};

export function economyDaily(state: WorldState): void {
  const e = state.economy;
  const r = state.rng;
  const ph = PHASE[e.phase];
  e.phaseDays += 1;
  if (e.phaseDays > ph.minDays && chance(r, 1 / (ph.meanDays - ph.minDays))) {
    e.phase = ph.next;
    e.phaseDays = 0;
    pushNews(state, {
      category: 'economy',
      headline: ph.label,
      body: e.phase === 'recession' ? 'Passenger and cargo demand is falling across markets. Airlines with high debt and low liquidity are most exposed.' : e.phase === 'expansion' ? 'Demand growth is accelerating. Expansion opportunities are opening up.' : e.phase === 'peak' ? 'Demand is strong but growth is slowing; fuel and interest rates may rise.' : 'Demand is stabilizing and slowly recovering.',
    });
  }
  e.cycleIndex += (PHASE[e.phase].target - e.cycleIndex) * 0.006 + gaussian(r, 0, 0.002);
  e.cycleIndex = clamp(e.cycleIndex, 0.75, 1.2);

  // Fuel: mean-reverting random walk; booms push prices up.
  const fuelTarget = e.fuelMean * (0.85 + 0.15 * e.cycleIndex / 1.0);
  e.fuelPrice += (fuelTarget - e.fuelPrice) * 0.01 + gaussian(r, 0, 0.009) * e.fuelPrice;
  e.fuelPrice = clamp(e.fuelPrice, 0.35, 2.2);

  // Inflation and central bank
  const inflTarget = 0.025 + (e.cycleIndex - 1) * 0.08 + (e.fuelPrice / e.fuelMean - 1) * 0.01;
  e.inflationRate += (inflTarget - e.inflationRate) * 0.01 + gaussian(r, 0, 0.0004);
  e.inflationRate = clamp(e.inflationRate, -0.01, 0.12);
  e.inflationIndex *= 1 + e.inflationRate / 365;
  const rateTarget = clamp(0.015 + 1.5 * (e.inflationRate - 0.02) + 0.3 * (e.cycleIndex - 1), 0.0025, 0.11);
  e.baseRate += (rateTarget - e.baseRate) * 0.004;

  for (const reg of REGION_IDS) {
    if (reg !== 'NA') e.fx[reg] = clamp(e.fx[reg] + (1 - e.fx[reg]) * 0.002 + gaussian(r, 0, 0.003), 0.5, 1.6);
    e.regionDemand[reg] += (1 - e.regionDemand[reg]) * 0.004;
  }
  e.leaseMarket += (1 - e.leaseMarket) * 0.004;
  e.maintenanceCostIndex += (1 - e.maintenanceCostIndex) * 0.003;

  e.history.push({ day: dayOf(state.tick), fuel: +e.fuelPrice.toFixed(4), cycle: +e.cycleIndex.toFixed(4), baseRate: +e.baseRate.toFixed(5), inflation: +e.inflationRate.toFixed(5) });
  if (e.history.length > 1100) e.history.shift();
}

// ------------------------------------------------------------------ Events

function addEvent(state: WorldState, type: string, days: number, params: ActiveEvent['params'], headline: string, body: string, category: 'event' | 'economy' | 'airport' | 'industry' = 'event'): void {
  state.events.push({ id: newId(state, 'ev'), type, startTick: state.tick, endTick: state.tick + Math.round(days * HOURS_PER_DAY), params, headline });
  pushNews(state, { category, headline, body });
}

function weightedAirport(state: WorldState, weight: (code: string) => number): string {
  const list = AIRPORT_LIST.filter((a) => state.airports[a.code].open);
  let total = 0;
  for (const a of list) total += weight(a.code);
  let x = nextRandom(state.rng) * total;
  for (const a of list) {
    x -= weight(a.code);
    if (x <= 0) return a.code;
  }
  return list[list.length - 1].code;
}

function airportsInUse(state: WorldState): Set<string> {
  const s = new Set<string>();
  for (const r of Object.values(state.routes)) {
    s.add(r.origin);
    s.add(r.destination);
  }
  return s;
}

export function eventsDaily(state: WorldState): void {
  const r = state.rng;
  const e = state.economy;
  const tick = state.tick;
  // Expire events and revert their temporary effects.
  for (const ev of state.events) {
    if (ev.endTick > tick) continue;
    const ap = typeof ev.params.airport === 'string' ? state.airports[ev.params.airport] : undefined;
    if (ev.type === 'fuel_shortage' && ap) ap.fuelMultiplier = 1;
    if ((ev.type === 'tourism_boom' || ev.type === 'major_event') && ap) ap.tourismBoost = Math.max(1, ap.tourismBoost / Number(ev.params.factor));
    if (ev.type === 'fee_incentive' && ap) ap.feeMultiplier = ap.feeMultiplier / Number(ev.params.factor);
    if (ev.type === 'travel_advisory') {
      for (const a of AIRPORT_LIST) if (a.country === ev.params.country) state.airports[a.code].tourismBoost /= Number(ev.params.factor);
    }
    if (ev.type === 'production_delay') {
      for (const m of Object.values(MODELS)) if (m.manufacturer === ev.params.manufacturer) state.productionDelay[m.id] = Math.max(0, (state.productionDelay[m.id] ?? 0) - Number(ev.params.days));
    }
  }
  state.events = state.events.filter((ev) => ev.endTick > tick);

  const used = airportsInUse(state);
  const relevance = (code: string) => (used.has(code) ? 4 : 1) * AIRPORTS[code].size;

  // Severe weather closures (frequent, short)
  if (chance(r, 1 / 12)) {
    const code = weightedAirport(state, (c) => AIRPORTS[c].weatherRisk * relevance(c));
    const hours = randInt(r, 8, 40);
    state.airports[code].closedUntil = tick + hours;
    const a = AIRPORTS[code];
    addEvent(state, 'weather', hours / 24, { airport: code }, `Severe weather closes ${a.city} (${code})`, `${a.name} is closed for about ${hours} hours. Flights are cancelled.`, 'airport');
  }
  if (chance(r, 1 / 90)) {
    const code = weightedAirport(state, relevance);
    const days = randInt(r, 1, 3);
    state.airports[code].strikeUntil = tick + days * 24;
    addEvent(state, 'airport_strike', days, { airport: code }, `Ground staff strike at ${AIRPORTS[code].city}`, `Heavy delays and cancellations expected at ${code} for ${days} day(s).`, 'airport');
  }
  if (chance(r, 1 / 120)) {
    const code = weightedAirport(state, (c) => (AIRPORTS[c].size >= 3 ? relevance(c) : 0.01));
    const days = randInt(r, 5, 15);
    state.airports[code].fuelMultiplier = 1.8;
    addEvent(state, 'fuel_shortage', days, { airport: code }, `Fuel shortage at ${AIRPORTS[code].city}`, `Fuel suppliers at ${code} are rationing. Local fuel costs +80% for ~${days} days.`, 'airport');
  }
  if (chance(r, 1 / 500)) {
    const f = randRange(r, 1.25, 1.6);
    e.fuelPrice = clamp(e.fuelPrice * f, 0.35, 2.2);
    pushNews(state, { category: 'economy', headline: `Oil supply shock: jet fuel jumps ${Math.round((f - 1) * 100)}%`, body: 'Geopolitical tensions disrupt crude supply. Airlines without hedging feel the pain immediately.' });
  }
  if (chance(r, 1 / 400)) {
    const inService = new Map<string, number>();
    for (const ac of Object.values(state.aircraft)) inService.set(ac.modelId, (inService.get(ac.modelId) ?? 0) + 1);
    const models = [...inService.keys()];
    if (models.length) {
      const id = pick(r, models);
      const days = randInt(r, 4, 14);
      state.groundedModels[id] = tick + days * 24;
      // Manufacturer compensation to operators.
      for (const ac of Object.values(state.aircraft)) {
        if (ac.modelId !== id) continue;
        const c = state.companies[ac.companyId];
        if (c) book(c, 'otherIncome', cents(days * 15000 * e.inflationIndex * 100));
      }
      addEvent(state, 'engine_recall', days, { model: id }, `Authorities ground the ${MODELS[id].name} fleet`, `An engine issue grounds all ${MODELS[id].name} aircraft worldwide for ~${days} days. The manufacturer pays partial compensation.`, 'industry');
    }
  }
  if (chance(r, 1 / 200)) {
    const code = weightedAirport(state, (c) => (AIRPORTS[c].tourism >= 1.3 ? AIRPORTS[c].tourism : 0.01));
    const f = randRange(r, 1.25, 1.6);
    state.airports[code].tourismBoost *= f;
    const days = randInt(r, 180, 540);
    addEvent(state, 'tourism_boom', days, { airport: code, factor: f }, `Tourism boom in ${AIRPORTS[code].city}`, `${AIRPORTS[code].city} is the destination of the moment. Leisure demand to ${code} up ${Math.round((f - 1) * 100)}% for about ${Math.round(days / 30)} months.`);
  }
  if (chance(r, 1 / 150)) {
    const closed = Object.entries(state.airports).filter(([, a]) => !a.open).map(([c]) => c);
    if (closed.length) {
      const code = pick(r, closed);
      state.airports[code].open = true;
      pushNews(state, { category: 'airport', headline: `${AIRPORTS[code].name} opens to commercial traffic`, body: `A new destination is available: ${AIRPORTS[code].city}, ${AIRPORTS[code].country}. Early movers face no competition.` });
    }
  }
  if (chance(r, 1 / 365)) {
    const code = weightedAirport(state, relevance);
    const country = AIRPORTS[code].country;
    const f = randRange(r, 1.08, 1.2);
    for (const a of AIRPORT_LIST) if (a.country === country) state.airports[a.code].feeMultiplier *= f;
    pushNews(state, { category: 'industry', headline: `Airport charges rise in ${country}`, body: `Regulators approve a ${Math.round((f - 1) * 100)}% increase in landing and passenger charges at all ${country} airports.` });
  }
  if (chance(r, 1 / 700)) {
    const reg = pick(r, REGION_IDS);
    const before = e.carbonPrice[reg];
    e.carbonPrice[reg] = before > 0 ? Math.round(before * 1.25) : randInt(r, 25, 55);
    pushNews(state, { category: 'industry', headline: `Carbon levy ${before > 0 ? 'raised' : 'introduced'} in ${REGIONS[reg].name}`, body: `Flights departing ${REGIONS[reg].name} now pay ${e.carbonPrice[reg]} USD per tonne of CO2. Sustainability research reduces the impact.` });
  }
  if (chance(r, 1 / 300)) {
    const manufacturers = [...new Set(Object.values(MODELS).filter((m) => m.inProduction).map((m) => m.manufacturer))];
    const man = pick(r, manufacturers);
    const days = randInt(r, 60, 180);
    for (const m of Object.values(MODELS)) if (m.manufacturer === man) state.productionDelay[m.id] = (state.productionDelay[m.id] ?? 0) + days;
    addEvent(state, 'production_delay', randInt(r, 180, 360), { manufacturer: man, days }, `${man} announces production delays`, `Supply chain problems add about ${days} days to new ${man} deliveries.`, 'industry');
  }
  if (chance(r, 1 / 500)) {
    e.leaseMarket = Math.min(1.6, e.leaseMarket * 1.25);
    pushNews(state, { category: 'industry', headline: 'Aircraft shortage tightens lease market', body: 'Lessors raise rates as available aircraft become scarce. New leases are about 25% more expensive.' });
  }
  if (chance(r, 1 / 500)) {
    e.maintenanceCostIndex = Math.min(1.6, e.maintenanceCostIndex * 1.15);
    pushNews(state, { category: 'industry', headline: 'Spare parts prices surge', body: 'Maintenance costs rise about 15% as suppliers struggle with demand.' });
  }
  if (chance(r, 1 / 900)) {
    const reg = pick(r, REGION_IDS);
    e.regionDemand[reg] *= 0.72;
    pushNews(state, { category: 'economy', headline: `Health scare hits travel in ${REGIONS[reg].name}`, body: 'Travel demand to and from the region drops sharply and will recover over the coming months.' });
  }
  if (chance(r, 1 / 600)) {
    const reg = pick(r, REGION_IDS.filter((x) => x !== 'NA'));
    e.fx[reg] *= 0.8;
    pushNews(state, { category: 'economy', headline: `Currency crisis in ${REGIONS[reg].name}`, body: 'The regional currency falls 20%. Outbound travel from the region becomes more expensive for residents.' });
  }
  moreEvents(state, relevance);
  // Labor relations: very low crew morale leads to a union pay demand;
  // an unanswered demand becomes a strike at the deadline.
  for (const c of Object.values(state.companies)) {
    if (c.status !== 'active') continue;
    if (c.labor) {
      if (tick >= c.labor.deadlineTick) {
        c.labor = null;
        startCrewStrike(state, c, 'The pay deadline passed without an agreement.');
      }
      continue;
    }
    if (c.strikeUntilTick > tick) continue;
    const w = c.workforce;
    const m = Math.min(w.pilots.morale, w.firstOfficers.morale, w.cabinCrew.morale);
    if (m < 35 && chance(r, (35 - m) / 900)) {
      const pct = randInt(r, 4, 10);
      c.labor = { pct: pct / 100, issuedTick: tick, deadlineTick: tick + LABOR_DEADLINE_DAYS * 24 };
      pushNews(state, { category: c.isAI ? 'competitor' : 'warning', headline: `Unions at ${c.name} demand a ${pct}% pay rise`, body: `Pilots and cabin crew threaten to strike in ${LABOR_DEADLINE_DAYS} days unless pay improves.`, companyId: c.id });
    }
  }
}

export const LABOR_DEADLINE_DAYS = 5;
const CREW_GROUPS = ['pilots', 'firstOfficers', 'cabinCrew'] as const;

/** Crews walk out for a few days; most flights are cancelled (see flights.ts). */
export function startCrewStrike(state: WorldState, c: Company, why: string): void {
  const days = randInt(state.rng, 2, 5);
  c.strikeUntilTick = state.tick + days * 24;
  for (const k of CREW_GROUPS) c.workforce[k].morale = Math.min(100, c.workforce[k].morale + 8);
  pushNews(state, { category: c.isAI ? 'competitor' : 'warning', headline: `Crew strike at ${c.name}`, body: `${why} Crews walk out for ${days} days and most flights will be cancelled.`, companyId: c.id });
}

/** Answer an open union demand. Accepting raises crew pay; refusing risks an immediate strike. */
export function respondToUnion(state: WorldState, c: Company, accept: boolean): string {
  const d = c.labor;
  if (!d) return 'There is no open union demand.';
  c.labor = null;
  const w = c.workforce;
  if (accept) {
    for (const k of CREW_GROUPS) {
      w[k].salaryLevel = clamp(+(w[k].salaryLevel * (1 + d.pct)).toFixed(3), 0.7, 1.6);
      w[k].morale = clamp(w[k].morale + 12, 0, 100);
    }
    pushNews(state, { category: c.isAI ? 'competitor' : 'company', headline: `${c.name} agrees a pay deal with its crews`, body: `Pilot and cabin crew pay rises ${Math.round(d.pct * 100)}%. The strike threat is over.`, companyId: c.id });
    return `Pay deal agreed: crew salaries +${Math.round(d.pct * 100)}%.`;
  }
  if (chance(state.rng, 0.4)) {
    for (const k of CREW_GROUPS) w[k].morale = clamp(w[k].morale - 6, 0, 100);
    pushNews(state, { category: c.isAI ? 'competitor' : 'company', headline: `Unions at ${c.name} back down`, body: 'The pay demand was rejected and crews returned to work, but morale fell further.', companyId: c.id });
    return 'The unions backed down. Crew morale fell.';
  }
  startCrewStrike(state, c, 'Management rejected the pay demand.');
  return 'The unions rejected your answer and called a strike.';
}

// ------------------------------------------------------------------ Cargo contracts

/**
 * Contract products. Rates and penalties are multiples of the general rate;
 * volume is in units of 5 t per week. Express and special freight need
 * research, e-commerce needs a cargo terminal at the origin base.
 */
export const CARGO_KINDS: Record<CargoKind, { label: string; rate: number; penalty: number; volume: [number, number]; weeks: [number, number]; requiresTech?: string; requiresTerminal?: boolean }> = {
  general: { label: 'General freight', rate: 1, penalty: 0.5, volume: [4, 40], weeks: [8, 52] },
  express: { label: 'Express parcels', rate: 1.6, penalty: 1.25, volume: [1, 8], weeks: [4, 16], requiresTech: 'log4' },
  special: { label: 'Special freight (pharma, perishables)', rate: 1.9, penalty: 1.5, volume: [1, 6], weeks: [6, 26], requiresTech: 'log5' },
  ecommerce: { label: 'E-commerce volume', rate: 0.95, penalty: 0.25, volume: [20, 60], weeks: [26, 78], requiresTerminal: true },
};

/** Why a company cannot take a contract of this kind, or null. */
export function cargoKindBlocker(c: Company, kind: CargoKind, origin: string): string | null {
  const p = CARGO_KINDS[kind];
  if (p.requiresTech && !c.research.completed.includes(p.requiresTech)) return `${p.label} contracts need the ${p.requiresTech === 'log4' ? 'Express Logistics Network' : 'Cold Chain Certification'} research.`;
  if (p.requiresTerminal && !((c.bases[origin]?.facilities.cargo ?? 0) >= 1)) return `${p.label} contracts need a Cargo Terminal at your ${origin} base.`;
  return null;
}

export function refreshCargoContracts(state: WorldState): void {
  const day = dayOf(state.tick);
  state.cargoContracts = state.cargoContracts.filter((c) => c.companyId || c.expiresDay > day);
  const open = state.cargoContracts.filter((c) => !c.companyId).length;
  const big = AIRPORT_LIST.filter((a) => a.size >= 3 && state.airports[a.code].open);
  for (let i = open; i < 14; i++) {
    const a = pick(state.rng, big);
    const b = pick(state.rng, big);
    if (a.code === b.code) continue;
    const d = distanceBetween(a.code, b.code);
    if (d < 600 || d > 9000) continue;
    const ref = referenceFares(d).cargo;
    const rate = ref * randRange(state.rng, 1.1, 1.45) * state.economy.inflationIndex;
    const roll = nextRandom(state.rng);
    const kind: CargoKind = roll < 0.5 ? 'general' : roll < 0.7 ? 'express' : roll < 0.85 ? 'special' : 'ecommerce';
    const p = CARGO_KINDS[kind];
    state.cargoContracts.push({
      id: newId(state, 'cc'),
      kind,
      origin: a.code,
      destination: b.code,
      kgPerWeek: randInt(state.rng, p.volume[0], p.volume[1]) * 5000,
      ratePerKg: cents(rate * p.rate * 100),
      weeks: randInt(state.rng, p.weeks[0], p.weeks[1]),
      penaltyPerKg: cents(rate * p.rate * p.penalty * 100),
      expiresDay: day + randInt(state.rng, 20, 45),
    });
  }
}

/** Weekly contract settlement: shortfall penalties and completion. */
export function settleCargoContracts(state: WorldState): void {
  const day = dayOf(state.tick);
  for (const ct of state.cargoContracts) {
    if (!ct.companyId || ct.startDay === undefined) continue;
    if ((day - ct.startDay) % 7 !== 0 || day === ct.startDay) continue;
    const c = state.companies[ct.companyId];
    const delivered = ct.deliveredThisWeek ?? 0;
    const short = Math.max(0, ct.kgPerWeek - delivered);
    if (short > 0 && c) {
      book(c, 'compensation', -cents(short * ct.penaltyPerKg));
      ct.shortfallKg = (ct.shortfallKg ?? 0) + short;
    }
    ct.deliveredThisWeek = 0;
    ct.weeksDone = (ct.weeksDone ?? 0) + 1;
    if (ct.weeksDone >= ct.weeks && c) {
      pushNews(state, { category: 'company', headline: `Cargo contract ${ct.origin}-${ct.destination} completed`, body: `Shortfall over the contract: ${Math.round((ct.shortfallKg ?? 0) / 1000)} t.`, companyId: c.id, private: true });
      ct.companyId = undefined;
      ct.expiresDay = -1;
    }
  }
  state.cargoContracts = state.cargoContracts.filter((c) => c.expiresDay !== -1);
}

const MAJOR_EVENTS = ['an international expo', 'a football tournament final', 'the summer games', 'a major music festival', 'a world business congress', 'a motor racing grand prix', 'a royal wedding', 'a global tech summit'];

/** Additional world events added in v0.2. */
function moreEvents(state: WorldState, relevance: (code: string) => number): void {
  const r = state.rng;
  const e = state.economy;
  const tick = state.tick;
  const day = dayOf(tick);
  // Volcanic ash cloud closes every airport within ~900 km.
  if (chance(r, 1 / 700)) {
    const code = weightedAirport(state, relevance);
    const hours = randInt(r, 24, 96);
    const hit = AIRPORT_LIST.filter((a) => state.airports[a.code].open && distanceBetween(code, a.code) <= 900);
    for (const a of hit) state.airports[a.code].closedUntil = Math.max(state.airports[a.code].closedUntil, tick + hours);
    addEvent(state, 'volcanic_ash', hours / 24, { airport: code }, `Volcanic ash cloud grounds flights around ${AIRPORTS[code].city}`, `An eruption spreads ash over the region. ${hit.length} airports are closed for about ${Math.round(hours / 24)} day(s).`, 'airport');
  }
  // Major events lift demand to a city for a few weeks.
  if (chance(r, 1 / 150)) {
    const code = weightedAirport(state, (c) => (AIRPORTS[c].size >= 3 ? relevance(c) : 0.01));
    const f = randRange(r, 1.3, 1.7);
    const days = randInt(r, 10, 30);
    state.airports[code].tourismBoost *= f;
    const what = pick(r, MAJOR_EVENTS);
    addEvent(state, 'major_event', days, { airport: code, factor: f }, `${AIRPORTS[code].city} hosts ${what}`, `Visitors pour in: demand to ${code} is up ${Math.round((f - 1) * 100)}% for about ${days} days.`);
  }
  // Oil glut
  if (chance(r, 1 / 500)) {
    const f = randRange(r, 0.65, 0.8);
    e.fuelPrice = clamp(e.fuelPrice * f, 0.35, 2.2);
    pushNews(state, { category: 'economy', headline: `Oil glut: jet fuel falls ${Math.round((1 - f) * 100)}%`, body: 'Producers flood the market. Airlines with heavy hedges miss out on the windfall.' });
  }
  // Pilot poaching wave
  if (chance(r, 1 / 450)) {
    for (const c of Object.values(state.companies)) {
      if (c.status !== 'active') continue;
      c.workforce.pilots.morale = clamp(c.workforce.pilots.morale - 6, 0, 100);
      c.workforce.firstOfficers.morale = clamp(c.workforce.firstOfficers.morale - 6, 0, 100);
    }
    pushNews(state, { category: 'industry', headline: 'Pilot shortage sparks poaching wave', body: 'Fast-growing carriers offer signing bonuses. Pilot morale drops everywhere; competitive pay keeps crews loyal.' });
  }
  // Cyber attack on one airline
  if (chance(r, 1 / 600)) {
    const active = Object.values(state.companies).filter((c) => c.status === 'active');
    if (active.length) {
      const c = pick(r, active);
      const fleet = Object.values(state.aircraft).filter((a) => a.companyId === c.id).length;
      if (c.research.completed.includes('dig4')) {
        pushNews(state, { category: c.isAI ? 'competitor' : 'company', headline: `${c.name} repels a cyber attack`, body: 'The security operations center contained the intrusion before any systems went down.', companyId: c.id });
      } else {
        const cost = cents((200_000 + 20_000 * fleet) * e.inflationIndex * 100);
        book(c, 'otherExpense', -cost);
        c.reputation.punctuality = clamp(c.reputation.punctuality - 4, 0, 100);
        c.satisfaction = clamp(c.satisfaction - 3, 0, 100);
        pushNews(state, { category: c.isAI ? 'competitor' : 'warning', headline: `Cyber attack disrupts ${c.name}`, body: `Booking and check-in systems were down for hours. Recovery costs ${(cost / 100).toLocaleString()} USD. Cyber Security Operations research prevents this.`, companyId: c.id });
      }
    }
  }
  // Bird strike or technical incident on one aircraft
  if (chance(r, 1 / 90)) {
    const fleet = Object.values(state.aircraft).filter((a) => a.status === 'active');
    if (fleet.length) {
      const ac = pick(r, fleet);
      const c = state.companies[ac.companyId];
      const m = MODELS[ac.modelId];
      const days = randInt(r, 2, 5);
      ac.status = 'maintenance';
      ac.statusUntilTick = tick + days * 24;
      ac.condition = Math.max(0, ac.condition - 12);
      if (c) {
        book(c, 'maintenance', -cents(m.priceM * 4000 * e.maintenanceCostIndex * e.inflationIndex * 100));
        c.reputation.safety = clamp(c.reputation.safety - 1, 0, 100);
        if (!c.isAI) pushNews(state, { category: 'warning', headline: `Bird strike damages ${ac.registration}`, body: `The ${m.name} needs engine inspections and is out of service for ${days} days.`, companyId: c.id, private: true });
      }
    }
  }
  // Air traffic control strike in one country
  if (chance(r, 1 / 250)) {
    const code = weightedAirport(state, relevance);
    const country = AIRPORTS[code].country;
    const days = randInt(r, 1, 2);
    for (const a of AIRPORT_LIST) if (a.country === country) state.airports[a.code].strikeUntil = Math.max(state.airports[a.code].strikeUntil, tick + days * 24);
    addEvent(state, 'atc_strike', days, { country }, `Air traffic controllers strike in ${country}`, `Expect heavy delays and cancellations at all ${country} airports for ${days} day(s).`, 'airport');
  }
  // Regional business boom
  if (chance(r, 1 / 400)) {
    const reg = pick(r, REGION_IDS);
    e.regionDemand[reg] *= 1.08;
    pushNews(state, { category: 'economy', headline: `Investment boom in ${REGIONS[reg].name}`, body: 'New projects and trade deals lift travel demand across the region for the coming months.' });
  }
  // Government incentive: an airport halves its charges to attract airlines.
  if (chance(r, 1 / 240)) {
    const code = weightedAirport(state, (c) => (AIRPORTS[c].size <= 3 ? relevance(c) : 0.05));
    const days = randInt(r, 90, 180);
    const factor = 0.5;
    state.airports[code].feeMultiplier *= factor;
    addEvent(state, 'fee_incentive', days, { airport: code, factor }, `Government subsidy halves charges at ${AIRPORTS[code].city}`, `To win new air links, ${AIRPORTS[code].name} cuts landing and passenger charges by 50% for about ${Math.round(days / 30)} months.`, 'industry');
  }
  // Geopolitical travel advisory: leisure travel to one country collapses for a while.
  if (chance(r, 1 / 450)) {
    const code = weightedAirport(state, relevance);
    const country = AIRPORTS[code].country;
    const days = randInt(r, 45, 150);
    const factor = 0.55;
    for (const a of AIRPORT_LIST) if (a.country === country) state.airports[a.code].tourismBoost *= factor;
    addEvent(state, 'travel_advisory', days, { country, factor }, `Travel advisories issued for ${country}`, `Political unrest prompts governments to warn against travel. Leisure demand to ${country} falls about 45% for roughly ${Math.round(days / 30)} months.`, 'economy');
  }
  // Annual industry awards
  const today = toDate(state.tick, state.epochDay);
  if (today.month === 10 && today.day === 27) {
    const ranked = Object.values(state.companies).filter((c) => c.status === 'active' && c.stats.totalPax > 50_000);
    if (ranked.length >= 2) {
      const best = [...ranked].sort((a, b) => b.satisfaction - a.satisfaction || a.id.localeCompare(b.id))[0];
      best.awareness = clamp(best.awareness + 5, 0, 100);
      best.reputation.overall = clamp(best.reputation.overall + 2, 0, 100);
      best.achievements.airline_of_year = best.achievements.airline_of_year ?? tick;
      pushNews(state, { category: 'industry', headline: `${best.name} named Airline of the Year`, body: `Passengers rated ${best.name} highest for service (satisfaction ${Math.round(best.satisfaction)}). Awareness and reputation rise.`, companyId: best.id });
      const punctual = [...ranked].sort((a, b) => b.reputation.punctuality - a.reputation.punctuality || a.id.localeCompare(b.id))[0];
      punctual.awareness = clamp(punctual.awareness + 3, 0, 100);
      pushNews(state, { category: 'industry', headline: `${punctual.name} wins the punctuality award`, body: `On-time rating ${Math.round(punctual.reputation.punctuality)}. Reliability pays off with travellers.`, companyId: punctual.id });
    }
  }
}
