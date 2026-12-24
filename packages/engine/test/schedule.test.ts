import { describe, expect, it } from 'vitest';
import { rotationTiming, weeklyBusyMinutes, weeklyCapMinutes } from '../src/systems/schedule';
import { E, days, fleetOf, hasOverlap, newGame, ok } from './helpers';

describe('scheduling', () => {
  it('auto-placed rotations never overlap and respect the weekly cap', () => {
    const { w, p } = newGame();
    const r1 = ok(w, p, { type: 'route.open', origin: 'AMS', destination: 'BCN' }).routeId as string;
    const r2 = ok(w, p, { type: 'route.open', origin: 'AMS', destination: 'LHR' }).routeId as string;
    const ac = fleetOf(w, p)[0];
    ok(w, p, { type: 'schedule.add', aircraftId: ac.id, routeId: r1, count: 10 });
    ok(w, p, { type: 'schedule.add', aircraftId: ac.id, routeId: r2, count: 10 });
    expect(ac.rotations.length).toBe(20);
    expect(hasOverlap(w, ac)).toBe(false);
    expect(weeklyBusyMinutes(w, p, ac)).toBeLessThanOrEqual(weeklyCapMinutes(w, p));
  });

  it('rejects a manual departure that overlaps an existing rotation', () => {
    const { w, p } = newGame();
    const r1 = ok(w, p, { type: 'route.open', origin: 'AMS', destination: 'BCN' }).routeId as string;
    const ac = fleetOf(w, p)[0];
    ok(w, p, { type: 'schedule.add', aircraftId: ac.id, routeId: r1, startMinutes: [8 * 60] });
    const clash = E.executeCommand(w, p.id, { type: 'schedule.add', aircraftId: ac.id, routeId: r1, startMinutes: [9 * 60] });
    expect(clash.ok).toBe(false);
    expect(ac.rotations.length).toBe(1);
    // A departure after the first rotation has returned is fine.
    const t = rotationTiming(w, p, ac, w.routes[r1], 8 * 60);
    ok(w, p, { type: 'schedule.add', aircraftId: ac.id, routeId: r1, startMinutes: [t.end] });
    expect(ac.rotations.length).toBe(2);
    expect(hasOverlap(w, ac)).toBe(false);
  });

  it('overlap detection wraps around the end of the week', () => {
    const { w, p } = newGame();
    const r1 = ok(w, p, { type: 'route.open', origin: 'AMS', destination: 'BCN' }).routeId as string;
    const ac = fleetOf(w, p)[0];
    const lastMinute = 7 * 24 * 60 - 30;
    ok(w, p, { type: 'schedule.add', aircraftId: ac.id, routeId: r1, startMinutes: [lastMinute] });
    // Sunday-night rotation is still flying early on Monday.
    expect(E.executeCommand(w, p.id, { type: 'schedule.add', aircraftId: ac.id, routeId: r1, startMinutes: [60] }).ok).toBe(false);
  });

  it('long-haul routes need research and aircraft range is enforced', () => {
    const { w, p } = newGame();
    expect(E.executeCommand(w, p.id, { type: 'route.open', origin: 'AMS', destination: 'SIN' }).ok).toBe(false);
    // AMS-ATH (~2,170 km) is beyond an ATR 72 (1,500 km).
    const r = ok(w, p, { type: 'route.open', origin: 'AMS', destination: 'ATH' }).routeId as string;
    const id = ok(w, p, { type: 'fleet.lease', modelId: 'atr72', leaseType: 'operating', termMonths: 48, base: 'AMS' }).aircraftId as string;
    expect(E.executeCommand(w, p.id, { type: 'schedule.add', aircraftId: id, routeId: r, count: 1 }).ok).toBe(false);
    expect(w.aircraft[id].rotations.length).toBe(0);
  });

  it('rejects aircraft based away from the route origin', () => {
    const { w, p } = newGame();
    const r = ok(w, p, { type: 'route.open', origin: 'AMS', destination: 'BCN' }).routeId as string;
    const ac = fleetOf(w, p)[0];
    ac.base = 'BCN';
    expect(E.executeCommand(w, p.id, { type: 'schedule.add', aircraftId: ac.id, routeId: r, count: 1 }).ok).toBe(false);
  });

  it('scheduled rotations generate flights once per week each', () => {
    const { w, p } = newGame();
    const r = ok(w, p, { type: 'route.open', origin: 'AMS', destination: 'BCN' }).routeId as string;
    const ac = fleetOf(w, p)[0];
    ok(w, p, { type: 'schedule.add', aircraftId: ac.id, routeId: r, count: 7 });
    ok(w, p, { type: 'staff.autoHire' });
    days(w, 1);
    const f0 = p.stats.totalFlights + p.stats.cancelled;
    days(w, 14);
    // 7 round trips/week = 14 legs/week, over two weeks.
    const legs = p.stats.totalFlights + p.stats.cancelled - f0;
    expect(legs).toBeGreaterThanOrEqual(26);
    expect(legs).toBeLessThanOrEqual(30);
  });

  it('closing a route removes its rotations from every aircraft', () => {
    const { w, p } = newGame();
    const r = ok(w, p, { type: 'route.open', origin: 'AMS', destination: 'BCN' }).routeId as string;
    const ac = fleetOf(w, p)[0];
    ok(w, p, { type: 'schedule.add', aircraftId: ac.id, routeId: r, count: 5 });
    ok(w, p, { type: 'route.close', routeId: r });
    expect(w.routes[r]).toBeUndefined();
    expect(ac.rotations.length).toBe(0);
  });
});
