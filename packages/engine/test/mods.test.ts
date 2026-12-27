import { describe, expect, it } from 'vitest';
import { newGame, fleetOf, ok, flyAmsBcn, type Game } from './helpers';
import * as E from '../src/index';
import { planFlight } from '../src/systems/dispatch';
import { aircraftPerformance, addPartWear, brakeCoolingMin, checkMod, engineHours } from '../src/systems/mods';
import { turnaroundPlan, flightsOfAircraft } from '../src/systems/flights';
import { MOD_BY_ID } from '../src/data/aircraftMods';
import { MODELS } from '../src/data/aircraft';
import { AIRPORTS } from '../src/data/airports';
import { haversineKm } from '../src/core/util';
import type { Aircraft, Company, FlightInstance, WorldState } from '../src/types';

function testFlight(w: WorldState, c: Company, ac: Aircraft, from: string, to: string, pax: number, cargoKg: number): FlightInstance {
  const d = haversineKm(AIRPORTS[from].lat, AIRPORTS[from].lon, AIRPORTS[to].lat, AIRPORTS[to].lon);
  const m = MODELS[ac.modelId];
  return {
    id: 'test.flight', companyId: c.id, aircraftId: ac.id, routeId: 'none', rotationId: 'none', from, to, depTick: w.tick, arrTick: w.tick,
    blockMin: Math.round(30 + (d / m.speedKmh) * 60), distanceKm: d, seats: { F: 0, J: 0, Y: pax }, pax: { F: 0, J: 0, Y: pax }, paxConnecting: 0,
    revenue: 0, cargoKg, cargoRevenue: 0, ancillary: 0, status: 'scheduled', delayMin: 0, std: w.now + 3 * 3_600_000, sta: 0, phase: 'scheduled', times: {},
  };
}

const withMods = (ac: Aircraft, mods: string[], extra: Partial<Aircraft> = {}): Aircraft => ({ ...ac, mods, ...extra });

/** Give the player what a hangar job needs: hangar at AMS, research, spare engineers. */
function readyHangar(g: Game): void {
  g.p.bases.AMS.facilities.maintenance = 1;
  for (const t of ['mx1', 'mod1', 'ops1']) if (!g.p.research.completed.includes(t)) g.p.research.completed.push(t);
  g.p.workforce.engineers.headcount += 10;
}

