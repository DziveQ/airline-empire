/**
 * Operations control: decisions on disrupted flights and aircraft.
 *
 * When something goes wrong (no legal crew, aircraft not available, a
 * defect, a curfew, a closed destination, a long delay) the flight code
 * raises an issue with options (delay, swap aircraft, call standby, position
 * crew, cancel, divert, defer, fix), each with its estimated cost. Who
 * decides follows the airline's policy and staffing:
 * - Staff on the desk (dispatchers, crew planners, maintenance controllers)
 *   decide after a response time that depends on their skill and coverage,
 *   unless the policy says to call the player first.
 * - The player decides within the decision window; afterwards staff decide,
 *   or with nobody on the desk the duty officer applies a fixed, cautious rule.
 * A queue event at `decideBy` guarantees a decision, so flights never stall
 * while the player is offline.
 */
import type { Company, FlightInstance, IssueOption, IssueOptionKey, OpsDesk, OpsIssue, OpsPolicy, QueuedEvent, WorldState } from '../types';
import { COMPENSATION, CONNECTIONS, OPS_CONTROL } from '../data/disruption';
import { CREW_PLANNING } from '../data/crew';
import { schedule } from '../core/queue';
import { cents, type Cents } from '../core/money';
import { clamp } from '../core/util';
import { nextRandom } from '../core/rng';
import { newId, pushNews } from './ledger';
import { DESK_STAFF, requirements } from './workforce';

const MIN = 60_000;

export const DEFAULT_POLICY: OpsPolicy = {
  maxDelayMin: OPS_CONTROL.maxDelayMin,
  callMe: 'major',
  decisionWindowMin: OPS_CONTROL.decisionWindowMin,
  standbyPct: CREW_PLANNING.defaultStandbyPct,
  allowSwap: true,
  allowPositioning: true,
  deferDefects: true,
  commanderDiscretion: true,
};

export function policyOf(c: Company): OpsPolicy {
  return (c.opsPolicy ??= { ...DEFAULT_POLICY });
}

export function issuesOf(c: Company): OpsIssue[] {
  return (c.issues ??= []);
}

/** Desk quality 0..1: staff skill times coverage of the requirement (0 = nobody on the desk). */
export function deskQuality(state: WorldState, c: Company, desk: OpsDesk): number {
  const cat = DESK_STAFF[desk];
  const w = c.workforce[cat];
  if (!w || w.headcount <= 0) return 0;
  const req = Math.max(1, requirements(state, c)[cat]);
  return clamp(w.skill / 100, 0.05, 1) * Math.min(1, w.headcount / req);
}

export function responseMin(q: number): number {
  const [best, worst] = OPS_CONTROL.responseMin;
  return Math.round(worst - (worst - best) * q);
}

// ------------------------------------------------------------------ Costs

const usd = (state: WorldState, x: number): Cents => cents(x * state.economy.inflationIndex * 100);
export const paxOf = (f: FlightInstance) => f.pax.F + f.pax.J + f.pax.Y;

/** Share of connecting passengers who miss their onward flight at an arrival delay. */
export function lostConnectionShare(delayMin: number): number {
  return clamp((delayMin - CONNECTIONS.bufferMin) / (CONNECTIONS.allLostMin - CONNECTIONS.bufferMin), 0, 1);
}

/** Estimated direct cost of delaying a flight: compensation, care and missed connections. */
export function delayCost(state: WorldState, f: FlightInstance, delayMin: number): Cents {
  const pax = paxOf(f);
  let x = 0;
  if (delayMin >= COMPENSATION.delayEligibleMin) x += pax * COMPENSATION.delayUsd(f.distanceKm) * COMPENSATION.delayClaimRate;
  x += pax * COMPENSATION.careUsdPerHour * Math.max(0, delayMin / 60 - 2);
  x += f.paxConnecting * CONNECTIONS.onwardShare * lostConnectionShare(delayMin) * CONNECTIONS.rebookUsd;
  return usd(state, x);
}

