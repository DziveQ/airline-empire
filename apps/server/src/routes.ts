import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomBytes, randomInt } from 'node:crypto';
import { z } from 'zod';
import { createWorld, addHumanCompany, populateAI, finalizeWorld, executeCommand, estimateRoute, views, GameError, type Command } from '@ae/engine';
import { prisma } from './db';
import { createSession, hashPassword, requireUser, verifyPassword } from './auth';
import { registry, SPEEDS, type Speed, type WorldRuntime, type ServerEvent } from './runtime';
import { commandSchema } from './commandSchema';
import { newCursor, saveWorld } from './persistence';

const credentials = z.object({
  username: z.string().trim().min(3).max(24).regex(/^[A-Za-z0-9_.-]+$/, 'Letters, digits, dot, dash and underscore only.'),
  password: z.string().min(6).max(200),
});

const newGame = z.object({
  worldName: z.string().trim().max(40).optional(),
  difficulty: z.enum(['easy', 'normal', 'hard']),
  seed: z.number().int().min(0).max(2 ** 31 - 1).optional(),
  company: z.object({
    name: z.string().trim().min(2).max(40),
    code: z.string().trim().regex(/^[A-Z0-9]{2,3}$/, 'Code must be 2-3 letters or digits.'),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    hqAirport: z.string().regex(/^[A-Z]{3}$/),
    startingPackage: z.enum(['regional', 'low_cost', 'full_service', 'premium', 'cargo']),
  }),
});

const estimateBody = z.object({
  origin: z.string().regex(/^[A-Z]{3}$/),
  destination: z.string().regex(/^[A-Z]{3}$/),
  modelId: z.string().min(1).max(32),
  weeklyRoundTrips: z.number().int().min(1).max(42),
  prices: z.object({ F: z.number().int().min(0), J: z.number().int().min(0), Y: z.number().int().min(0), cargo: z.number().int().min(0) }).optional(),
  config: z.object({ F: z.number().int().min(0), J: z.number().int().min(0), Y: z.number().int().min(0) }).optional(),
  routeId: z.string().optional(),
});

const control = z.discriminatedUnion('action', [
  z.object({ action: z.literal('pause') }),
  z.object({ action: z.literal('resume') }),
  z.object({ action: z.literal('speed'), speed: z.number().refine((s) => (SPEEDS as readonly number[]).includes(s)) }),
  z.object({ action: z.literal('advanceDay') }),
]);

function bad(reply: FastifyReply, error: string, code = 400) {
  return reply.code(code).send({ error });
}

function zodMessage(e: z.ZodError): string {
  const i = e.issues[0];
  return i ? `${i.path.join('.') || 'input'}: ${i.message}` : 'Invalid input.';
}

/** Load a world and the caller's company in it; rejects non-members. */
async function access(req: FastifyRequest, reply: FastifyReply): Promise<{ rt: WorldRuntime; companyId: string; isCreator: boolean } | null> {
  const { id } = req.params as { id: string };
  const world = await prisma.world.findUnique({ where: { id } });
  if (!world) {
    bad(reply, 'World not found.', 404);
    return null;
  }
  const rt = await registry.get(id);
  if (!rt) {
    bad(reply, 'World has no saved state.', 500);
    return null;
  }
  const company = Object.values(rt.state.companies).find((c) => c.ownerUserId === req.user.id);
  if (!company) {
    bad(reply, 'You have no company in this world.', 403);
    return null;
  }
  return { rt, companyId: company.id, isCreator: world.creatorId === req.user.id };
}

type ViewFn = (state: never, cid: string, arg: never) => unknown;
const VIEWS: Record<string, { fn: ViewFn; arg?: 'id' | 'limit' }> = {
  dashboard: { fn: views.dashboard as ViewFn },
  fleet: { fn: views.fleet as ViewFn },
  aircraft: { fn: views.aircraftDetail as ViewFn, arg: 'id' },
  routes: { fn: views.routes as ViewFn },
  route: { fn: views.routeDetail as ViewFn, arg: 'id' },
  airports: { fn: views.airports as ViewFn },
  airport: { fn: views.airportDetail as ViewFn, arg: 'id' },
  map: { fn: views.mapData as ViewFn },
  hubs: { fn: views.hubs as ViewFn },
  employees: { fn: views.employees as ViewFn },
  finance: { fn: views.finance as ViewFn },
  progression: { fn: views.progression as ViewFn },
  market: { fn: views.market as ViewFn },
  competitors: { fn: views.competitors as ViewFn },
  cargo: { fn: views.cargo as ViewFn },
  news: { fn: views.news as ViewFn, arg: 'limit' },
  statistics: { fn: views.statistics as ViewFn },
  header: { fn: views.companyHeader as ViewFn },
  commercial: { fn: views.commercial as ViewFn },
  missions: { fn: views.missions as ViewFn },
  alliances: { fn: views.alliances as ViewFn },
  operations: { fn: views.operations as ViewFn },
};

