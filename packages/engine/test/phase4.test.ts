import { describe, expect, it } from 'vitest';
import { E, days, fleetOf, flyAmsBcn, newGame, ok } from './helpers';
import type { Aircraft, Company, CrewTeam, FlightInstance, WorldState } from '../src/types';
import { basicFdpMin, checkTeam, fdpLimitMin, pilotsNeeded, restMin, teamsOf } from '../src/systems/crew';
import { airworthinessProblem, checkDueShare, deferDefect, planMaintenance, repairPlan } from '../src/systems/maintenance';
import { lostConnectionShare } from '../src/systems/ops';
import { curfewConflict } from '../src/systems/flights';
import { CREW_PLANNING, FTL } from '../src/data/crew';
import { CHECK_INTERVALS } from '../src/data/maintenance';

const H = E.HOUR_MS;
const MIN = 60_000;

function clone(w: WorldState): WorldState {
  return JSON.parse(JSON.stringify(w));
}

function team(over: Partial<CrewTeam> = {}): CrewTeam {
  return { id: 't', base: 'AMS', rating: 'A320', loc: 'AMS', status: 'line', freeAt: 0, dutyStart: 0, dutyEnd: 0, dutyFrom: 'AMS', sectors: 0, pilots: 2, recent: [], ...over };
}

/** Advance minute by minute until a condition holds (or the limit runs out). */
function until(w: WorldState, cond: () => boolean, maxH = 48): void {
  const end = w.now + maxH * H;
  while (!cond() && w.now < end) E.advanceTo(w, w.now + MIN);
}

function flightsOf(w: WorldState, ac: Aircraft): FlightInstance[] {
  return w.flightsToday.filter((f) => f.aircraftId === ac.id).sort((a, b) => a.std - b.std);
}

/** A game whose first AMS-BCN departure is tomorrow, with the day's flights built. */
function flyingGame(): { g: ReturnType<typeof newGame>; ac: Aircraft } {
  const g = newGame();
  const { ac } = flyAmsBcn(g);
  days(g.w, 1);
  return { g, ac };
}