/** Estimated direct cost of cancelling: refunds plus compensation when the airline is liable. */
export function cancelCost(state: WorldState, f: FlightInstance, liable: boolean): Cents {
  const comp = liable ? usd(state, paxOf(f) * COMPENSATION.cancelUsd(f.distanceKm) * COMPENSATION.claimRate) : 0;
  return f.revenue + f.cargoRevenue + f.ancillary + comp;
}

function score(state: WorldState, o: IssueOption, pax: number): number {
  return o.cost + o.delayMin * Math.max(1, pax) * OPS_CONTROL.delayValueUsdPerPaxMin * state.economy.inflationIndex * 100;
}

// ------------------------------------------------------------------ Raising and deciding

export interface IssueInput {
  kind: OpsIssue['kind'];
  desk: OpsDesk;
  flight?: FlightInstance;
  aircraftId?: string;
  defectId?: string;
  title: string;
  detail: string;
  options: IssueOption[];
  /** Latest time a decision is useful (for example before the next departure). */
  deadline?: number;
}

/** Options staff may choose under the airline's policy. */
function allowed(c: Company, o: IssueOption): boolean {
  const p = policyOf(c);
  if (o.key === 'swap' && !p.allowSwap) return false;
  if (o.key === 'position' && !p.allowPositioning) return false;
  if (o.key === 'defer' && !p.deferDefects) return false;
  if (o.key === 'discretion' && !p.commanderDiscretion) return false;
  if ((o.key === 'delay' || o.key === 'position') && o.delayMin > p.maxDelayMin) return false;
  return true;
}

function ranked(state: WorldState, c: Company, issue: OpsIssue, pax: number): IssueOption[] {
  return issue.options.filter((o) => allowed(c, o)).sort((a, b) => score(state, a, pax) - score(state, b, pax));
}

/** The duty officer's cautious rule when nobody is on the desk: standby, then a delay within policy, else cancel; defects are fixed. */
function ruleChoice(c: Company, issue: OpsIssue): IssueOptionKey {
  const has = (k: IssueOptionKey, pred: (o: IssueOption) => boolean = () => true) => issue.options.some((o) => o.key === k && pred(o));
  const max = policyOf(c).maxDelayMin;
  if (issue.kind === 'defect') return has('fix') ? 'fix' : issue.options[0].key;
  if (has('standby')) return 'standby';
  if (has('delay', (o) => o.delayMin <= max)) return 'delay';
  if (has('cancel')) return 'cancel';
  return issue.options[0].key;
}

/** Staff pick the cheapest allowed option; weaker desks sometimes pick the second best. */
function staffChoice(state: WorldState, c: Company, issue: OpsIssue, pax: number): IssueOptionKey {
  const list = ranked(state, c, issue, pax);
  if (!list.length) return ruleChoice(c, issue);
  const q = deskQuality(state, c, issue.desk);
  if (list.length > 1 && nextRandom(state.rng) < OPS_CONTROL.errorAtZero * (1 - q)) return list[1].key;
  return list[0].key;
}

/** Apply a chosen option. Set by systems/flights.ts (it owns the flight lifecycle). */
export const issueHandlers: { apply?: (state: WorldState, c: Company, issue: OpsIssue, option: IssueOption) => void; pax?: (state: WorldState, issue: OpsIssue) => number } = {};

