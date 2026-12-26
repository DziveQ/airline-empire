/**
 * Commercial systems: onboard product, marketing campaigns and alliances.
 *
 * Onboard product effects are measured relative to the default product of
 * the airline's positioning, so an airline that never touches its product
 * behaves exactly like before this system existed.
 */
import type { Alliance, Company, WorldState } from '../types';
import { PRODUCT_DEFS, DEFAULT_PRODUCT, CAMPAIGN_BY_ID, ALLIANCES, ALLIANCE_RULES, type CabinProduct, type ProductKey } from '../data/commercial';
import { AIRPORTS } from '../data/airports';
import { MODELS } from '../data/aircraft';
import { cents } from '../core/money';
import { dayOf } from '../core/time';
import { GameError, assert, clamp } from '../core/util';
import { chance } from '../core/rng';
import { book, newId, pushNews } from './ledger';
import { getModifiers } from './modifiers';

// ------------------------------------------------------------------ Onboard product

export interface ProductEffects {
  sat: number;
  utility: number;
  premiumUtility: number;
  /** Multiplier on ancillary revenue. */
  ancillaryMult: number;
  /** Multiplier on catering cost. */
  cateringMult: number;
  /** Running cost delta per aircraft per day, USD (negative = saving). */
  perAircraftDay: number;
}

export function productEffects(c: Company): ProductEffects {
  const base = DEFAULT_PRODUCT[c.positioning];
  const e: ProductEffects = { sat: 0, utility: 0, premiumUtility: 0, ancillaryMult: 1, cateringMult: 1, perAircraftDay: 0 };
  let anc = 0;
  let cat = 1;
  for (const def of PRODUCT_DEFS) {
    const cur = def.options[c.product[def.key]] ?? def.options[base[def.key]];
    const ref = def.options[base[def.key]];
    e.sat += cur.sat - ref.sat;
    e.utility += (cur.utility ?? 0) - (ref.utility ?? 0);
    e.premiumUtility += (cur.premiumUtility ?? 0) - (ref.premiumUtility ?? 0);
    anc += (cur.ancillary ?? 0) - (ref.ancillary ?? 0);
    if (def.key === 'catering') cat = (cur.cateringMult ?? 1) / (ref.cateringMult ?? 1);
    e.perAircraftDay += (cur.perAircraftDay ?? 0) - (ref.perAircraftDay ?? 0);
  }
  e.ancillaryMult = Math.max(0.2, 1 + anc);
  e.cateringMult = cat;
  return e;
}

export function setProduct(state: WorldState, c: Company, changes: Partial<CabinProduct>): void {
  const next = { ...c.product };
  for (const [k, v] of Object.entries(changes)) {
    const def = PRODUCT_DEFS.find((d) => d.key === k);
    assert(def, `Unknown product item: ${k}`);
    assert(Number.isInteger(v) && v! >= 0 && v! < def.options.length, `Invalid option for ${def.name}.`);
    next[k as ProductKey] = v!;
  }
  const cost = cents(refitCostPreview(state, c, next) * 100);
  if (cost > 0) {
    if (c.cash < cost) throw new GameError(`The cabin refit costs ${(cost / 100).toLocaleString()} USD.`);
    book(c, 'infrastructure', -cost);
  }
  c.product = next;
}

function isFreighter(modelId: string): boolean {
  return MODELS[modelId]?.freighter ?? false;
}

/** Changing cabin hardware (seats, screens, antennas) costs a refit per passenger aircraft, USD. */
export function refitCostPreview(state: WorldState, c: Company, next: CabinProduct): number {
  const fleet = Object.values(state.aircraft).filter((a) => a.companyId === c.id && !isFreighter(a.modelId)).length;
  let refit = 0;
  if (next.seats !== c.product.seats) refit += 60_000;
  if (next.ife > c.product.ife) refit += 90_000 * (next.ife - c.product.ife);
  if (next.wifi !== c.product.wifi && c.product.wifi === 0) refit += 120_000;
  return Math.round(refit * fleet * state.economy.inflationIndex);
}

// ------------------------------------------------------------------ Campaigns

export interface CampaignCtx {
  /** Utility bonus per own route id (route campaigns, destination campaigns, alliance partners). */
  routeBonus: Record<string, number>;
  hasRouteBonus: boolean;
  businessBonus: number;
  leisureBonus: number;
  globalBonus: number;
}

