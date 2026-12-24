/**
 * In-browser game server for the static (GitHub Pages) build.
 *
 * Runs in a Web Worker and answers the same request paths as the Fastify API,
 * so the UI code is identical in both modes. Worlds advance on a real-time
 * clock here and are saved to IndexedDB (gzip JSON when the browser supports
 * CompressionStream). There are no accounts: everything belongs to one local
 * player.
 */
import { createWorld, addHumanCompany, populateAI, finalizeWorld, executeCommand, estimateRoute, advance, views, valuation, GameError, STATE_VERSION, type Command, type WorldState } from '@ae/engine';
import type { LocalRequest, LocalResponse, LocalEvent } from './protocol';

const USER = { id: 'local', username: 'Local player' };
const SPEEDS = [1, 2, 5, 10];
const LOOP_MS = 100;
const SAVE_EVERY_MS = 60_000;
/** Pause this long after the game screen closes. */
const IDLE_PAUSE_MS = 10_000;

const ctx = self as unknown as { postMessage(m: LocalResponse | LocalEvent): void; onmessage: ((e: MessageEvent<LocalRequest>) => void) | null };

// ------------------------------------------------------------------ storage

interface WorldMeta {
  worldId: string;
  worldName: string;
  tick: number;
  companyName: string;
  code: string;
  status: string;
  cash: number;
  valuation: number;
  fleetSize: number;
  routeCount: number;
  level: number;
  updatedAt: string;
}

const dbPromise: Promise<IDBDatabase> = new Promise((resolve, reject) => {
  const req = indexedDB.open('airline-empire', 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore('worlds');
    req.result.createObjectStore('meta');
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function idb<T>(store: 'worlds' | 'meta', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await dbPromise;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result as T);
    tx.onerror = () => reject(tx.error);
  });
}

async function encode(state: WorldState): Promise<Blob | string> {
  const json = JSON.stringify(state);
  if (typeof CompressionStream === 'undefined') return json;
  return new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
}

async function decode(data: Blob | string): Promise<WorldState> {
  const json = typeof data === 'string' ? data : await new Response(data.stream().pipeThrough(new DecompressionStream('gzip'))).text();
  const state = JSON.parse(json) as WorldState;
  if (state.version !== STATE_VERSION) throw new Error(`This save uses format v${state.version}; this version of the game needs v${STATE_VERSION}.`);
  return state;
}

function metaOf(state: WorldState): WorldMeta {
  const c = Object.values(state.companies).find((x) => x.ownerUserId === USER.id)!;
  return {
    worldId: state.id,
    worldName: state.name,
    tick: state.tick,
    companyName: c.name,
    code: c.code,
    status: c.status,
    cash: c.cash,
    valuation: valuation(state, c),
    fleetSize: Object.values(state.aircraft).filter((a) => a.companyId === c.id).length,
    routeCount: Object.values(state.routes).filter((r) => r.companyId === c.id).length,
    level: c.level,
    updatedAt: new Date().toISOString(),
  };
}

async function saveState(state: WorldState): Promise<void> {
  const blob = await encode(state);
  await idb('worlds', 'readwrite', (s) => s.put(blob, state.id));
  await idb('meta', 'readwrite', (s) => s.put(metaOf(state), state.id));
}

// ------------------------------------------------------------------ runtime

class Runtime {
  paused = true;
  speed = 1;
  private carry = 0;
  private dirty = false;
  private lastSave = Date.now();
  private saving: Promise<void> | null = null;
  subscribers = 0;
  private lastClientAt = Date.now();

  constructor(public state: WorldState) {}

  emit(e: LocalEvent['event']): void {
    ctx.postMessage({ kind: 'event', worldId: this.state.id, event: e });
  }

  tickEvent(): LocalEvent['event'] {
    return { type: 'tick', clock: views.clock(this.state), paused: this.paused, speed: this.speed };
  }

  setPaused(p: boolean): void {
    this.paused = p;
    this.carry = 0;
    this.emit(this.tickEvent());
    if (p) void this.save();
  }

  setSpeed(s: number): void {
    this.speed = s;
    this.emit(this.tickEvent());
  }

