import { describe, expect, it } from 'vitest';
import { newGame, fleetOf, ok, flyAmsBcn } from './helpers';
import * as E from '../src/index';
import { planFlight, etopsRequirement } from '../src/systems/dispatch';
import { turnaroundPlan, flightsOfAircraft } from '../src/systems/flights';
import { turnaroundMinutes } from '../src/systems/schedule';
import { MODELS } from '../src/data/aircraft';
import { AIRPORTS } from '../src/data/airports';
import { DISPATCH } from '../src/data/performance';
import { haversineKm } from '../src/core/util';
import type { Aircraft, Company, FlightInstance, WorldState } from '../src/types';

/** A hand-built flight for dispatch tests (never added to the world). */
function testFlight(w: WorldState, c: Company, ac: Aircraft, from: string, to: string, pax: number, cargoKg: number): FlightInstance {
  const d = haversineKm(AIRPORTS[from].lat, AIRPORTS[from].lon, AIRPORTS[to].lat, AIRPORTS[to].lon);
  const m = MODELS[ac.modelId];
  return {
    id: 'test.flight', companyId: c.id, aircraftId: ac.id, routeId: 'none', rotationId: 'none', from, to, depTick: w.tick, arrTick: w.tick,
    blockMin: Math.round(30 + (d / m.speedKmh) * 60), distanceKm: d, seats: { F: 0, J: 0, Y: pax }, pax: { F: 0, J: 0, Y: pax }, paxConnecting: 0,
    revenue: 0, cargoKg, cargoRevenue: 0, ancillary: 0, status: 'scheduled', delayMin: 0, std: w.now + 3 * 3_600_000, sta: 0, phase: 'scheduled', times: {},
  };
}

function withModel(ac: Aircraft, modelId: string): Aircraft {
  return { ...ac, modelId };
}

function grantLongHaul(c: Company): void {
  if (!c.research.completed.includes('ops1')) c.research.completed.push('ops1');
}

describe('dispatch: fuel plan', () => {
  it('block fuel is the sum of its parts and reserves follow the rules', () => {
    const g = newGame();
    const ac = withModel(fleetOf(g.w, g.p)[0], 'a320neo');
    const r = planFlight(g.w, g.p, ac, testFlight(g.w, g.p, ac, 'AMS', 'BCN', 150, 1000));
    const f = r.fuel;
    expect(r.legal).toBe(true);
    expect(f.block).toBe(f.taxi + f.trip + f.contingency + f.alternate + f.finalReserve + f.extra);
    expect(f.contingency).toBeGreaterThanOrEqual(Math.floor(f.trip * DISPATCH.contingencyPct));
    expect(r.alternate).not.toBeNull();
    expect(f.alternate).toBeGreaterThan(0);
    // Final reserve: 30 min holding (hold flow below cruise flow).
    const cruiseFlow = (MODELS.a320neo.fuelKgPerKm * MODELS.a320neo.speedKmh) / 60;
    expect(f.finalReserve).toBe(Math.round(cruiseFlow * DISPATCH.holdFlowRatio * 30));
    expect(f.burn).toBeGreaterThan(f.taxi + f.trip);
    // Weights tie together.
    expect(r.weights.tow).toBe(r.weights.zfw + f.block - f.taxi);
    expect(r.weights.lw).toBe(r.weights.tow - f.trip);
  });

  it('extra fuel adds weight and therefore trip burn', () => {
    const g = newGame();
    const ac = withModel(fleetOf(g.w, g.p)[0], 'a320neo');
    const fl = testFlight(g.w, g.p, ac, 'AMS', 'BCN', 150, 1000);
    const base = planFlight(g.w, g.p, ac, fl);
    const extra = planFlight(g.w, g.p, ac, fl, { extraFuelKg: 3000 });
    expect(extra.fuel.extra).toBe(base.fuel.extra + 3000);
    expect(extra.fuel.trip).toBeGreaterThan(base.fuel.trip);
  });

  it('a route beyond the tanks is blocked with the reason', () => {
    const g = newGame();
    grantLongHaul(g.p);
    const ac = withModel(fleetOf(g.w, g.p)[0], 'a320neo');
    const r = planFlight(g.w, g.p, ac, testFlight(g.w, g.p, ac, 'AMS', 'ORD', 150, 0));
    expect(r.legal).toBe(false);
    expect(r.blocks.join(' ')).toMatch(/Beyond range/);
  });
});

