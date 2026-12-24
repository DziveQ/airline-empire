import * as E from '../src/index';
import type { Aircraft, Company, WorldState } from '../src/types';
import { rotationTiming } from '../src/systems/schedule';

export { E };

export interface Game {
  w: WorldState;
  p: Company;
}

/** A fresh world with one human airline at AMS and (optionally) the AI field. */
export function newGame(opts: { seed?: number; ai?: boolean; pkg?: E.StartingPackage; hq?: string } = {}): Game {
  const w = E.createWorld({ id: 'test', name: 'Test world', seed: opts.seed ?? 42 });
  const p = E.addHumanCompany(w, {
    name: 'Test Air',
    code: 'TST',
    color: '#3b82f6',
    hqAirport: opts.hq ?? 'AMS',
    ownerUserId: 'u1',
    startingPackage: opts.pkg ?? 'full_service',
  });
  if (opts.ai) E.populateAI(w, opts.hq ?? 'AMS');
  E.finalizeWorld(w);
  return { w, p };
}

export function fleetOf(w: WorldState, c: Company): Aircraft[] {
  return Object.values(w.aircraft).filter((a) => a.companyId === c.id);
}

/** Run a command and fail the test with the engine's message if it is rejected. */
export function ok(w: WorldState, c: Company, cmd: E.Command): Record<string, unknown> {
  const r = E.executeCommand(w, c.id, cmd);
  if (!r.ok) throw new Error(`Command ${cmd.type} rejected: ${r.error}`);
  return (r.data ?? {}) as Record<string, unknown>;
}

export function days(w: WorldState, n: number): void {
  E.advance(w, n * 24);
}

/** Open AMS-BCN and fly the first starting aircraft on it 7x weekly with a full crew. */
export function flyAmsBcn(g: Game, count = 7): { routeId: string; ac: Aircraft } {
  const routeId = ok(g.w, g.p, { type: 'route.open', origin: 'AMS', destination: 'BCN' }).routeId as string;
  const ac = fleetOf(g.w, g.p)[0];
  ok(g.w, g.p, { type: 'schedule.add', aircraftId: ac.id, routeId, count });
  ok(g.w, g.p, { type: 'staff.autoHire' });
  return { routeId, ac };
}

/** Every pair of rotations on one aircraft must be disjoint on the circular week. */
export function hasOverlap(w: WorldState, ac: Aircraft): boolean {
  const c = w.companies[ac.companyId];
  const WEEK = 7 * 24 * 60;
  const spans = ac.rotations
    .filter((r) => w.routes[r.routeId])
    .map((r) => {
      const t = rotationTiming(w, c, ac, w.routes[r.routeId], r.startMinute);
      return [t.outDep, t.end] as const;
    });
  for (let i = 0; i < spans.length; i++) {
    for (let j = i + 1; j < spans.length; j++) {
      for (const shift of [-WEEK, 0, WEEK]) {
        if (spans[i][0] < spans[j][1] + shift && spans[j][0] + shift < spans[i][1]) return true;
      }
    }
  }
  return false;
}
