import { useMemo, useState } from 'react';
import { useCommand, useGame, useNow, useView, type ViewData } from '../../api';
import { openFlightRelease } from '../FlightRelease';
import { num, pct } from '../../format';
import { Card, Spinner, Empty, Tabs, PageHero, HeroStat, Bar2 } from '../../ui';
import { Photo, aircraftPhotoKey } from '../../art/Photo';
import { MapCanvas } from '../MapCanvas';

type Flight = ViewData['operations']['flights'][number];

const STATUS: Record<string, { label: string; cls: string }> = {
  scheduled: { label: 'Scheduled', cls: 'text-navy-text' },
  delayed: { label: 'Delayed', cls: 'text-[#f2b54b]' },
  airborne: { label: 'Airborne', cls: 'text-[#4fd6e5]' },
  landed: { label: 'Landed', cls: 'text-[#6fd39a]' },
  cancelled: { label: 'Cancelled', cls: 'text-[#ff8a7a]' },
};

function statusText(f: Flight): { label: string; cls: string } {
  if (f.status === 'cancelled') return { label: 'Cancelled', cls: STATUS.cancelled.cls };
  if (f.waitingAircraft) return { label: 'Waiting for aircraft', cls: STATUS.delayed.cls };
  if (f.status === 'scheduled' && f.etdAt - f.stdAt >= 15 * 60_000) return { label: `${f.phaseLabel} · ETD ${f.etd}`, cls: STATUS.delayed.cls };
  if (f.status === 'airborne' && f.delayMin > 0) return { label: `${f.phaseLabel} +${f.delayMin}m`, cls: STATUS.airborne.cls };
  return { label: f.phaseLabel, cls: (STATUS[f.status] ?? STATUS.scheduled).cls };
}

