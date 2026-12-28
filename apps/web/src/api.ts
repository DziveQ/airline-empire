/**
 * HTTP client, view/command hooks and the live event stream.
 */
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { views, Command, CommandResult, AwayReport } from '@ae/engine';
import { toast } from './toast';

const TOKEN_KEY = 'ae.token';

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers: {
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(data?.error ?? `Request failed (${res.status})`, res.status);
  return data as T;
}

// ------------------------------------------------------------------ Types

type Views = typeof views;
export type ViewData = {
  dashboard: ReturnType<Views['dashboard']>;
  fleet: ReturnType<Views['fleet']>;
  aircraft: ReturnType<Views['aircraftDetail']>;
  routes: ReturnType<Views['routes']>;
  route: ReturnType<Views['routeDetail']>;
  airports: ReturnType<Views['airports']>;
  airport: ReturnType<Views['airportDetail']>;
  map: ReturnType<Views['mapData']>;
  hubs: ReturnType<Views['hubs']>;
  employees: ReturnType<Views['employees']>;
  finance: ReturnType<Views['finance']>;
  progression: ReturnType<Views['progression']>;
  market: ReturnType<Views['market']>;
  competitors: ReturnType<Views['competitors']>;
  cargo: ReturnType<Views['cargo']>;
  news: ReturnType<Views['news']>;
  statistics: ReturnType<Views['statistics']>;
  header: ReturnType<Views['companyHeader']>;
  commercial: ReturnType<Views['commercial']>;
  missions: ReturnType<Views['missions']>;
  alliances: ReturnType<Views['alliances']>;
  operations: ReturnType<Views['operations']>;
  flight: ReturnType<Views['flightDetail']>;
  aircraftParts: ReturnType<Views['aircraftParts']>;
  opsControl: ReturnType<Views['opsControl']>;
};
export type ViewName = keyof ViewData;
export type Clock = ReturnType<Views['clock']>;
export type Economy = ReturnType<Views['economy']>;
export type SetupOptions = ReturnType<Views['setupOptions']>;
export type { Command, CommandResult, AwayReport };

export interface GameStateInfo {
  companyId: string;
  isCreator: boolean;
  /** Server wall clock (UTC ms) when the response was built. */
  now: number;
  /** Set when the world's simulation failed and it is read-only. */
  broken: string | null;
  /** "While you were away" report, sent once after an absence. */
  away: AwayReport | null;
  clock: Clock;
  header: ViewData['header'];
  economy: Economy;
}

// ------------------------------------------------------------------ Game context

export interface GameCtx {
  worldId: string;
  goto: (section: string, param?: string) => void;
  exit: () => void;
}

export const GameContext = createContext<GameCtx | null>(null);

export function useGame(): GameCtx {
  const g = useContext(GameContext);
  if (!g) throw new Error('useGame outside game');
  return g;
}

/** Views that change as flights move (refreshed at most every LIVE_REFRESH_MS). */
const HOURLY: ViewName[] = ['map', 'dashboard', 'header', 'operations', 'fleet', 'flight', 'aircraftParts', 'opsControl'];
const LIVE_REFRESH_MS = 8000;

export function useView<K extends ViewName>(name: K, arg?: string | number, enabled = true) {
  const { worldId } = useGame();
  const qs = arg === undefined ? '' : name === 'news' ? `?limit=${arg}` : `?id=${encodeURIComponent(String(arg))}`;
  return useQuery({
    queryKey: ['view', worldId, name, arg ?? null],
    queryFn: () => api<ViewData[K]>(`/worlds/${worldId}/view/${name}${qs}`),
    enabled,
    staleTime: name === 'airports' ? 60_000 : 0,
    placeholderData: (prev) => prev,
  });
}

export function useGameState() {
  const { worldId } = useGame();
  return useQuery({
    queryKey: ['state', worldId],
    queryFn: async () => {
      const r = await api<GameStateInfo>(`/worlds/${worldId}/state`);
      setServerNow(r.now);
      return r;
    },
  });
}

/** Run a command; shows a toast with the result. Resolves with the result (never throws). */
export function useCommand() {
  const { worldId } = useGame();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (cmd: Command) => api<CommandResult>(`/worlds/${worldId}/command`, { body: { cmd } }),
  });
  return {
    pending: m.isPending,
    run: async (cmd: Command, opts: { quiet?: boolean } = {}): Promise<CommandResult> => {
      try {
        const res = await m.mutateAsync(cmd);
        if (res.ok) {
          if (!opts.quiet && res.message) toast(res.message, 'good');
          invalidateGame(qc, worldId);
        } else toast(res.error, 'bad');
        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Command failed';
        toast(msg, 'bad');
        return { ok: false, error: msg };
      }
    },
  };
}

export function invalidateGame(qc: QueryClient, worldId: string): void {
  void qc.invalidateQueries({ queryKey: ['view', worldId] });
  void qc.invalidateQueries({ queryKey: ['state', worldId] });
}

type ServerEvent =
  | { type: 'tick'; clock: Clock; now: number }
  | { type: 'day'; day: number }
  | { type: 'changed' };

/**
 * Subscribe to the world's event stream. Clock ticks patch the cached state;
 * day changes refetch every active view; hourly ticks refresh live views.
 */
export function useWorldEvents(worldId: string): void {
  const qc = useQueryClient();
  const lastHourly = useRef(0);
  const lastDay = useRef(0);
  useEffect(() => {
    let pendingDay: ReturnType<typeof setTimeout> | null = null;
    const onEvent = (e: ServerEvent) => {
      if (e.type === 'tick') {
        setServerNow(e.now);
        qc.setQueryData<GameStateInfo>(['state', worldId], (old) => (old ? { ...old, clock: e.clock } : old));
        const now = Date.now();
        if (now - lastHourly.current > LIVE_REFRESH_MS) {
          lastHourly.current = now;
          for (const v of HOURLY) void qc.invalidateQueries({ queryKey: ['view', worldId, v] });
        }
      } else {
        // Coalesce bursts (catch-up after a reconnect) into one refetch.
        const now = Date.now();
        const wait = now - lastDay.current > 1500 ? 0 : 1500;
        if (!pendingDay) {
          pendingDay = setTimeout(() => {
            pendingDay = null;
            lastDay.current = Date.now();
            invalidateGame(qc, worldId);
          }, wait);
        }
      }
    };
    const token = getToken();
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    // The browser stops retrying after an HTTP error (e.g. server restart), so reconnect manually.
    const connect = () => {
      es = new EventSource(`/api/worlds/${worldId}/events?token=${encodeURIComponent(token ?? '')}`);
      es.onmessage = (msg: MessageEvent) => onEvent(JSON.parse(msg.data) as ServerEvent);
      es.onopen = () => invalidateGame(qc, worldId);
      es.onerror = () => {
        if (closed || es?.readyState !== EventSource.CLOSED) return;
        retry = setTimeout(connect, 3000);
      };
    };
    connect();
    return () => {
      closed = true;
      if (pendingDay) clearTimeout(pendingDay);
      if (retry) clearTimeout(retry);
      es?.close();
    };
  }, [worldId, qc]);
}

// ------------------------------------------------------------------ Real-time clock

/** Difference between the server's wall clock and this browser's. */
let serverOffset = 0;
export function setServerNow(serverMs: number): void {
  serverOffset = serverMs - Date.now();
}

/** Current UTC time as the server sees it. */
export function serverNow(): number {
  return Date.now() + serverOffset;
}

/** Re-renders every `everyMs` with the current server time (UTC ms). */
export function useNow(everyMs = 1000): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const id = setInterval(() => setNow(serverNow()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}