export function campaignCtx(state: WorldState, c: Company): CampaignCtx {
  const airportBonus: Record<string, number> = {};
  const routeCampaign: Record<string, number> = {};
  let businessBonus = 0;
  let leisureBonus = 0;
  let globalBonus = 0;
  for (const cp of c.campaigns) {
    const def = CAMPAIGN_BY_ID[cp.defId];
    if (!def) continue;
    const u = def.utility ?? 0;
    if (cp.kind === 'airport' && cp.target) airportBonus[cp.target] = Math.max(airportBonus[cp.target] ?? 0, u);
    else if (cp.kind === 'route' && cp.target) routeCampaign[cp.target] = Math.max(routeCampaign[cp.target] ?? 0, u);
    else if (cp.kind === 'corporate') businessBonus = Math.max(businessBonus, u);
    else if (cp.kind === 'leisure') leisureBonus = Math.max(leisureBonus, u);
    else globalBonus += u;
  }
  const partners = partnerAirports(state, c);
  const routeBonus: Record<string, number> = {};
  let hasRouteBonus = false;
  const anyAirport = Object.keys(airportBonus).length > 0;
  const anyRoute = Object.keys(routeCampaign).length > 0;
  if (anyAirport || anyRoute || partners.size > 0) {
    for (const r of Object.values(state.routes)) {
      if (r.companyId !== c.id) continue;
      let b = Math.max(routeCampaign[r.id] ?? 0, airportBonus[r.origin] ?? 0, airportBonus[r.destination] ?? 0);
      if (partners.has(r.origin) || partners.has(r.destination)) b += ALLIANCE_RULES.partnerUtility;
      if (b > 0) {
        routeBonus[r.id] = b;
        hasRouteBonus = true;
      }
    }
  }
  return { routeBonus, hasRouteBonus, businessBonus, leisureBonus, globalBonus: Math.min(0.08, globalBonus) };
}

export function launchCampaign(state: WorldState, c: Company, defId: string, target?: string): void {
  const def = CAMPAIGN_BY_ID[defId];
  assert(def, 'Unknown campaign.');
  assert(c.level >= def.minLevel, `${def.name} requires company level ${def.minLevel}.`);
  assert(c.campaigns.length < 5, 'At most 5 campaigns can run at the same time.');
  if (def.kind === 'airport') {
    assert(target && AIRPORTS[target], 'Choose a target airport.');
    assert(Object.values(state.routes).some((r) => r.companyId === c.id && (r.origin === target || r.destination === target)), 'You do not serve that airport yet.');
  } else if (def.kind === 'route') {
    const r = target ? state.routes[target] : undefined;
    assert(r && r.companyId === c.id, 'Choose one of your routes.');
  } else {
    target = undefined;
  }
  assert(!c.campaigns.some((x) => x.defId === defId && x.target === target), 'That campaign is already running.');
  const costPerDay = cents(def.costKPerDay * 1000 * state.economy.inflationIndex * 100);
  // A week paid up front for production.
  const setup = costPerDay * 7;
  if (c.cash < setup) throw new GameError(`Campaign production costs ${(setup / 100).toLocaleString()} USD up front.`);
  book(c, 'marketing', -setup);
  const day = dayOf(state.tick);
  c.campaigns.push({ id: newId(state, 'cp'), defId, kind: def.kind, target, startDay: day, endDay: day + def.days, costPerDay });
  c.campaignsLaunched += 1;
}

export function cancelCampaign(c: Company, id: string): void {
  const i = c.campaigns.findIndex((x) => x.id === id);
  assert(i >= 0, 'Campaign not found.');
  c.campaigns.splice(i, 1);
}

// ------------------------------------------------------------------ Alliances

export function allianceOf(state: WorldState, c: Company): Alliance | undefined {
  return c.allianceId ? state.alliances.find((a) => a.id === c.allianceId) : undefined;
}

/** Airports where an alliance partner (not this company) has a base. */
export function partnerAirports(state: WorldState, c: Company): Set<string> {
  const out = new Set<string>();
  const al = allianceOf(state, c);
  if (!al) return out;
  for (const m of al.members) {
    if (m === c.id) continue;
    const p = state.companies[m];
    if (!p || p.status !== 'active') continue;
    for (const code of Object.keys(p.bases)) out.add(code);
  }
  return out;
}

export function isPartnerBase(state: WorldState, c: Company, airport: string): boolean {
  if (!c.allianceId) return false;
  const al = allianceOf(state, c);
  if (!al) return false;
  for (const m of al.members) {
    if (m !== c.id && state.companies[m]?.bases[airport]) return true;
  }
  return false;
}

export function allianceEligibility(state: WorldState, c: Company): string[] {
  const reasons: string[] = [];
  const fleet = Object.values(state.aircraft).filter((a) => a.companyId === c.id).length;
  if (c.level < ALLIANCE_RULES.minLevel) reasons.push(`Company level ${ALLIANCE_RULES.minLevel} required.`);
  if (fleet < ALLIANCE_RULES.minFleet) reasons.push(`At least ${ALLIANCE_RULES.minFleet} aircraft required.`);
  if (c.reputation.overall < ALLIANCE_RULES.minReputation) reasons.push(`Reputation of ${ALLIANCE_RULES.minReputation} required.`);
  if (dayOf(state.tick) < c.allianceCooldownDay) reasons.push(`You left an alliance recently. You can join again on day ${c.allianceCooldownDay}.`);
  return reasons;
}

