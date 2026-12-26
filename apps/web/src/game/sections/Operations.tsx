import { useMemo, useState } from 'react';
import { useGame, useView, type ViewData } from '../../api';
import { num, pct } from '../../format';
import { Card, Kpi, PageHeader, Spinner, Empty, Tabs } from '../../ui';

type Flight = ViewData['operations']['flights'][number];

const STATUS: Record<string, { label: string; cls: string }> = {
  scheduled: { label: 'Scheduled', cls: 'text-navy-text' },
  delayed: { label: 'Delayed', cls: 'text-[#f2b54b]' },
  airborne: { label: 'Airborne', cls: 'text-[#4fd6e5]' },
  landed: { label: 'Landed', cls: 'text-[#6fd39a]' },
  cancelled: { label: 'Cancelled', cls: 'text-[#ff8a7a]' },
};

function statusText(f: Flight): { label: string; cls: string } {
  if (f.status === 'scheduled' && f.delayMin > 0) return { label: `Delayed ${f.etd}`, cls: STATUS.delayed.cls };
  if (f.status === 'airborne' && f.delayMin > 0) return { label: `Airborne +${f.delayMin}m`, cls: STATUS.airborne.cls };
  return STATUS[f.status] ?? STATUS.scheduled;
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
                    <td className="px-2 text-right tabular-nums text-navy-text">{f.seats ? pct(f.status === 'scheduled' || f.status === 'delayed' ? 0 : f.pax / f.seats) : '-'}</td>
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
function DayTimeline({ flights, hour, onOpen }: { flights: Flight[]; hour: number; onOpen: (f: Flight) => void }) {
  const byAc = useMemo(() => {
    const m = new Map<string, Flight[]>();
    for (const f of flights) m.set(f.registration, [...(m.get(f.registration) ?? []), f]);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [flights]);
  if (!byAc.length) return <Empty>No flights scheduled today.</Empty>;
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const color: Record<string, string> = { scheduled: 'bg-[#c9d6e6] text-ink-2', delayed: 'bg-warn-bg text-warn border border-warn-line', airborne: 'bg-flight text-white', landed: 'bg-good-bg text-good border border-good-line', cancelled: 'bg-bad-bg text-bad line-through border border-bad-line' };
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
                  const start = toMin(f.etd);
                  let end = start + Math.max(20, toMin(f.eta) - toMin(f.etd) + (toMin(f.eta) < toMin(f.etd) ? 1440 : 0));
                  end = Math.min(end, 1440);
                  return (
                    <button
                      key={f.id}
                      title={`${f.flightNo} ${f.from}-${f.to} ${f.etd}-${f.eta} · ${STATUS[f.status]?.label ?? f.status}`}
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

export function Operations() {
  const { goto } = useGame();
  const { data } = useView('operations');
  const [tab, setTab] = useState<'boards' | 'timeline'>('boards');
  const [base, setBase] = useState<string>('all');
  if (!data) return <Spinner />;
  const s = data.summary;
  const flights = base === 'all' ? data.flights : data.flights.filter((f) => f.from === base || f.to === base);
  const deps = flights.filter((f) => base === 'all' || f.from === base);
  const arrs = flights.filter((f) => base === 'all' || f.to === base).slice().sort((a, b) => a.arrTick - b.arrTick);
  const open = (f: Flight) => goto('fleet', f.aircraftId);
  return (
    <div className="space-y-2">
      <PageHeader
        title="Flight operations"
        subtitle={
          <span className="inline-flex items-center gap-2">
            <span className="live-dot" /> Operations control for {data.clock.label}. Boards update every simulated hour.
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
      />
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-2">
        <Kpi label="In the air" value={<span className="text-flight">{s.aircraft.airborne}</span>} sub="aircraft airborne" />
        <Kpi label="On the ground" value={s.aircraft.ground} sub="active aircraft" />
        <Kpi label="Maintenance" value={s.aircraft.maintenance} sub={`${s.aircraft.delivering} awaiting delivery`} tone={s.aircraft.maintenance ? 'text-warn' : undefined} />
        <Kpi label="Flights today" value={`${s.today.landed + s.today.airborne} / ${s.today.total}`} sub="flown or in progress" />
        <Kpi label="Delayed" value={s.today.delayed} sub="today" tone={s.today.delayed ? 'text-warn' : undefined} />
        <Kpi label="Cancelled" value={s.today.cancelled} sub="today" tone={s.today.cancelled ? 'text-bad' : undefined} />
        <Kpi label="On-time rate" value={pct(data.onTimeRate, 1)} sub="all-time" tone={data.onTimeRate >= 0.8 ? 'text-good' : 'text-warn'} />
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
          <DayTimeline flights={flights} hour={data.clock.hour + 0.5} onOpen={open} />
          <div className="flex flex-wrap gap-3 mt-3 text-xs text-ink-3">
            {Object.entries({ Scheduled: 'bg-[#c9d6e6]', Airborne: 'bg-flight', Landed: 'bg-good-bg border border-good-line', Delayed: 'bg-warn-bg border border-warn-line', Cancelled: 'bg-bad-bg border border-bad-line' }).map(([k, c]) => (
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