describe('crew duty limits (EASA ORO.FTL)', () => {
  it('basic flight duty period depends on local report time and sectors', () => {
    expect(basicFdpMin(6 * 60, 1)).toBe(780); // 06:00-13:29 report: 13 h
    expect(basicFdpMin(6 * 60, 2)).toBe(780);
    expect(basicFdpMin(6 * 60, 4)).toBe(720); // minus 30 min from the 3rd sector on
    expect(basicFdpMin(17 * 60, 1)).toBe(660); // 17:00 report: 11 h
    expect(basicFdpMin(2 * 60, 1)).toBe(660); // night report
    expect(basicFdpMin(17 * 60, 10)).toBe(FTL.minFdpMin); // never under 9 h
  });

  it('uses the airport local time: 06:00 at AMS in January is 05:00 UTC', () => {
    const report = Date.UTC(2026, 0, 12, 5, 0);
    expect(fdpLimitMin('a320neo', 'AMS', report, 1, 2)).toBe(780);
    // 05:00 local (04:00 UTC) falls in the night band.
    expect(fdpLimitMin('a320neo', 'AMS', report - H, 1, 2)).toBe(720);
  });

  it('long sectors need augmented crews with longer limits for widebodies', () => {
    const night = Date.UTC(2026, 0, 12, 20, 0); // 21:00 local at AMS
    expect(pilotsNeeded('a320neo', 'AMS', night, 120)).toBe(2);
    const wide = Object.keys(E.MODELS).find((k) => E.MODELS[k].category === 'widebody' && !E.MODELS[k].freighter)!;
    expect(pilotsNeeded(wide, 'AMS', night, 12 * 60)).toBe(3);
    expect(fdpLimitMin(wide, 'AMS', night, 1, 3)).toBe(FTL.augmented.class1[3]);
    expect(fdpLimitMin('a320neo', 'AMS', night, 1, 3)).toBe(FTL.augmented.class3[3]);
    // Beyond the ultra-long-haul limit nobody may fly it.
    expect(pilotsNeeded(wide, 'AMS', night, 22 * 60)).toBe(0);
  });

  it('rest is at least as long as the duty: 12 h at home, 10 h away', () => {
    expect(restMin(team(), 8 * 60)).toBe(720);
    expect(restMin(team({ loc: 'BCN' }), 8 * 60)).toBe(600);
    expect(restMin(team({ loc: 'BCN' }), 13 * 60)).toBe(780);
  });

  it('a pair with 60 duty hours in the last 7 days may not start another duty', () => {
    const { g, ac } = flyingGame();
    const f = flightsOf(g.w, ac)[0];
    const now = g.w.now;
    const fresh = team();
    expect(checkTeam(fresh, f, ac.modelId, f.std, 2, now).legal).toBe(true);
    const tired = team({ recent: [[now - 2 * 24 * H, FTL.maxDuty7dMin - 60]] });
    const chk = checkTeam(tired, f, ac.modelId, f.std, 2, now);
    expect(chk.legal).toBe(false);
    expect(chk.reason).toMatch(/60 duty hours/);
  });

  it('the same pair flies the out-and-back with its aircraft and rests afterwards', () => {
    const { g, ac } = flyingGame();
    const [out, back] = flightsOf(g.w, ac);
    until(g.w, () => back.phase === 'completed' || back.phase === 'cancelled', 30);
    expect(out.phase).toBe('completed');
    expect(back.phase).toBe('completed');
    expect(out.crew?.length).toBe(1);
    expect(back.crew).toEqual(out.crew);
    const t = teamsOf(g.p).find((x) => x.id === out.crew![0])!;
    expect(t.loc).toBe('AMS');
    expect(t.sectors).toBe(2);
    expect(t.flightId).toBeUndefined();
  });

  it('enforces type ratings: no rated crew means a crew decision, never a silent departure', () => {
    const { g, ac } = flyingGame();
    for (const t of teamsOf(g.p)) t.rating = '737';
    const f = flightsOf(g.w, ac)[0];
    until(g.w, () => !!f.issueId || f.phase === 'cancelled' || f.phase === 'airborne');
    expect(f.phase).not.toBe('airborne');
    const issue = g.p.issues!.find((i) => i.flightId === f.id)!;
    expect(issue.kind).toBe('crew');
    expect(issue.detail).toMatch(/A320-rated/);
    expect(issue.options.some((o) => o.key === 'cancel')).toBe(true);
  });

  it('a sick pilot at report brings a standby call option', () => {
    const { g, ac } = flyingGame();
    ok(g.w, g.p, { type: 'ops.policy', policy: { callMe: 'always' } });
    const sick = CREW_PLANNING.sickPerDuty;
    CREW_PLANNING.sickPerDuty = 1;
    try {
      // Put two pairs on standby at AMS.
      teamsOf(g.p).filter((t) => t.base === 'AMS').slice(-2).forEach((t) => (t.status = 'standby'));
      const f = flightsOf(g.w, ac)[0];
      until(g.w, () => !!f.issueId || f.phase === 'cancelled');
      const issue = g.p.issues!.find((i) => i.flightId === f.id)!;
      expect(issue.title).toMatch(/reported sick/);
      expect(issue.options.map((o) => o.key)).toContain('standby');
    } finally {
      CREW_PLANNING.sickPerDuty = sick;
    }
  });

  it('a delay that takes the crew over its duty limit raises a decision with commander\'s discretion', () => {
    const { g, ac } = flyingGame();
    const back = flightsOf(g.w, ac)[1];
    // Wait until crew control has put the pair on the return sector, before boarding.
    until(g.w, () => !!back.crew?.length && back.phase === 'released', 30);
    expect(back.crew?.length).toBe(1);
    // Pretend the pair reported 9.5 h before the return sector: it would end its duty about an hour over the limit.
    const t = teamsOf(g.p).find((x) => x.id === back.crew![0])!;
    t.dutyStart = back.std - 9.5 * H;
    until(g.w, () => !!back.issueId || back.phase === 'airborne' || back.phase === 'cancelled', 3);
    const issue = g.p.issues!.find((i) => i.flightId === back.id && i.kind === 'crew');
    expect(issue).toBeDefined();
    expect(issue!.options.map((o) => o.key)).toContain('discretion');
  });
});

