/**
 * ResearchManager, TechnologyManager, skills, upgrades, company levels and
 * achievements.
 */
import { TIMING, levelHours } from '../data/timing';
import type { Company, WorldState } from '../types';
import { TECH_BY_ID, SKILL_BY_ID, UPGRADE_BY_ID, skillCost, TECHS } from '../data/progression';
import { AIRPORTS } from '../data/airports';
import { MODELS } from '../data/aircraft';
import { cents } from '../core/money';
import { dayOf } from '../core/time';
import { GameError, assert } from '../core/util';
import { book, pushNews } from './ledger';
import { getModifiers, hasCapability } from './modifiers';
import { trailing, operatingProfitOf } from './finance';

// ------------------------------------------------------------------ Levels

export function xpForLevel(level: number): number {
  return Math.round(400 * Math.pow(level, 1.8));
}

export function maxBases(c: Company): number {
  return 1 + Math.floor(c.level / 2);
}

export function addXp(state: WorldState, c: Company, xp: number): void {
  c.xp += xp;
  while (c.xp >= xpForLevel(c.level)) {
    c.xp -= xpForLevel(c.level);
    c.level += 1;
    const points = 1 + (c.level % 5 === 0 ? 1 : 0);
    c.skillPoints += points;
    c.lastLevelUpDay = dayOf(state.tick);
    pushNews(state, {
      category: 'achievement',
      headline: `${c.name} reached company level ${c.level}`,
      body: `+${points} executive skill point${points > 1 ? 's' : ''}. Base limit is now ${maxBases(c)}.`,
      companyId: c.id,
      private: true,
    });
  }
}

// ------------------------------------------------------------------ Research

export function researchSlots(c: Company): number {
  const lab = c.upgrades.research_lab?.level ?? 0;
  return 1 + (lab >= 1 ? 1 : 0) + (lab >= 3 ? 1 : 0);
}

export function researchPointsPerDay(state: WorldState, c: Company): number {
  const mods = getModifiers(state, c);
  const budget = c.research.budgetPerDay / 100 / state.economy.inflationIndex;
  const eng = c.workforce.engineers;
  return (1 + Math.pow(Math.max(0, budget) / 1500, 0.85)) * (1 + mods.researchSpeed) * (0.8 + eng.skill / 250);
}

export function startResearch(state: WorldState, c: Company, techId: string): void {
  const tech = TECH_BY_ID[techId];
  assert(tech, 'Unknown technology.');
  assert(!c.research.completed.includes(techId), 'Already researched.');
  assert(!c.research.active.some((a) => a.techId === techId), 'Already in progress.');
  for (const r of tech.requires) assert(c.research.completed.includes(r), `Requires ${TECH_BY_ID[r].name}.`);
  assert(c.research.active.length < researchSlots(c), `All ${researchSlots(c)} research slots are busy. Build a Research Laboratory for more.`);
  const cost = cents(tech.costM * 1e8 * state.economy.inflationIndex);
  if (c.cash < cost) throw new GameError(`Research costs ${(cost / 100).toLocaleString()} USD.`);
  book(c, 'research', -cost);
  c.research.active.push({ techId, progress: 0 });
}

export function cancelResearch(c: Company, techId: string): void {
  const before = c.research.active.length;
  c.research.active = c.research.active.filter((a) => a.techId !== techId);
  assert(c.research.active.length < before, 'Not in progress.');
}

/** Research points earned per real hour (see TIMING.researchRpPerHourFactor). */
export function researchPointsPerHour(state: WorldState, c: Company): number {
  return researchPointsPerDay(state, c) * TIMING.researchRpPerHourFactor;
}

function researchHourly(state: WorldState, c: Company): void {
  const rp = researchPointsPerHour(state, c);
  c.research.points = rp;
  if (c.research.active.length === 0) return;
  const each = rp / c.research.active.length;
  const done: string[] = [];
  for (const a of c.research.active) {
    a.progress += each;
    if (a.progress >= TECH_BY_ID[a.techId].rp) done.push(a.techId);
  }
  for (const id of done) {
    c.research.active = c.research.active.filter((a) => a.techId !== id);
    c.research.completed.push(id);
    const t = TECH_BY_ID[id];
    addXp(state, c, Math.round(t.rp / 10));
    pushNews(state, {
      category: 'company',
      headline: `Research complete: ${t.name}`,
      body: `${c.name} completed ${t.name}. ${t.unlocks?.length ? 'New capability unlocked.' : 'Benefits are now active.'}`,
      companyId: c.id,
      private: !c.isAI ? true : undefined,
    });
  }
}

