/**
 * Deterministic PRNG (mulberry32). The state lives inside WorldState so the
 * whole simulation is reproducible from a snapshot.
 */
export interface RngState {
  s: number;
}

export function nextRandom(r: RngState): number {
  r.s = (r.s + 0x6d2b79f5) | 0;
  let t = r.s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function randInt(r: RngState, min: number, max: number): number {
  return min + Math.floor(nextRandom(r) * (max - min + 1));
}

export function randRange(r: RngState, min: number, max: number): number {
  return min + nextRandom(r) * (max - min);
}

export function chance(r: RngState, p: number): boolean {
  return nextRandom(r) < p;
}

export function pick<T>(r: RngState, items: readonly T[]): T {
  if (items.length === 0) throw new Error('pick from empty list');
  return items[Math.floor(nextRandom(r) * items.length)];
}

/** Approximately normal (Irwin-Hall, 4 samples). */
export function gaussian(r: RngState, mean = 0, sd = 1): number {
  const s = nextRandom(r) + nextRandom(r) + nextRandom(r) + nextRandom(r);
  return mean + sd * (s - 2) * Math.sqrt(3);
}

/** Binomial draw; normal approximation for large n. */
export function binomial(r: RngState, n: number, p: number): number {
  if (n <= 0 || p <= 0) return 0;
  if (p >= 1) return n;
  if (n < 40) {
    let k = 0;
    for (let i = 0; i < n; i++) if (nextRandom(r) < p) k++;
    return k;
  }
  const v = Math.round(gaussian(r, n * p, Math.sqrt(n * p * (1 - p))));
  return Math.max(0, Math.min(n, v));
}

/** Stable string hash (FNV-1a). */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