describe('dispatch: weight limits', () => {
  it('over MZFW, cargo is offloaded before passengers', () => {
    const g = newGame();
    const ac = withModel(fleetOf(g.w, g.p)[0], 'a320neo');
    const r = planFlight(g.w, g.p, ac, testFlight(g.w, g.p, ac, 'AMS', 'BCN', 186, 6000));
    expect(r.legal).toBe(true);
    expect(r.weights.zfw).toBeLessThanOrEqual(r.weights.mzfw);
    expect(r.offload.cargoKg).toBeGreaterThan(0);
    expect(r.offload.pax.Y).toBe(0);
    expect(r.weights.limiting).toBe('MZFW');
  });

  it('a long sector is limited by take-off weight and offloads payload', () => {
    const g = newGame();
    grantLongHaul(g.p);
    const ac = withModel(fleetOf(g.w, g.p)[0], 'b38m');
    const r = planFlight(g.w, g.p, ac, testFlight(g.w, g.p, ac, 'LHR', 'BOS', 200, 3000));
    if (r.legal) {
      expect(r.weights.tow).toBeLessThanOrEqual(r.weights.rtow);
      expect(r.weights.lw).toBeLessThanOrEqual(r.weights.rlw);
      expect(r.weights.zfw).toBeLessThanOrEqual(r.weights.mzfw);
      expect(r.fuel.block).toBeLessThanOrEqual(r.weights.fuelCapacity);
      expect(r.offload.cargoKg + r.offload.pax.Y).toBeGreaterThan(0);
    } else expect(r.blocks.length).toBeGreaterThan(0);
  });

  it('a runway far too short blocks the flight', () => {
    const g = newGame();
    const ac = withModel(fleetOf(g.w, g.p)[0], 'b77w');
    const short = Object.values(AIRPORTS).find((a) => a.runwayM < MODELS.b77w.runwayM * 0.5)!;
    const r = planFlight(g.w, g.p, ac, testFlight(g.w, g.p, ac, 'AMS', short.code, 100, 0));
    expect(r.legal).toBe(false);
    expect(r.blocks.join(' ')).toMatch(/too short/);
  });
});

describe('dispatch: ETOPS', () => {
  it('an ocean crossing needs ETOPS approval for the operator and the type', () => {
    const g = newGame();
    const ac = withModel(fleetOf(g.w, g.p)[0], 'b789');
    const fl = testFlight(g.w, g.p, ac, 'AMS', 'JFK', 250, 5000);
    expect(etopsRequirement(MODELS.b789, 'AMS', 'JFK').needed).toBe(true);
    const before = planFlight(g.w, g.p, ac, fl);
    expect(before.legal).toBe(false);
    expect(before.blocks.join(' ')).toMatch(/ETOPS/);
    grantLongHaul(g.p);
    expect(planFlight(g.w, g.p, ac, fl).legal).toBe(true);
    // Four-engine types are outside the twin-engine rule; overland flights need nothing.
    expect(etopsRequirement(MODELS.a388, 'AMS', 'JFK').needed).toBe(false);
    expect(etopsRequirement(MODELS.a320neo, 'AMS', 'MAD').needed).toBe(false);
  });
});

