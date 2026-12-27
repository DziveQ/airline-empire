import { describe, expect, it } from 'vitest';
import { E, flyAmsBcn, newGame, ok } from './helpers';
import type { WorldState } from '../src/types';

const H = E.HOUR_MS;

function clone(w: WorldState): WorldState {
  return JSON.parse(JSON.stringify(w));
}

describe('real-time clock', () => {
  it('a world created mid-week starts at the real UTC date, hour and weekday', () => {
    const now = Date.UTC(2026, 2, 11, 14, 30); // Wednesday 11 March 2026 14:30 UTC
    const w = E.createWorld({ id: 't', name: 't', seed: 1, nowMs: now });
    const d = E.toDate(w.tick, w.epochDay);
    expect([d.year, d.month, d.day, d.hour, d.weekday]).toEqual([2026, 2, 11, 14, 2]);
    expect(w.now).toBe(now);
    // The next hourly step is due at 15:00.
    E.advanceTo(w, Date.UTC(2026, 2, 11, 14, 59, 59));
    expect(E.toDate(w.tick, w.epochDay).hour).toBe(14);
    E.advanceTo(w, Date.UTC(2026, 2, 11, 15, 0, 0));
    expect(E.toDate(w.tick, w.epochDay).hour).toBe(15);
  });

  it('uses the real calendar: leap days and month starts', () => {
    const w = E.createWorld({ id: 't', name: 't', seed: 1, nowMs: Date.UTC(2028, 1, 28, 12) });
    E.advance(w, 24);
    const d = E.toDate(w.tick, w.epochDay);
    expect([d.month, d.day]).toEqual([1, 29]);
    expect(E.isMonthStartDay(E.dayOf(w.tick) + 1, w.epochDay)).toBe(true);
  });

  it('closing the game for 8 hours gives the same result as leaving it open', () => {
    const g = newGame({ ai: true });
    flyAmsBcn(g);
    const open = clone(g.w);
    const closed = clone(g.w);
    const start = g.w.now;
    // Open: advanced every simulated minute, like a live server would.
    for (let t = start; t <= start + 8 * H; t += 60_000) E.advanceTo(open, t);
    // Closed: caught up in one call on return.
    E.advanceTo(closed, start + 8 * H);
    expect(open.tick).toBe(closed.tick);
    expect(JSON.stringify(open)).toBe(JSON.stringify(closed));
    expect(Object.values(open.companies).some((c) => c.stats.totalFlights > 0)).toBe(true);
  });

  it('events with the same timestamp run in insertion order', () => {
    const { w } = newGame();
    const at = w.now + 10;
    E.schedule(w, { at, kind: 'hour' });
    E.schedule(w, { at, kind: 'hour' });
    const same = w.queue.filter((e) => e.at === at);
    expect(same.length).toBe(2);
    expect(same[0].seq).toBeLessThan(same[1].seq);
  });
});

describe('save migration v2 -> v3', () => {
  it('maps an old world onto real time without moving weekdays or losing progress', () => {
    const g = newGame();
    ok(g.w, g.p, { type: 'base.upgrade', airport: 'AMS', facility: 'lounge' });
    E.advance(g.w, 1);
    // Rebuild the old shape: fictional calendar, day-based completion fields.
    const old = clone(g.w) as WorldState & { startYear?: number };
    const tick = old.tick;
    old.version = 2;
    old.startYear = 2026;
    delete (old as Partial<WorldState>).epochDay;
    delete (old as Partial<WorldState>).now;
    delete (old as Partial<WorldState>).queue;
    const b = Object.values(old.companies).find((c) => c.id === g.p.id)!.bases.AMS;
    const doneTick = b.construction[0].doneTick;
    (b.construction[0] as unknown as { doneDay: number }).doneDay = Math.ceil(doneTick / 24);
    delete (b.construction[0] as Partial<{ doneTick: number }>).doneTick;

    const realNow = Date.UTC(2026, 11, 27, 9, 15); // Sunday
    const up = E.upgradeState(old, realNow);
    expect(up.version).toBe(E.STATE_VERSION);
    expect('startYear' in up).toBe(false);
    expect(up.tick).toBe(tick);
    // Epoch is a Monday and the world is at most a week behind real time.
    expect(new Date(up.epochDay * E.DAY_MS).getUTCDay()).toBe(1);
    expect(up.now).toBeLessThanOrEqual(realNow);
    expect(realNow - up.now).toBeLessThan(7 * 24 * H);
    expect(E.toDate(up.tick, up.epochDay).weekday).toBe(E.dayOf(tick) % 7);
    const nb = up.companies[g.p.id].bases.AMS.construction[0];
    expect(nb.doneTick).toBe(Math.ceil(doneTick / 24) * 24);
    // Catch-up to the real time works.
    E.advanceTo(up, realNow);
    expect(up.tick).toBe(E.msToTick(realNow, up.epochDay));
  });
});

describe('new-player pacing', () => {
  it('the first research and upgrade finish within hours, not weeks', () => {
    const g = newGame();
    ok(g.w, g.p, { type: 'research.start', techId: 'aero1' });
    ok(g.w, g.p, { type: 'upgrade.buy', upgradeId: 'auto_sched' });
    E.advance(g.w, 3);
    expect(g.p.research.completed).toContain('aero1');
    expect(g.p.upgrades.auto_sched.level).toBe(1);
  });
});

describe('while you were away', () => {
  it('reports flights, money and events after an absence', () => {
    const g = newGame();
    flyAmsBcn(g);
    expect(E.markSeen(g.w, g.p.id, g.w.now)).toBeNull();
    E.advanceTo(g.w, g.w.now + 40 * H);
    const r = E.markSeen(g.w, g.p.id, g.w.now);
    expect(r).not.toBeNull();
    expect(r!.awayMs).toBe(40 * H);
    expect(r!.flights).toBeGreaterThan(0);
    expect(r!.revenue).toBeGreaterThan(0);
    // Seen again right away: no second report.
    expect(E.markSeen(g.w, g.p.id, g.w.now + 1000)).toBeNull();
  });
});
