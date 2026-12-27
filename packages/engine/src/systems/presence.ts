/**
 * Player presence and the "While you were away" report. The world never
 * stops, so when a player returns after a while the server catches the world
 * up and this builds a summary of what happened since they were last seen.
 * Presence is bookkeeping only; it never affects the simulation.
 */
import type { Presence, WorldState } from '../types';
import { TIMING } from '../data/timing';
import { formatDate } from '../core/time';

export interface AwayReport {
  awayMs: number;
  since: string;
  flights: number;
  pax: number;
  delayed: number;
  cancelled: number;
  revenue: number;
  cashChange: number;
  /** Your airline's own news in that period: deliveries, checks, research, decisions. */
  events: { date: string; headline: string; body: string; category: string }[];
}

function baseline(state: WorldState, companyId: string, nowMs: number): Presence {
  const c = state.companies[companyId];
  return { seenAt: nowMs, cash: c.cash, flights: c.stats.totalFlights, pax: c.stats.totalPax, delayed: c.stats.delayed, cancelled: c.stats.cancelled, revenue: c.stats.totalRevenue, tick: state.tick };
}

/**
 * Record that a player has the game open at `nowMs`. Returns a report when
 * they were away longer than TIMING.awayReportAfterMs, otherwise null.
 */
export function markSeen(state: WorldState, companyId: string, nowMs: number): AwayReport | null {
  const c = state.companies[companyId];
  if (!c || c.isAI) return null;
  const prev = c.presence;
  c.presence = baseline(state, companyId, nowMs);
  if (!prev || nowMs - prev.seenAt < TIMING.awayReportAfterMs) return null;
  const events = state.news
    .filter((n) => n.companyId === c.id && n.tick >= prev.tick)
    .slice(-40)
    .reverse()
    .map((n) => ({ date: formatDate(n.tick, state.epochDay), headline: n.headline, body: n.body, category: n.category }));
  return {
    awayMs: nowMs - prev.seenAt,
    since: formatDate(prev.tick, state.epochDay),
    flights: c.stats.totalFlights - prev.flights,
    pax: c.stats.totalPax - prev.pax,
    delayed: c.stats.delayed - prev.delayed,
    cancelled: c.stats.cancelled - prev.cancelled,
    revenue: c.stats.totalRevenue - prev.revenue,
    cashChange: c.cash - prev.cash,
    events,
  };
}
