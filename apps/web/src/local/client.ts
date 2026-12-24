/** Page-side bridge to the in-browser game server used by the static build. */
import type { LocalEvent, LocalRequest, LocalResponse } from './protocol';

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, (r: LocalResponse) => void>();
const listeners = new Map<string, Set<(e: LocalEvent['event']) => void>>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<LocalResponse | LocalEvent>) => {
    const m = e.data;
    if (m.kind === 'response') {
      pending.get(m.id)?.(m);
      pending.delete(m.id);
    } else {
      for (const l of listeners.get(m.worldId) ?? []) l(m.event);
    }
  };
  // Save when the tab is hidden or closed; the worker also autosaves every minute.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') post({ kind: 'saveAll' });
  });
  return worker;
}

function post(m: LocalRequest): void {
  getWorker().postMessage(m);
}

export function localRequest(method: string, path: string, body?: unknown): Promise<LocalResponse> {
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    post({ kind: 'request', id, method, path, body });
  });
}

/** Listen to a world's clock and change events. Returns the unsubscribe function. */
export function localEvents(worldId: string, fn: (e: LocalEvent['event']) => void): () => void {
  let set = listeners.get(worldId);
  if (!set) listeners.set(worldId, (set = new Set()));
  set.add(fn);
  post({ kind: 'subscribe', worldId });
  return () => {
    set.delete(fn);
    post({ kind: 'unsubscribe', worldId });
  };
}