describe('maintenance', () => {
  function idleAc(g: ReturnType<typeof newGame>): Aircraft {
    return fleetOf(g.w, g.p).find((a) => a.status === 'active' && a.rotations.length === 0)!;
  }

  it('controllers plan an A-check into ground time before it is due; without them it waits until due', () => {
    const g = newGame();
    const ac = idleAc(g);
    const iv = CHECK_INTERVALS.A[E.MODELS[ac.modelId].category];
    ac.hoursSinceA = iv.fh * 0.9;
    expect(checkDueShare(g.w, ac, 'A')).toBeCloseTo(0.9, 2);
    expect(planMaintenance(g.w, g.p, ac, g.w.now + 20 * H, 0)).toBeNull();
    expect(planMaintenance(g.w, g.p, ac, g.w.now + 2 * H, 1)).toBeNull(); // gap too short
    expect(planMaintenance(g.w, g.p, ac, g.w.now + 20 * H, 1)).toBe('A-check');
    expect(ac.work?.kind).toBe('check');
    // At the end the counters reset.
    E.advanceTo(g.w, ac.work!.doneAt + MIN);
    expect(ac.work).toBeUndefined();
    expect(ac.hoursSinceA).toBe(0);
    expect(ac.cyclesSinceA).toBe(0);
  });

  it('a check overdue by 10% grounds the aircraft', () => {
    const g = newGame();
    const ac = idleAc(g);
    const iv = CHECK_INTERVALS.A[E.MODELS[ac.modelId].category];
    ac.hoursSinceA = iv.fh * 1.05;
    expect(airworthinessProblem(g.w, ac)).toBeNull();
    ac.hoursSinceA = iv.fh * 1.12;
    expect(airworthinessProblem(g.w, ac)).toMatch(/A-check/);
  });

  it('MEL deferrals restrict the aircraft and expire', () => {
    const g = newGame();
    const ac = idleAc(g);
    const before = E.aircraftPerformance(ac).maxFL;
    ac.defects = [{ id: 'd1', code: 'pack', foundAt: g.w.now, airport: 'AMS' }];
    expect(airworthinessProblem(g.w, ac)).toMatch(/pack/i); // open, not yet deferred
    deferDefect(g.w, ac, ac.defects[0]);
    expect(ac.defects[0].dueAt).toBe(g.w.now + 10 * 24 * H); // category C: 10 days
    expect(airworthinessProblem(g.w, ac)).toBeNull();
    const p = E.aircraftPerformance(ac);
    expect(p.maxFL).toBe(Math.min(before, 315));
    expect(p.restrictions.length).toBeGreaterThan(0);
    ac.defects.push({ id: 'd2', code: 'wxr', foundAt: g.w.now, airport: 'AMS' });
    deferDefect(g.w, ac, ac.defects[1]);
    expect(E.aircraftPerformance(ac).noThunderstorm).toBe(true);
    // Past the MEL interval the aircraft may not fly.
    ac.defects[0].dueAt = g.w.now - 1;
    expect(airworthinessProblem(g.w, ac)).not.toBeNull();
  });

  it('an AOG repair away from base waits for shipped parts and contract engineers', () => {
    const g = newGame();
    const ac = idleAc(g);
    const d = { id: 'd1', code: 'hyd', foundAt: g.w.now, airport: 'BCN' };
    ac.loc = 'BCN';
    const away = repairPlan(g.w, g.p, ac, d);
    expect(away.partsShipped).toBe(true);
    expect(away.contractor).toBe(true);
    expect(away.doneAt).toBeGreaterThanOrEqual(g.w.now + (8 + 4) * H);
    ac.loc = 'AMS';
    g.p.bases.AMS.facilities.maintenance = 1;
    const home = repairPlan(g.w, g.p, ac, d);
    expect(home.doneAt).toBeLessThan(away.doneAt);
    expect(home.cost).toBeLessThan(away.cost);
  });

  it('a manual A-check starts at a third-party MRO when there is no own hangar slot', () => {
    const g = newGame();
    const ac = idleAc(g);
    ac.loc = 'BCN';
    const r = E.executeCommand(g.w, g.p.id, { type: 'maintenance.check', aircraftId: ac.id, check: 'A' });
    expect(r.ok).toBe(true);
    expect(ac.work?.third).toBe(true);
    expect(ac.work?.airport).toBe('BCN');
  });
});