export function joinAlliance(state: WorldState, c: Company, allianceId: string): void {
  const al = state.alliances.find((a) => a.id === allianceId);
  assert(al, 'Unknown alliance.');
  assert(!c.allianceId, 'Leave your current alliance first.');
  assert(al.members.length < ALLIANCE_RULES.maxMembers, `${al.name} is full.`);
  const reasons = allianceEligibility(state, c);
  if (reasons.length) throw new GameError(reasons[0]);
  const fee = cents(ALLIANCE_RULES.joinFee * state.economy.inflationIndex * 100);
  if (c.cash < fee) throw new GameError(`The joining fee is ${(fee / 100).toLocaleString()} USD.`);
  book(c, 'otherExpense', -fee);
  al.members.push(c.id);
  al.joined[c.id] = dayOf(state.tick);
  c.allianceId = al.id;
  pushNews(state, { category: c.isAI ? 'competitor' : 'company', headline: `${c.name} joins ${al.name}`, body: `${al.name} now has ${al.members.length} member airlines.`, companyId: c.id });
}

export function leaveAlliance(state: WorldState, c: Company, reason = 'leaves'): void {
  const al = allianceOf(state, c);
  assert(al, 'You are not in an alliance.');
  al.members = al.members.filter((m) => m !== c.id);
  delete al.joined[c.id];
  c.allianceId = null;
  c.allianceCooldownDay = dayOf(state.tick) + ALLIANCE_RULES.cooldownDays;
  c.reputation.overall = clamp(c.reputation.overall - 2, 0, 100);
  pushNews(state, { category: c.isAI ? 'competitor' : 'company', headline: `${c.name} ${reason} ${al.name}`, body: `${al.name} now has ${al.members.length} member airlines.`, companyId: c.id });
}

export function allianceDues(state: WorldState, c: Company): number {
  const fleet = Object.values(state.aircraft).filter((a) => a.companyId === c.id).length;
  return Math.round((ALLIANCE_RULES.duesBase + ALLIANCE_RULES.duesPerAircraft * fleet) * state.economy.inflationIndex);
}

export function newAlliances(): Alliance[] {
  return ALLIANCES.map((a) => ({ id: a.id, name: a.name, color: a.color, motto: a.motto, members: [], joined: {} }));
}

/** Monthly: dues, bankrupt member removal and AI membership decisions. */
export function alliancesMonthly(state: WorldState): void {
  for (const al of state.alliances) {
    for (const m of [...al.members]) {
      const c = state.companies[m];
      if (!c || c.status !== 'active') {
        al.members = al.members.filter((x) => x !== m);
        delete al.joined[m];
        if (c) c.allianceId = null;
        continue;
      }
      book(c, 'otherExpense', -cents(allianceDues(state, c) * 100));
    }
  }
  for (const c of Object.values(state.companies)) {
    if (!c.isAI || c.status !== 'active' || c.allianceId) continue;
    if (c.ai?.personality === 'cargo') continue;
    if (allianceEligibility(state, c).length || c.reputation.overall < 52) continue;
    if (!chance(state.rng, 0.25)) continue;
    const open = state.alliances.filter((a) => a.members.length < ALLIANCE_RULES.maxMembers - 1);
    if (!open.length) continue;
    open.sort((a, b) => a.members.length - b.members.length || a.id.localeCompare(b.id));
    const fee = cents(ALLIANCE_RULES.joinFee * state.economy.inflationIndex * 100);
    if (c.cash < fee * 5) continue;
    joinAlliance(state, c, open[0].id);
  }
}

// ------------------------------------------------------------------ Daily

export function commercialDaily(state: WorldState, c: Company): void {
  const day = dayOf(state.tick);
  const infl = state.economy.inflationIndex;
  // Onboard product running cost delta.
  const pe = productEffects(c);
  if (pe.perAircraftDay !== 0) {
    let n = 0;
    for (const ac of Object.values(state.aircraft)) if (ac.companyId === c.id && !isFreighter(ac.modelId)) n++;
    if (n > 0) book(c, 'catering', -cents(pe.perAircraftDay * n * infl * 100));
  }
  // Campaigns
  if (c.campaigns.length) {
    const mods = getModifiers(state, c);
    for (const cp of c.campaigns) {
      const def = CAMPAIGN_BY_ID[cp.defId];
      if (!def) continue;
      book(c, 'marketing', -cp.costPerDay);
      if (def.awareness) c.awareness = clamp(c.awareness + def.awareness * (1 + mods.marketingEfficiency) * c.ops.marketingFactor * (1 - c.awareness / 110), 0, 100);
      if (def.loyalty) c.loyalty = clamp(c.loyalty + def.loyalty * (1 - c.loyalty / 100), 0, 100);
    }
    const ended = c.campaigns.filter((x) => x.endDay <= day);
    if (ended.length) {
      c.campaigns = c.campaigns.filter((x) => x.endDay > day);
      if (!c.isAI) for (const e of ended) pushNews(state, { category: 'company', headline: `Campaign finished: ${CAMPAIGN_BY_ID[e.defId]?.name ?? e.defId}`, body: 'Launch a new campaign from the Marketing page to keep the momentum.', companyId: c.id, private: true });
    }
  }
}
