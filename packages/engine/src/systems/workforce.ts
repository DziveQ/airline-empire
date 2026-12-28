/**
 * EmployeeManager: workforce pools (headcount, skill, morale, fatigue) and
 * named executives. Coverage of requirements feeds operations through
 * Company.ops (cancellations, delays, turnaround, reliability, service).
 */
import type { Company, Executive, ExecutiveRole, OpsFactors, Workforce, WorkforceCategory, WorldState } from '../types';
import { MODELS } from '../data/aircraft';
import { COUNTRIES } from '../data/countries';
import { cents, type Cents } from '../core/money';
import { clamp } from '../core/util';
import { randInt, pick, nextRandom } from '../core/rng';
import { dayOf } from '../core/time';
import { book } from './ledger';
import { getModifiers } from './modifiers';
import { weeklyBlockHours, blockMinutes } from './schedule';

export const CATEGORIES: WorkforceCategory[] = ['pilots', 'firstOfficers', 'cabinCrew', 'engineers', 'groundStaff', 'operations', 'finance', 'marketing', 'dispatchers', 'crewPlanners', 'mxControllers'];

/** Operations control desks and the staff category behind each. */
export const DESK_STAFF = { dispatch: 'dispatchers', crew: 'crewPlanners', maintenance: 'mxControllers' } as const;

export const CATEGORY_INFO: Record<WorkforceCategory, { label: string; salary: number; hireFee: number }> = {
  pilots: { label: 'Captains', salary: 180000, hireFee: 15000 },
  firstOfficers: { label: 'First Officers', salary: 100000, hireFee: 10000 },
  cabinCrew: { label: 'Cabin Crew', salary: 45000, hireFee: 3000 },
  engineers: { label: 'Engineers', salary: 75000, hireFee: 6000 },
  groundStaff: { label: 'Ground Staff', salary: 38000, hireFee: 1500 },
  operations: { label: 'Operations Managers', salary: 70000, hireFee: 4000 },
  finance: { label: 'Finance Staff', salary: 75000, hireFee: 4000 },
  marketing: { label: 'Marketing Staff', salary: 65000, hireFee: 4000 },
  // Operations control desks (salaries are estimates).
  dispatchers: { label: 'Dispatchers', salary: 65000, hireFee: 3000 },
  crewPlanners: { label: 'Crew Planners', salary: 55000, hireFee: 3000 },
  mxControllers: { label: 'Maintenance Controllers', salary: 80000, hireFee: 4000 },
};

export const TRAINING_COST_PER_HEAD_DAY = [0, 8, 18, 35];

export function newWorkforce(headcount: number, skill = 50): Workforce {
  return { headcount, skill, morale: 65, fatigue: 10, experience: 5, salaryLevel: 1, trainingLevel: 1, pipeline: [], promotions: [] };
}

/** Wage level of the company's home country (labor is cheaper in lower-income markets). */
export function wageIndex(state: WorldState, c: Company): number {
  const econ = COUNTRIES[c.hqCountry]?.econ ?? 1;
  return (0.45 + 0.55 * Math.min(1.2, econ)) * state.economy.inflationIndex;
}

export function annualSalary(state: WorldState, c: Company, cat: WorkforceCategory): Cents {
  return cents(CATEGORY_INFO[cat].salary * wageIndex(state, c) * c.workforce[cat].salaryLevel * 100);
}

export type Requirements = Record<WorkforceCategory, number>;

export function requirements(state: WorldState, c: Company): Requirements {
  const mods = getModifiers(state, c);
  let crews = 0;
  let cabin = 0;
  let engineers = 0;
  let aircraft = 0;
  let baseDepartures = 0;
  for (const ac of Object.values(state.aircraft)) {
    if (ac.companyId !== c.id) continue;
    aircraft++;
    const m = MODELS[ac.modelId];
    const h = weeklyBlockHours(state, c, ac);
    // Long sectors need augmented crews: 3 pilots beyond about 11.5 h block, 4 beyond 15.5 h (data/crew.ts).
    let aug = 1;
    for (const rot of ac.rotations) {
      const route = state.routes[rot.routeId];
      if (!route) continue;
      const blk = blockMinutes(route.distanceKm, m, route.origin, route.destination);
      aug = Math.max(aug, blk > 930 ? 2 : blk > 690 ? 1.5 : 1);
    }
    const cr = (h / 17) * aug * (1 - mods.crewEfficiency);
    crews += cr;
    if (!m.freighter) cabin += cr * Math.max(1, Math.ceil((ac.config.F + ac.config.J + ac.config.Y) / 50));
    engineers += m.category === 'widebody' || m.category === 'jumbo' ? 1.0 : m.category === 'turboprop' ? 0.4 : 0.6;
    baseDepartures += ac.rotations.length;
  }
  const bases = Object.keys(c.bases).length;
  const routes = Object.values(state.routes).filter((r) => r.companyId === c.id).length;
  return {
    pilots: Math.ceil(crews),
    firstOfficers: Math.ceil(crews),
    cabinCrew: Math.ceil(cabin),
    engineers: Math.ceil(engineers),
    groundStaff: Math.ceil(0.35 * baseDepartures + 2 * bases),
    operations: Math.ceil(2 + 0.3 * aircraft),
    finance: Math.ceil(2 + 0.15 * aircraft + 0.5 * bases),
    marketing: Math.ceil(1 + 0.12 * aircraft + 0.05 * routes),
    // Operations control desks (game estimates): one dispatcher per 25 daily departures,
    // one crew planner per 40 crew pairs, one maintenance controller per 12 aircraft.
    dispatchers: aircraft ? Math.max(1, Math.ceil((2 * baseDepartures) / 7 / 25)) : 0,
    crewPlanners: aircraft ? Math.max(1, Math.ceil(crews / 40)) : 0,
    mxControllers: aircraft ? Math.max(1, Math.ceil(aircraft / 12)) : 0,
  };
}

