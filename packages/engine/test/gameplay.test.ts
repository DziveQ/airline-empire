import { describe, expect, it } from 'vitest';
import { E, newGame, ok, days, flyAmsBcn } from './helpers';
import { LABOR_DEADLINE_DAYS } from '../src/systems/economy';
import { fareResponse } from '../src/systems/ai';
import { attemptTakeover, findAcquirer } from '../src/systems/corporate';

describe('passenger feedback', () => {
  it('records satisfaction and lost-satisfaction causes for each day with passengers', () => {
    const g = newGame();
    flyAmsBcn(g);
    days(g.w, 20);
    const flown = g.p.history.filter((h) => h.pax > 0);
    expect(flown.length).toBeGreaterThan(0);
    for (const h of flown) {
      expect(h.sat).toBeGreaterThan(0);
      expect(h.sat).toBeLessThanOrEqual(100);
    }
    const view = E.views.commercial(g.w, g.p.id);
    expect(view.feedback30.map((f) => f.id).sort()).toEqual(['cabin', 'cancellation', 'condition', 'delay', 'service']);
    expect(Math.max(...view.satHistory.map((x) => x.satisfaction))).toBeLessThanOrEqual(100);
    expect(view.satHistory.length).toBe(Math.min(90, g.p.history.filter((h) => h.sat !== undefined).length));
  });
});

describe('union pay demands', () => {
  const withDemand = () => {
    const g = newGame();
    g.p.labor = { pct: 0.08, issuedTick: g.w.tick, deadlineTick: g.w.tick + LABOR_DEADLINE_DAYS * 24 };
    return g;
  };

  it('accepting raises crew pay and morale and clears the demand', () => {
    const g = withDemand();
    const before = g.p.workforce.pilots.salaryLevel;
    const morale = g.p.workforce.cabinCrew.morale;
    ok(g.w, g.p, { type: 'labor.respond', accept: true });
    expect(g.p.labor).toBeNull();
    expect(g.p.workforce.pilots.salaryLevel).toBeCloseTo(Math.min(1.6, before * 1.08), 3);
    expect(g.p.workforce.cabinCrew.morale).toBeGreaterThan(morale);
    expect(g.p.strikeUntilTick).toBeLessThanOrEqual(g.w.tick);
  });

  it('refusing either ends the dispute with lower morale or starts a strike', () => {
    const g = withDemand();
    const morale = g.p.workforce.pilots.morale;
    ok(g.w, g.p, { type: 'labor.respond', accept: false });
    expect(g.p.labor).toBeNull();
    const struck = g.p.strikeUntilTick > g.w.tick;
    if (!struck) expect(g.p.workforce.pilots.morale).toBeLessThan(morale);
  });

  it('an unanswered demand becomes a strike at the deadline', () => {
    const g = withDemand();
    const deadline = g.p.labor!.deadlineTick;
    days(g.w, LABOR_DEADLINE_DAYS + 1);
    expect(g.p.labor).toBeNull();
    expect(g.p.strikeUntilTick).toBeGreaterThan(deadline);
    expect(g.w.news.some((n) => n.headline === `Crew strike at ${g.p.name}`)).toBe(true);
  });

  it('cannot be answered when there is no demand', () => {
    const g = newGame();
    const r = E.executeCommand(g.w, g.p.id, { type: 'labor.respond', accept: true });
    expect(r.ok).toBe(false);
  });

  it('shows up as a critical alert and in the employees view', () => {
    const g = withDemand();
    expect(E.views.employees(g.w, g.p.id).labor?.daysLeft).toBe(LABOR_DEADLINE_DAYS);
    expect(E.views.companyAlerts(g.w, g.p).some((a) => a.level === 'critical' && a.text.startsWith('Unions demand'))).toBe(true);
  });
});

