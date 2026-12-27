/**
 * Departure and arrival board in the style of an airport display, fed by
 * today's simulated flights. Status comes straight from the flight state.
 */
import type { ViewData } from '../api';

type Flight = ViewData['operations']['flights'][number];

export function flightStatus(f: Flight, kind: 'dep' | 'arr'): { label: string; cls: string } {
  if (f.status === 'cancelled') return { label: 'Cancelled', cls: 'text-[#ff6b5e]' };
  if (f.status === 'landed') return { label: kind === 'dep' ? 'Departed' : 'Landed', cls: kind === 'dep' ? 'text-navy-dim' : 'text-[#34c27a]' };
  if (f.status === 'airborne') return { label: kind === 'dep' ? 'Departed' : f.phase === 'airborne' ? `Airborne ${Math.round(f.progress * 100)}%` : f.phaseLabel, cls: 'text-[#3fd3e3]' };
  if (f.waitingAircraft) return { label: 'Wait aircraft', cls: 'text-[#f2b54b]' };
  if (f.etdAt - f.stdAt >= 15 * 60_000) return { label: `Delayed ${f.etd}`, cls: 'text-[#f2b54b]' };
  if (f.phase === 'boarding') return { label: 'Boarding', cls: 'text-[#7aa8ff]' };
  return { label: 'On time', cls: 'text-white' };
}

export function FlightBoard({ flights, kind, limit = 8, station, title, onOpen }: { flights: Flight[]; kind: 'dep' | 'arr'; limit?: number; station?: string; title?: string; onOpen?: (f: Flight) => void }) {
  const list = flights
    .filter((f) => !station || (kind === 'dep' ? f.from === station : f.to === station))
    .sort((a, b) => (kind === 'dep' ? a.stdAt - b.stdAt : a.staAt - b.staAt));
  // Show what is still to come first, then the most recent completed flights.
  const done = (f: Flight) => f.status === 'cancelled' || (kind === 'dep' ? f.status !== 'scheduled' : f.status === 'landed');
  const upcoming = list.filter((f) => !done(f));
  const past = list.filter(done).reverse();
  const rows = [...upcoming, ...past].slice(0, limit);
  return (
    <div className="panel-dark overflow-hidden">
      <div className="flex items-center justify-between border-b border-navy-line px-3 h-[34px]">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <span className="live-dot" />
          {title ?? (kind === 'dep' ? 'Departures' : 'Arrivals')}
        </div>
        <span className="text-[11px] text-navy-dim tabular-nums">
          {upcoming.length} to come · {list.length} today
        </span>
      </div>
      <div className="grid grid-cols-[48px_72px_minmax(0,1fr)_76px_104px] items-center gap-x-2 px-3 h-[24px] text-[10px] font-semibold uppercase tracking-[0.08em] text-navy-dim border-b border-navy-line/60">
        <span>{kind === 'dep' ? 'Time' : 'Arr'}</span>
        <span>Flight</span>
        <span>{kind === 'dep' ? 'Destination' : 'Origin'}</span>
        <span>Aircraft</span>
        <span className="text-right">Status</span>
      </div>
      {rows.length === 0 ? (
        <div className="px-3 py-4 text-xs text-navy-dim">No flights scheduled today.</div>
      ) : (
        rows.map((f) => {
          const s = flightStatus(f, kind);
          const muted = done(f) && f.status !== 'cancelled';
          return (
            <button
              key={f.id}
              onClick={() => onOpen?.(f)}
              className={`grid w-full grid-cols-[48px_72px_minmax(0,1fr)_76px_104px] items-center gap-x-2 px-3 h-[27px] text-left font-mono text-[12.5px] border-b border-navy-line/40 last:border-b-0 ${onOpen ? 'cursor-pointer hover:bg-white/5' : 'cursor-default'} ${muted ? 'opacity-55' : ''}`}
            >
              <span className="tabular-nums text-[#f2d27a]">{kind === 'dep' ? f.std : f.sta}</span>
              <span className="text-white">{f.flightNo}</span>
              <span className="truncate text-white">
                {kind === 'dep' ? f.toCity : f.fromCity} <span className="text-navy-dim">{kind === 'dep' ? f.to : f.from}</span>
              </span>
              <span className="truncate text-navy-text">{f.registration}</span>
              <span className={`relative text-right text-[11.5px] ${s.cls}`}>
                {s.label}
                {kind === 'arr' && f.status === 'airborne' && (
                  <span className="absolute -bottom-[3px] right-0 h-[2px] w-full rounded bg-white/10">
                    <span className="block h-full rounded bg-[#3fd3e3]" style={{ width: `${f.progress * 100}%` }} />
                  </span>
                )}
              </span>
            </button>
          );
        })
      )}
    </div>
  );
}
