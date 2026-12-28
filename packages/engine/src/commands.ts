/**
 * Every state change a company can make. Human players (through the API)
 * and AI airlines call exactly the same `executeCommand`.
 *
 * Contract: handlers validate everything first and only then mutate state.
 * Any GameError aborts the command and nothing changes.
 */
import { TIMING } from './data/timing';
import { flightById, cancelReleasedFlights, aircraftCommitted } from './systems/flights';
import { startMod } from './systems/mods';
import { siteAt, checkCost, checkHours, startCheck, repairPlan, startRepair, defectDef } from './systems/maintenance';
import { findIssue, policyOf, resolveIssue } from './systems/ops';
import { CHECKS, type CheckType } from './data/maintenance';
import type { IssueOptionKey, OpsPolicy } from './types';
import { MOD_BY_ID } from './data/aircraftMods';
import { planFlight, flAllowed } from './systems/dispatch';
import { initialTrack } from './systems/weather';
import { PERFORMANCE, DISPATCH } from './data/performance';
import { fmtHours } from './core/util';
import type { Company, Positioning, WorldState, WorkforceCategory, Aircraft, Route } from './types';
import { MODELS, presetConfig, configUnits, CONFIG_PRESETS, type CabinConfig, type ConfigPreset, type AircraftModel } from './data/aircraft';
import { AIRPORTS } from './data/airports';
import { FACILITIES, facilityCost, type FacilityId } from './data/progression';
import { cents, type Cents } from './core/money';
import { dayOf } from './core/time';
import { GameError, assert } from './core/util';
import { book, bookNonCash, moveCash, newId, pushNews } from './systems/ledger';
import { getCapabilities, hasCapability } from './systems/modifiers';
import { aircraftAge, deliveryHours, lessorDeliveryHours, leaseQuote, marketValue, marketValueFor, newPrice } from './systems/fleet';
import { autoPlaceRotations, checkRouteFeasible, refreshSlots, validateRotation } from './systems/schedule';
import { distanceBetween } from './systems/demand';
import { repayLoan, takeLoan, assertLoanPossible } from './systems/finance';
import { annualSalary, CATEGORIES, CATEGORY_INFO, requirements, computeOps } from './systems/workforce';
import { buyUpgrade, cancelResearch, learnSkill, maxBases, startResearch } from './systems/progression';
import { addAircraft, baseOpenCost, defaultPrices, newBase, routeOpenCost, POSITIONING_LABEL } from './systems/company';
import { setProduct, launchCampaign, cancelCampaign, joinAlliance, leaveAlliance } from './systems/commercial';
import { acceptMission, abandonMission } from './systems/missions';
import { DEFAULT_PRODUCT, CAMPAIGN_BY_ID, type CabinProduct } from './data/commercial';
import { respondToUnion, cargoKindBlocker } from './systems/economy';

export type Command =
  | { type: 'fleet.buyNew'; modelId: string; preset?: ConfigPreset; config?: CabinConfig; base: string; financing?: 'cash' | 'loan'; downPaymentPct?: number; loanTermMonths?: number }
  | { type: 'fleet.buyUsed'; listingId: string; preset?: ConfigPreset; config?: CabinConfig; base: string; financing?: 'cash' | 'loan' | 'lease'; downPaymentPct?: number; loanTermMonths?: number; leaseTermMonths?: number }
  | { type: 'fleet.lease'; modelId: string; leaseType: 'operating' | 'finance'; termMonths: number; preset?: ConfigPreset; config?: CabinConfig; base: string }
  | { type: 'fleet.sell'; aircraftId: string }
  | { type: 'fleet.returnLease'; aircraftId: string }
  | { type: 'fleet.saleLeaseback'; aircraftId: string; termMonths: number }
  | { type: 'fleet.reconfigure'; aircraftId: string; preset?: ConfigPreset; config?: CabinConfig }
  | { type: 'fleet.transfer'; aircraftId: string; base: string }
  | { type: 'fleet.cCheck'; aircraftId: string }
  | { type: 'fleet.rename'; aircraftId: string; name: string }
  | { type: 'route.open'; origin: string; destination: string }
  | { type: 'route.close'; routeId: string }
  | { type: 'route.setPrices'; routeId: string; F?: number; J?: number; Y?: number; cargo?: number; autoPricing?: boolean }
  | { type: 'schedule.add'; aircraftId: string; routeId: string; count?: number; startMinutes?: number[]; preferredHour?: number }
  | { type: 'schedule.remove'; aircraftId: string; rotationId: string }
  | { type: 'schedule.clear'; aircraftId: string }
  | { type: 'base.open'; airport: string; hub: boolean }
  | { type: 'base.close'; airport: string }
  | { type: 'base.setHub'; airport: string }
  | { type: 'base.upgrade'; airport: string; facility: FacilityId }
  | { type: 'staff.hire'; category: WorkforceCategory; count: number }
  | { type: 'staff.fire'; category: WorkforceCategory; count: number }
  | { type: 'staff.setSalary'; category: WorkforceCategory; level: number }
  | { type: 'staff.setTraining'; category: WorkforceCategory; level: number }
  | { type: 'staff.promote'; count: number }
  | { type: 'staff.autoHire' }
  | { type: 'labor.respond'; accept: boolean }
  | { type: 'exec.hire'; candidateId: string; base?: string }
  | { type: 'exec.fire'; executiveId: string }
  | { type: 'finance.loan'; amount: number; termMonths: number }
  | { type: 'finance.repay'; loanId: string; amount?: number }
  | { type: 'company.budgets'; marketingPerDay?: number; researchPerDay?: number; maintenancePolicy?: Company['maintenancePolicy'] }
  | { type: 'company.positioning'; positioning: Positioning }
  | { type: 'company.settings'; name?: string; color?: string }
  | { type: 'research.start'; techId: string }
  | { type: 'research.cancel'; techId: string }
  | { type: 'skill.learn'; skillId: string }
  | { type: 'upgrade.buy'; upgradeId: string }
  | { type: 'cargo.accept'; contractId: string }
  | { type: 'product.set'; product: Partial<CabinProduct> }
  | { type: 'marketing.launch'; campaignId: string; target?: string }
  | { type: 'marketing.cancel'; id: string }
  | { type: 'mission.accept'; missionId: string }
  | { type: 'mission.abandon'; missionId: string }
  | { type: 'alliance.join'; allianceId: string }
  | { type: 'alliance.leave' }
  | { type: 'flight.dispatch'; flightId: string; costIndex?: number; cruiseFL?: number | null; extraFuelKg?: number }
  | { type: 'aircraft.modify'; aircraftId: string; optionId: string }
  | { type: 'dispatch.policy'; costIndex?: number; extraFuelMin?: number }
  | { type: 'maintenance.check'; aircraftId: string; check: CheckType }
  | { type: 'maintenance.repair'; aircraftId: string; defectId: string }
  | { type: 'ops.decide'; issueId: string; option: IssueOptionKey }
  | { type: 'ops.policy'; policy: Partial<OpsPolicy> };