describe('aircraft modifications: effects on the flight plan', () => {
  it('additional centre tanks add fuel and weight and take cargo space', () => {
    const g = newGame();
    const ac = fleetOf(g.w, g.p)[0];
    expect(ac.modelId).toBe('a320neo');
    const f = testFlight(g.w, g.p, ac, 'AMS', 'BCN', 150, 3500);
    const base = planFlight(g.w, g.p, ac, f);
    const act = planFlight(g.w, g.p, withMods(ac, ['tank_act1']), f);
    expect(act.weights.fuelCapacity).toBe(base.weights.fuelCapacity + 2450);
    expect(act.weights.oew).toBe(base.weights.oew + 320);
    // Hold shrinks from 3,800 to 3,350 kg: 150 kg of the booked 3,500 kg stays behind.
    expect(act.offload.cargoKg).toBeGreaterThanOrEqual(150);
    expect(act.fuel.trip).toBeGreaterThan(base.fuel.trip);
  });

  it('two tanks make a sector legal that the standard tanks cannot reach', () => {
    const g = newGame();
    g.p.research.completed.push('ops1');
    const ac = fleetOf(g.w, g.p)[0];
    const two = withMods(ac, ['tank_act1', 'tank_act2']);
    let found = '';
    for (const a of Object.values(AIRPORTS)) {
      const d = haversineKm(AIRPORTS.AMS.lat, AIRPORTS.AMS.lon, a.lat, a.lon);
      if (d < 5200 || d > 7600) continue;
      const f = testFlight(g.w, g.p, ac, 'AMS', a.code, 120, 0);
      const r1 = planFlight(g.w, g.p, ac, f);
      const r2 = planFlight(g.w, g.p, two, f);
      if (!r1.legal && r1.blocks.some((b) => b.startsWith('Beyond range')) && r2.legal) {
        found = a.code;
        break;
      }
    }
    expect(found).not.toBe('');
  });

  it('the engine kit cuts burn; wear raises it; a shop visit restores it', () => {
    const g = newGame();
    const ac = fleetOf(g.w, g.p)[0];
    const f = testFlight(g.w, g.p, ac, 'AMS', 'BCN', 150, 1000);
    const fresh = withMods(ac, [], { engineWearFH: 0 });
    const kit = withMods(ac, ['eng_pip'], { engineWearFH: 0 });
    const worn = withMods(ac, [], { engineWearFH: 15_000 });
    const tFresh = planFlight(g.w, g.p, fresh, f).fuel.trip;
    expect(planFlight(g.w, g.p, kit, f).fuel.trip).toBeLessThan(tFresh);
    expect(planFlight(g.w, g.p, worn, f).fuel.trip).toBeGreaterThan(tFresh * 1.02);
    expect(aircraftPerformance(worn).engineDeterioration).toBeCloseTo(0.03, 5);
  });

  it('a higher thrust rating shortens the take-off run and wears engines faster', () => {
    const g = newGame();
    const ac = withMods(fleetOf(g.w, g.p)[0], [], { engineWearFH: 0 });
    const bump = withMods(ac, ['eng_thrust'], { engineWearFH: 0 });
    expect(aircraftPerformance(bump).runwayFactor).toBeLessThan(1);
    // An airport whose runway limits take-off weight for the standard rating.
    const short = Object.values(AIRPORTS).find((a) => a.runwayM < MODELS.a320neo.runwayM && a.runwayM > MODELS.a320neo.runwayM * 0.8)!;
    const f = testFlight(g.w, g.p, ac, short.code, 'AMS', 150, 0);
    expect(planFlight(g.w, g.p, bump, f).weights.rtow).toBeGreaterThan(planFlight(g.w, g.p, ac, f).weights.rtow);
    addPartWear(ac, 10);
    addPartWear(bump, 10);
    expect(engineHours(bump)).toBeCloseTo(engineHours(ac) * 1.25, 5);
  });

  it('brake fans and carbon brakes shorten brake cooling, which gates the next departure', () => {
    const g = newGame();
    const ac = fleetOf(g.w, g.p)[0];
    const steel = brakeCoolingMin(ac, 0.98, 2000, 30);
    expect(brakeCoolingMin(withMods(ac, ['gear_fans']), 0.98, 2000, 30)).toBeLessThan(steel * 0.6);
    expect(brakeCoolingMin(withMods(ac, ['gear_carbon']), 0.98, 2000, 30)).toBeLessThan(steel);
    // Late inbound: brakes still hot, doors wait for them.
    const f = testFlight(g.w, g.p, ac, 'AMS', 'BCN', 100, 0);
    const late = { ...ac, lastOnBlockAt: f.std - 25 * 60_000, brakeCoolMin: steel };
    const plan = turnaroundPlan(g.w, g.p, late, f);
    const brakes = plan.tasks.find((t) => t.key === 'brakes')!;
    const doors = plan.tasks.find((t) => t.key === 'doors')!;
    expect(doors.after).toContain('brakes');
    expect(doors.start).toBeGreaterThanOrEqual(brakes.end);
    const fans = turnaroundPlan(g.w, g.p, { ...late, mods: ['gear_fans'], brakeCoolMin: brakeCoolingMin(withMods(ac, ['gear_fans']), 0.98, 2000, 30) }, f);
    expect(fans.readyAt).toBeLessThanOrEqual(plan.readyAt);
  });
});