  advanceHours(hours: number): void {
    for (let i = 0; i < hours; i++) {
      const before = Math.floor(this.state.tick / 24);
      advance(this.state, 1);
      const after = Math.floor(this.state.tick / 24);
      if (after !== before) this.emit({ type: 'day', day: after });
    }
    this.dirty = true;
    this.emit(this.tickEvent());
  }

  advanceDay(): void {
    this.advanceHours(24 - (this.state.tick % 24));
  }

  markChanged(): void {
    this.dirty = true;
    this.emit({ type: 'changed' });
  }

  subscribe(): void {
    this.subscribers++;
    this.lastClientAt = Date.now();
    this.emit(this.tickEvent());
  }

  unsubscribe(): void {
    this.subscribers = Math.max(0, this.subscribers - 1);
    this.lastClientAt = Date.now();
  }

  loop(dtMs: number): void {
    const now = Date.now();
    if (!this.paused && this.subscribers === 0 && now - this.lastClientAt > IDLE_PAUSE_MS) this.setPaused(true);
    if (!this.paused) {
      this.carry += (this.speed * dtMs) / 1000;
      const whole = Math.floor(this.carry);
      if (whole > 0) {
        this.carry -= whole;
        // Never fall more than a day behind if the tab was throttled.
        this.advanceHours(Math.min(whole, 24));
      }
    }
    if (this.dirty && now - this.lastSave > SAVE_EVERY_MS) void this.save();
  }

  save(): Promise<void> {
    if (this.saving) return this.saving;
    this.lastSave = Date.now();
    this.dirty = false;
    this.saving = saveState(this.state)
      .catch((err) => {
        this.dirty = true;
        console.error('Saving failed:', err);
      })
      .finally(() => {
        this.saving = null;
      });
    return this.saving;
  }
}

const worlds = new Map<string, Runtime>();
let last = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = now - last;
  last = now;
  for (const rt of worlds.values()) {
    try {
      rt.loop(dt);
    } catch (err) {
      console.error('Simulation error; pausing.', err);
      rt.paused = true;
    }
  }
}, LOOP_MS);

async function load(worldId: string): Promise<Runtime> {
  const hit = worlds.get(worldId);
  if (hit) return hit;
  const data = await idb<Blob | string | undefined>('worlds', 'readonly', (s) => s.get(worldId));
  if (!data) throw new HttpError(404, 'World not found.');
  const rt = new Runtime(await decode(data));
  worlds.set(worldId, rt);
  return rt;
}

// ------------------------------------------------------------------ routes

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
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
};

interface NewGameBody {
  worldName?: string;
  difficulty: 'easy' | 'normal' | 'hard';
  company: { name: string; code: string; color: string; hqAirport: string; startingPackage: 'regional' | 'low_cost' | 'full_service' | 'premium' | 'cargo' };
}

function companyId(rt: Runtime): string {
  const c = Object.values(rt.state.companies).find((x) => x.ownerUserId === USER.id);
  if (!c) throw new HttpError(403, 'You have no company in this world.');
  return c.id;
}

