/**
 * The world event queue: a binary min-heap ordered by (at, seq), stored as a
 * plain array in the state so it serializes with the save. A sorted array is
 * also a valid heap, so older saves load unchanged.
 */
import type { QueuedEvent, WorldState } from '../types';

function less(a: QueuedEvent, b: QueuedEvent): boolean {
  return a.at < b.at || (a.at === b.at && a.seq < b.seq);
}

/** Add an event. Events with the same `at` run in the order they were scheduled. */
export function schedule(state: WorldState, e: Omit<QueuedEvent, 'seq'>): void {
  const q = state.queue;
  const ev = { ...e, seq: state.queueSeq++ } as QueuedEvent;
  q.push(ev);
  let i = q.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (!less(q[i], q[p])) break;
    [q[i], q[p]] = [q[p], q[i]];
    i = p;
  }
}

export function peekEvent(state: WorldState): QueuedEvent | undefined {
  return state.queue[0];
}

export function popEvent(state: WorldState): QueuedEvent | undefined {
  const q = state.queue;
  if (q.length === 0) return undefined;
  const top = q[0];
  const last = q.pop()!;
  if (q.length > 0) {
    q[0] = last;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < q.length && less(q[l], q[m])) m = l;
      if (r < q.length && less(q[r], q[m])) m = r;
      if (m === i) break;
      [q[i], q[m]] = [q[m], q[i]];
      i = m;
    }
  }
  return top;
}