describe('aircraft modifications: hangar workflow', () => {
  it('lists every unmet requirement and refuses to start', () => {
    const g = newGame();
    const ac = fleetOf(g.w, g.p)[0];
    const chk = checkMod(g.w, g.p, ac, MOD_BY_ID.eng_pip);
    expect(chk.ok).toBe(false);
    const unmet = chk.requirements.filter((r) => !r.met).map((r) => r.key);
    expect(unmet).toContain('research');
    expect(unmet).toContain('hangar');
    const res = E.executeCommand(g.w, g.p.id, { type: 'aircraft.modify', aircraftId: ac.id, optionId: 'eng_pip' });
    expect(res.ok).toBe(false);
    // Options must suit the type.
    expect(E.executeCommand(g.w, g.p.id, { type: 'aircraft.modify', aircraftId: ac.id, optionId: 'nope' }).ok).toBe(false);
  });

  it('installs: pays, grounds the aircraft, then completes and changes the plan', () => {
    const g = newGame();
    readyHangar(g);
    const ac = fleetOf(g.w, g.p)[0];
    const cash = g.p.cash;
    const r = ok(g.w, g.p, { type: 'aircraft.modify', aircraftId: ac.id, optionId: 'tank_act1' });
    const doneAt = (r as { doneAt: number }).doneAt;
    expect(doneAt).toBe(g.w.now + 48 * 3_600_000);
    expect(g.p.cash).toBeLessThan(cash);
    expect(ac.status).toBe('maintenance');
    expect(ac.work?.optionId).toBe('tank_act1');
    // A second job on the same aircraft is refused while the first runs.
    expect(E.executeCommand(g.w, g.p.id, { type: 'aircraft.modify', aircraftId: ac.id, optionId: 'gear_fans' }).ok).toBe(false);
    E.advanceTo(g.w, doneAt - 60_000);
    expect(ac.mods).not.toContain('tank_act1');
    E.advanceTo(g.w, doneAt);
    expect(ac.mods).toContain('tank_act1');
    expect(ac.status).toBe('active');
    expect(ac.work).toBeUndefined();
    expect(aircraftPerformance(ac).fuelKg).toBe(E.PERFORMANCE.a320neo.fuelKg + 2450);
  });

  it('one hangar slot takes one aircraft at a time', () => {
    const g = newGame();
    readyHangar(g);
    const [a, b] = fleetOf(g.w, g.p);
    ok(g.w, g.p, { type: 'aircraft.modify', aircraftId: a.id, optionId: 'gear_fans' });
    const res = E.executeCommand(g.w, g.p.id, { type: 'aircraft.modify', aircraftId: b.id, optionId: 'gear_fans' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/Hangar slot/);
  });

  it('grounding cancels released flights and later flights are not flown during the work', () => {
    const g = newGame();
    readyHangar(g);
    const { ac } = flyAmsBcn(g);
    E.advance(g.w, 24);
    // Move to just after the first release of the day.
    const next = flightsOfAircraft(g.w, ac.id).find((f) => f.phase === 'scheduled' || f.phase === 'planned')!;
    E.advanceTo(g.w, next.std - 50 * 60_000);
    expect(next.phase).toBe('released');
    ok(g.w, g.p, { type: 'aircraft.modify', aircraftId: ac.id, optionId: 'eng_shop' });
    expect(next.phase).toBe('cancelled');
    const flown = g.p.stats.totalFlights;
    E.advance(g.w, 20);
    expect(g.p.stats.totalFlights).toBe(flown);
    expect(engineHours(ac)).toBe(0);
  });

  it('catching up through a hangar job equals advancing minute by minute', () => {
    const a = newGame();
    const b = newGame();
    for (const g of [a, b]) {
      readyHangar(g);
      flyAmsBcn(g);
      E.advance(g.w, 20);
      ok(g.w, g.p, { type: 'aircraft.modify', aircraftId: fleetOf(g.w, g.p)[1].id, optionId: 'gear_carbon' });
    }
    const target = a.w.now + 30 * 3_600_000;
    E.advanceTo(a.w, target);
    for (let t = b.w.now; t < target; t += 60_000) E.advanceTo(b.w, t);
    E.advanceTo(b.w, target);
    expect(JSON.stringify(b.w.aircraft)).toBe(JSON.stringify(a.w.aircraft));
    expect(b.p.cash).toBe(a.p.cash);
  });

  it('the parts view shows condition, levels, before/after values and requirements', () => {
    const g = newGame();
    const ac = fleetOf(g.w, g.p)[0];
    const v = E.views.aircraftParts(g.w, g.p.id, ac.id);
    expect(v.supported).toBe(true);
    expect(v.parts.map((p) => p.id)).toEqual(['gear', 'engine', 'tank']);
    const tank = v.parts.find((p) => p.id === 'tank')!;
    const act = tank.options.find((o) => o.id === 'tank_act1')!;
    expect(act.changes.find((c) => c.label === 'Usable fuel')).toEqual(expect.objectContaining({ before: 18730, after: 21180 }));
    expect(act.research?.done).toBe(false);
    expect(v.parts.find((p) => p.id === 'engine')!.condition).toBeGreaterThan(0);
  });

  it('old saves upgrade to v5 and keep flying', () => {
    const g = newGame();
    flyAmsBcn(g);
    E.advance(g.w, 30);
    const old = JSON.parse(JSON.stringify(g.w)) as WorldState;
    old.version = 4;
    for (const a of Object.values(old.aircraft)) delete (a as Partial<Aircraft>).mods;
    const up = E.upgradeState(old, old.now);
    expect(up.version).toBe(E.STATE_VERSION);
    for (const a of Object.values(up.aircraft)) expect(a.mods).toEqual([]);
    E.advance(up, 24);
  });
});