/** Airport-style flight information board. */
function Board({ title, flights, mode, onOpen }: { title: string; flights: Flight[]; mode: 'dep' | 'arr'; onOpen: (f: Flight) => void }) {
  return (
    <section className="rounded-[8px] bg-navy border border-navy-line overflow-hidden">
      <header className="flex items-center justify-between h-[38px] px-3 border-b border-navy-line">
        <span className="text-sm font-semibold text-white tracking-wide">{title}</span>
        <span className="micro text-navy-dim">{flights.length} flights</span>
      </header>
      {flights.length === 0 ? (
        <div className="px-3 py-8 text-center text-sm text-navy-dim">No {mode === 'dep' ? 'departures' : 'arrivals'} in this view.</div>
      ) : (
        <div className="max-h-[360px] overflow-y-auto">
          <table className="w-full text-sm font-mono">
            <thead>
              <tr className="text-left text-[10.5px] uppercase tracking-[0.07em] text-navy-dim">
                <th className="px-3 h-[28px] font-medium">Time</th>
                <th className="px-2 font-medium">Flight</th>
                <th className="px-2 font-medium">{mode === 'dep' ? 'To' : 'From'}</th>
                <th className="px-2 font-medium hidden md:table-cell">Aircraft</th>
                <th className="px-2 font-medium text-right">Load</th>
                <th className="px-3 font-medium text-right">Status</th>
              </tr>
            </thead>
            <tbody>
              {flights.map((f) => {
                const st = statusText(f);
                const city = mode === 'dep' ? f.toCity : f.fromCity;
                const code = mode === 'dep' ? f.to : f.from;
                return (
                  <tr key={f.id} className="border-t border-navy-line/60 text-[#e7eef7] hover:bg-navy-2 cursor-pointer" onClick={() => onOpen(f)}>
                    <td className="px-3 h-[30px] tabular-nums">{mode === 'dep' ? f.std : f.sta}</td>
                    <td className="px-2 whitespace-nowrap">{f.flightNo}</td>
                    <td className="px-2 whitespace-nowrap">
                      <span className="text-white">{city}</span> <span className="text-navy-dim">{code}</span>
                    </td>
                    <td className="px-2 text-navy-dim hidden md:table-cell whitespace-nowrap">{f.registration}</td>
                    <td className="px-2 text-right tabular-nums text-navy-text">{f.seats ? pct(f.pax / f.seats) : '-'}</td>
                    <td className={`px-3 text-right whitespace-nowrap ${st.cls}`}>{st.label}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Today's flights per aircraft on a 24-hour axis. */
function DayTimeline({ flights, now, onOpen }: { flights: Flight[]; now: number; onOpen: (f: Flight) => void }) {
  const byAc = useMemo(() => {
    const m = new Map<string, Flight[]>();
    for (const f of flights) m.set(f.registration, [...(m.get(f.registration) ?? []), f]);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [flights]);
  if (!byAc.length) return <Empty>No flights scheduled today.</Empty>;
  const day0 = Math.floor(now / 86_400_000) * 86_400_000;
  const toMin = (ms: number) => (ms - day0) / 60_000;
  const hour = (now - day0) / 3_600_000;
  const color: Record<string, string> = { scheduled: 'bg-white/12 text-ink-2', delayed: 'bg-warn-bg text-warn border border-warn-line', airborne: 'bg-flight text-white', landed: 'bg-good-bg text-good border border-good-line', cancelled: 'bg-bad-bg text-bad line-through border border-bad-line' };
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[760px]">
        <div className="relative ml-[86px] h-[18px] text-[10px] text-ink-4">
          {[0, 3, 6, 9, 12, 15, 18, 21].map((h) => (
            <span key={h} className="absolute -translate-x-1/2 tabular-nums" style={{ left: `${(h / 24) * 100}%` }}>
              {String(h).padStart(2, '0')}:00
            </span>
          ))}
        </div>
        <div className="space-y-1">
          {byAc.map(([reg, fl]) => (
            <div key={reg} className="flex items-center gap-2">
              <span className="w-[80px] shrink-0 font-mono text-xs text-ink-2 truncate">{reg}</span>
              <div className="relative flex-1 h-[22px] rounded-[4px] bg-head border border-line-2">
                {fl.map((f) => {
                  const start = Math.max(0, toMin(f.etdAt));
                  const end = Math.min(1440, Math.max(start + 20, toMin(f.etaAt)));
                  if (end <= 0 || start >= 1440) return null;
                  return (
                    <button
                      key={f.id}
                      title={`${f.flightNo} ${f.from}-${f.to} ${f.etd}-${f.eta} UTC · ${f.phaseLabel}`}
                      className={`absolute top-[2px] bottom-[2px] rounded-[3px] px-1 text-[10px] font-medium overflow-hidden whitespace-nowrap cursor-pointer ${color[f.status] ?? color.scheduled}`}
                      style={{ left: `${(start / 1440) * 100}%`, width: `${Math.max(0.8, ((end - start) / 1440) * 100)}%` }}
                      onClick={() => onOpen(f)}
                    >
                      {f.from}-{f.to}
                    </button>
                  );
                })}
                <div className="absolute top-[-3px] bottom-[-3px] w-px bg-bad" style={{ left: `${(hour / 24) * 100}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Live map of the airline's own network and aircraft. */
function OpsMap({ codes }: { codes: string[] }) {
  const airports = useView('airports');
  const map = useView('map');
  if (!airports.data) return <div className="h-full rounded-[10px] bg-navy" />;
  return (
    <div className="relative h-full min-h-[380px] overflow-hidden rounded-[10px] border border-navy-line">
      <MapCanvas
        airports={airports.data}
        map={map.data}
        layers={{ competitorRoutes: false, allAirports: false, flights: true, congestion: true, demand: false }}
        height="h-full"
        frameClass=""
        fill
        legend={false}
        fitTo={codes.length ? codes : undefined}
        fitInset={[0, 0]}
      />
      <div className="pointer-events-none absolute left-3 top-3 z-[2] rounded-[8px] border border-navy-line bg-navy/90 px-3 py-1.5">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <span className="live-dot" /> Flight tracking
        </div>
        <div className="text-[11px] text-navy-dim">Own network with airport congestion</div>
      </div>
    </div>
  );
}

/** Weather, congestion and disruption at the stations the airline serves. */
function Stations({ codes }: { codes: string[] }) {
  const { goto } = useGame();
  const { data } = useView('airports');
  const rows = (data ?? []).filter((a) => codes.includes(a.code)).sort((a, b) => Number(b.closed || b.strike) - Number(a.closed || a.strike) || b.congestion - a.congestion);
  return (
    <Card title="Station conditions" actions={<span className="text-xs text-ink-4">{rows.length} stations</span>} bodyClass="p-0 max-h-[260px] overflow-y-auto">
      {rows.length === 0 ? (
        <div className="p-3 text-sm text-ink-3">Open routes to see conditions at your stations.</div>
      ) : (
        <table className="tbl">
          <thead>
            <tr>
              <th>Station</th>
              <th>Status</th>
              <th>Congestion</th>
              <th className="num">Weather risk</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.code} className="clickable" onClick={() => goto('airports', a.code)}>
                <td>
                  <span className="font-mono font-semibold">{a.code}</span> <span className="muted">{a.city}</span>
                </td>
                <td className={!a.open || a.closed ? 'text-bad' : a.strike ? 'text-warn' : 'text-good'}>{!a.open ? 'Not open' : a.closed ? 'Weather closure' : a.strike ? 'Strike' : 'Operating'}</td>
                <td className="min-w-[90px]">
                  <Bar2 value={a.congestion} max={1} tone={a.congestion > 0.8 ? 'bg-bad' : a.congestion > 0.6 ? 'bg-warn' : 'bg-good'} />
                </td>
                <td className={`num ${a.weatherRisk > 0.5 ? 'text-warn' : ''}`}>{pct(a.weatherRisk)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

/** Company dispatch policy: default cost index and discretionary extra fuel. */
function DispatchPolicy({ policy }: { policy: { costIndex: number; extraFuelMin: number } }) {
  const cmd = useCommand();
  const [ci, setCi] = useState(policy.costIndex);
  const [extra, setExtra] = useState(policy.extraFuelMin);
  const changed = ci !== policy.costIndex || extra !== policy.extraFuelMin;
  return (
    <Card title="Dispatch policy" actions={<span className="text-xs text-ink-4">new flight plans</span>} bodyClass="p-3 space-y-2">
      <label className="block text-xs text-ink-3">
        Default cost index <span className="font-mono text-ink">{ci}</span>
        <input type="range" min={0} max={100} value={ci} onChange={(e) => setCi(Number(e.target.value))} className="w-full" />
        <span className="flex justify-between text-[10.5px] text-ink-4">
          <span>Economy cruise</span>
          <span>Fast cruise</span>
        </span>
      </label>
      <label className="block text-xs text-ink-3">
        Discretionary extra fuel <span className="font-mono text-ink">{extra} min</span>
        <input type="range" min={0} max={60} step={5} value={extra} onChange={(e) => setExtra(Number(e.target.value))} className="w-full" />
      </label>
      <p className="text-[11px] text-ink-4">Extra fuel adds weight and burn on every flight. Weather extra fuel is added automatically when the destination forecast is poor.</p>
      <button className="btn btn-primary btn-sm w-full" disabled={!changed || cmd.pending} onClick={() => cmd.run({ type: 'dispatch.policy', costIndex: ci, extraFuelMin: extra })}>
        Save policy
      </button>
    </Card>
  );
}

/** Aircraft currently flying, with progress, and aircraft in the hangar. */
function AirborneList({ flights, onOpen }: { flights: Flight[]; onOpen: (f: Flight) => void }) {
  const { goto } = useGame();
  const fleet = useView('fleet');
  const air = flights.filter((f) => f.status === 'airborne');
  const shop = (fleet.data ?? []).filter((a) => a.status === 'maintenance' || a.status === 'refit' || a.status === 'grounded' || a.cCheckDue);
  return (
    <Card title={<span className="inline-flex items-center gap-2"><span className="live-dot" /> In the air</span>} actions={<span className="text-xs text-ink-4 tabular-nums">{air.length}</span>} bodyClass="p-2">
      {air.length === 0 ? (
        <Photo k="runway_night" small className="h-[92px] rounded-[6px]">
          <div className="absolute inset-0 scrim-b" />
          <div className="absolute inset-x-2.5 bottom-2 z-[1] text-sm text-white">No aircraft airborne this hour.</div>
        </Photo>
      ) : (
        <div className="space-y-1.5 max-h-[230px] overflow-y-auto">
          {air.map((f) => (
            <button key={f.id} onClick={() => onOpen(f)} className="flex w-full items-center gap-2.5 rounded-[6px] border border-line-2 p-1.5 text-left cursor-pointer hover:bg-hover">
              <Photo k={aircraftPhotoKey(f.model, '')} small credit={false} className="h-[40px] w-[62px] shrink-0 rounded-[4px]" />
              <div className="min-w-0 flex-1">
                <div className="flex justify-between text-xs">
                  <span className="font-mono font-semibold text-ink">{f.flightNo} · {f.from}–{f.to}</span>
                  <span className="tabular-nums text-ink-3">ETA {f.eta}</span>
                </div>
                <div className="text-[11px] text-ink-4 truncate">{f.registration} · {f.model} · {num(f.pax)} pax</div>
                <div className="mt-0.5 h-[4px] rounded-full bg-line-2">
                  <div className="h-full rounded-full bg-flight" style={{ width: `${f.progress * 100}%` }} />
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
      <div className="mt-2 border-t border-line-2 pt-2">
        <div className="micro mb-1">Maintenance</div>
        {shop.length === 0 ? (
          <div className="text-xs text-ink-3">No aircraft in the hangar or due a C-check.</div>
        ) : (
          shop.map((a) => (
            <button key={a.id} onClick={() => goto('fleet', a.id)} className="flex w-full justify-between text-xs py-0.5 cursor-pointer hover:text-accent">
              <span className="font-mono">{a.registration}</span>
              <span className={a.status === 'grounded' ? 'text-bad' : 'text-warn'}>{a.status === 'active' ? 'C-check due' : `${a.status}${a.statusUntil ? ` until ${a.statusUntil}` : ''}`}</span>
            </button>
          ))
        )}
      </div>
    </Card>
  );
}

export function Operations() {
  const now = useNow(30_000);
  const { data } = useView('operations');
  const [tab, setTab] = useState<'boards' | 'timeline'>('boards');
  const [base, setBase] = useState<string>('all');
  if (!data) return <Spinner />;
  const s = data.summary;
  const flights = base === 'all' ? data.flights : data.flights.filter((f) => f.from === base || f.to === base);
  const deps = flights.filter((f) => base === 'all' || f.from === base);
  const arrs = flights.filter((f) => base === 'all' || f.to === base).slice().sort((a, b) => a.etaAt - b.etaAt);
  const open = (f: Flight) => openFlightRelease(f.id);
  const codes = [...new Set([...data.bases, ...data.flights.flatMap((f) => [f.from, f.to])])].sort();
  return (
    <div className="space-y-2.5">
      <PageHero
        photo="tower"
        kicker="Operations control centre"
        title="Flight operations"
        subtitle={
          <span className="inline-flex items-center gap-2">
            <span className="live-dot" /> Live, times in UTC. Open any flight for its dispatch release, turnaround and economics.
          </span>
        }
        actions={
          <select className="input w-auto" value={base} onChange={(e) => setBase(e.target.value)}>
            <option value="all">All stations</option>
            {data.bases.map((b) => (
              <option key={b} value={b}>
                {b} only
              </option>
            ))}
          </select>
        }
      >
        <HeroStat label="In the air" value={<span className="text-[#3fd3e3]">{s.aircraft.airborne}</span>} sub="aircraft airborne" />
        <HeroStat label="On the ground" value={s.aircraft.ground} sub="active aircraft" />
        <HeroStat label="Maintenance" value={s.aircraft.maintenance} sub={`${s.aircraft.delivering} awaiting delivery`} tone={s.aircraft.maintenance ? 'text-[#f2b54b]' : undefined} />
        <HeroStat label="Flights today" value={`${s.today.landed + s.today.airborne} / ${s.today.total}`} sub="flown or in progress" />
        <HeroStat label="Delayed" value={s.today.delayed} sub="today" tone={s.today.delayed ? 'text-[#f2b54b]' : undefined} />
        <HeroStat label="Cancelled" value={s.today.cancelled} sub="today" tone={s.today.cancelled ? 'text-[#ff8a7e]' : undefined} />
        <HeroStat label="On-time rate" value={pct(data.onTimeRate, 1)} sub="all-time" tone={data.onTimeRate >= 0.8 ? 'text-[#5fd394]' : 'text-[#f2b54b]'} />
      </PageHero>
      <div className="grid gap-2.5 xl:grid-cols-[minmax(0,1fr)_400px]">
        <OpsMap codes={codes} />
        <div className="space-y-2.5">
          <AirborneList flights={data.flights} onOpen={open} />
          <Stations codes={codes} />
          <DispatchPolicy policy={data.dispatchPolicy} />
        </div>
      </div>
      <Tabs
        tabs={[
          { id: 'boards', label: 'Departures & arrivals' },
          { id: 'timeline', label: 'Aircraft timeline' },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'boards' ? (
        <div className="grid gap-2 xl:grid-cols-2">
          <Board title="Departures" flights={deps} mode="dep" onOpen={open} />
          <Board title="Arrivals" flights={arrs} mode="arr" onOpen={open} />
        </div>
      ) : (
        <Card title={`Today's rotations · ${num(flights.length)} flights`}>
          <DayTimeline flights={flights} now={now} onOpen={open} />
          <div className="flex flex-wrap gap-3 mt-3 text-xs text-ink-3">
            {Object.entries({ Scheduled: 'bg-white/12', Airborne: 'bg-flight', Landed: 'bg-good-bg border border-good-line', Delayed: 'bg-warn-bg border border-warn-line', Cancelled: 'bg-bad-bg border border-bad-line' }).map(([k, c]) => (
              <span key={k} className="inline-flex items-center gap-1.5">
                <span className={`h-2.5 w-4 rounded-[2px] ${c}`} /> {k}
              </span>
            ))}
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-px bg-bad" /> Now
            </span>
          </div>
        </Card>
      )}
    </div>
  );
}