describe('flight lifecycle', () => {
  it('a flight runs through every phase in order and books its money at on-block', () => {
    const g = newGame();
    const { ac } = flyAmsBcn(g);
    E.advance(g.w, 48);
    const f = flightsOfAircraft(g.w, ac.id).find((x) => x.phase === 'completed' || x.phase === 'turnaround');
    // Flights from yesterday may have rolled off; advance until one completes today.
    let done = f;
    for (let i = 0; i < 48 && !done; i++) {
      E.advance(g.w, 1);
      done = flightsOfAircraft(g.w, ac.id).find((x) => x.phase === 'completed' || x.phase === 'turnaround');
    }
    expect(done).toBeDefined();
    const t = done!.times;
    const order = [t.planned, t.released, t.boarding, t.offblock, t.taxi, t.airborne, t.landed, t.onblock].map((v) => v ?? NaN);
    for (let i = 1; i < order.length; i++) expect(order[i]).toBeGreaterThanOrEqual(order[i - 1]);
    expect(t.airborne! - t.offblock!).toBeGreaterThan(0);
    expect(t.offblock!).toBeGreaterThanOrEqual(done!.std);
    expect(done!.release?.legal).toBe(true);
    expect(done!.result).toBeDefined();
    const r = done!.result!;
    const costSum = Object.values(r.costs).reduce((s, v) => s + v, 0);
    expect(r.profit).toBe(r.revenue - costSum);
    expect(done!.ops!.burnKg).toBe(done!.release!.fuel.burn);
  });

  it('cash moves by exactly the flight result when it blocks in', () => {
    const g = newGame();
    const { ac } = flyAmsBcn(g);
    // Schedules added today start flying tomorrow.
    E.advance(g.w, 30);
    for (let i = 0; i < 24 * 60; i++) {
      // Find the next flight about to block in, away from the hourly boundary.
      const airborne = flightsOfAircraft(g.w, ac.id).find((x) => x.phase === 'landed');
      if (airborne) {
        const onblock = airborne.times.landed! + airborne.ops!.taxiInMin * 60_000;
        if (onblock % 3_600_000 !== 0) {
          E.advanceTo(g.w, onblock - 1);
          const cash = g.p.cash;
          E.advanceTo(g.w, onblock);
          const arrDelayMin = (onblock - airborne.sta) / 60_000;
          if (arrDelayMin < 180) {
            expect(g.p.cash - cash).toBe(airborne.result!.profit);
            return;
          }
        }
      }
      E.advanceTo(g.w, g.w.now + 60_000);
    }
    throw new Error('no flight blocked in');
  });

  it('a late inbound aircraft delays the next departure (reactionary delay)', () => {
    const g = newGame();
    const { ac } = flyAmsBcn(g);
    const f = testFlight(g.w, g.p, ac, 'AMS', 'BCN', 100, 0);
    const T = turnaroundMinutes(g.w, g.p, MODELS[ac.modelId], 'AMS');
    const onTime = turnaroundPlan(g.w, g.p, { ...ac, lastOnBlockAt: f.std - 3 * 3_600_000 }, f);
    expect(onTime.readyAt).toBeLessThanOrEqual(f.std);
    const late = turnaroundPlan(g.w, g.p, { ...ac, lastOnBlockAt: f.std - 10 * 60_000 }, f);
    expect(late.readyAt).toBeGreaterThanOrEqual(f.std - 10 * 60_000 + T * 60_000 - 60_000);
    expect(late.readyAt).toBeGreaterThan(f.std);
    // Boarding never starts before cleaning and catering are done.
    const board = late.tasks.find((t) => t.key === 'board')!;
    for (const k of board.after) expect(board.start).toBeGreaterThanOrEqual(late.tasks.find((t) => t.key === k)!.end);
  });

  it('a stranded aircraft is ferried to its next departure', () => {
    const g = newGame();
    const { ac } = flyAmsBcn(g);
    ac.loc = 'MAD';
    ac.lastOnBlockAt = g.w.now - 6 * 3_600_000;
    const cash = g.p.cash;
    E.advance(g.w, 40);
    expect(g.p.stats.totalFlights).toBeGreaterThan(0);
    expect(ac.loc === 'AMS' || ac.loc === 'BCN' || ac.inFlight).toBeTruthy();
    expect(g.w.news.some((n) => n.headline.startsWith('Ferry flight'))).toBe(true);
    expect(g.p.cash).not.toBe(cash);
  });

  it('dispatch edits are validated and closed after release', () => {
    const g = newGame();
    const { ac } = flyAmsBcn(g);
    E.advance(g.w, 30);
    const next = flightsOfAircraft(g.w, ac.id).find((x) => x.phase === 'scheduled' || x.phase === 'planned')!;
    expect(next).toBeDefined();
    const east = next.release ? next.release.track < 180 : true;
    const wrong = east ? 360 : 370;
    expect(E.executeCommand(g.w, g.p.id, { type: 'flight.dispatch', flightId: next.id, cruiseFL: wrong }).ok).toBe(false);
    ok(g.w, g.p, { type: 'flight.dispatch', flightId: next.id, extraFuelKg: 500, costIndex: 10 });
    expect(next.dispatch).toEqual({ extraFuelKg: 500, costIndex: 10 });
    E.advanceTo(g.w, next.std - 30 * 60_000);
    if (next.phase !== 'cancelled') {
      // Extra fuel is dropped (with a warning) only when it would break a weight limit.
      if (!next.release!.warnings.some((w) => w.startsWith('Extra fuel removed'))) expect(next.release!.fuel.extra).toBeGreaterThanOrEqual(500);
      expect(next.release!.costIndex).toBe(10);
      expect(E.executeCommand(g.w, g.p.id, { type: 'flight.dispatch', flightId: next.id, costIndex: 50 }).ok).toBe(false);
    }
  });
});

describe('save format v3 to v4', () => {
  it('old flights get times and phases, aircraft get positions, and flying continues', () => {
    const g = newGame();
    const { ac } = flyAmsBcn(g);
    E.advance(g.w, 34); // mid-morning of the first flying day
    const old = JSON.parse(JSON.stringify(g.w)) as WorldState;
    old.version = 3;
    old.queue = old.queue.filter((e) => e.kind !== 'flight');
    for (const f of old.flightsToday) {
      const o = f as Partial<FlightInstance>;
      if (o.phase === 'completed' || o.phase === 'turnaround') f.status = 'landed';
      for (const k of ['std', 'sta', 'phase', 'times', 'next', 'release', 'turn', 'ops', 'result', 'readyAt', 'waitingAircraft', 'delayCauses'] as const) delete o[k];
    }
    for (const a of Object.values(old.aircraft)) {
      delete (a as Partial<Aircraft>).loc;
      delete (a as Partial<Aircraft>).inFlight;
      delete (a as Partial<Aircraft>).lastOnBlockAt;
    }
    const cash = old.companies[g.p.id].cash;
    const up = E.upgradeState(old, old.now);
    expect(up.version).toBe(E.STATE_VERSION);
    expect(up.companies[g.p.id].cash).toBe(cash); // nothing booked twice
    for (const f of up.flightsToday) {
      expect(f.phase).toBeDefined();
      expect(f.std).toBe(E.tickToMs(f.depTick, up.epochDay));
    }
    expect(up.aircraft[ac.id].loc).toBeDefined();
    const flown = up.companies[g.p.id].stats.totalFlights;
    E.advance(up, 48);
    expect(up.companies[g.p.id].stats.totalFlights).toBeGreaterThan(flown);
  });
});
