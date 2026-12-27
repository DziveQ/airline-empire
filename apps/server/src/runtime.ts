/**
 * World runtime. Worlds run in real time and never pause: every loaded world
 * is advanced to the wall clock once a second, and a world that is not in
 * memory is caught up the moment it is loaded (the engine processes every
 * missed event in order, so the result equals having run all along).
 * Commands and catch-up run on the same event loop, so every command sees the
 * world as of "now".
 */
import { advanceTo, markSeen, views, type AwayReport, type WorldState } from '@ae/engine';
import { loadLatest, newCursor, saveWorld, type SaveCursor } from './persistence';

const LOOP_MS = 1000;
const SAVE_EVERY_MS = 60_000;
/** While a player has the game open, refresh their presence this often. */
const PRESENCE_EVERY_MS = 30_000;
/** Unload worlds from memory after this long without clients (they catch up on reload). */
const UNLOAD_MS = 10 * 60_000;

export type ServerEvent =
  | { type: 'tick'; clock: ReturnType<typeof views.clock>; now: number }
  | { type: 'day'; day: number }
  | { type: 'changed' };

type Listener = (e: ServerEvent) => void;

export class WorldRuntime {
  private lastSave = Date.now();
  private saving: Promise<void> | null = null;
  private dirty = false;
  private listeners = new Map<Listener, string>();
  private lastClientAt = Date.now();
  private lastPresence = 0;
  private cursor: SaveCursor;
  /** Away reports waiting to be shown, by company id. */
  private away = new Map<string, AwayReport>();
  /** Set when the simulation throws; the world is then served read-only. */
  broken: string | null = null;

  constructor(public state: WorldState) {
    this.cursor = newCursor(state);
  }

  subscribe(fn: Listener, companyId: string): () => void {
    this.listeners.set(fn, companyId);
    this.lastClientAt = Date.now();
    this.seen(companyId);
    return () => {
      this.listeners.delete(fn);
      this.lastClientAt = Date.now();
      this.seen(companyId);
    };
  }

  emit(e: ServerEvent): void {
    for (const l of this.listeners.keys()) l(e);
  }

  tickEvent(): ServerEvent {
    return { type: 'tick', clock: views.clock(this.state), now: Date.now() };
  }

  /** Advance the world to the wall clock, emitting tick (something changed) and day events. */
  catchUp(): void {
    if (this.broken) return;
    const before = this.state.tick;
    const seq0 = this.state.queueSeq;
    try {
      advanceTo(this.state, Date.now());
    } catch (err) {
      this.broken = err instanceof Error ? err.message : String(err);
      console.error(`World ${this.state.id} simulation error; world stopped.`, err);
      return;
    }
    // Flight events run between hours too: any processed event schedules the next one.
    if (this.state.tick !== before || this.state.queueSeq !== seq0) {
      this.dirty = true;
      const d0 = Math.floor(before / 24);
      const d1 = Math.floor(this.state.tick / 24);
      if (d1 !== d0) this.emit({ type: 'day', day: d1 });
      this.emit(this.tickEvent());
    }
  }

  /** Record that a player has the game open; keeps any away report for them. */
  seen(companyId: string): void {
    const r = markSeen(this.state, companyId, Date.now());
    if (r) this.away.set(companyId, r);
    this.dirty = true;
  }

  /** The pending "While you were away" report for a player, once. */
  takeAwayReport(companyId: string): AwayReport | null {
    const r = this.away.get(companyId) ?? null;
    this.away.delete(companyId);
    return r;
  }

  markChanged(): void {
    this.dirty = true;
    this.emit({ type: 'changed' });
  }

  /** Called by the registry loop. */
  loop(): void {
    const now = Date.now();
    this.catchUp();
    if (this.listeners.size && now - this.lastPresence > PRESENCE_EVERY_MS) {
      this.lastPresence = now;
      for (const cid of new Set(this.listeners.values())) this.seen(cid);
    }
    if (this.dirty && now - this.lastSave > SAVE_EVERY_MS) void this.save();
  }

  idleFor(): number {
    return this.listeners.size > 0 ? 0 : Date.now() - this.lastClientAt;
  }

  async save(): Promise<void> {
    if (this.saving) return this.saving;
    this.lastSave = Date.now();
    this.dirty = false;
    this.saving = saveWorld(this.state, this.cursor)
      .catch((err) => {
        this.dirty = true;
        console.error(`Saving world ${this.state.id} failed:`, err);
      })
      .finally(() => {
        this.saving = null;
      });
    return this.saving;
  }
}

class Registry {
  private worlds = new Map<string, WorldRuntime>();
  private loading = new Map<string, Promise<WorldRuntime | null>>();
  private timer: NodeJS.Timeout | null = null;

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.loopAll(), LOOP_MS);
  }

  private loopAll(): void {
    for (const [id, rt] of this.worlds) {
      rt.loop();
      if (rt.idleFor() > UNLOAD_MS) {
        this.worlds.delete(id);
        void rt.save();
      }
    }
  }

  add(state: WorldState): WorldRuntime {
    const rt = new WorldRuntime(state);
    this.worlds.set(state.id, rt);
    return rt;
  }

  async get(worldId: string): Promise<WorldRuntime | null> {
    const hit = this.worlds.get(worldId);
    if (hit) return hit;
    let p = this.loading.get(worldId);
    if (!p) {
      p = loadLatest(worldId).then((state) => {
        if (!state) return null;
        const rt = this.add(state);
        // Offline progress: process everything that happened while unloaded.
        const t = Date.now();
        rt.catchUp();
        const ms = Date.now() - t;
        if (ms > 200) console.log(`World ${worldId} caught up ${state.tick} in ${ms} ms`);
        return rt;
      });
      this.loading.set(worldId, p);
      p.finally(() => this.loading.delete(worldId));
    }
    return p;
  }

  drop(worldId: string): void {
    this.worlds.delete(worldId);
  }

  async saveAll(): Promise<void> {
    await Promise.all([...this.worlds.values()].map((w) => w.save()));
  }
}

export const registry = new Registry();
