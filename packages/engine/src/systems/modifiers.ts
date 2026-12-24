import type { Company, Capabilities, WorldState } from '../types';
import { TECH_BY_ID, SKILL_BY_ID, UPGRADE_BY_ID, type ModifierKey, type Capability } from '../data/progression';

export type Modifiers = Record<ModifierKey, number>;

const ZERO: Modifiers = {
  fuelEfficiency: 0, fuelHedging: 0, maintenanceCost: 0, maintenanceDowntime: 0, reliability: 0,
  turnaround: 0, utilizationCap: 0, delayReduction: 0, satisfaction: 0, loyalty: 0, premiumDemand: 0,
  demandUtility: 0, marketingEfficiency: 0, loanRate: 0, financingFees: 0, adminCost: 0,
  forecastAccuracy: 0, connectionTime: 0, connectionUtility: 0, hubCapacity: 0, groundCost: 0,
  cargoRevenue: 0, cargoCost: 0, yieldBonus: 0, ancillary: 0, crewEfficiency: 0, trainingSpeed: 0,
  researchSpeed: 0, carbonCost: 0,
};

/** Upper bounds so stacked bonuses can never break the economy. */
const CAPS: Partial<Modifiers> = {
  fuelEfficiency: 0.3, fuelHedging: 0.7, maintenanceCost: 0.4, maintenanceDowntime: 0.6, reliability: 0.6,
  turnaround: 0.35, delayReduction: 0.6, crewEfficiency: 0.3, adminCost: 0.4, financingFees: 0.25,
  groundCost: 0.35, cargoCost: 0.4, carbonCost: 0.9, forecastAccuracy: 1, connectionTime: 0.45,
  yieldBonus: 0.3, loanRate: 0.02, hubCapacity: 0.6,
};

const cache = new Map<string, { key: string; mods: Modifiers }>();

function cacheKey(state: WorldState, c: Company): string {
  // Anything that can change modifiers is reflected in this signature.
  const sk = Object.entries(c.skills).map(([k, v]) => `${k}${v.level}`).join(',');
  const up = Object.entries(c.upgrades).map(([k, v]) => `${k}${v.level}`).join(',');
  const ex = c.executives.map((e) => `${e.role}${Math.round(e.skill)}`).join(',');
  return `${state.id}|${c.research.completed.join(',')}|${sk}|${up}|${ex}`;
}

/**
 * Combined modifiers from research, skills, upgrades and executives.
 * Workforce quality and hub facilities are applied separately in their
 * systems because they vary by airport and change daily.
 */
export function getModifiers(state: WorldState, c: Company): Modifiers {
  const key = cacheKey(state, c);
  const hit = cache.get(`${state.id}:${c.id}`);
  if (hit && hit.key === key) return hit.mods;

  const m: Modifiers = { ...ZERO };
  const add = (eff: Partial<Modifiers>, times = 1) => {
    for (const k in eff) m[k as ModifierKey] += (eff[k as ModifierKey] ?? 0) * times;
  };
  for (const t of c.research.completed) {
    const tech = TECH_BY_ID[t];
    if (tech) add(tech.effects);
  }
  for (const [id, s] of Object.entries(c.skills)) {
    const node = SKILL_BY_ID[id];
    if (node && s.level > 0) add(node.effects, s.level);
  }
  for (const [id, u] of Object.entries(c.upgrades)) {
    const def = UPGRADE_BY_ID[id];
    if (!def) continue;
    for (let i = 0; i < u.level; i++) add(def.levels[i].effects);
  }
  for (const e of c.executives) {
    // Rounded like the cache key, so the result never depends on cache history.
    const q = Math.round(e.skill) / 100;
    switch (e.role) {
      case 'COO':
        add({ delayReduction: 0.1 * q, turnaround: 0.05 * q, crewEfficiency: 0.03 * q });
        break;
      case 'CFO':
        add({ loanRate: 0.005 * q, adminCost: 0.08 * q, financingFees: 0.04 * q, forecastAccuracy: 0.1 * q });
        break;
      case 'CMO':
        add({ marketingEfficiency: 0.25 * q, demandUtility: 0.04 * q, loyalty: 0.1 * q });
        break;
      case 'CTO':
        add({ maintenanceCost: 0.08 * q, reliability: 0.08 * q, researchSpeed: 0.15 * q });
        break;
      case 'HubManager':
        add({ connectionTime: 0.02 * q, groundCost: 0.015 * q });
        break;
    }
  }
  for (const k in CAPS) {
    const cap = CAPS[k as ModifierKey]!;
    if (m[k as ModifierKey] > cap) m[k as ModifierKey] = cap;
  }
  cache.set(`${state.id}:${c.id}`, { key, mods: m });
  return m;
}

export function getCapabilities(c: Company): Capabilities {
  const caps: Capabilities = {};
  for (const t of c.research.completed) {
    for (const u of TECH_BY_ID[t]?.unlocks ?? []) caps[u] = true;
  }
  for (const [id, u] of Object.entries(c.upgrades)) {
    const def = UPGRADE_BY_ID[id];
    if (!def) continue;
    for (let i = 0; i < u.level; i++) for (const cap of def.levels[i].unlocks ?? []) caps[cap] = true;
  }
  return caps;
}

export function hasCapability(c: Company, cap: Capability): boolean {
  return !!getCapabilities(c)[cap];
}
