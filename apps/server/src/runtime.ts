/**
 * World runtime: keeps active worlds in memory and advances them on a real
 * time clock that is independent of any client. Speeds are game hours per
 * real second. Commands and ticks run on the same event loop, so every
 * command sees a consistent state between two ticks.
 */
import { advance, views, type WorldState } from '@ae/engine';
import { loadLatest, newCursor, saveWorld, type SaveCursor } from './persistence';

export const SPEEDS = [1, 2, 5, 10] as const;
export type Speed = (typeof SPEEDS)[number];

const LOOP_MS = 100;
const SAVE_EVERY_MS = 60_000;
/** Single-player worlds pause this long after the last client disconnects. */
const IDLE_PAUSE_MS = 10_000;
/** Unload worlds from memory after this long without clients. */
const UNLOAD_MS = 10 * 60_000;

export type ServerEvent =
  | { type: 'tick'; clock: ReturnType<typeof views.clock>; paused: boolean; speed: Speed }
  | { type: 'day'; day: number }
  | { type: 'changed' };

type Listener = (e: ServerEvent) => void;

export class WorldRuntime {
  paused = true;
  speed: Speed = 1;
  private carry = 0;
  private lastSave = Date.now();
  private saving: Promise<void> | null = null;
  private dirty = false;
  private listeners = new Set<Listener>();
  private lastClientAt = Date.now();
  private cursor: SaveCursor;

  constructor(public state: WorldState) {
    this.cursor = newCursor(state);
  }

  get clientCount(): number {
    return this.listeners.size;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    this.lastClientAt = Date.now();
    return () => {
      this.listeners.delete(fn);
      this.lastClientAt = Date.now();
    };
  }

  emit(e: ServerEvent): void {
    for (const l of this.listeners) l(e);
  }

  tickEvent(): ServerEvent {
    return { type: 'tick', clock: views.clock(this.state), paused: this.paused, speed: this.speed };
  }

  setPaused(p: boolean): void {
    this.paused = p;
    this.carry = 0;
    this.emit(this.tickEvent());
    if (p) void this.save();
  }

  setSpeed(s: Speed): void {
    this.speed = s;
    this.emit(this.tickEvent());
  }

  /** Advance whole hours, emitting day events at midnight. */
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

  /** Jump to the next midnight. */
  advanceDay(): void {
    const hoursLeft = 24 - (this.state.tick % 24);
    this.advanceHours(hoursLeft);
  }

  markChanged(): void {
    this.dirty = true;
    this.emit({ type: 'changed' });
  }

  /** Called by the registry loop. */
  loop(dtMs: number): void {
    const now = Date.now();
    if (!this.paused && this.listeners.size === 0 && now - this.lastClientAt > IDLE_PAUSE_MS) {
      this.setPaused(true);
    }
    if (!this.paused) {
      this.carry += (this.speed * dtMs) / 1000;
      const whole = Math.floor(this.carry);
      if (whole > 0) {
        this.carry -= whole;
        // Never fall more than a day behind if the event loop stalls.
        this.advanceHours(Math.min(whole, 24));
      }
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
  private last = Date.now();

  start(): void {
    if (this.timer) return;
    this.last = Date.now();
    this.timer = setInterval(() => this.loopAll(), LOOP_MS);
  }

  private loopAll(): void {
    const now = Date.now();
    const dt = now - this.last;
    this.last = now;
    for (const [id, rt] of this.worlds) {
      try {
        rt.loop(dt);
      } catch (err) {
        console.error(`World ${id} simulation error; pausing.`, err);
        rt.paused = true;
      }
      if (rt.paused && rt.idleFor() > UNLOAD_MS) {
        void rt.save().then(() => this.worlds.delete(id));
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
      p = loadLatest(worldId).then((state) => (state ? this.add(state) : null));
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
