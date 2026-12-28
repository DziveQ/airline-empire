import { describe, expect, it } from 'vitest';
import { newGame, ok, days, flyAmsBcn, fleetOf, E } from './helpers';
import { productEffects } from '../src/systems/commercial';
import { DEFAULT_PRODUCT } from '../src/data/commercial';

describe('onboard product', () => {
  it('the default product of a positioning has no effect', () => {
    const { p } = newGame();
    expect(p.product).toEqual(DEFAULT_PRODUCT[p.positioning]);
    const e = productEffects(p);
    expect(e.sat).toBe(0);
    expect(e.utility).toBe(0);
    expect(e.ancillaryMult).toBe(1);
    expect(e.cateringMult).toBe(1);
    expect(e.perAircraftDay).toBe(0);
  });

  it('upgrading the product raises satisfaction and running costs and charges a refit', () => {
    const g = newGame();
    const cash = g.p.cash;
    ok(g.w, g.p, { type: 'product.set', product: { ife: 3, wifi: 2, catering: 3 } });
    const e = productEffects(g.p);
    expect(e.sat).toBeGreaterThan(5);
    expect(e.perAircraftDay).toBeGreaterThan(0);
    expect(e.cateringMult).toBeGreaterThan(1);
    expect(g.p.cash).toBeLessThan(cash);
    const bad = E.executeCommand(g.w, g.p.id, { type: 'product.set', product: { ife: 9 } });
    expect(bad.ok).toBe(false);
  });

  it('rebranding resets the product to the new default', () => {
    const g = newGame();
    ok(g.w, g.p, { type: 'product.set', product: { baggage: 0 } });
    ok(g.w, g.p, { type: 'company.positioning', positioning: 'premium' });
    expect(g.p.product).toEqual(DEFAULT_PRODUCT.premium);
  });
});

describe('marketing campaigns', () => {
  it('a campaign charges setup and daily cost, raises awareness and ends on time', () => {
    const g = newGame();
    const before = g.p.awareness;
    ok(g.w, g.p, { type: 'marketing.launch', campaignId: 'digital' });
    expect(g.p.campaigns).toHaveLength(1);
    expect(g.p.campaignsLaunched).toBe(1);
    days(g.w, 10);
    expect(g.p.awareness).toBeGreaterThan(before);
    expect((g.p.history.at(-1)?.byCategory.marketing ?? 0)).toBeLessThan(-g.p.marketingPerDay);
    days(g.w, 25);
    expect(g.p.campaigns).toHaveLength(0);
  });

  it('targeted campaigns validate their target', () => {
    const g = newGame();
    const { routeId } = flyAmsBcn(g);
    expect(E.executeCommand(g.w, g.p.id, { type: 'marketing.launch', campaignId: 'route_launch', target: 'nope' }).ok).toBe(false);
    ok(g.w, g.p, { type: 'marketing.launch', campaignId: 'route_launch', target: routeId });
    expect(E.executeCommand(g.w, g.p.id, { type: 'marketing.launch', campaignId: 'route_launch', target: routeId }).ok).toBe(false);
    // Destination campaigns need a served airport and a higher level.
    g.p.level = 5;
    expect(E.executeCommand(g.w, g.p.id, { type: 'marketing.launch', campaignId: 'destination', target: 'SYD' }).ok).toBe(false);
    ok(g.w, g.p, { type: 'marketing.launch', campaignId: 'destination', target: 'BCN' });
  });
});

describe('missions', () => {
  it('offers appear after a few days, can be accepted and pay out on completion', () => {
    const g = newGame();
    flyAmsBcn(g);
    days(g.w, 6);
    const board = g.p.missions;
    expect(board.offers.length).toBeGreaterThan(0);
    const m = board.offers[0];
    ok(g.w, g.p, { type: 'mission.accept', missionId: m.id });
    expect(board.active).toHaveLength(1);
    // Force completion: set the target to what has already been achieved.
    board.active[0].target = 0;
    days(g.w, 1);
    expect(board.completed).toBe(1);
    expect(board.active).toHaveLength(0);
    // Paid at the start of the day, so it sits in today's open ledger.
    expect(g.p.ledger.otherIncome ?? 0).toBeGreaterThanOrEqual(m.rewardCash);
  });

  it('missions fail after their deadline', () => {
    const g = newGame();
    flyAmsBcn(g);
    days(g.w, 6);
    const m = g.p.missions.offers[0];
    ok(g.w, g.p, { type: 'mission.accept', missionId: m.id });
    g.p.missions.active[0].target = 1e15;
    days(g.w, m.durationDays + 1);
    expect(g.p.missions.failed).toBe(1);
  });
});

describe('alliances', () => {
  it('requires eligibility, charges a fee and gives partner benefits', () => {
    const g = newGame({ ai: true });
    const al = g.w.alliances[0];
    expect(E.executeCommand(g.w, g.p.id, { type: 'alliance.join', allianceId: al.id }).ok).toBe(false);
    g.p.level = 5;
    g.p.reputation.overall = 60;
    while (fleetOf(g.w, g.p).length < 3) ok(g.w, g.p, { type: 'fleet.lease', modelId: 'a320neo', leaseType: 'operating', termMonths: 72, preset: 'economy', base: 'AMS' });
    ok(g.w, g.p, { type: 'alliance.join', allianceId: al.id });
    expect(g.p.allianceId).toBe(al.id);
    expect(al.members).toContain(g.p.id);
    ok(g.w, g.p, { type: 'alliance.leave' });
    expect(g.p.allianceId).toBeNull();
    expect(E.executeCommand(g.w, g.p.id, { type: 'alliance.join', allianceId: al.id }).ok).toBe(false);
  });

  it('AI airlines join alliances over time', () => {
    const g = newGame({ ai: true });
    days(g.w, 200);
    expect(g.w.alliances.reduce((s, a) => s + a.members.length, 0)).toBeGreaterThan(0);
  }, 90_000);
});

describe('save upgrades', () => {
  it('fills in fields that older saves do not have', () => {
    const { w, p } = newGame();
    const old = JSON.parse(JSON.stringify(w));
    delete old.alliances;
    delete old.airports.BOB;
    const c = old.companies[p.id];
    delete c.product;
    delete c.missions;
    delete c.campaigns;
    old.version = 1;
    const up = E.upgradeState(old);
    expect(up.version).toBe(E.STATE_VERSION);
    expect(up.alliances).toHaveLength(3);
    expect(up.airports.BOB).toBeDefined();
    expect(up.companies[p.id].product).toEqual(DEFAULT_PRODUCT[p.positioning]);
    days(up, 2);
  });
});