// ------------------------------------------------------------------ Skills

export function skillSlots(c: Company): number {
  return 1 + ((c.upgrades.training_academy?.level ?? 0) >= 2 ? 1 : 0);
}

export function learnSkill(state: WorldState, c: Company, skillId: string): void {
  const node = SKILL_BY_ID[skillId];
  assert(node, 'Unknown skill.');
  const cur = c.skills[skillId]?.level ?? 0;
  assert(cur < node.maxLevel, 'Skill already at maximum level.');
  assert(!c.skills[skillId]?.pendingLevel, 'Training already in progress for this skill.');
  const training = Object.values(c.skills).filter((s) => s.pendingLevel).length;
  assert(training < skillSlots(c), 'Executives are already in training. Wait for it to finish (a Training Academy allows two at once).');
  for (const r of node.requires) assert((c.skills[r.id]?.level ?? 0) >= r.level, `Requires ${SKILL_BY_ID[r.id].name} level ${r.level}.`);
  const cost = skillCost(node, cur + 1);
  assert(c.skillPoints >= cost.points, `Needs ${cost.points} skill point(s). Earn points by leveling up your airline.`);
  const money = cents(cost.costK * 1e5 * state.economy.inflationIndex);
  if (c.cash < money) throw new GameError(`Training costs ${(money / 100).toLocaleString()} USD.`);
  c.skillPoints -= cost.points;
  book(c, 'training', -money);
  c.skills[skillId] = { level: cur, pendingLevel: cur + 1, trainingUntilTick: state.tick + cost.hours };
}

function skillsHourly(state: WorldState, c: Company): void {
  for (const [id, s] of Object.entries(c.skills)) {
    if (s.pendingLevel && (s.trainingUntilTick ?? 0) <= state.tick) {
      s.level = s.pendingLevel;
      delete s.pendingLevel;
      delete s.trainingUntilTick;
      pushNews(state, { category: 'company', headline: `Executive training complete: ${SKILL_BY_ID[id].name} ${s.level}`, body: 'The new skill level is now active.', companyId: c.id, private: true });
    }
  }
}

// ------------------------------------------------------------------ Upgrades

export function buyUpgrade(state: WorldState, c: Company, upgradeId: string): void {
  const def = UPGRADE_BY_ID[upgradeId];
  assert(def, 'Unknown upgrade.');
  const cur = c.upgrades[upgradeId];
  const level = cur?.level ?? 0;
  assert(!cur?.installingLevel, 'Installation already in progress.');
  assert(level < def.levels.length, 'Already at maximum level.');
  if (def.requiresTech) assert(c.research.completed.includes(def.requiresTech), `Requires research: ${TECH_BY_ID[def.requiresTech].name}.`);
  if (def.requiresCapability) assert(hasCapability(c, def.requiresCapability), 'Requires the Cargo Operations Certificate.');
  const lv = def.levels[level];
  const cost = cents(lv.costM * 1e8 * state.economy.inflationIndex);
  if (c.cash < cost) throw new GameError(`Upgrade costs ${(cost / 100).toLocaleString()} USD.`);
  book(c, 'infrastructure', -cost);
  c.upgrades[upgradeId] = { level, installingLevel: level + 1, doneTick: state.tick + levelHours(TIMING.upgradeInstallHours, level + 1) };
}

function upgradesHourly(state: WorldState, c: Company): void {
  for (const [id, u] of Object.entries(c.upgrades)) {
    const def = UPGRADE_BY_ID[id];
    if (u.installingLevel && (u.doneTick ?? 0) <= state.tick) {
      u.level = u.installingLevel;
      delete u.installingLevel;
      delete u.doneTick;
      pushNews(state, { category: 'company', headline: `${def.name} level ${u.level} is operational`, body: def.description, companyId: c.id, private: true });
    }
  }
}

function upgradesDaily(state: WorldState, c: Company): void {
  let upkeepK = 0;
  for (const [id, u] of Object.entries(c.upgrades)) {
    const def = UPGRADE_BY_ID[id];
    for (let i = 0; i < u.level; i++) upkeepK += def.levels[i].upkeepK;
  }
  if (upkeepK > 0) book(c, 'administration', -cents((upkeepK * 1e5 * state.economy.inflationIndex) / 30));
}