describe('competitor route overlap', () => {
  it('lists the airport pairs both airlines serve with both fares', () => {
    const g = newGame({ ai: true });
    flyAmsBcn(g);
    const rows = E.views.competitors(g.w, g.p.id);
    const mine = rows.find((r) => r.isYou)!;
    expect(mine.overlap).toEqual([]);
    const pairs = new Set(Object.values(g.w.routes).filter((r) => r.companyId === g.p.id).map((r) => [r.origin, r.destination].sort().join('-')));
    for (const r of rows.filter((x) => !x.isYou)) {
      for (const o of r.overlap) {
        expect(pairs.has(o.pair.split('-').sort().join('-'))).toBe(true);
        expect(o.theirY).toBeGreaterThan(0);
        expect(o.yourY).toBeGreaterThan(0);
      }
    }
  });
});

describe('save upgrades for v0.3 fields', () => {
  it('older saves without labor state load with no open demand', () => {
    const g = newGame();
    const raw = JSON.parse(JSON.stringify(g.w));
    for (const c of Object.values(raw.companies) as Record<string, unknown>[]) delete c.labor;
    const up = E.upgradeState(raw);
    for (const c of Object.values(up.companies)) expect(c.labor).toBeNull();
  });
});

describe('AI fare wars', () => {
  const setup = (personality: string) => {
    const g = newGame({ ai: true });
    const ais = Object.values(g.w.companies).filter((c) => c.isAI && c.status === 'active');
    const me = ais.find((c) => c.ai!.personality !== 'cargo')!;
    me.ai!.personality = personality;
    const r = Object.values(g.w.routes).find((x) => x.companyId === me.id)!;
    const rival = ais.find((c) => c.id !== me.id)!;
    return { g, me, r, rival };
  };
  const addRivalRoute = (g: ReturnType<typeof newGame>, r: import('../src/types').Route, companyId: string, y: number) => {
    g.w.routes.rival = { ...JSON.parse(JSON.stringify(r)), id: 'rival', companyId, origin: r.destination, destination: r.origin, prices: { ...r.prices, Y: y } };
  };

  it('answers a rival that undercuts it, by at most 15% per review', () => {
    const { g, me, r, rival } = setup('aggressive_lcc');
    addRivalRoute(g, r, rival.id, Math.round(r.prices.Y * 0.6));
    const res = fareResponse(g.w, me, r, 0.7)!;
    expect(res).not.toBeNull();
    expect(res.k).toBeGreaterThanOrEqual(0.85);
    expect(res.k).toBeLessThan(1);
    expect(res.rival.id).toBe(rival.id);
  });

  it('ignores rivals that are not meaningfully cheaper, and full flights', () => {
    const { g, me, r, rival } = setup('regional');
    addRivalRoute(g, r, rival.id, Math.round(r.prices.Y * 0.97));
    expect(fareResponse(g.w, me, r, 0.7)).toBeNull();
    g.w.routes.rival.prices.Y = Math.round(r.prices.Y * 0.5);
    expect(fareResponse(g.w, me, r, 0.9)).toBeNull();
  });

  it('a financially conservative airline only answers when its flights are emptying', () => {
    const { g, me, r, rival } = setup('conservative');
    addRivalRoute(g, r, rival.id, Math.round(r.prices.Y * 0.5));
    expect(fareResponse(g.w, me, r, 0.8)).toBeNull();
    expect(fareResponse(g.w, me, r, 0.6)).not.toBeNull();
  });
});