describe('disruption and operations control', () => {
  function crewIssueGame(callMe: 'never' | 'major' | 'always') {
    const { g, ac } = flyingGame();
    ok(g.w, g.p, { type: 'ops.policy', policy: { callMe } });
    for (const t of teamsOf(g.p)) t.rating = '737';
    const f = flightsOf(g.w, ac)[0];
    until(g.w, () => !!f.issueId || f.phase === 'cancelled');
    const issue = g.p.issues!.find((i) => i.flightId === f.id)!;
    return { g, f, issue };
  }

  it('asks the player within the decision window, then staff decide', () => {
    const { g, issue } = crewIssueGame('always');
    expect(issue.waiting).toBe('player');
    expect(issue.decideBy - issue.createdAt).toBe(10 * MIN);
    E.advanceTo(g.w, issue.decideBy + MIN);
    expect(issue.resolved?.by).toBe('staff');
  });

  it('the player can decide, and the flight continues from the decision', () => {
    const { g, f, issue } = crewIssueGame('always');
    ok(g.w, g.p, { type: 'ops.decide', issueId: issue.id, option: 'cancel' });
    expect(issue.resolved?.by).toBe('player');
    expect(f.phase).toBe('cancelled');
    expect(f.cancelReason).toBeDefined();
    expect(E.executeCommand(g.w, g.p.id, { type: 'ops.decide', issueId: issue.id, option: 'cancel' }).ok).toBe(false);
  });

  it('with nobody on the desk the duty officer applies a cautious rule; flights never stall', () => {
    const { g, ac } = flyingGame();
    ok(g.w, g.p, { type: 'staff.fire', category: 'crewPlanners', count: g.p.workforce.crewPlanners.headcount });
    for (const t of teamsOf(g.p)) t.rating = '737';
    const f = flightsOf(g.w, ac)[0];
    until(g.w, () => !!f.issueId || f.phase === 'cancelled');
    const issue = g.p.issues!.find((i) => i.flightId === f.id)!;
    expect(issue.waiting).toBe('player');
    E.advanceTo(g.w, issue.decideBy + MIN);
    expect(issue.resolved?.by).toBe('rule');
    expect(f.issueId).toBeUndefined();
  });

  it('AI airlines decide through staff straight away', () => {
    const g = newGame({ ai: true });
    days(g.w, 3);
    const ai = Object.values(g.w.companies).filter((c) => c.isAI);
    const all = ai.flatMap((c) => c.issues ?? []);
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((i) => i.waiting === 'staff')).toBe(true);
    expect(all.filter((i) => i.resolved).every((i) => i.resolved!.by === 'staff')).toBe(true);
  });

  it('night curfews: schedules may not plan movements inside one, and live flights are checked', () => {
    const g = newGame();
    const routeId = ok(g.w, g.p, { type: 'route.open', origin: 'AMS', destination: 'FRA' }).routeId as string;
    const ac = fleetOf(g.w, g.p)[0];
    // 22:30 UTC from AMS lands at FRA after 23:00 local.
    const r = E.executeCommand(g.w, g.p.id, { type: 'schedule.add', aircraftId: ac.id, routeId, startMinutes: [22 * 60 + 30] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/curfew/);
    ok(g.w, g.p, { type: 'schedule.add', aircraftId: ac.id, routeId, startMinutes: [8 * 60] });
    const f = { from: 'AMS', to: 'FRA', blockMin: 70 } as FlightInstance;
    expect(curfewConflict(g.w, f, Date.UTC(2026, 0, 12, 22, 30))?.airport).toBe('FRA');
    expect(curfewConflict(g.w, f, Date.UTC(2026, 0, 12, 9, 0))).toBeNull();
  });

  it('late arrivals cost onward connections', () => {
    expect(lostConnectionShare(0)).toBe(0);
    expect(lostConnectionShare(20)).toBe(0);
    expect(lostConnectionShare(90)).toBeGreaterThan(0);
    expect(lostConnectionShare(200)).toBe(1);
  });

  it('closing the game for 8 hours equals leaving it open, with decisions pending', () => {
    const { g, ac } = flyingGame();
    ok(g.w, g.p, { type: 'ops.policy', policy: { callMe: 'always' } });
    for (const t of teamsOf(g.p)) t.rating = '737';
    void ac;
    const open = clone(g.w);
    const closed = clone(g.w);
    const start = g.w.now;
    for (let t = start; t <= start + 8 * H; t += MIN) E.advanceTo(open, t);
    E.advanceTo(closed, start + 8 * H);
    expect(JSON.stringify(open)).toBe(JSON.stringify(closed));
    const p = Object.values(open.companies).find((c) => !c.isAI) as Company;
    expect((p.issues ?? []).some((i) => i.resolved)).toBe(true);
  });
});

describe('save migration v5 -> v6', () => {
  it('forms crews, fills check clocks and the ops policy on an old save', () => {
    const g = newGame({ ai: true });
    flyAmsBcn(g);
    days(g.w, 2);
    const old = clone(g.w);
    old.version = 5;
    for (const c of Object.values(old.companies)) {
      delete c.crew;
      delete c.opsPolicy;
      delete c.issues;
      for (const k of ['dispatchers', 'crewPlanners', 'mxControllers'] as const) delete (c.workforce as Partial<typeof c.workforce>)[k];
    }
    for (const a of Object.values(old.aircraft)) {
      delete a.cyclesSinceA;
      delete a.cyclesSinceC;
      delete a.lastAAt;
      delete a.lastCAt;
      delete a.lastDailyAt;
      delete a.defects;
    }
    const up = E.upgradeState(old, old.now);
    expect(up.version).toBe(E.STATE_VERSION);
    const p = Object.values(up.companies).find((c) => !c.isAI)!;
    expect(p.crew!.length).toBeGreaterThan(0);
    expect(p.opsPolicy).toBeDefined();
    expect(p.workforce.dispatchers.headcount).toBe(0);
    for (const a of Object.values(up.aircraft)) {
      expect(a.cyclesSinceA).toBeGreaterThanOrEqual(0);
      expect(a.lastAAt).toBeLessThanOrEqual(up.now);
      expect(a.defects).toEqual([]);
    }
    days(up, 1);
    expect(p.stats.totalFlights).toBeGreaterThan(0);
  });
});