// ------------------------------------------------------------------ Achievements

export interface AchievementDef {
  id: string;
  name: string;
  description: string;
  xp: number;
  check: (state: WorldState, c: Company, ctx: AchCtx) => boolean;
}

interface AchCtx {
  fleet: number;
  routes: number;
  bases: number;
  hubs: number;
  countries: number;
  regions: number;
  margin30: number;
  revenue30: number;
  widebodies: number;
  jumbos: number;
  freighters: number;
  maxRouteKm: number;
  resorts: number;
  polar: boolean;
}

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first_flight', name: 'Wheels Up', description: 'Operate your first revenue flight.', xp: 50, check: (_s, c) => c.stats.totalFlights >= 1 },
  { id: 'fleet_5', name: 'Small Fleet', description: 'Operate 5 aircraft.', xp: 150, check: (_s, _c, x) => x.fleet >= 5 },
  { id: 'fleet_10', name: 'Growing Fleet', description: 'Operate 10 aircraft.', xp: 300, check: (_s, _c, x) => x.fleet >= 10 },
  { id: 'fleet_25', name: 'Serious Operator', description: 'Operate 25 aircraft.', xp: 700, check: (_s, _c, x) => x.fleet >= 25 },
  { id: 'fleet_50', name: 'Major Carrier', description: 'Operate 50 aircraft.', xp: 1500, check: (_s, _c, x) => x.fleet >= 50 },
  { id: 'fleet_100', name: 'Mega Carrier', description: 'Operate 100 aircraft.', xp: 3500, check: (_s, _c, x) => x.fleet >= 100 },
  { id: 'routes_5', name: 'Network Seed', description: 'Operate 5 routes.', xp: 150, check: (_s, _c, x) => x.routes >= 5 },
  { id: 'routes_20', name: 'Network Builder', description: 'Establish 20 routes.', xp: 500, check: (_s, _c, x) => x.routes >= 20 },
  { id: 'routes_50', name: 'Network Architect', description: 'Operate 50 routes.', xp: 1200, check: (_s, _c, x) => x.routes >= 50 },
  { id: 'routes_100', name: 'Network Empire', description: 'Operate 100 routes.', xp: 3000, check: (_s, _c, x) => x.routes >= 100 },
  { id: 'pax_10k', name: '10,000 Passengers', description: 'Carry 10,000 passengers.', xp: 100, check: (_s, c) => c.stats.totalPax >= 1e4 },
  { id: 'pax_100k', name: '100,000 Passengers', description: 'Carry 100,000 passengers.', xp: 400, check: (_s, c) => c.stats.totalPax >= 1e5 },
  { id: 'pax_1m', name: 'Millionaire', description: 'Transport 1 million passengers.', xp: 1500, check: (_s, c) => c.stats.totalPax >= 1e6 },
  { id: 'pax_10m', name: 'Ten Million', description: 'Transport 10 million passengers.', xp: 5000, check: (_s, c) => c.stats.totalPax >= 1e7 },
  { id: 'hubs_2', name: 'Second Base', description: 'Operate 2 bases.', xp: 300, check: (_s, _c, x) => x.bases >= 2 },
  { id: 'hubs_5', name: 'International Hubs', description: 'Reach 5 hubs.', xp: 2000, check: (_s, _c, x) => x.hubs >= 5 },
  { id: 'intl_10', name: 'Globetrotter', description: 'Serve 10 countries.', xp: 600, check: (_s, _c, x) => x.countries >= 10 },
  { id: 'global', name: 'Global Network', description: 'Serve every world region.', xp: 2500, check: (_s, _c, x) => x.regions >= 7 },
  { id: 'margin_10', name: 'Healthy Margins', description: '30-day operating margin of 10% on at least $1M revenue.', xp: 500, check: (_s, _c, x) => x.revenue30 >= 1e8 && x.margin30 >= 0.1 },
  { id: 'margin_20', name: 'Cash Machine', description: '30-day operating margin of 20% on at least $10M revenue.', xp: 1500, check: (_s, _c, x) => x.revenue30 >= 1e9 && x.margin30 >= 0.2 },
  { id: 'cargo_1kt', name: 'Freight Forwarder', description: 'Carry 1,000 tonnes of cargo.', xp: 400, check: (_s, c) => c.stats.totalCargoKg >= 1e6 },
  { id: 'widebody', name: 'Twin Aisle', description: 'Operate a widebody aircraft.', xp: 500, check: (_s, _c, x) => x.widebodies >= 1 },
  { id: 'research_10', name: 'Innovator', description: 'Complete 10 research projects.', xp: 800, check: (_s, c) => c.research.completed.length >= 10 },
  { id: 'rating_a', name: 'Investment Grade', description: 'Achieve an A credit rating or better.', xp: 600, check: (_s, c) => ['A', 'AA', 'AAA'].includes(c.creditRating) },
  { id: 'debt_free', name: 'Debt Free', description: 'Operate 10+ aircraft with no outstanding loans.', xp: 700, check: (s, c, x) => x.fleet >= 10 && !Object.values(s.loans).some((l) => l.companyId === c.id) },
  { id: 'fleet_200', name: 'Global Giant', description: 'Operate 200 aircraft.', xp: 7000, check: (_s, _c, x) => x.fleet >= 200 },
  { id: 'routes_200', name: 'Worldwide Web', description: 'Operate 200 routes.', xp: 6000, check: (_s, _c, x) => x.routes >= 200 },
  { id: 'pax_50m', name: 'Fifty Million', description: 'Transport 50 million passengers.', xp: 10000, check: (_s, c) => c.stats.totalPax >= 5e7 },
  { id: 'flights_10k', name: 'Frequent Flyer', description: 'Operate 10,000 flights.', xp: 800, check: (_s, c) => c.stats.totalFlights >= 1e4 },
  { id: 'flights_100k', name: 'Always Airborne', description: 'Operate 100,000 flights.', xp: 4000, check: (_s, c) => c.stats.totalFlights >= 1e5 },
  { id: 'cargo_10kt', name: 'Cargo Baron', description: 'Carry 10,000 tonnes of cargo.', xp: 1500, check: (_s, c) => c.stats.totalCargoKg >= 1e7 },
  { id: 'cargo_100kt', name: 'Air Freight Titan', description: 'Carry 100,000 tonnes of cargo.', xp: 5000, check: (_s, c) => c.stats.totalCargoKg >= 1e8 },
  { id: 'research_25', name: 'Visionary', description: 'Complete 25 research projects.', xp: 2500, check: (_s, c) => c.research.completed.length >= 25 },
  { id: 'research_all', name: 'Technology Leader', description: 'Complete every research project.', xp: 10000, check: (_s, c) => c.research.completed.length >= TECHS.length },
  { id: 'intl_25', name: 'Ambassador', description: 'Serve 25 countries.', xp: 1800, check: (_s, _c, x) => x.countries >= 25 },
  { id: 'intl_50', name: 'World Citizen', description: 'Serve 50 countries.', xp: 5000, check: (_s, _c, x) => x.countries >= 50 },
  { id: 'bases_6', name: 'Many Homes', description: 'Operate 6 bases.', xp: 1500, check: (_s, _c, x) => x.bases >= 6 },
  { id: 'jumbo', name: 'Queen of the Skies', description: 'Operate a four-engine jumbo.', xp: 1200, check: (_s, _c, x) => x.jumbos >= 1 },
  { id: 'freighter', name: 'Freight Dog', description: 'Operate a dedicated freighter.', xp: 400, check: (_s, _c, x) => x.freighters >= 1 },
  { id: 'ultra_long', name: 'Ultra Long Haul', description: 'Operate a route longer than 13,000 km.', xp: 1500, check: (_s, _c, x) => x.maxRouteKm >= 13000 },
  { id: 'resorts_10', name: 'Island Hopper', description: 'Serve 10 resort destinations.', xp: 900, check: (_s, _c, x) => x.resorts >= 10 },
  { id: 'polar', name: 'Polar Explorer', description: 'Serve an airport inside the polar circles.', xp: 500, check: (_s, _c, x) => x.polar },
  { id: 'otp_90', name: 'Clockwork', description: 'Punctuality rating of 90 after 1,000 flights.', xp: 1200, check: (_s, c) => c.stats.totalFlights >= 1000 && c.reputation.punctuality >= 90 },
  { id: 'sat_85', name: 'Five-Star Service', description: 'Satisfaction of 85 after 100,000 passengers.', xp: 1500, check: (_s, c) => c.stats.totalPax >= 1e5 && c.satisfaction >= 85 },
  { id: 'awareness_80', name: 'Household Name', description: 'Reach 80% brand awareness.', xp: 1200, check: (_s, c) => c.awareness >= 80 },
  { id: 'level_10', name: 'Seasoned Operator', description: 'Reach company level 10.', xp: 0, check: (_s, c) => c.level >= 10 },
  { id: 'level_25', name: 'Aviation Legend', description: 'Reach company level 25.', xp: 0, check: (_s, c) => c.level >= 25 },
  { id: 'missions_5', name: 'Reliable Partner', description: 'Complete 5 missions.', xp: 600, check: (_s, c) => c.missions.completed >= 5 },
  { id: 'missions_25', name: 'Mission Specialist', description: 'Complete 25 missions.', xp: 3000, check: (_s, c) => c.missions.completed >= 25 },
  { id: 'alliance', name: 'Better Together', description: 'Join an airline alliance.', xp: 700, check: (_s, c) => c.allianceId !== null },
  { id: 'campaigns_10', name: 'Brand Builder', description: 'Launch 10 marketing campaigns.', xp: 600, check: (_s, c) => c.campaignsLaunched >= 10 },
  { id: 'airline_of_year', name: 'Airline of the Year', description: 'Win the annual Airline of the Year award.', xp: 0, check: () => false },
  { id: 'rating_aaa', name: 'Triple A', description: 'Achieve a AAA credit rating.', xp: 2000, check: (_s, c) => c.creditRating === 'AAA' },
  { id: 'valuation_10b', name: 'Decacorn', description: 'Reach a company valuation of $10 billion.', xp: 8000, check: (_s, c) => (c.history[c.history.length - 1]?.valuation ?? 0) >= 1e12 },
  { id: 'valuation_1b', name: 'Unicorn', description: 'Reach a company valuation of $1 billion.', xp: 2500, check: (_s, c) => (c.history[c.history.length - 1]?.valuation ?? 0) >= 1e11 },
];