describe('cargo contract types', () => {
  const contract = (g: ReturnType<typeof newGame>, kind: import('../src/types').CargoKind) => {
    g.p.research.completed.push('log1');
    const { routeId } = flyAmsBcn(g);
    const r = g.w.routes[routeId];
    const ct = { id: 'cc_test', kind, origin: r.origin, destination: r.destination, kgPerWeek: 10000, ratePerKg: 100, weeks: 8, penaltyPerKg: 50, expiresDay: 9999 };
    g.w.cargoContracts.push(ct);
    return ct;
  };

  it('express contracts need the Express Logistics Network research', () => {
    const g = newGame();
    contract(g, 'express');
    expect(E.executeCommand(g.w, g.p.id, { type: 'cargo.accept', contractId: 'cc_test' }).ok).toBe(false);
    g.p.research.completed.push('log4');
    ok(g.w, g.p, { type: 'cargo.accept', contractId: 'cc_test' });
  });

  it('e-commerce contracts need a cargo terminal at the origin base', () => {
    const g = newGame();
    const ct = contract(g, 'ecommerce');
    expect(E.executeCommand(g.w, g.p.id, { type: 'cargo.accept', contractId: 'cc_test' }).ok).toBe(false);
    g.p.bases[ct.origin].facilities.cargo = 1;
    ok(g.w, g.p, { type: 'cargo.accept', contractId: 'cc_test' });
  });

  it('expired offers cannot be accepted and are hidden from the cargo view', () => {
    const g = newGame();
    const ct = contract(g, 'general');
    ct.expiresDay = 0;
    expect(E.executeCommand(g.w, g.p.id, { type: 'cargo.accept', contractId: 'cc_test' }).ok).toBe(false);
    expect(E.views.cargo(g.w, g.p.id).contracts.some((x) => x.id === 'cc_test')).toBe(false);
  });

  it('new offers come in every kind with kind-specific terms', () => {
    const g = newGame();
    days(g.w, 120);
    const kinds = new Set(g.w.cargoContracts.map((c) => c.kind));
    expect(kinds.size).toBeGreaterThanOrEqual(3);
  });
});

describe('takeovers', () => {
  it('a failing AI airline can be bought by a stronger rival, which absorbs it', () => {
    const g = newGame({ ai: true });
    days(g.w, 10);
    const ais = Object.values(g.w.companies).filter((c) => c.isAI && c.status === 'active' && c.ai!.personality !== 'cargo');
    const target = ais[ais.length - 1];
    target.cash = -5_000_000_00;
    ais[0].cash = 2_000_000_000_00;
    const fleet = Object.values(g.w.aircraft).filter((a) => a.companyId === target.id).length;
    const bases = Object.keys(target.bases);
    const buyer = findAcquirer(g.w, target);
    expect(buyer).not.toBeNull();
    const buyerFleet = Object.values(g.w.aircraft).filter((a) => a.companyId === buyer!.id).length;
    const staff = buyer!.workforce.pilots.headcount + target.workforce.pilots.headcount;
    expect(attemptTakeover(g.w, target)).toBe(true);
    expect(target.status).toBe('bankrupt');
    expect(target.acquiredBy).toBe(buyer!.id);
    expect(Object.values(g.w.aircraft).some((a) => a.companyId === target.id)).toBe(false);
    expect(Object.values(g.w.routes).some((r) => r.companyId === target.id)).toBe(false);
    expect(Object.values(g.w.aircraft).filter((a) => a.companyId === buyer!.id).length).toBe(buyerFleet + fleet);
    for (const b of bases) expect(buyer!.bases[b]).toBeDefined();
    expect(buyer!.workforce.pilots.headcount).toBe(staff);
    // Every rotation still points at a route the buyer owns, with no duplicate airport pairs.
    const pairs = Object.values(g.w.routes).filter((r) => r.companyId === buyer!.id).map((r) => `${r.origin}>${r.destination}`);
    expect(new Set(pairs).size).toBe(pairs.length);
    for (const a of Object.values(g.w.aircraft).filter((x) => x.companyId === buyer!.id)) for (const rot of a.rotations) expect(g.w.routes[rot.routeId]?.companyId).toBe(buyer!.id);
    expect(g.w.news.some((n) => n.headline === `${buyer!.name} acquires ${target.name}`)).toBe(true);
    days(g.w, 3);
  });

  it('player airlines are never taken over', () => {
    const g = newGame({ ai: true });
    g.p.cash = -1_000_000_00;
    expect(attemptTakeover(g.w, g.p)).toBe(false);
  });
});