function coverage(w: Workforce, req: number): number {
  if (req <= 0) return 1.5;
  return w.headcount / req;
}

export function computeOps(state: WorldState, c: Company, req: Requirements): OpsFactors {
  const w = c.workforce;
  const cabinCov = coverage(w.cabinCrew, req.cabinCrew);
  // Pilots are rostered pair by pair (systems/crew.ts); cabin crew still work as a pool.
  const crewCancelRate = cabinCov >= 0.92 ? 0 : clamp((0.92 - cabinCov) * 1.1, 0, 0.95);
  const fatigue = (w.pilots.fatigue + w.firstOfficers.fatigue + w.cabinCrew.fatigue) / 3;
  const opsCov = coverage(w.operations, req.operations);
  const groundCov = coverage(w.groundStaff, req.groundStaff);
  const engCov = coverage(w.engineers, req.engineers);
  const finCov = coverage(w.finance, req.finance);
  const mktCov = coverage(w.marketing, req.marketing);
  const lowMorale = CATEGORIES.reduce((s, k) => s + Math.max(0, 45 - w[k].morale), 0) / CATEGORIES.length;
  const groundFactor = clamp(1 + Math.max(0, 1 - groundCov) * 0.6 - (w.groundStaff.skill - 50) / 500, 0.85, 1.6);
  return {
    groundFactor,
    crewCancelRate,
    // Ground staff quality shows up as delays rather than longer planned turnarounds,
    // so a dip in staffing never makes already-published schedules overlap.
    delayAdd: clamp(fatigue * 0.0008 + Math.max(0, 1 - opsCov) * 0.08 - (w.operations.skill - 50) / 1000 - (w.pilots.skill - 50) / 1500 + lowMorale * 0.002 + (groundFactor - 1) * 0.25, -0.06, 0.4),
    engineeringFactor: clamp((1 + Math.max(0, 1 - engCov) * 1.5) * (1.15 - w.engineers.skill / 333), 0.7, 3),
    serviceBonus: clamp((w.cabinCrew.skill - 50) / 10 + (w.cabinCrew.morale - 60) / 10, -10, 10),
    adminFactor: clamp(1 + Math.max(0, 1 - finCov) * 0.5 - (w.finance.skill - 50) / 400, 0.8, 1.6),
    marketingFactor: clamp(Math.min(1.2, mktCov) * (0.8 + w.marketing.skill / 250), 0.2, 1.4),
  };
}