export type CommandResult = { ok: true; message: string; data?: Record<string, unknown> } | { ok: false; error: string };

// ------------------------------------------------------------------ helpers

function ownAircraft(state: WorldState, c: Company, id: string): Aircraft {
  const ac = state.aircraft[id];
  if (!ac || ac.companyId !== c.id) throw new GameError('Aircraft not found in your fleet.');
  return ac;
}

function ownRoute(state: WorldState, c: Company, id: string): Route {
  const r = state.routes[id];
  if (!r || r.companyId !== c.id) throw new GameError('Route not found.');
  return r;
}

function needCash(c: Company, amount: Cents, what: string): void {
  if (c.cash < amount) throw new GameError(`Not enough cash for ${what}: need ${(amount / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })} USD, have ${(Math.max(0, c.cash) / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })} USD.`);
}

function isInt(n: unknown, min: number, max: number): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
}

function resolveConfig(c: Company, model: AircraftModel, preset?: ConfigPreset, config?: CabinConfig): CabinConfig {
  if (model.freighter) return { F: 0, J: 0, Y: 0 };
  let cfg: CabinConfig;
  if (config) {
    for (const k of ['F', 'J', 'Y'] as const) assert(isInt(config[k], 0, 1000), 'Invalid cabin configuration.');
    cfg = { F: config.F, J: config.J, Y: config.Y };
  } else {
    assert(!preset || preset in CONFIG_PRESETS, 'Unknown cabin preset.');
    cfg = presetConfig(model, preset ?? 'economy');
  }
  assert(configUnits(cfg) <= model.seatUnits + 0.001, `Cabin too large for the ${model.name} (max ${model.seatUnits} economy-seat units; First = 4, Business = 2.5).`);
  assert(cfg.F + cfg.J + cfg.Y >= Math.min(20, model.seatUnits * 0.3), 'Cabin needs more seats.');
  if (cfg.F > 0) assert(hasCapability(c, 'firstClass'), 'First class cabins require the Premium Cabin Development upgrade.');
  return cfg;
}

function checkModelAllowed(c: Company, model: AircraftModel): void {
  if (model.requires) {
    const caps = getCapabilities(c);
    const names = { widebody: 'Widebody Type Certification', superjumbo: 'Super-Heavy Operations', cargoOps: 'Cargo Operations Certificate' };
    assert(caps[model.requires], `${model.name} requires research: ${names[model.requires]}.`);
  }
}

function checkBase(state: WorldState, c: Company, base: string, model: AircraftModel): void {
  assert(c.bases[base], 'Aircraft must be based at one of your bases.');
  assert(AIRPORTS[base].runwayM >= model.runwayM, `${base} runway is too short for the ${model.name}.`);
}

function removeRotationsForAircraft(state: WorldState, ac: Aircraft): void {
  ac.rotations = [];
  state.flightsToday = state.flightsToday.filter((f) => !(f.aircraftId === ac.id && f.status === 'scheduled'));
}

function disposeAircraft(state: WorldState, ac: Aircraft): void {
  removeRotationsForAircraft(state, ac);
  delete state.aircraft[ac.id];
  refreshSlots(state);
}

// ------------------------------------------------------------------ handlers

type Handler<T extends Command['type']> = (state: WorldState, c: Company, cmd: Extract<Command, { type: T }>) => CommandResult;

