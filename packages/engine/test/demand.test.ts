import { describe, expect, it } from 'vitest';
import { dayDemand, pairBase, referenceFares } from '../src/systems/demand';
import { flightCosts, fuelPriceFor } from '../src/systems/flights';
import { E, days, fleetOf, flyAmsBcn, newGame, ok } from './helpers';

describe('passenger demand', () => {
  it('reference fares rise with distance and premium cabins cost more', () => {
    const short = referenceFares(500);
    const long = referenceFares(8000);
    expect(long.Y).toBeGreaterThan(short.Y);
    for (const f of [short, long]) {
      expect(f.J).toBeGreaterThan(f.Y);
      expect(f.F).toBeGreaterThan(f.J);
    }
  });

  it('big city pairs generate more demand than small ones', () => {
    const big = pairBase('LHR', 'JFK');
    const small = pairBase('LHR', 'VFA');
    const total = (pb: ReturnType<typeof pairBase>) => Object.values(pb.segs).reduce((s, v) => s + v, 0);
    expect(total(big)).toBeGreaterThan(total(small));
  });

  it('daily demand is positive in every segment for a major route', () => {
    const { w } = newGame();
    const d = dayDemand(w, pairBase('AMS', 'BCN'), 'average');
    for (const v of Object.values(d)) expect(v).toBeGreaterThan(0);
  });

  it('raising fares lowers the expected number of passengers', () => {
    const { w, p } = newGame();
    const base = E.estimateRoute(w, p, 'AMS', 'BCN', 'a320neo', 7);
    const pricey = E.estimateRoute(w, p, 'AMS', 'BCN', 'a320neo', 7, { prices: { ...base.prices, Y: base.prices.Y * 2.5, J: base.prices.J * 2.5 } });
    expect(pricey.expectedDailyPax).toBeLessThan(base.expectedDailyPax);
  });

  it('more frequency attracts more passengers (up to capacity)', () => {
    const { w, p } = newGame();
    const low = E.estimateRoute(w, p, 'AMS', 'BCN', 'a320neo', 3);
    const high = E.estimateRoute(w, p, 'AMS', 'BCN', 'a320neo', 14);
    expect(high.expectedDailyPax).toBeGreaterThan(low.expectedDailyPax);
  });

  it('a real route carries passengers and earns ticket revenue', () => {
    const g = newGame();
    flyAmsBcn(g);
    days(g.w, 14);
    expect(g.p.stats.totalPax).toBeGreaterThan(1000);
    expect(g.p.stats.totalRevenue).toBeGreaterThan(0);
  });
});

describe('fuel', () => {
  it('fuel cost scales with the fuel price', () => {
    const { w, p } = newGame();
    const cost = () => flightCosts(w, p, 'a320neo', 0, 100, 'AMS', 'BCN', 1241, 120, { F: 0, J: 12, Y: 150 }, 180, 0).fuel;
    w.economy.fuelPrice = 0.5;
    const cheap = cost();
    w.economy.fuelPrice = 1.0;
    const dear = cost();
    expect(dear / cheap).toBeGreaterThan(1.9);
    expect(dear / cheap).toBeLessThan(2.1);
  });

  it('longer flights burn more fuel', () => {
    const { w, p } = newGame();
    const pax = { F: 0, J: 12, Y: 150 };
    const short = flightCosts(w, p, 'a320neo', 0, 100, 'AMS', 'LHR', 370, 60, pax, 180, 0);
    const long = flightCosts(w, p, 'a320neo', 0, 100, 'AMS', 'ATH', 2170, 200, pax, 180, 0);
    expect(long.fuelKg).toBeGreaterThan(short.fuelKg * 3);
  });

  it('hedging dampens fuel price spikes', () => {
    const { w, p } = newGame();
    w.economy.fuelPrice = w.economy.fuelMean * 2;
    const unhedged = fuelPriceFor(w, p, 'AMS');
    p.research.completed.push('fuel1');
    expect(fuelPriceFor(w, p, 'AMS')).toBeLessThan(unhedged);
  });

  it('fuel is booked as an expense when flying', () => {
    const g = newGame();
    flyAmsBcn(g);
    days(g.w, 3);
    const fuel = g.p.history.slice(-2).reduce((s, d) => s + (d.byCategory.fuel ?? 0), 0);
    expect(fuel).toBeLessThan(0);
  });
});

describe('staff gating', () => {
  it('flights are cancelled when there are no pilots', () => {
    const g = newGame();
    const { ac } = flyAmsBcn(g);
    expect(ac.rotations.length).toBe(7);
    const pilots = g.p.workforce.pilots.headcount;
    ok(g.w, g.p, { type: 'staff.fire', category: 'pilots', count: pilots });
    // Pilots are rostered pair by pair: with no captains there are no crew pairs after the next crew planning.
    const c0 = g.p.stats.cancelled;
    const f0 = g.p.stats.totalFlights;
    days(g.w, 7);
    expect(g.p.stats.cancelled - c0).toBeGreaterThan(g.p.stats.totalFlights - f0);
  });

  it('a fully staffed airline has no crew cancellations', () => {
    const g = newGame();
    flyAmsBcn(g);
    expect(g.p.ops.crewCancelRate).toBe(0);
  });

  it('crew requirements grow with scheduled flying and auto-hire covers the gap', () => {
    const g = newGame();
    flyAmsBcn(g);
    const before = E.requirements(g.w, g.p).pilots;
    const ac2 = fleetOf(g.w, g.p)[1];
    const r = ok(g.w, g.p, { type: 'route.open', origin: 'AMS', destination: 'MAD' }).routeId as string;
    ok(g.w, g.p, { type: 'schedule.add', aircraftId: ac2.id, routeId: r, count: 14 });
    const req = E.requirements(g.w, g.p);
    expect(req.pilots).toBeGreaterThan(before);
    g.p.workforce.pilots.headcount = Math.floor(req.pilots / 2);
    ok(g.w, g.p, { type: 'staff.autoHire' });
    // New hires sit in the training pipeline before they count as headcount.
    const pilots = g.p.workforce.pilots;
    expect(pilots.headcount + pilots.pipeline.reduce((s, x) => s + x.count, 0)).toBeGreaterThanOrEqual(req.pilots);
  });
});