export async function registerRoutes(app: FastifyInstance): Promise<void> {
  // ------------------------------------------------------------ auth
  app.post('/api/auth/register', async (req, reply) => {
    const p = credentials.safeParse(req.body);
    if (!p.success) return bad(reply, zodMessage(p.error));
    const exists = await prisma.user.findUnique({ where: { username: p.data.username } });
    if (exists) return bad(reply, 'That username is taken.', 409);
    const user = await prisma.user.create({ data: { id: `u_${randomBytes(8).toString('hex')}`, username: p.data.username, passwordHash: await hashPassword(p.data.password) } });
    return { token: await createSession(user.id), user: { id: user.id, username: user.username } };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const p = credentials.safeParse(req.body);
    if (!p.success) return bad(reply, 'Invalid username or password.', 401);
    const user = await prisma.user.findUnique({ where: { username: p.data.username } });
    if (!user || !(await verifyPassword(p.data.password, user.passwordHash))) return bad(reply, 'Invalid username or password.', 401);
    return { token: await createSession(user.id), user: { id: user.id, username: user.username } };
  });

  app.post('/api/auth/logout', { preHandler: requireUser }, async (req) => {
    const token = req.headers.authorization?.slice(7);
    if (token) await prisma.session.deleteMany({ where: { token } });
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: requireUser }, async (req) => ({ user: req.user }));

  app.get('/api/setup-options', async () => views.setupOptions());

  // ------------------------------------------------------------ worlds
  app.get('/api/worlds', { preHandler: requireUser }, async (req) => {
    const companies = await prisma.company.findMany({ where: { userId: req.user.id }, include: { world: true }, orderBy: { updatedAt: 'desc' } });
    return {
      worlds: companies.map((c) => ({
        worldId: c.worldId,
        worldName: c.world.name,
        tick: c.world.tick,
        companyName: c.name,
        code: c.code,
        status: c.status,
        cash: Number(c.cashCents),
        valuation: Number(c.valuationCents),
        fleetSize: c.fleetSize,
        routeCount: c.routeCount,
        level: c.level,
        updatedAt: c.updatedAt,
      })),
    };
  });

  app.post('/api/worlds', { preHandler: requireUser }, async (req, reply) => {
    const p = newGame.safeParse(req.body);
    if (!p.success) return bad(reply, zodMessage(p.error));
    const g = p.data;
    const worldId = `w_${randomBytes(8).toString('hex')}`;
    const seed = g.seed ?? randomInt(1, 2 ** 31 - 1);
    let state;
    try {
      state = createWorld({ id: worldId, name: g.worldName || `${g.company.name} World`, seed, difficulty: g.difficulty });
      addHumanCompany(state, { ...g.company, ownerUserId: req.user.id });
      populateAI(state, g.company.hqAirport);
      finalizeWorld(state);
    } catch (err) {
      if (err instanceof GameError) return bad(reply, err.message);
      throw err;
    }
    await prisma.world.create({ data: { id: worldId, name: state.name, seed, creatorId: req.user.id, tick: state.tick } });
    await saveWorld(state, newCursor(state));
    registry.add(state);
    return { worldId };
  });

  app.delete('/api/worlds/:id', { preHandler: requireUser }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const world = await prisma.world.findUnique({ where: { id } });
    if (!world) return bad(reply, 'World not found.', 404);
    if (world.creatorId !== req.user.id) return bad(reply, 'Only the creator can delete a world.', 403);
    registry.drop(id);
    await prisma.world.delete({ where: { id } });
    return { ok: true };
  });

  // ------------------------------------------------------------ game
  app.get('/api/worlds/:id/state', { preHandler: requireUser }, async (req, reply) => {
    const a = await access(req, reply);
    if (!a) return;
    const { rt, companyId, isCreator } = a;
    return { companyId, isCreator, paused: rt.paused, speed: rt.speed, clock: views.clock(rt.state), header: views.companyHeader(rt.state, companyId), economy: views.economy(rt.state) };
  });

  app.get('/api/worlds/:id/view/:name', { preHandler: requireUser }, async (req, reply) => {
    const a = await access(req, reply);
    if (!a) return;
    const { name } = req.params as { name: string };
    const v = VIEWS[name];
    if (!v) return bad(reply, 'Unknown view.', 404);
    const q = req.query as Record<string, string>;
    try {
      if (v.arg === 'id') {
        if (!q.id) return bad(reply, 'Missing id.');
        return v.fn(a.rt.state as never, a.companyId, q.id as never);
      }
      if (v.arg === 'limit') return v.fn(a.rt.state as never, a.companyId, (Math.min(500, Number(q.limit) || 150)) as never);
      return v.fn(a.rt.state as never, a.companyId, undefined as never);
    } catch (err) {
      if (err instanceof GameError) return bad(reply, err.message, 404);
      throw err;
    }
  });

  app.post('/api/worlds/:id/command', { preHandler: requireUser }, async (req, reply) => {
    const a = await access(req, reply);
    if (!a) return;
    const p = commandSchema.safeParse((req.body as { cmd?: unknown })?.cmd);
    if (!p.success) return bad(reply, zodMessage(p.error));
    const cmd = p.data as Command;
    const { rt, companyId } = a;
    const res = executeCommand(rt.state, companyId, cmd);
    void prisma.commandLog
      .create({ data: { worldId: rt.state.id, companyId, userId: req.user.id, tick: rt.state.tick, type: cmd.type, payload: JSON.stringify(cmd), ok: res.ok, error: res.ok ? null : res.error } })
      .catch((err) => req.log.error(err));
    if (res.ok) rt.markChanged();
    return res;
  });

  app.post('/api/worlds/:id/estimate', { preHandler: requireUser }, async (req, reply) => {
    const a = await access(req, reply);
    if (!a) return;
    const p = estimateBody.safeParse(req.body);
    if (!p.success) return bad(reply, zodMessage(p.error));
    const b = p.data;
    const c = a.rt.state.companies[a.companyId];
    try {
      return estimateRoute(a.rt.state, c, b.origin, b.destination, b.modelId, b.weeklyRoundTrips, { prices: b.prices, config: b.config, ownRouteId: b.routeId });
    } catch (err) {
      return bad(reply, err instanceof Error ? err.message : 'Estimate failed.');
    }
  });

  app.post('/api/worlds/:id/control', { preHandler: requireUser }, async (req, reply) => {
    const a = await access(req, reply);
    if (!a) return;
    if (!a.isCreator) return bad(reply, 'Only the world host controls time.', 403);
    const p = control.safeParse(req.body);
    if (!p.success) return bad(reply, zodMessage(p.error));
    const { rt } = a;
    switch (p.data.action) {
      case 'pause':
        rt.setPaused(true);
        break;
      case 'resume':
        rt.setPaused(false);
        break;
      case 'speed':
        rt.setSpeed(p.data.speed as Speed);
        break;
      case 'advanceDay':
        rt.advanceDay();
        break;
    }
    return { paused: rt.paused, speed: rt.speed, clock: views.clock(rt.state) };
  });

  app.post('/api/worlds/:id/save', { preHandler: requireUser }, async (req, reply) => {
    const a = await access(req, reply);
    if (!a) return;
    await a.rt.save();
    return { ok: true, tick: a.rt.state.tick };
  });

  // Server-sent events: clock ticks, day changes and state changes.
  app.get('/api/worlds/:id/events', { preHandler: requireUser }, async (req, reply) => {
    const a = await access(req, reply);
    if (!a) return;
    const { rt } = a;
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const send = (e: ServerEvent) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    send(rt.tickEvent());
    const unsubscribe = rt.subscribe(send);
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    // The response (not the request) closes when the client disconnects.
    res.on('close', () => {
      clearInterval(ping);
      unsubscribe();
    });
  });
}