function achievementsDaily(state: WorldState, c: Company): void {
  const ac = Object.values(state.aircraft).filter((a) => a.companyId === c.id);
  const routes = Object.values(state.routes).filter((r) => r.companyId === c.id);
  const countries = new Set<string>();
  const regions = new Set<string>();
  const resorts = new Set<string>();
  let polar = false;
  let maxRouteKm = 0;
  for (const r of routes) {
    maxRouteKm = Math.max(maxRouteKm, r.distanceKm);
    for (const code of [r.origin, r.destination]) {
      const a = AIRPORTS[code];
      countries.add(a.country);
      regions.add(a.region);
      if (a.tourism >= 1.8) resorts.add(code);
      if (Math.abs(a.lat) >= 66.5) polar = true;
    }
  }
  const t = trailing(c, 30);
  const ctx: AchCtx = {
    fleet: ac.length,
    routes: routes.length,
    bases: Object.keys(c.bases).length,
    hubs: Object.values(c.bases).filter((b) => b.isHub).length,
    countries: countries.size,
    regions: regions.size,
    margin30: t.revenue > 0 ? t.operating / t.revenue : 0,
    revenue30: t.revenue,
    widebodies: ac.filter((a) => ['widebody', 'jumbo'].includes(MODELS[a.modelId].category)).length,
    jumbos: ac.filter((a) => MODELS[a.modelId].category === 'jumbo').length,
    freighters: ac.filter((a) => MODELS[a.modelId].freighter).length,
    maxRouteKm,
    resorts: resorts.size,
    polar,
  };
  for (const a of ACHIEVEMENTS) {
    if (c.achievements[a.id] !== undefined) continue;
    if (a.check(state, c, ctx)) {
      c.achievements[a.id] = state.tick;
      addXp(state, c, a.xp);
      if (!c.isAI) pushNews(state, { category: 'achievement', headline: `Achievement unlocked: ${a.name}`, body: `${a.description} (+${a.xp} XP)`, companyId: c.id, private: true });
    }
  }
}

/** All daily progression for one company. */
/** Hourly progress: research, executive training and upgrade installations. */
export function progressionHourly(state: WorldState, c: Company): void {
  researchHourly(state, c);
  skillsHourly(state, c);
  upgradesHourly(state, c);
}

export function progressionDaily(state: WorldState, c: Company): void {
  upgradesDaily(state, c);
  const last = c.history[c.history.length - 1];
  if (last) {
    const op = operatingProfitOf(last.byCategory);
    addXp(state, c, last.pax / 100 + Math.max(0, op) / 2e6);
  }
  achievementsDaily(state, c);
}