async function handle(method: string, path: string, body: unknown): Promise<unknown> {
  const [route, qs] = path.split('?');
  const query = new URLSearchParams(qs ?? '');
  const parts = route.split('/').filter(Boolean);

  if (parts[0] === 'auth') {
    if (parts[1] === 'logout') return { ok: true };
    if (parts[1] === 'me') return { user: USER };
    return { token: 'local', user: USER };
  }
  if (parts[0] === 'setup-options') return views.setupOptions();
  if (parts[0] !== 'worlds') throw new HttpError(404, 'Not found.');

  if (parts.length === 1 && method === 'GET') {
    const metas = await idb<WorldMeta[]>('meta', 'readonly', (s) => s.getAll());
    // Worlds in memory are newer than their last save.
    const live = metas.map((m) => (worlds.has(m.worldId) ? metaOf(worlds.get(m.worldId)!.state) : m));
    return { worlds: live.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) };
  }
  if (parts.length === 1 && method === 'POST') {
    const g = body as NewGameBody;
    const name = g.company.name.trim();
    if (name.length < 2 || name.length > 40) throw new HttpError(400, 'company.name: Name must be 2-40 characters.');
    if (!/^[A-Z0-9]{2,3}$/.test(g.company.code)) throw new HttpError(400, 'company.code: Code must be 2-3 letters or digits.');
    const worldId = `w_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const seed = 1 + Math.floor(Math.random() * (2 ** 31 - 2));
    let state: WorldState;
    try {
      state = createWorld({ id: worldId, name: g.worldName?.trim() || `${name} World`, seed, difficulty: g.difficulty });
      addHumanCompany(state, { ...g.company, name, ownerUserId: USER.id });
      populateAI(state, g.company.hqAirport);
      finalizeWorld(state);
    } catch (err) {
      if (err instanceof GameError) throw new HttpError(400, err.message);
      throw err;
    }
    await saveState(state);
    worlds.set(worldId, new Runtime(state));
    return { worldId };
  }

  const worldId = parts[1];
  if (parts.length === 2 && method === 'DELETE') {
    worlds.delete(worldId);
    await idb('worlds', 'readwrite', (s) => s.delete(worldId));
    await idb('meta', 'readwrite', (s) => s.delete(worldId));
    return { ok: true };
  }

  const rt = await load(worldId);
  const cid = companyId(rt);
  switch (parts[2]) {
    case 'state':
      return { companyId: cid, isCreator: true, paused: rt.paused, speed: rt.speed, clock: views.clock(rt.state), header: views.companyHeader(rt.state, cid), economy: views.economy(rt.state) };
    case 'view': {
      const v = VIEWS[parts[3]];
      if (!v) throw new HttpError(404, 'Unknown view.');
      try {
        if (v.arg === 'id') return v.fn(rt.state as never, cid, query.get('id') as never);
        if (v.arg === 'limit') return v.fn(rt.state as never, cid, Math.min(500, Number(query.get('limit')) || 150) as never);
        return v.fn(rt.state as never, cid, undefined as never);
      } catch (err) {
        if (err instanceof GameError) throw new HttpError(404, err.message);
        throw err;
      }
    }
    case 'command': {
      const cmd = (body as { cmd?: Command })?.cmd;
      if (!cmd || typeof cmd !== 'object') throw new HttpError(400, 'Missing command.');
      const res = executeCommand(rt.state, cid, cmd);
      if (res.ok) rt.markChanged();
      return res;
    }
    case 'estimate': {
      const b = body as { origin: string; destination: string; modelId: string; weeklyRoundTrips: number; prices?: never; config?: never; routeId?: string };
      try {
        return estimateRoute(rt.state, rt.state.companies[cid], b.origin, b.destination, b.modelId, b.weeklyRoundTrips, { prices: b.prices, config: b.config, ownRouteId: b.routeId });
      } catch (err) {
        throw new HttpError(400, err instanceof Error ? err.message : 'Estimate failed.');
      }
    }
    case 'control': {
      const c = body as { action: string; speed?: number };
      if (c.action === 'pause') rt.setPaused(true);
      else if (c.action === 'resume') rt.setPaused(false);
      else if (c.action === 'speed' && SPEEDS.includes(c.speed ?? 0)) rt.setSpeed(c.speed!);
      else if (c.action === 'advanceDay') rt.advanceDay();
      else throw new HttpError(400, 'Invalid control action.');
      return { paused: rt.paused, speed: rt.speed, clock: views.clock(rt.state) };
    }
    case 'save':
      await rt.save();
      return { ok: true, tick: rt.state.tick };
  }
  throw new HttpError(404, 'Not found.');
}

ctx.onmessage = async (e) => {
  const m = e.data;
  if (m.kind === 'subscribe' || m.kind === 'unsubscribe') {
    try {
      const rt = await load(m.worldId);
      if (m.kind === 'subscribe') rt.subscribe();
      else rt.unsubscribe();
    } catch {
      // The world was deleted; nothing to do.
    }
    return;
  }
  if (m.kind === 'saveAll') {
    await Promise.all([...worlds.values()].map((w) => w.save()));
    return;
  }
  try {
    const data = await handle(m.method, m.path, m.body);
    ctx.postMessage({ kind: 'response', id: m.id, status: 200, data });
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    const message = err instanceof Error ? err.message : 'Request failed.';
    if (status === 500) console.error(err);
    ctx.postMessage({ kind: 'response', id: m.id, status, data: { error: message } });
  }
};
