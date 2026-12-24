/** Messages between the page and the in-browser game server (worker.ts). */
import type { views } from '@ae/engine';

export type LocalRequest =
  | { kind: 'request'; id: number; method: string; path: string; body?: unknown }
  | { kind: 'subscribe'; worldId: string }
  | { kind: 'unsubscribe'; worldId: string }
  | { kind: 'saveAll' };

export interface LocalResponse {
  kind: 'response';
  id: number;
  status: number;
  data: unknown;
}

export interface LocalEvent {
  kind: 'event';
  worldId: string;
  event: { type: 'tick'; clock: ReturnType<typeof views.clock>; paused: boolean; speed: number } | { type: 'day'; day: number } | { type: 'changed' };
}