const handlers: { [K in Command['type']]: Handler<K> } = {
  'fleet.buyNew': (state, c, cmd) => {
    const model = MODELS[cmd.modelId];
    assert(model, 'Unknown aircraft model.');
    assert(model.inProduction, `${model.name} is out of production; look on the used market.`);
    checkModelAllowed(c, model);
    checkBase(state, c, cmd.base, model);
    const config = resolveConfig(c, model, cmd.preset, cmd.config);
    const price = newPrice(state, model);
    const financing = cmd.financing ?? 'cash';
    let loanAmount = 0;
    if (financing === 'loan') {
      const pct = cmd.downPaymentPct ?? 0.2;
      assert(pct >= 0.1 && pct <= 0.9, 'Down payment must be 10-90%.');
      loanAmount = cents(price * (1 - pct));
      needCash(c, price - loanAmount, 'the down payment');
      assertLoanPossible(state, c, loanAmount, 120, 'aircraft');
    } else needCash(c, price, model.name);
    const hours = deliveryHours(state, model);
    const ac = addAircraft(state, c, model.id, { base: cmd.base, config, ageYears: 0, condition: 100, ownership: 'owned', purchasePrice: price, deliveryHours: hours });
    if (financing === 'loan') {
      // Aircraft loans are secured, so the limit is relaxed by the collateral.
      const loan = takeLoan(state, c, loanAmount, 120, 'aircraft', ac.id);
      ac.loanId = loan.id;
    }
    moveCash(c, -price);
    return { ok: true, message: `Ordered ${model.name} (${ac.registration}). Delivery in ${fmtHours(hours)}.`, data: { aircraftId: ac.id } };
  },

  'fleet.buyUsed': (state, c, cmd) => {
    const idx = state.usedMarket.findIndex((l) => l.id === cmd.listingId);
    assert(idx >= 0, 'This listing is no longer available.');
    const l = state.usedMarket[idx];
    const model = MODELS[l.modelId];
    checkModelAllowed(c, model);
    checkBase(state, c, cmd.base, model);
    const config = resolveConfig(c, model, cmd.preset, cmd.config);
    const financing = cmd.financing ?? 'cash';
    if (financing === 'lease') {
      const term = cmd.leaseTermMonths ?? 48;
      assert(isInt(term, 12, 144), 'Lease term must be 12-144 months.');
      const q = leaseQuote(state, c, model, l.ageYears, l.condition, 'operating', term);
      needCash(c, q.deposit, 'the lease deposit');
      const day = dayOf(state.tick);
      moveCash(c, -q.deposit);
      const ac = addAircraft(state, c, model.id, { base: cmd.base, config, ageYears: l.ageYears, condition: l.condition, ownership: 'leased', purchasePrice: q.value, deliveryHours: TIMING.usedDeliveryHours, flightHours: l.flightHours, lease: { type: 'operating', monthlyPayment: q.monthlyPayment, deposit: q.deposit, startDay: day, endDay: day + Math.round(term * 30.4), termMonths: term, residual: 0 } });
      state.usedMarket.splice(idx, 1);
      return { ok: true, message: `Leased ${model.name} ${ac.registration} for ${term} months. Delivery in ${fmtHours(TIMING.usedDeliveryHours)}.`, data: { aircraftId: ac.id } };
    }
    let loanAmount = 0;
    if (financing === 'loan') {
      const pct = cmd.downPaymentPct ?? 0.25;
      assert(pct >= 0.1 && pct <= 0.9, 'Down payment must be 10-90%.');
      loanAmount = cents(l.price * (1 - pct));
      needCash(c, l.price - loanAmount, 'the down payment');
      assertLoanPossible(state, c, loanAmount, 60, 'aircraft');
    } else needCash(c, l.price, model.name);
    const ac = addAircraft(state, c, model.id, { base: cmd.base, config, ageYears: l.ageYears, condition: l.condition, ownership: 'owned', purchasePrice: l.price, deliveryHours: TIMING.usedDeliveryHours, flightHours: l.flightHours });
    if (financing === 'loan') ac.loanId = takeLoan(state, c, loanAmount, 60, 'aircraft', ac.id).id;
    moveCash(c, -l.price);
    state.usedMarket.splice(idx, 1);
    return { ok: true, message: `Bought used ${model.name} ${ac.registration}. Delivery in ${fmtHours(TIMING.usedDeliveryHours)}.`, data: { aircraftId: ac.id } };
  },

  'fleet.lease': (state, c, cmd) => {
    const model = MODELS[cmd.modelId];
    assert(model, 'Unknown aircraft model.');
    assert(model.inProduction, 'Lessors only place new aircraft of in-production models. Lease older types from the used market.');
    checkModelAllowed(c, model);
    checkBase(state, c, cmd.base, model);
    assert(cmd.leaseType === 'operating' || cmd.leaseType === 'finance', 'Unknown lease type.');
    assert(isInt(cmd.termMonths, 24, 180), 'Lease term must be 24-180 months.');
    const config = resolveConfig(c, model, cmd.preset, cmd.config);
    const q = leaseQuote(state, c, model, 0, 100, cmd.leaseType, cmd.termMonths);
    needCash(c, q.deposit, 'the lease deposit');
    // Lessors have aircraft in the pipeline: faster than factory orders.
    const hours = lessorDeliveryHours(state, model);
    const days = Math.ceil(hours / 24);
    const day = dayOf(state.tick);
    moveCash(c, -q.deposit);
    const ac = addAircraft(state, c, model.id, {
      base: cmd.base,
      config,
      ageYears: 0,
      condition: 100,
      ownership: 'leased',
      purchasePrice: q.value,
      deliveryHours: hours,
      lease: { type: cmd.leaseType, monthlyPayment: q.monthlyPayment, deposit: q.deposit, startDay: day + days, endDay: day + days + Math.round(cmd.termMonths * 30.4), termMonths: cmd.termMonths, residual: 0 },
    });
    return { ok: true, message: `Leased ${model.name} ${ac.registration} (${cmd.leaseType}, ${cmd.termMonths} months). Delivery in ${fmtHours(hours)}.`, data: { aircraftId: ac.id } };
  },

  'fleet.sell': (state, c, cmd) => {
    const ac = ownAircraft(state, c, cmd.aircraftId);
    assert(ac.ownership === 'owned', 'Leased aircraft cannot be sold; return them to the lessor instead.');
    assert(ac.status !== 'delivering', 'Aircraft has not been delivered yet.');
    const value = cents(marketValue(state, ac) * 0.95);
    const loan = ac.loanId ? state.loans[ac.loanId] : undefined;
    const owed = loan?.outstanding ?? 0;
    if (owed > value) needCash(c, owed - value, 'repaying the aircraft loan');
    moveCash(c, value);
    if (loan) {
      moveCash(c, -owed);
      delete state.loans[loan.id];
    }
    bookNonCash(c, 'assetSales', value - ac.bookValue);
    disposeAircraft(state, ac);
    return { ok: true, message: `Sold ${ac.registration} for ${(value / 100).toLocaleString()} USD${owed ? ' (loan repaid)' : ''}.` };
  },

  'fleet.returnLease': (state, c, cmd) => {
    const ac = ownAircraft(state, c, cmd.aircraftId);
    assert(ac.lease && ac.lease.type === 'operating', 'Only operating-leased aircraft can be returned.');
    const day = dayOf(state.tick);
    const monthsLeft = Math.max(0, Math.ceil((ac.lease.endDay - day) / 30.4));
    const penalty = cents(monthsLeft * ac.lease.monthlyPayment * 0.5);
    const conditionPenalty = ac.condition < 60 ? cents(marketValue(state, ac) * (60 - ac.condition) * 0.005) : 0;
    const net = ac.lease.deposit - penalty - conditionPenalty;
    if (net < 0) needCash(c, -net, 'lease return penalties');
    moveCash(c, ac.lease.deposit);
    if (penalty) book(c, 'leases', -penalty);
    if (conditionPenalty) book(c, 'maintenance', -conditionPenalty);
    disposeAircraft(state, ac);
    return { ok: true, message: `Returned ${ac.registration} to the lessor. Deposit refunded${penalty ? `, early-return penalty ${(penalty / 100).toLocaleString()} USD` : ''}.` };
  },

  'fleet.saleLeaseback': (state, c, cmd) => {
    const ac = ownAircraft(state, c, cmd.aircraftId);
    assert(ac.ownership === 'owned', 'Only owned aircraft can be sold and leased back.');
    assert(isInt(cmd.termMonths, 24, 144), 'Lease term must be 24-144 months.');
    const model = MODELS[ac.modelId];
    const value = cents(marketValue(state, ac) * 0.95);
    const q = leaseQuote(state, c, model, aircraftAge(state, ac), ac.condition, 'operating', cmd.termMonths);
    const loan = ac.loanId ? state.loans[ac.loanId] : undefined;
    const owed = loan?.outstanding ?? 0;
    if (owed + q.deposit > value) needCash(c, owed + q.deposit - value, 'loan repayment and lease deposit');
    moveCash(c, value - owed - q.deposit);
    if (loan) delete state.loans[loan.id];
    bookNonCash(c, 'assetSales', value - ac.bookValue);
    const day = dayOf(state.tick);
    ac.ownership = 'leased';
    delete ac.loanId;
    ac.lease = { type: 'operating', monthlyPayment: q.monthlyPayment, deposit: q.deposit, startDay: day, endDay: day + Math.round(cmd.termMonths * 30.4), termMonths: cmd.termMonths, residual: 0 };
    ac.bookValue = 0;
    return { ok: true, message: `Sale and leaseback of ${ac.registration}: received ${((value - owed - q.deposit) / 100).toLocaleString()} USD net, now leasing at ${(q.monthlyPayment / 100).toLocaleString()} USD/month.` };
  },

  'fleet.reconfigure': (state, c, cmd) => {
    const ac = ownAircraft(state, c, cmd.aircraftId);
    const model = MODELS[ac.modelId];
    assert(!model.freighter, 'Freighters have no cabin.');
    assert(ac.status === 'active', 'Aircraft must be active to be refitted.');
    const config = resolveConfig(c, model, cmd.preset, cmd.config);
    const changed = Math.abs(config.F - ac.config.F) + Math.abs(config.J - ac.config.J) + Math.abs(config.Y - ac.config.Y);
    const cost = cents((150000 + changed * 6000 + config.F * 60000 + config.J * 25000) * state.economy.inflationIndex * 100 * 0.3);
    needCash(c, cost, 'the cabin refit');
    book(c, 'maintenance', -cost);
    ac.config = config;
    ac.status = 'refit';
    ac.statusUntilTick = state.tick + TIMING.refitHours;
    return { ok: true, message: `${ac.registration} enters a ${fmtHours(TIMING.refitHours)} cabin refit (${(cost / 100).toLocaleString()} USD).` };
  },

  'fleet.transfer': (state, c, cmd) => {
    const ac = ownAircraft(state, c, cmd.aircraftId);
    const model = MODELS[ac.modelId];
    assert(ac.rotations.length === 0, 'Remove all scheduled rotations before transferring the aircraft.');
    checkBase(state, c, cmd.base, model);
    assert(cmd.base !== ac.base, 'Aircraft is already based there.');
    const d = distanceBetween(ac.base, cmd.base);
    assert(d <= model.rangeKm * 1.0 || d < 12000, 'Ferry distance exceeds range.');
    const cost = cents(model.fuelKgPerKm * d * state.economy.fuelPrice * state.economy.inflationIndex * 100 + 5000 * 100);
    needCash(c, cost, 'the ferry flight');
    book(c, 'fuel', -cost);
    ac.base = cmd.base;
    ac.loc = cmd.base;
    if (ac.status === 'active') {
      ac.status = 'maintenance';
      ac.statusUntilTick = state.tick + TIMING.transferHours;
    }
    return { ok: true, message: `${ac.registration} transferred to ${cmd.base}.` };
  },

  'fleet.cCheck': (state, c, cmd) => manualCheck(state, c, ownAircraft(state, c, cmd.aircraftId), 'C'),

  'fleet.rename': (state, c, cmd) => {
    const ac = ownAircraft(state, c, cmd.aircraftId);
    assert(typeof cmd.name === 'string' && cmd.name.length <= 30, 'Name too long.');
    ac.name = cmd.name.trim();
    return { ok: true, message: 'Aircraft renamed.' };
  },

  'route.open': (state, c, cmd) => {
    const o = AIRPORTS[cmd.origin];
    const d = AIRPORTS[cmd.destination];
    assert(o && d, 'Unknown airport.');
    assert(cmd.origin !== cmd.destination, 'Origin and destination must differ.');
    assert(c.bases[cmd.origin], 'Routes must start at one of your bases.');
    assert(state.airports[cmd.destination].open, `${cmd.destination} is not open to traffic yet.`);
    assert(!Object.values(state.routes).some((r) => r.companyId === c.id && ((r.origin === cmd.origin && r.destination === cmd.destination) || (r.origin === cmd.destination && r.destination === cmd.origin && c.bases[cmd.destination]))), 'You already operate this route.');
    const dist = distanceBetween(cmd.origin, cmd.destination);
    assert(dist >= 100, 'Airports are too close for a viable air route.');
    if (dist > 5500) assert(hasCapability(c, 'longHaul'), 'Routes over 5,500 km require Long-Haul Operations (ETOPS) research.');
    const cost = routeOpenCost(state, cmd.origin, cmd.destination);
    needCash(c, cost, 'route launch (rights, slots and launch marketing)');
    book(c, 'marketing', -cost);
    const route: Route = {
      id: newId(state, 'rt'),
      companyId: c.id,
      origin: cmd.origin,
      destination: cmd.destination,
      distanceKm: dist,
      openedDay: dayOf(state.tick),
      prices: defaultPrices(state, c, cmd.origin, cmd.destination),
      autoPricing: false,
      history: [],
      satisfaction: 70,
      demandToday: 0,
    };
    state.routes[route.id] = route;
    if (c.isAI) pushNews(state, { category: 'competitor', headline: `${c.name} launches ${cmd.origin}-${cmd.destination}`, body: `${c.name} adds ${o.city} to ${d.city} to its network.`, companyId: c.id });
    return { ok: true, message: `Route ${cmd.origin}-${cmd.destination} opened (${Math.round(dist)} km). Assign aircraft to start flying.`, data: { routeId: route.id } };
  },

  'route.close': (state, c, cmd) => {
    const r = ownRoute(state, c, cmd.routeId);
    for (const ac of Object.values(state.aircraft)) {
      if (ac.companyId !== c.id) continue;
      ac.rotations = ac.rotations.filter((x) => x.routeId !== r.id);
    }
    state.flightsToday = state.flightsToday.filter((f) => !(f.routeId === r.id && f.status === 'scheduled'));
    delete state.routes[r.id];
    refreshSlots(state);
    return { ok: true, message: `Route ${r.origin}-${r.destination} closed.` };
  },

  'route.setPrices': (state, c, cmd) => {
    const r = ownRoute(state, c, cmd.routeId);
    const next = { ...r.prices };
    for (const k of ['F', 'J', 'Y', 'cargo'] as const) {
      const v = cmd[k];
      if (v === undefined) continue;
      assert(typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 5e8, 'Invalid price.');
      next[k] = cents(v);
    }
    assert(next.Y > 0 || next.cargo > 0, 'Set an economy fare or a cargo rate.');
    if (cmd.autoPricing !== undefined) {
      if (cmd.autoPricing) assert(hasCapability(c, 'autoPricing'), 'Automatic pricing requires Revenue Management Software level 2.');
      r.autoPricing = cmd.autoPricing;
    }
    r.prices = next;
    return { ok: true, message: 'Prices updated.' };
  },

  'schedule.add': (state, c, cmd) => {
    const ac = ownAircraft(state, c, cmd.aircraftId);
    const r = ownRoute(state, c, cmd.routeId);
    const model = MODELS[ac.modelId];
    checkRouteFeasible(state, c, model, r);
    let starts: number[];
    if (cmd.startMinutes?.length) {
      starts = [];
      try {
        for (const s of cmd.startMinutes) {
          assert(isInt(s, 0, 10079), 'Invalid departure time.');
          validateRotation(state, c, ac, r, s);
          ac.rotations.push({ id: '__tmp', routeId: r.id, startMinute: s });
          starts.push(s);
        }
      } finally {
        ac.rotations = ac.rotations.filter((x) => x.id !== '__tmp');
      }
    } else {
      const count = cmd.count ?? 7;
      assert(isInt(count, 1, 42), 'Frequency must be 1-42 round trips per week.');
      starts = autoPlaceRotations(state, c, ac, r, count, isInt(cmd.preferredHour, 0, 23) ? cmd.preferredHour : 7);
      if (starts.length === 0) {
        // Re-run the validation at the preferred time to surface the real reason.
        validateRotation(state, c, ac, r, (cmd.preferredHour ?? 7) * 60);
        throw new GameError('No free time slot found for this aircraft.');
      }
    }
    for (const s of starts) ac.rotations.push({ id: newId(state, 'rot'), routeId: r.id, startMinute: s });
    ac.rotations.sort((a, b) => a.startMinute - b.startMinute);
    refreshSlots(state);
    const asked = cmd.startMinutes?.length ?? cmd.count ?? 7;
    return { ok: true, message: starts.length < asked ? `Scheduled ${starts.length} of ${asked} weekly round trips (aircraft time, gates or slots ran out).` : `Scheduled ${starts.length} weekly round trips on ${r.origin}-${r.destination}.`, data: { placed: starts.length } };
  },

  'schedule.remove': (state, c, cmd) => {
    const ac = ownAircraft(state, c, cmd.aircraftId);
    const before = ac.rotations.length;
    ac.rotations = ac.rotations.filter((r) => r.id !== cmd.rotationId);
    assert(ac.rotations.length < before, 'Rotation not found.');
    state.flightsToday = state.flightsToday.filter((f) => !(f.rotationId === cmd.rotationId && f.status === 'scheduled'));
    refreshSlots(state);
    return { ok: true, message: 'Rotation removed.' };
  },

  'schedule.clear': (state, c, cmd) => {
    const ac = ownAircraft(state, c, cmd.aircraftId);
    removeRotationsForAircraft(state, ac);
    refreshSlots(state);
    return { ok: true, message: `${ac.registration} schedule cleared.` };
  },

  'base.open': (state, c, cmd) => {
    const ap = AIRPORTS[cmd.airport];
    assert(ap, 'Unknown airport.');
    assert(state.airports[cmd.airport].open, 'Airport not open.');
    assert(!c.bases[cmd.airport], 'You already have a base there.');
    assert(Object.keys(c.bases).length < maxBases(c), `Company level ${c.level} allows ${maxBases(c)} base(s). Level up to open more.`);
    const cost = baseOpenCost(state, cmd.airport, cmd.hub);
    needCash(c, cost, 'opening the base');
    book(c, 'infrastructure', -cost);
    c.bases[cmd.airport] = newBase(state, cmd.airport, cmd.hub);
    return { ok: true, message: `Opened ${cmd.hub ? 'hub' : 'base'} at ${ap.name}.` };
  },

  'base.close': (state, c, cmd) => {
    assert(c.bases[cmd.airport], 'No base there.');
    assert(Object.keys(c.bases).length > 1, 'You cannot close your last base.');
    assert(!Object.values(state.aircraft).some((a) => a.companyId === c.id && a.base === cmd.airport), 'Transfer or dispose of the aircraft based there first.');
    for (const r of Object.values(state.routes)) if (r.companyId === c.id && r.origin === cmd.airport) delete state.routes[r.id];
    delete c.bases[cmd.airport];
    c.executives = c.executives.filter((e) => e.base !== cmd.airport);
    return { ok: true, message: `Base ${cmd.airport} closed.` };
  },

  'base.setHub': (state, c, cmd) => {
    const b = c.bases[cmd.airport];
    assert(b, 'No base there.');
    assert(!b.isHub, 'Already a hub.');
    const cost = baseOpenCost(state, cmd.airport, true) - baseOpenCost(state, cmd.airport, false);
    needCash(c, cost, 'hub upgrade');
    book(c, 'infrastructure', -cost);
    b.isHub = true;
    return { ok: true, message: `${cmd.airport} is now a connecting hub.` };
  },

  'base.upgrade': (state, c, cmd) => {
    const b = c.bases[cmd.airport];
    assert(b, 'No base there.');
    const def = FACILITIES[cmd.facility];
    assert(def, 'Unknown facility.');
    const cur = b.facilities[cmd.facility];
    assert(!b.construction.some((x) => x.facility === cmd.facility), 'Already under construction.');
    assert(cur < def.maxLevel, 'Facility at maximum level.');
    if (!b.isHub) assert(cur < 2, 'Non-hub bases are limited to level 2 facilities. Upgrade the base to a hub.');
    const fc = facilityCost(cmd.facility, cur + 1, AIRPORTS[cmd.airport].size);
    const cost = cents(fc.cost * state.economy.inflationIndex);
    needCash(c, cost, def.name);
    book(c, 'infrastructure', -cost);
    b.construction.push({ facility: cmd.facility, level: cur + 1, doneTick: state.tick + fc.hours });
    return { ok: true, message: `${def.name} level ${cur + 1} under construction at ${cmd.airport} (${fmtHours(fc.hours)}).` };
  },

  'staff.hire': (state, c, cmd) => {
    assert(CATEGORIES.includes(cmd.category), 'Unknown staff category.');
    assert(isInt(cmd.count, 1, 2000), 'Hire 1-2000 people at a time.');
    const info = CATEGORY_INFO[cmd.category];
    const fee = cents(info.hireFee * cmd.count * state.economy.inflationIndex * 100);
    needCash(c, fee, 'recruitment');
    book(c, 'training', -fee);
    const days = TIMING.hireDays[cmd.category];
    c.workforce[cmd.category].pipeline.push({ count: cmd.count, arrivalDay: dayOf(state.tick) + days });
    return { ok: true, message: `Recruiting ${cmd.count} ${info.label.toLowerCase()}. They start in ${days} day${days === 1 ? '' : 's'}.` };
  },

  'staff.fire': (state, c, cmd) => {
    assert(CATEGORIES.includes(cmd.category), 'Unknown staff category.');
    const w = c.workforce[cmd.category];
    assert(isInt(cmd.count, 1, w.headcount), `You have ${w.headcount} ${CATEGORY_INFO[cmd.category].label.toLowerCase()}.`);
    const severance = cents((annualSalary(state, c, cmd.category) / 4) * cmd.count);
    needCash(c, severance, 'severance (3 months salary)');
    book(c, 'salaries', -severance);
    const share = cmd.count / w.headcount;
    w.headcount -= cmd.count;
    w.morale = Math.max(0, w.morale - (share > 0.1 ? 15 : 6));
    return { ok: true, message: `Laid off ${cmd.count}. Severance ${(severance / 100).toLocaleString()} USD. Morale fell.` };
  },

  'staff.setSalary': (state, c, cmd) => {
    assert(CATEGORIES.includes(cmd.category), 'Unknown staff category.');
    assert(typeof cmd.level === 'number' && cmd.level >= 0.7 && cmd.level <= 1.6, 'Salary level must be 70%-160% of market.');
    const w = c.workforce[cmd.category];
    if (cmd.level < w.salaryLevel) w.morale = Math.max(0, w.morale - (w.salaryLevel - cmd.level) * 40);
    w.salaryLevel = Math.round(cmd.level * 100) / 100;
    return { ok: true, message: `${CATEGORY_INFO[cmd.category].label} salary set to ${Math.round(w.salaryLevel * 100)}% of market.` };
  },

  'staff.setTraining': (state, c, cmd) => {
    assert(CATEGORIES.includes(cmd.category), 'Unknown staff category.');
    assert(isInt(cmd.level, 0, 3), 'Training level must be 0-3.');
    c.workforce[cmd.category].trainingLevel = cmd.level;
    return { ok: true, message: 'Training program updated.' };
  },

  'labor.respond': (state, c, cmd) => {
    assert(!!c.labor, 'There is no open union demand.');
    return { ok: true, message: respondToUnion(state, c, cmd.accept) };
  },

  'staff.promote': (state, c, cmd) => {
    const fo = c.workforce.firstOfficers;
    const pending = (fo.promotions ?? []).reduce((s, p) => s + p.count, 0);
    assert(isInt(cmd.count, 1, fo.headcount - pending), `You have ${fo.headcount - pending} first officers available.`);
    assert(fo.experience >= 2, 'First officers need on average 2+ years experience before command upgrade.');
    const cost = cents(25000 * cmd.count * state.economy.inflationIndex * 100);
    needCash(c, cost, 'command upgrade training');
    book(c, 'training', -cost);
    fo.promotions = [...(fo.promotions ?? []), { count: cmd.count, doneDay: dayOf(state.tick) + TIMING.promotionDays }];
    fo.morale = Math.min(100, fo.morale + 3);
    return { ok: true, message: `${cmd.count} first officers begin command upgrade training (${TIMING.promotionDays} days).` };
  },

  'staff.autoHire': (state, c) => {
    const req = requirements(state, c);
    let total = 0;
    let fee = 0;
    const plan: [WorkforceCategory, number][] = [];
    for (const k of CATEGORIES) {
      const w = c.workforce[k];
      const pending = w.pipeline.reduce((s, p) => s + p.count, 0);
      const need = Math.ceil(req[k] * 1.08) - w.headcount - pending;
      if (need > 0) {
        plan.push([k, need]);
        total += need;
        fee += CATEGORY_INFO[k].hireFee * need;
      }
    }
    assert(total > 0, 'Staffing already meets requirements.');
    const cost = cents(fee * state.economy.inflationIndex * 100);
    needCash(c, cost, 'recruitment');
    book(c, 'training', -cost);
    for (const [k, n] of plan) c.workforce[k].pipeline.push({ count: n, arrivalDay: dayOf(state.tick) + TIMING.hireDays[k] });
    return { ok: true, message: `Recruiting ${total} staff to cover requirements.` };
  },

  'exec.hire': (state, c, cmd) => {
    const idx = state.staffMarket.findIndex((s) => s.id === cmd.candidateId);
    assert(idx >= 0, 'Candidate no longer available.');
    const cand = state.staffMarket[idx];
    if (cand.role === 'HubManager') {
      assert(cmd.base && c.bases[cmd.base], 'Choose a base for the hub manager.');
      assert(!c.executives.some((e) => e.role === 'HubManager' && e.base === cmd.base), 'That base already has a manager.');
    } else assert(!c.executives.some((e) => e.role === cand.role), `You already have a ${cand.role}. Dismiss them first.`);
    const signOn = cents(cand.salary * 0.25);
    needCash(c, signOn, 'the signing bonus (25% of annual salary)');
    book(c, 'salaries', -signOn);
    state.staffMarket.splice(idx, 1);
    const day = dayOf(state.tick);
    c.executives.push({ id: cand.id, name: cand.name, role: cand.role, skill: cand.skill, experience: cand.experience, salary: cand.salary, morale: 70, hiredDay: day, contractEndDay: day + 365 * 3, base: cand.role === 'HubManager' ? cmd.base : undefined, age: cand.age });
    return { ok: true, message: `${cand.name} joins as ${cand.role}.` };
  },

  'exec.fire': (state, c, cmd) => {
    const e = c.executives.find((x) => x.id === cmd.executiveId);
    assert(e, 'Executive not found.');
    const remainingYears = Math.max(0, (e.contractEndDay - dayOf(state.tick)) / 365);
    const payout = cents(e.salary * Math.min(1, remainingYears) * 0.5);
    needCash(c, payout, 'the contract payout');
    book(c, 'salaries', -payout);
    c.executives = c.executives.filter((x) => x !== e);
    return { ok: true, message: `${e.name} dismissed (payout ${(payout / 100).toLocaleString()} USD).` };
  },

  'finance.loan': (state, c, cmd) => {
    assert(typeof cmd.amount === 'number' && cmd.amount >= 100000 * 100, 'Minimum loan is 100,000 USD.');
    const loan = takeLoan(state, c, cents(cmd.amount), cmd.termMonths);
    return { ok: true, message: `Loan approved: ${(loan.principal / 100).toLocaleString()} USD at ${(loan.annualRate * 100).toFixed(2)}% over ${loan.termMonths} months.`, data: { loanId: loan.id } };
  },

  'finance.repay': (state, c, cmd) => {
    const paid = repayLoan(state, c, cmd.loanId, cmd.amount !== undefined ? cents(cmd.amount) : undefined);
    return { ok: true, message: `Repaid ${(paid / 100).toLocaleString()} USD of principal.` };
  },

  'company.budgets': (state, c, cmd) => {
    if (cmd.marketingPerDay !== undefined) {
      assert(typeof cmd.marketingPerDay === 'number' && cmd.marketingPerDay >= 0 && cmd.marketingPerDay <= 5e8, 'Invalid marketing budget.');
      c.marketingPerDay = cents(cmd.marketingPerDay);
    }
    if (cmd.researchPerDay !== undefined) {
      assert(typeof cmd.researchPerDay === 'number' && cmd.researchPerDay >= 0 && cmd.researchPerDay <= 5e8, 'Invalid research budget.');
      c.research.budgetPerDay = cents(cmd.researchPerDay);
    }
    if (cmd.maintenancePolicy !== undefined) {
      assert(['minimal', 'standard', 'intensive'].includes(cmd.maintenancePolicy), 'Invalid maintenance policy.');
      c.maintenancePolicy = cmd.maintenancePolicy;
    }
    return { ok: true, message: 'Budgets updated.' };
  },

  'company.positioning': (state, c, cmd) => {
    assert(cmd.positioning in POSITIONING_LABEL, 'Unknown positioning.');
    assert(cmd.positioning !== c.positioning, 'Already using this positioning.');
    const fleet = Object.values(state.aircraft).filter((a) => a.companyId === c.id).length;
    const cost = cents((500000 + fleet * 150000) * state.economy.inflationIndex * 100);
    needCash(c, cost, 'rebranding');
    book(c, 'marketing', -cost);
    c.positioning = cmd.positioning;
    c.product = { ...DEFAULT_PRODUCT[cmd.positioning] };
    c.awareness = Math.max(0, c.awareness - 8);
    return { ok: true, message: `Rebranded as a ${POSITIONING_LABEL[cmd.positioning]} airline.` };
  },

  'company.settings': (state, c, cmd) => {
    if (cmd.name !== undefined) {
      const n = String(cmd.name).trim();
      assert(n.length >= 3 && n.length <= 40, 'Name must be 3-40 characters.');
      c.name = n;
    }
    if (cmd.color !== undefined) {
      assert(/^#[0-9a-fA-F]{6}$/.test(cmd.color), 'Color must be a hex value like #3b82f6.');
      c.color = cmd.color;
    }
    return { ok: true, message: 'Company settings saved.' };
  },

  'research.start': (state, c, cmd) => {
    startResearch(state, c, cmd.techId);
    return { ok: true, message: 'Research started.' };
  },
  'research.cancel': (state, c, cmd) => {
    cancelResearch(c, cmd.techId);
    return { ok: true, message: 'Research cancelled (progress lost).' };
  },
  'skill.learn': (state, c, cmd) => {
    learnSkill(state, c, cmd.skillId);
    return { ok: true, message: 'Executive training started.' };
  },
  'upgrade.buy': (state, c, cmd) => {
    buyUpgrade(state, c, cmd.upgradeId);
    return { ok: true, message: 'Upgrade installation started.' };
  },

  'cargo.accept': (state, c, cmd) => {
    const ct = state.cargoContracts.find((x) => x.id === cmd.contractId);
    assert(ct && !ct.companyId && ct.expiresDay > dayOf(state.tick), 'Contract no longer available.');
    assert(hasCapability(c, 'cargoOps'), 'Cargo contracts require the Cargo Operations Certificate.');
    const blocker = cargoKindBlocker(c, ct.kind ?? 'general', ct.origin);
    assert(!blocker, blocker ?? '');
    assert(Object.values(state.routes).some((r) => r.companyId === c.id && r.origin === ct.origin && r.destination === ct.destination), `Open the route ${ct.origin}-${ct.destination} first (it must depart your base at ${ct.origin}).`);
    assert(state.cargoContracts.filter((x) => x.companyId === c.id).length < 5, 'At most 5 active cargo contracts.');
    ct.companyId = c.id;
    ct.startDay = dayOf(state.tick);
    ct.weeksDone = 0;
    ct.deliveredThisWeek = 0;
    ct.shortfallKg = 0;
    return { ok: true, message: `Contract accepted: ${Math.round(ct.kgPerWeek / 1000)} t/week ${ct.origin}-${ct.destination} for ${ct.weeks} weeks.` };
  },

  'product.set': (state, c, cmd) => {
    assert(cmd.product && typeof cmd.product === 'object', 'Missing product settings.');
    setProduct(state, c, cmd.product);
    return { ok: true, message: 'Onboard product updated.' };
  },
  'marketing.launch': (state, c, cmd) => {
    launchCampaign(state, c, cmd.campaignId, cmd.target);
    return { ok: true, message: `${CAMPAIGN_BY_ID[cmd.campaignId].name} launched.` };
  },
  'marketing.cancel': (state, c, cmd) => {
    cancelCampaign(c, cmd.id);
    return { ok: true, message: 'Campaign cancelled.' };
  },
  'mission.accept': (state, c, cmd) => {
    const m = acceptMission(state, c, cmd.missionId);
    return { ok: true, message: `Mission accepted: ${m.title}.` };
  },
  'mission.abandon': (state, c, cmd) => {
    abandonMission(c, cmd.missionId);
    return { ok: true, message: 'Mission abandoned.' };
  },
  'alliance.join': (state, c, cmd) => {
    joinAlliance(state, c, cmd.allianceId);
    return { ok: true, message: 'Welcome to the alliance.' };
  },
  'alliance.leave': (state, c) => {
    leaveAlliance(state, c);
    return { ok: true, message: 'You left the alliance.' };
  },

  'aircraft.modify': (state, c, cmd) => {
    const ac = state.aircraft[cmd.aircraftId];
    assert(ac && ac.companyId === c.id, 'Aircraft not found.');
    const o = MOD_BY_ID[cmd.optionId];
    assert(o, 'Unknown modification.');
    const { doneAt, cost } = startMod(state, c, ac, o, aircraftCommitted(state, ac));
    const cancelled = cancelReleasedFlights(state, c, ac);
    const hours = Math.round((doneAt - state.now) / 3_600_000);
    return {
      ok: true,
      message: `${o.name} started on ${ac.registration}: grounded for ${hours} h, ${Math.round(cost / 100).toLocaleString('en-US')} USD.${cancelled ? ` ${cancelled} released flight${cancelled === 1 ? '' : 's'} cancelled.` : ''}`,
      data: { doneAt },
    };
  },

  'flight.dispatch': (state, c, cmd) => {
    const f = flightById(state, cmd.flightId);
    assert(f && f.companyId === c.id, 'Flight not found.');
    assert(f.phase === 'scheduled' || f.phase === 'planned', 'The flight is already released; dispatch changes are closed.');
    const ac = state.aircraft[f.aircraftId];
    assert(ac, 'Aircraft not found.');
    const p = PERFORMANCE[ac.modelId];
    const d = { ...(f.dispatch ?? {}) };
    if (cmd.costIndex !== undefined) {
      assert(isInt(cmd.costIndex, 0, 100), 'Cost index must be 0-100.');
      d.costIndex = cmd.costIndex;
    }
    if (cmd.cruiseFL !== undefined) {
      if (cmd.cruiseFL === null) delete d.cruiseFL;
      else {
        const err = flAllowed(cmd.cruiseFL, initialTrack(f.from, f.to), p);
        assert(!err, err ?? '');
        d.cruiseFL = cmd.cruiseFL;
      }
    }
    if (cmd.extraFuelKg !== undefined) {
      assert(typeof cmd.extraFuelKg === 'number' && cmd.extraFuelKg >= 0 && cmd.extraFuelKg <= p.fuelKg, `Extra fuel must be 0-${p.fuelKg.toLocaleString('en-US')} kg.`);
      d.extraFuelKg = Math.round(cmd.extraFuelKg);
    }
    f.dispatch = d;
    const rel = planFlight(state, c, ac, f, d);
    if (!c.isAI) f.release = rel;
    f.ops = { airMin: rel.airMin, taxiOutMin: rel.taxiOutMin, taxiInMin: rel.taxiInMin, burnKg: rel.fuel.burn };
    return {
      ok: true,
      message: rel.legal
        ? `Flight plan updated: FL${rel.cruiseFL}, cost index ${rel.costIndex}, block fuel ${rel.fuel.block.toLocaleString('en-US')} kg.`
        : `Flight plan updated, but it cannot be released: ${rel.blocks[0]}`,
    };
  },

  'maintenance.check': (state, c, cmd) => manualCheck(state, c, ownAircraft(state, c, cmd.aircraftId), cmd.check),

  'maintenance.repair': (state, c, cmd) => {
    const ac = ownAircraft(state, c, cmd.aircraftId);
    const d = (ac.defects ?? []).find((x) => x.id === cmd.defectId);
    assert(d, 'Defect not found.');
    assert(!d.pending, 'A decision on this defect is open in operations control.');
    assert(!ac.inFlight, 'The aircraft is flying.');
    assert(!ac.work, 'Hangar work is already in progress.');
    assert(ac.status === 'active', `The aircraft is ${ac.status}.`);
    assert(!aircraftCommitted(state, ac), 'Passengers are boarding.');
    const plan = repairPlan(state, c, ac, d);
    needCash(c, plan.cost, 'the repair');
    const cancelled = cancelReleasedFlights(state, c, ac);
    startRepair(state, c, ac, d, plan);
    return { ok: true, message: `Repair of ${defectDef(d)?.name ?? d.code} started on ${ac.registration}: ready ${new Date(plan.doneAt).toISOString().slice(11, 16)} UTC, ${Math.round(plan.cost / 100).toLocaleString('en-US')} USD.${cancelled ? ` ${cancelled} released flight${cancelled === 1 ? '' : 's'} cancelled.` : ''}` };
  },

  'ops.decide': (state, c, cmd) => {
    const issue = findIssue(c, cmd.issueId);
    assert(issue, 'Decision not found.');
    assert(!issue.resolved, 'This has already been decided.');
    const o = issue.options.find((x) => x.key === cmd.option);
    assert(o, 'That option is not available.');
    resolveIssue(state, c, issue, cmd.option, 'player');
    return { ok: true, message: `${o.label}: done.` };
  },

  'ops.policy': (state, c, cmd) => {
    const p = { ...policyOf(c) };
    const q = cmd.policy ?? {};
    if (q.maxDelayMin !== undefined) {
      assert(isInt(q.maxDelayMin, 30, 720), 'Maximum delay must be 30-720 minutes.');
      p.maxDelayMin = q.maxDelayMin;
    }
    if (q.decisionWindowMin !== undefined) {
      assert(isInt(q.decisionWindowMin, 2, 60), 'Decision window must be 2-60 minutes.');
      p.decisionWindowMin = q.decisionWindowMin;
    }
    if (q.standbyPct !== undefined) {
      assert(isInt(q.standbyPct, 0, 30), 'Standby must be 0-30%.');
      p.standbyPct = q.standbyPct;
    }
    if (q.callMe !== undefined) {
      assert(['never', 'major', 'always'].includes(q.callMe), 'Unknown setting.');
      p.callMe = q.callMe;
    }
    for (const k of ['allowSwap', 'allowPositioning', 'deferDefects', 'commanderDiscretion'] as const) {
      if (q[k] !== undefined) {
        assert(typeof q[k] === 'boolean', 'Expected on or off.');
        p[k] = q[k] as boolean;
      }
    }
    c.opsPolicy = p;
    return { ok: true, message: 'Operations policy updated.' };
  },

  'dispatch.policy': (state, c, cmd) => {
    const d = { ...(c.dispatch ?? { costIndex: DISPATCH.defaultCostIndex, extraFuelMin: 0 }) };
    if (cmd.costIndex !== undefined) {
      assert(isInt(cmd.costIndex, 0, 100), 'Cost index must be 0-100.');
      d.costIndex = cmd.costIndex;
    }
    if (cmd.extraFuelMin !== undefined) {
      assert(isInt(cmd.extraFuelMin, 0, 60), 'Extra fuel must be 0-60 minutes.');
      d.extraFuelMin = cmd.extraFuelMin;
    }
    c.dispatch = d;
    return { ok: true, message: `Dispatch policy: cost index ${d.costIndex}, extra fuel ${d.extraFuelMin} min. Applies to flights not yet planned.` };
  },
};

/** Start a check now at the aircraft's airport (own hangar slot, else a third-party MRO). */
function manualCheck(state: WorldState, c: Company, ac: Aircraft, type: CheckType): CommandResult {
  assert(type === 'A' || type === 'C', 'Unknown check.');
  assert(!ac.inFlight, 'The aircraft is flying.');
  assert(!ac.work, 'Hangar work is already in progress.');
  assert(ac.status === 'active', `The aircraft is ${ac.status}.`);
  assert(!aircraftCommitted(state, ac), 'Passengers are boarding.');
  const airport = ac.loc ?? ac.base;
  const site = siteAt(state, c, airport, type === 'A' ? CHECKS.aCheckEngineers : CHECKS.cCheckEngineers);
  assert(site, `No free hangar slot of yours at ${airport} and no third-party MRO there (airports of size ${CHECKS.mroMinAirportSize} and up).`);
  const cost = checkCost(state, ac, type, site.third);
  needCash(c, cost, `the ${type}-check`);
  const cancelled = cancelReleasedFlights(state, c, ac);
  const hours = checkHours(state, c, ac, type, site.third);
  startCheck(state, c, ac, type, site);
  return { ok: true, message: `${ac.registration} entered an ${type}-check at ${airport}${site.third ? ' (third-party MRO)' : ''}: ${fmtHours(hours)}, ${Math.round(cost / 100).toLocaleString('en-US')} USD.${cancelled ? ` ${cancelled} released flight${cancelled === 1 ? '' : 's'} cancelled.` : ''}` };
}

/**
 * Execute a command for a company. Never throws for rule violations;
 * returns { ok:false, error } and leaves the state untouched.
 */
export function executeCommand(state: WorldState, companyId: string, cmd: Command): CommandResult {
  const c = state.companies[companyId];
  if (!c) return { ok: false, error: 'Company not found.' };
  if (c.status !== 'active') return { ok: false, error: 'This airline is bankrupt.' };
  const handler = handlers[cmd?.type as Command['type']] as Handler<Command['type']> | undefined;
  if (!handler) return { ok: false, error: `Unknown command: ${String(cmd?.type)}` };
  try {
    const res = handler(state, c, cmd as never);
    if (!c.isAI) c.ops = computeOps(state, c, requirements(state, c));
    return res;
  } catch (e) {
    if (e instanceof GameError) return { ok: false, error: e.message };
    throw e;
  }
}

export { marketValueFor };