export function raiseIssue(state: WorldState, c: Company, input: IssueInput): OpsIssue {
  const now = state.now;
  const f = input.flight;
  const issue: OpsIssue = {
    id: newId(state, 'is'),
    kind: input.kind,
    desk: input.desk,
    flightId: f?.id,
    aircraftId: input.aircraftId ?? f?.aircraftId,
    defectId: input.defectId,
    title: input.title,
    detail: input.detail,
    createdAt: now,
    decideBy: now,
    waiting: 'staff',
    options: input.options,
  };
  const pax = f ? paxOf(f) : 0;
  const best = ranked(state, c, issue, pax)[0];
  if (best) best.recommended = true;
  const p = policyOf(c);
  const q = deskQuality(state, c, input.desk);
  const major = !best || best.key === 'cancel' || best.delayMin >= 60 || best.cost >= usd(state, 20_000);
  const askPlayer = !c.isAI && (q === 0 || p.callMe === 'always' || (p.callMe === 'major' && major));
  issue.waiting = askPlayer ? 'player' : 'staff';
  let at = now + (askPlayer ? p.decisionWindowMin : responseMin(q)) * MIN;
  if (input.deadline !== undefined) at = Math.max(now, Math.min(at, input.deadline));
  issue.decideBy = at;
  const list = issuesOf(c);
  list.push(issue);
  // Keep all open issues and the most recent resolved ones.
  const resolved = list.filter((x) => x.resolved);
  if (resolved.length > OPS_CONTROL.keepIssues) {
    const drop = new Set(resolved.slice(0, resolved.length - OPS_CONTROL.keepIssues).map((x) => x.id));
    c.issues = list.filter((x) => !drop.has(x.id));
  }
  if (f) {
    f.issueId = issue.id;
    delete f.next;
  }
  schedule(state, { at, kind: 'issue', issueId: issue.id, companyId: c.id });
  if (askPlayer) {
    const mins = Math.max(1, Math.round((at - now) / MIN));
    pushNews(state, { category: 'warning', headline: `Decision needed: ${issue.title}`, body: `Open Operations Control. If you do not decide within ${mins} min, ${q > 0 ? 'your staff choose' : 'the duty officer takes a cautious default'}.`, companyId: c.id, private: true });
  }
  return issue;
}

export function findIssue(c: Company, id: string): OpsIssue | undefined {
  return issuesOf(c).find((x) => x.id === id);
}

const OPTION_VERB: Record<IssueOptionKey, string> = {
  delay: 'Delayed',
  swap: 'Aircraft swapped',
  standby: 'Standby crew called',
  position: 'Crew positioned',
  cancel: 'Cancelled',
  divert: 'Diverted to alternate',
  defer: 'Deferred under the MEL',
  fix: 'Repair started',
  discretion: "Commander's discretion",
};

/** Decide an open issue. Returns false when it is closed or the option does not exist. */
export function resolveIssue(state: WorldState, c: Company, issue: OpsIssue, key: IssueOptionKey, by: 'player' | 'staff' | 'rule'): boolean {
  if (issue.resolved) return false;
  const o = issue.options.find((x) => x.key === key);
  if (!o) return false;
  issue.resolved = { key, by, at: state.now, text: `${OPTION_VERB[key]}: ${o.label}` };
  issueHandlers.apply?.(state, c, issue, o);
  if (!c.isAI && by !== 'player' && issue.waiting === 'player') {
    pushNews(state, { category: 'company', headline: `${by === 'staff' ? 'Operations control' : 'Duty officer'} decided: ${issue.title}`, body: `${OPTION_VERB[key]} (${o.label}). You did not answer within the decision window.`, companyId: c.id, private: true });
  }
  return true;
}

/** Queue event: the decision window or staff response time is over. */
export function runIssueEvent(state: WorldState, ev: QueuedEvent): void {
  const c = ev.companyId ? state.companies[ev.companyId] : undefined;
  if (!c || c.status !== 'active' || !ev.issueId) return;
  const issue = findIssue(c, ev.issueId);
  if (!issue || issue.resolved) return;
  const pax = issueHandlers.pax?.(state, issue) ?? 0;
  const staffed = deskQuality(state, c, issue.desk) > 0;
  if (staffed || c.isAI) resolveIssue(state, c, issue, staffChoice(state, c, issue, pax), 'staff');
  else resolveIssue(state, c, issue, ruleChoice(c, issue), 'rule');
}

/** Open issues waiting for the player. */
export function openIssues(c: Company): OpsIssue[] {
  return issuesOf(c).filter((x) => !x.resolved);
}