/** Daily workforce update: pipeline, fatigue, morale, skill, salaries, training. */
export function workforceDaily(state: WorldState, c: Company): void {
  const day = dayOf(state.tick);
  const mods = getModifiers(state, c);
  const req = requirements(state, c);
  const recentProfit = c.history.slice(-30).reduce((s, h) => s + h.revenue - h.expenses, 0);
  let salaries = 0;
  let training = 0;
  for (const cat of CATEGORIES) {
    const w = c.workforce[cat];
    // Recruitment pipeline
    const arrived = w.pipeline.filter((p) => p.arrivalDay <= day);
    if (arrived.length) {
      const n = arrived.reduce((s, p) => s + p.count, 0);
      const total = w.headcount + n;
      w.skill = (w.skill * w.headcount + 45 * n) / total;
      w.experience = (w.experience * w.headcount + 3 * n) / total;
      w.morale = (w.morale * w.headcount + 70 * n) / total;
      w.headcount = total;
      w.pipeline = w.pipeline.filter((p) => p.arrivalDay > day);
    }
    if (cat === 'firstOfficers' && w.promotions?.length) {
      const done = w.promotions.filter((p) => p.doneDay <= day);
      for (const p of done) {
        const n = Math.min(p.count, w.headcount);
        w.headcount -= n;
        const cpt = c.workforce.pilots;
        const tot = cpt.headcount + n;
        cpt.skill = (cpt.skill * cpt.headcount + Math.max(50, w.skill) * n) / Math.max(1, tot);
        cpt.headcount = tot;
        cpt.morale = Math.min(100, cpt.morale + 2);
      }
      w.promotions = w.promotions.filter((p) => p.doneDay > day);
    }
    const r = req[cat];
    const load = w.headcount > 0 ? r / w.headcount : r > 0 ? 2 : 0;
    const crewish = cat === 'pilots' || cat === 'firstOfficers' || cat === 'cabinCrew';
    const fatigueTarget = clamp((load - (crewish ? 0.82 : 0.95)) * 220, 0, 100);
    w.fatigue += (fatigueTarget - w.fatigue) * 0.1;
    const moraleTarget = clamp(
      60 + (w.salaryLevel - 1) * 70 + w.trainingLevel * 4 - w.fatigue * 0.35 + (recentProfit > 0 ? 5 : -5) + (c.status === 'active' ? 0 : -30),
      0,
      100,
    );
    w.morale += (moraleTarget - w.morale) * 0.03;
    w.experience += 1 / 365;
    const skillTarget = clamp(38 + w.trainingLevel * 13 + Math.min(20, w.experience * 1.5), 0, 100);
    w.skill += (skillTarget - w.skill) * 0.004 * (1 + mods.trainingSpeed);
    salaries += w.headcount * CATEGORY_INFO[cat].salary * w.salaryLevel;
    training += w.headcount * TRAINING_COST_PER_HEAD_DAY[w.trainingLevel];
  }
  const wi = wageIndex(state, c);
  book(c, 'salaries', -cents((salaries * wi * 100) / 365));
  book(c, 'training', -cents(training * state.economy.inflationIndex * 100));
  // Executives
  let execPay = 0;
  for (const e of c.executives) {
    execPay += e.salary;
    e.experience += 1 / 365;
    e.skill = Math.min(100, e.skill + 0.004);
    e.morale += ((recentProfit > 0 ? 70 : 50) - e.morale) * 0.02;
  }
  book(c, 'salaries', -cents(execPay / 365));
  c.ops = computeOps(state, c, req);
  c.reputation.employees = CATEGORIES.reduce((s, k) => s + c.workforce[k].morale, 0) / CATEGORIES.length;
}

// ------------------------------------------------------------------ Executives

const FIRST = ['Alex', 'Maria', 'Kenji', 'Amara', 'Lukas', 'Sofia', 'Rahul', 'Chen', 'Olivia', 'Mateo', 'Fatima', 'Erik', 'Yuki', 'Daniel', 'Leila', 'Tomas', 'Grace', 'Omar', 'Hannah', 'Diego', 'Ingrid', 'Kwame', 'Priya', 'Lars', 'Elena', 'Jonas', 'Aisha', 'Pierre', 'Mei', 'Samuel', 'Zara', 'Viktor', 'Nadia', 'Hugo', 'Ana', 'Kofi'];
const LAST = ['Novak', 'Silva', 'Tanaka', 'Okafor', 'Schmidt', 'Rossi', 'Patel', 'Wang', 'Bennett', 'Garcia', 'Haddad', 'Lindqvist', 'Sato', 'Kowalski', 'Moreau', 'Mensah', 'Iyer', 'Jensen', 'Petrova', 'Fischer', 'Alvarez', 'Nakamura', 'Owusu', 'Dubois', 'Kim', 'Andersen', 'Costa', 'Weber', 'Nair', 'Horvat', 'Mbeki', 'Larsen', 'Duarte', 'Brennan', 'Zhou', 'Ivanova'];

export const EXEC_ROLES: Record<ExecutiveRole, string> = {
  COO: 'Chief Operating Officer',
  CFO: 'Chief Financial Officer',
  CMO: 'Chief Marketing Officer',
  CTO: 'Chief Technical Officer',
  HubManager: 'Hub Manager',
};

export function refreshStaffMarket(state: WorldState): void {
  const roles: ExecutiveRole[] = ['COO', 'CFO', 'CMO', 'CTO', 'HubManager'];
  state.staffMarket = state.staffMarket.filter(() => nextRandom(state.rng) < 0.5);
  while (state.staffMarket.length < 15) {
    const role = pick(state.rng, roles);
    const skill = clamp(Math.round(30 + nextRandom(state.rng) * 55 + (nextRandom(state.rng) < 0.1 ? 12 : 0)), 20, 98);
    const experience = Math.round(3 + skill / 5 + nextRandom(state.rng) * 8);
    const base = role === 'HubManager' ? 90000 : 160000;
    state.staffMarket.push({
      id: `sc${state.nextId++}`,
      name: `${pick(state.rng, FIRST)} ${pick(state.rng, LAST)}`,
      role,
      skill,
      experience,
      salary: cents((base + skill * skill * (role === 'HubManager' ? 18 : 40)) * state.economy.inflationIndex * 100),
      age: randInt(state.rng, 32, 62),
    });
  }
}

/** Monthly executive contract handling. */
export function executivesMonthly(state: WorldState, c: Company): void {
  const day = dayOf(state.tick);
  const leaving: Executive[] = [];
  for (const e of c.executives) {
    if (e.contractEndDay <= day) {
      if (e.morale > 40 || c.isAI) {
        e.salary = cents(e.salary * 1.05);
        e.contractEndDay = day + 365 * 3;
      } else leaving.push(e);
    }
  }
  if (leaving.length) c.executives = c.executives.filter((e) => !leaving.includes(e));
}
