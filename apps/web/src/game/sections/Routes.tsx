import { useEffect, useMemo, useState } from 'react';
import { Plus, ArrowLeft } from 'lucide-react';
import { useCommand, useGame, useView, type ViewData } from '../../api';
import { money, num, pct, tone } from '../../format';
import { Card, PageHeader, PageHero, HeroStat, Spinner, Empty, Stat, KV, ConfirmButton, Field, NumberLine, MoneyArea, Badge, Donut, SimpleBars, C } from '../../ui';
import { AirlineLogo } from '../../art/AirlineLogo';
import { MapCanvas } from '../MapCanvas';
import type { SectionProps } from '../Shell';
import { RoutePlanner } from './RoutePlanner';

export function Routes({ param }: SectionProps) {
  if (param?.startsWith('new')) return <RoutePlanner initialDest={param.split(':')[1]} />;
  if (param) return <RouteDetail id={param} />;
  return <RouteList />;
}

type SortKey = 'profit7' | 'loadFactor' | 'revenue7' | 'distanceKm' | 'weeklyFlights';

function RouteList() {
  const { goto } = useGame();
  const { data } = useView('routes');
  const [sort, setSort] = useState<SortKey>('profit7');
  if (!data) return <Spinner />;
  const rows = [...data].sort((a, b) => (b[sort] as number) - (a[sort] as number));
  const total = rows.reduce((s, r) => ({ rev: s.rev + r.revenue7, cost: s.cost + r.cost7, pax: s.pax + r.pax7 }), { rev: 0, cost: 0, pax: 0 });
  const th = (k: SortKey, label: string) => (
    <th className="num cursor-pointer hover:text-ink" onClick={() => setSort(k)}>
      {label}
      {sort === k ? ' ▾' : ''}
    </th>
  );
  return (
    <div className="space-y-2">
      <PageHero
        photo="landing"
        kicker="Network planning"
        title="Routes"
        subtitle="Every route you fly with its traffic, fares and flight-level profit."
        actions={
          <button className="btn-primary" onClick={() => goto('routes', 'new')}>
            <Plus size={16} /> Plan new route
          </button>
        }
      >
        <HeroStat label="Routes" value={rows.length} sub={`${rows.filter((r) => r.weeklyFlights === 0).length} without aircraft`} />
        <HeroStat label="Revenue · 7 days" value={money(total.rev)} />
        <HeroStat label="Flight profit · 7 days" value={money(total.rev - total.cost, { sign: true })} tone={total.rev >= total.cost ? 'text-[#5fd394]' : 'text-[#ff8a7e]'} />
        <HeroStat label="Passengers · 7 days" value={num(total.pax)} />
        <HeroStat label="Weekly round trips" value={num(rows.reduce((s2, r) => s2 + r.weeklyFlights, 0))} />
      </PageHero>
      <Card bodyClass="overflow-x-auto">
        {rows.length === 0 ? (
          <Empty>You do not fly any routes yet. Plan your first route to start earning.</Empty>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Route</th>
                {th('distanceKm', 'Distance')}
                {th('weeklyFlights', 'Weekly RT')}
                <th className="num">Aircraft</th>
                <th className="num">Y fare</th>
                {th('loadFactor', 'Load factor')}
                <th className="num">Pax 7d</th>
                {th('revenue7', 'Revenue 7d')}
                {th('profit7', 'Profit 7d')}
                <th className="num">Rivals</th>
                <th className="num">Satisfaction</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => goto('routes', r.id)}>
                  <td>
                    <span className="font-mono font-semibold">
                      {r.origin}-{r.destination}
                    </span>{' '}
                    <span className="muted text-xs">
                      {r.originCity} - {r.destinationCity}
                    </span>
                    {r.weeklyFlights === 0 && (
                      <span className="ml-2">
                        <Badge tone="amber">No aircraft</Badge>
                      </span>
                    )}
                  </td>
                  <td className="num">{num(r.distanceKm)} km</td>
                  <td className="num">{r.weeklyFlights}</td>
                  <td className="num">{r.aircraft}</td>
                  <td className="num">{money(r.prices.Y)}</td>
                  <td className={`num ${r.loadFactor < 0.6 ? 'text-warn' : ''}`}>{pct(r.loadFactor)}</td>
                  <td className="num">{num(r.pax7)}</td>
                  <td className="num">{money(r.revenue7)}</td>
                  <td className={`num ${tone(r.profit7)}`}>{money(r.profit7, { sign: true })}</td>
                  <td className="num">{r.competitors}</td>
                  <td className="num">{num(r.satisfaction)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {rows.length > 0 && <NetworkStrip />}
      <p className="text-xs text-ink-4">Route profit is flight-level (revenue minus fuel, fees, handling, catering, maintenance and distribution). Leases, salaries and overheads are company-level costs shown in Finance.</p>
    </div>
  );
}

/** The airline's own route network on the map, under the route table. */
function NetworkStrip() {
  const { goto } = useGame();
  const airports = useView('airports');
  const map = useView('map');
  const codes = useMemo(() => {
    const set = new Set<string>();
    for (const r of map.data?.routes ?? []) if (r.own) { set.add(r.origin); set.add(r.destination); }
    return [...set].sort();
  }, [map.data]);
  if (!airports.data) return null;
  return (
    <div className="relative h-[380px] overflow-hidden rounded-[10px] border border-navy-line">
      <MapCanvas airports={airports.data} map={map.data} layers={{ competitorRoutes: true, allAirports: false, flights: true, congestion: false, demand: false }} height="h-full" frameClass="" fill legend={false} fitTo={codes.length ? codes : undefined} fitInset={[0, 0]} onSelectRoute={(r) => r?.own && goto('routes', r.id)} />
      <div className="pointer-events-none absolute left-3 top-3 z-[2] rounded-[8px] border border-navy-line bg-navy/90 px-3 py-1.5">
        <div className="text-sm font-semibold text-white">Your network</div>
        <div className="text-[11px] text-navy-dim">Green routes are profitable, red are losing money, grey are rivals</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Detail

function RouteDetail({ id }: { id: string }) {
  const { goto } = useGame();
  const { data: r, error } = useView('route', id);
  const airports = useView('airports');
  const cmd = useCommand();
  if (error) return <Empty>Route not found (it may have been closed).</Empty>;
  if (!r) return <Spinner />;
  const c = r.costs30;
  const costRows = [
    { label: 'Fuel & carbon', value: c.fuel, color: '#c98a12' },
    { label: 'Airport, navigation & handling', value: c.fees, color: '#2a66ad' },
    { label: 'Maintenance', value: c.maint, color: '#6a52b8' },
    { label: 'Catering', value: c.service, color: '#12a4b6' },
    { label: 'Other direct', value: c.other, color: '#8a919b' },
  ].filter((x) => x.value > 0);
  const h = Math.floor(r.blockMin / 60);
  return (
    <div className="space-y-2">
      <section className="hero">
        <div className="grid lg:grid-cols-[1fr_1.1fr]">
          <div className="p-4 lg:p-5 flex flex-col min-h-[220px]">
            <button className="self-start inline-flex items-center gap-1 text-xs text-navy-dim hover:text-white cursor-pointer mb-2" onClick={() => goto('routes')}>
              <ArrowLeft size={13} /> Routes
            </button>
            <div className="micro text-navy-dim">Route profile</div>
            <h1 className="text-2xl font-semibold tracking-[-0.01em] font-mono">
              {r.origin} <span className="text-navy-dim">⇄</span> {r.destination}
            </h1>
            <div className="text-sm text-navy-text">
              {r.originCity} to {r.destinationCity}
            </div>
            <div className="mt-3 grid grid-cols-3 gap-px rounded-[6px] overflow-hidden bg-navy-line border border-navy-line">
              {[
                ['Distance', `${num(r.distanceKm)} km`],
                ['Block time', `${h}h ${String(r.blockMin % 60).padStart(2, '0')}m`],
                ['Weekly', `${r.weeklyFlights} round trips`],
              ].map(([k, v]) => (
                <div key={k} className="bg-navy-2 px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-[0.07em] text-navy-dim">{k}</div>
                  <div className="text-base font-semibold tabular-nums">{v}</div>
                </div>
              ))}
            </div>
            <div className="mt-auto pt-3 flex gap-1.5">
              <ConfirmButton className="inline-flex items-center h-[24px] px-2 rounded-[5px] text-xs font-medium border border-[#ff8a7a]/60 text-[#ff8a7a] hover:bg-white/10 cursor-pointer" confirmText="Close route & cancel schedules?" onConfirm={async () => (await cmd.run({ type: 'route.close', routeId: r.id })).ok && goto('routes')}>
                Close route
              </ConfirmButton>
            </div>
          </div>
          <div className="border-t lg:border-t-0 lg:border-l border-navy-line">
            {airports.data && <MapCanvas airports={airports.data} showCompetitors={false} showAllAirports={false} highlight={[[r.origin, r.destination]]} selected={null} height="h-full min-h-[220px]" legend={false} fitTo={[r.origin, r.destination]} />}
          </div>
        </div>
      </section>
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
        <Stat label="Weekly round trips" value={r.weeklyFlights} sub={`${r.aircraft} aircraft`} />
        <Stat label="Load factor (7d)" value={pct(r.loadFactor)} />
        <Stat label="Passengers (7d)" value={num(r.pax7)} />
        <Stat label="Revenue (7d)" value={money(r.revenue7)} />
        <Stat label="Flight profit (7d)" value={money(r.profit7, { sign: true })} tone={tone(r.profit7)} />
        <Stat label="Satisfaction" value={num(r.satisfaction)} sub={`${r.competitors.filter((c) => !c.isYou).length} competitor(s)`} />
      </div>
      <div className="grid gap-2 xl:grid-cols-[1.4fr_1fr]">
        <Card title={`Direct costs · last ${c.days} days`}>
          {costRows.length ? (
            <>
              <Donut data={costRows} height={140} centerValue={money(c.total)} centerLabel="Cost" />
              <div className="mt-3 pt-2 border-t border-line-2 grid grid-cols-3 gap-2">
                <div>
                  <div className="micro">Revenue</div>
                  <div className="text-base font-semibold tabular-nums">{money(c.revenue)}</div>
                </div>
                <div>
                  <div className="micro">Direct cost</div>
                  <div className="text-base font-semibold tabular-nums">{money(c.total)}</div>
                </div>
                <div>
                  <div className="micro">Flight profit</div>
                  <div className={`text-base font-semibold tabular-nums ${tone(c.revenue - c.total)}`}>{money(c.revenue - c.total, { sign: true })}</div>
                </div>
              </div>
              <p className="text-xs text-ink-4 mt-2">Crew salaries, leases and overheads are company-wide costs and appear in Finance, not here.</p>
            </>
          ) : (
            <Empty>No flights flown yet.</Empty>
          )}
        </Card>
        <Card title="Demand by segment (daily, both ways)">
          <SimpleBars data={r.segments.map((x) => ({ label: x.label, daily: Math.round(x.daily) }))} series={[{ key: 'daily', label: 'Passengers/day', color: C.pax }]} height={170} />
          <KV k="Cargo market" v={`${num(r.cargoDailyKg)} kg/day`} />
        </Card>
      </div>
      <div className="grid gap-2 xl:grid-cols-2">
        <PriceEditor r={r} />
        <AssignAircraft r={r} />
      </div>
      <div className="grid gap-2 xl:grid-cols-2">
        <Card title="Load factor history">
          {r.history.length < 2 ? <Empty>No flights yet.</Empty> : <NumberLine data={r.history} series={[{ key: 'loadFactor', label: 'Load factor', color: C.lf }]} format={(v) => pct(v)} />}
        </Card>
        <Card title="Daily revenue & profit">
          {r.history.length < 2 ? (
            <Empty>No flights yet.</Empty>
          ) : (
            <MoneyArea
              data={r.history}
              series={[
                { key: 'revenue', label: 'Revenue', color: C.revenue },
                { key: 'cost', label: 'Direct cost', color: C.expenses },
                { key: 'profit', label: 'Profit', color: C.profit },
              ]}
            />
          )}
        </Card>
      </div>
      <Card title="Competitors">
        {r.competitors.length === 0 ? (
          <div className="text-sm text-ink-3">No direct competition.</div>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Airline</th>
                <th className="num">Weekly flights</th>
                <th className="num">Seats/week</th>
                <th className="num">Y</th>
                <th className="num">J</th>
                <th className="num">F</th>
              </tr>
            </thead>
            <tbody>
              {r.competitors.map((c) => (
                <tr key={c.companyId}>
                  <td>
                    <span className="inline-flex items-center gap-2">
                      <AirlineLogo code={c.code} color={c.color} size={18} />
                      {c.name} {c.isYou && <Badge tone="blue">You</Badge>}
                    </span>
                  </td>
                  <td className="num">{c.weeklyFlights}</td>
                  <td className="num">{num(c.seatsPerWeek)}</td>
                  <td className="num">{money(c.prices.Y)}</td>
                  <td className="num">{money(c.prices.J)}</td>
                  <td className="num">{money(c.prices.F)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function PriceEditor({ r }: { r: ViewData['route'] }) {
  const cmd = useCommand();
  const [p, setP] = useState({ F: r.prices.F / 100, J: r.prices.J / 100, Y: r.prices.Y / 100, cargo: r.prices.cargo });
  useEffect(() => setP({ F: r.prices.F / 100, J: r.prices.J / 100, Y: r.prices.Y / 100, cargo: r.prices.cargo }), [r.prices.F, r.prices.J, r.prices.Y, r.prices.cargo]);
  return (
    <Card title="Pricing">
      <div className="space-y-2">
        {(['Y', 'J', 'F'] as const).map((k) => (
          <div key={k} className="grid grid-cols-[60px_1fr_90px] items-center gap-2 text-sm">
            <span className="muted">{k === 'Y' ? 'Economy' : k === 'J' ? 'Business' : 'First'}</span>
            <input className="input" type="number" min={0} value={p[k]} onChange={(e) => setP({ ...p, [k]: Number(e.target.value) })} />
            <span className="text-xs muted text-right">ref {money(r.reference[k])}</span>
          </div>
        ))}
        <div className="grid grid-cols-[60px_1fr_90px] items-center gap-2 text-sm">
          <span className="muted">Cargo</span>
          <input className="input" type="number" min={0} value={p.cargo} onChange={(e) => setP({ ...p, cargo: Number(e.target.value) })} />
          <span className="text-xs muted text-right">¢/kg (ref {r.reference.cargo})</span>
        </div>
        <div className="flex items-center justify-between pt-2">
          <label className="flex items-center gap-2 text-sm text-ink-2">
            <input type="checkbox" checked={r.autoPricing} onChange={(e) => cmd.run({ type: 'route.setPrices', routeId: r.id, autoPricing: e.target.checked })} />
            Automatic pricing
          </label>
          <button
            className="btn-primary btn-sm"
            disabled={cmd.pending}
            onClick={() => cmd.run({ type: 'route.setPrices', routeId: r.id, F: Math.round(p.F * 100), J: Math.round(p.J * 100), Y: Math.round(p.Y * 100), cargo: Math.round(p.cargo) })}
          >
            Apply prices
          </button>
        </div>
        <p className="text-[11px] text-ink-4">Higher fares raise yield but push travellers to rivals, incumbents or not flying at all. Automatic pricing needs Revenue Management level 2.</p>
      </div>
    </Card>
  );
}

function AssignAircraft({ r }: { r: ViewData['route'] }) {
  const { goto } = useGame();
  const fleet = useView('fleet');
  const cmd = useCommand();
  const [aircraftId, setAircraftId] = useState('');
  const [count, setCount] = useState(7);
  const [hour, setHour] = useState(7);
  return (
    <Card title="Aircraft & schedule">
      <div className="space-y-2 mb-3">
        {r.assigned.length === 0 ? (
          <div className="text-sm text-warn">No aircraft assigned - this route has no flights.</div>
        ) : (
          r.assigned.map((a) => (
            <div key={a.id} className="flex justify-between text-sm">
              <button className="text-accent hover:underline cursor-pointer" onClick={() => goto('fleet', a.id)}>
                {a.registration}
              </button>
              <span className="muted">
                {a.model} · {a.rotations}x weekly
              </span>
            </div>
          ))
        )}
      </div>
      <div className="space-y-2 border-t border-line pt-3">
        <Field label="Aircraft">
          <select className="input" value={aircraftId} onChange={(e) => setAircraftId(e.target.value)}>
            <option value="">Select aircraft...</option>
            {(fleet.data ?? []).filter((a) => a.status !== 'delivering').map((a) => (
              <option key={a.id} value={a.id}>
                {a.registration} · {a.model} · {a.base} · {pct(a.utilization)} used
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Round trips / week">
            <input className="input" type="number" min={1} max={42} value={count} onChange={(e) => setCount(Math.max(1, Math.min(42, Number(e.target.value) || 1)))} />
          </Field>
          <Field label="Preferred departure hour">
            <input className="input" type="number" min={0} max={23} value={hour} onChange={(e) => setHour(Math.max(0, Math.min(23, Number(e.target.value) || 0)))} />
          </Field>
        </div>
        <button className="btn-primary w-full" disabled={!aircraftId || cmd.pending} onClick={() => cmd.run({ type: 'schedule.add', aircraftId, routeId: r.id, count, preferredHour: hour })}>
          Add rotations
        </button>
        <p className="text-[11px] text-ink-4">Aircraft must be based at either end of the route. The scheduler places rotations without overlaps and within the weekly utilization cap.</p>
      </div>
    </Card>
  );
}
