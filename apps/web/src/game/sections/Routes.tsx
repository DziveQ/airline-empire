import { useEffect, useMemo, useState } from 'react';
import { Plus, ArrowLeft, Calculator } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api, useCommand, useGame, useView, type ViewData } from '../../api';
import { money, num, pct, tone } from '../../format';
import { Card, PageHeader, Spinner, Empty, Stat, KV, ConfirmButton, Field, NumberLine, MoneyArea, Badge, Donut, SimpleBars, C } from '../../ui';
import { AirlineLogo } from '../../art/AirlineLogo';
import { MapCanvas } from '../MapCanvas';
import type { SectionProps } from '../Shell';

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
      <PageHeader
        title="Routes"
        subtitle={`${rows.length} routes · last 7 days: ${money(total.rev)} revenue, ${money(total.rev - total.cost, { sign: true })} flight profit, ${num(total.pax)} passengers`}
        actions={
          <button className="btn-primary" onClick={() => goto('routes', 'new')}>
            <Plus size={16} /> Plan new route
          </button>
        }
      />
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
      <p className="text-xs text-ink-4">Route profit is flight-level (revenue minus fuel, fees, handling, catering, maintenance and distribution). Leases, salaries and overheads are company-level costs shown in Finance.</p>
    </div>
  );
}

// ------------------------------------------------------------------ Planner

type Estimate = {
  distanceKm: number;
  blockMin: number;
  rotationHours: number;
  feasible: boolean;
  reason?: string;
  marketDailyPax: number;
  segments: Record<string, number>;
  expectedDailyPax: number;
  seatsPerDay: number;
  loadFactor: number;
  revenueWeek: number;
  flightCostWeek: number;
  ownershipWeek: number;
  crewWeek: number;
  profitWeek: number;
  breakEvenLoadFactor: number;
  prices: { F: number; J: number; Y: number; cargo: number };
  competitors: { companyId: string; name: string; code: string; color: string; weeklyFlights: number; seatsPerWeek: number; prices: { F: number; J: number; Y: number }; isYou: boolean }[];
  accuracy: number;
};

const SEG_LABEL: Record<string, string> = { premium: 'Premium (F)', businessJ: 'Business (J)', leisureJ: 'Premium leisure (J)', businessY: 'Business (Y)', leisureY: 'Leisure (Y)', budget: 'Budget (Y)' };

function RoutePlanner({ initialDest }: { initialDest?: string }) {
  const { worldId, goto } = useGame();
  const airports = useView('airports');
  const fleet = useView('fleet');
  const market = useView('market');
  const hubs = useView('hubs');
  const cmd = useCommand();
  const bases = hubs.data?.bases.map((b) => b.airport) ?? [];
  const [origin, setOrigin] = useState('');
  const [dest, setDest] = useState(initialDest ?? '');
  const [search, setSearch] = useState('');
  const [modelId, setModelId] = useState('');
  const [aircraftId, setAircraftId] = useState('');
  const [freq, setFreq] = useState(7);
  const [prices, setPrices] = useState<{ F: number; J: number; Y: number; cargo: number } | null>(null);

  useEffect(() => {
    if (!origin && bases.length) setOrigin(bases[0]);
  }, [bases, origin]);
  useEffect(() => {
    if (!modelId && fleet.data?.length) setModelId(fleet.data[0].modelId);
    else if (!modelId && market.data) setModelId(market.data.newAircraft.find((m) => m.allowed && m.category === 'narrowbody')?.id ?? '');
  }, [fleet.data, market.data, modelId]);

  const aircraftOfModel = (fleet.data ?? []).filter((a) => a.modelId === modelId);
  const chosenAircraft = aircraftOfModel.find((a) => a.id === aircraftId);
  const config = chosenAircraft?.config ?? aircraftOfModel[0]?.config;
  const ready = !!(origin && dest && modelId && origin !== dest);

  const est = useQuery({
    queryKey: ['estimate', worldId, origin, dest, modelId, freq, prices, config],
    queryFn: () => api<Estimate>(`/worlds/${worldId}/estimate`, { body: { origin, destination: dest, modelId, weeklyRoundTrips: freq, prices: prices ?? undefined, config } }),
    enabled: ready,
    retry: false,
  });
  const destDetail = useView('airport', dest || undefined, !!dest);
  const openCost = destDetail.data?.routeCostFrom.find((x) => x.base === origin)?.cost;

  const destList = useMemo(() => {
    const q = search.toLowerCase();
    return (airports.data ?? [])
      .filter((a) => a.code !== origin && a.open && (!q || `${a.code} ${a.city} ${a.name} ${a.countryName}`.toLowerCase().includes(q)))
      .sort((a, b) => b.size - a.size)
      .slice(0, 40);
  }, [airports.data, search, origin]);

  if (!airports.data || !fleet.data || !market.data || !hubs.data) return <Spinner />;
  const e = est.data;
  const models = market.data.newAircraft.filter((m) => m.allowed);
  const ownModels = new Set(fleet.data.map((a) => a.modelId));

  const open = async (assign: boolean) => {
    const r = await cmd.run({ type: 'route.open', origin, destination: dest });
    if (!r.ok) return;
    const routeId = r.data!.routeId as string;
    if (prices) await cmd.run({ type: 'route.setPrices', routeId, F: prices.F, J: prices.J, Y: prices.Y, cargo: prices.cargo }, { quiet: true });
    if (assign && aircraftId) await cmd.run({ type: 'schedule.add', aircraftId, routeId, count: freq });
    goto('routes', routeId);
  };

  return (
    <div className="space-y-2">
      <PageHeader
        title="Plan new route"
        subtitle="Estimates use the same demand model as the live simulation, with forecasting noise that shrinks as you research."
        actions={
          <button className="btn-ghost" onClick={() => goto('routes')}>
            <ArrowLeft size={16} /> Routes
          </button>
        }
      />
      <div className="grid gap-2 xl:grid-cols-[380px_1fr]">
        <Card title="Route">
          <div className="space-y-2">
            <Field label="Origin (your bases)">
              <select className="input" value={origin} onChange={(ev) => setOrigin(ev.target.value)}>
                {bases.map((b) => (
                  <option key={b} value={b}>
                    {b} - {airports.data!.find((a) => a.code === b)?.city}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Destination">
              <input className="input mb-2" placeholder="Search airports..." value={search} onChange={(ev) => setSearch(ev.target.value)} />
              <div className="max-h-48 overflow-y-auto border border-line">
                {destList.map((a) => (
                  <button key={a.code} onClick={() => setDest(a.code)} className={`w-full flex justify-between px-3 py-1.5 text-sm text-left cursor-pointer hover:bg-hover ${dest === a.code ? 'bg-sel text-accent' : ''}`}>
                    <span>
                      <span className="font-mono">{a.code}</span> {a.city}
                    </span>
                    <span className="muted text-xs">{a.countryName}</span>
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Aircraft type">
              <select className="input" value={modelId} onChange={(ev) => { setModelId(ev.target.value); setAircraftId(''); }}>
                {[...models].sort((a, b) => Number(ownModels.has(b.id)) - Number(ownModels.has(a.id))).map((m) => (
                  <option key={m.id} value={m.id}>
                    {ownModels.has(m.id) ? '★ ' : ''}
                    {m.name} ({num(m.rangeKm)} km)
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Assign aircraft (optional)" hint="Pick one of your aircraft to schedule it immediately.">
              <select className="input" value={aircraftId} onChange={(ev) => setAircraftId(ev.target.value)}>
                <option value="">- none -</option>
                {aircraftOfModel.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.registration} · {a.base} · {pct(a.utilization)} used
                  </option>
                ))}
              </select>
            </Field>
            <Field label={`Weekly round trips: ${freq}`}>
              <input type="range" min={1} max={28} value={freq} onChange={(ev) => setFreq(Number(ev.target.value))} className="w-full accent-[#2c5d93]" />
            </Field>
            {e && (
              <div className="grid grid-cols-4 gap-2">
                {(['Y', 'J', 'F', 'cargo'] as const).map((k) => (
                  <Field key={k} label={k === 'cargo' ? 'Cargo ¢/kg' : `${k} fare $`}>
                    <input
                      className="input px-2"
                      type="number"
                      value={k === 'cargo' ? (prices ?? e.prices).cargo : Math.round((prices ?? e.prices)[k] / 100)}
                      onChange={(ev) => {
                        const base = prices ?? e.prices;
                        const v = Math.max(0, Number(ev.target.value) || 0);
                        setPrices({ ...base, [k]: k === 'cargo' ? Math.round(v) : Math.round(v * 100) });
                      }}
                    />
                  </Field>
                ))}
              </div>
            )}
            {prices && (
              <button className="text-xs text-accent cursor-pointer" onClick={() => setPrices(null)}>
                Reset to recommended prices
              </button>
            )}
          </div>
        </Card>
        <div className="space-y-2">
          <MapCanvas airports={airports.data} showCompetitors={false} showAllAirports={false} selected={dest || null} onSelect={(c) => c && c !== origin && setDest(c)} highlight={ready ? [[origin, dest]] : []} height="h-[300px]" legend={false} fitTo={origin ? [origin] : undefined} />
          {!ready ? (
            <Card>
              <Empty>
                <Calculator className="inline mr-1" size={16} /> Choose a destination to see the estimate.
              </Empty>
            </Card>
          ) : est.isLoading ? (
            <Spinner label="Estimating..." />
          ) : est.error ? (
            <Card>
              <div className="text-bad text-sm">{est.error.message}</div>
            </Card>
          ) : e ? (
            <>
              {!e.feasible && <div className="card p-2 border-bad-line text-bad text-sm">Not feasible: {e.reason}</div>}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <Stat label="Distance / block" value={`${num(e.distanceKm)} km`} sub={`${Math.floor(e.blockMin / 60)}h ${Math.round(e.blockMin % 60)}m block · ${e.rotationHours.toFixed(1)}h rotation`} />
                <Stat label="Market (daily, both ways)" value={num(e.marketDailyPax)} sub={`You capture ~${num(e.expectedDailyPax)} pax/day`} />
                <Stat label="Expected load factor" value={pct(e.loadFactor)} sub={`Break-even ${pct(Math.min(1.5, e.breakEvenLoadFactor))}`} tone={e.loadFactor >= e.breakEvenLoadFactor ? 'text-good' : 'text-bad'} />
                <Stat label="Profit / week" value={money(e.profitWeek, { sign: true })} tone={tone(e.profitWeek)} sub={`Accuracy ±${pct(1 - e.accuracy)}`} />
              </div>
              <div className="grid gap-2 lg:grid-cols-2">
                <Card title="Weekly economics">
                  <KV k="Revenue" v={money(e.revenueWeek)} />
                  <KV k="Flight costs (fuel, fees, handling, maintenance...)" v={money(-e.flightCostWeek)} />
                  <KV k="Aircraft ownership (lease-equivalent)" v={money(-e.ownershipWeek)} />
                  <KV k="Crew" v={money(-e.crewWeek)} />
                  <KV k={<span className="font-semibold text-ink">Profit</span>} v={<span className={tone(e.profitWeek)}>{money(e.profitWeek, { sign: true })}</span>} />
                  <KV k="One-time route opening cost" v={openCost === undefined ? '-' : money(openCost)} />
                  <KV k="Recommended fares (Y / J / F)" v={`${money(e.prices.Y)} / ${money(e.prices.J)} / ${money(e.prices.F)}`} />
                </Card>
                <Card title="Demand by segment (daily)">
                  {Object.entries(e.segments).map(([k, v]) => (
                    <KV key={k} k={SEG_LABEL[k] ?? k} v={num(v)} />
                  ))}
                </Card>
              </div>
              <Card title="Competition on this market">
                {e.competitors.length === 0 ? (
                  <div className="text-sm text-ink-3">No simulated airline flies this route directly (incumbent carriers still take part of the market).</div>
                ) : (
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Airline</th>
                        <th className="num">Weekly flights</th>
                        <th className="num">Seats/week</th>
                        <th className="num">Y</th>
                        <th className="num">J</th>
                      </tr>
                    </thead>
                    <tbody>
                      {e.competitors.map((c) => (
                        <tr key={c.companyId}>
                          <td>
                            <span className="inline-block h-2 w-2 mr-2" style={{ background: c.color }} />
                            {c.name} {c.isYou && <Badge tone="blue">You</Badge>}
                          </td>
                          <td className="num">{c.weeklyFlights}</td>
                          <td className="num">{num(c.seatsPerWeek)}</td>
                          <td className="num">{money(c.prices.Y)}</td>
                          <td className="num">{money(c.prices.J)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Card>
              <div className="flex flex-wrap justify-end gap-2">
                <button className="btn-ghost" disabled={cmd.pending || !e.feasible} onClick={() => open(false)}>
                  Open route only
                </button>
                <button className="btn-primary" disabled={cmd.pending || !e.feasible || !aircraftId} onClick={() => open(true)} title={aircraftId ? undefined : 'Select an aircraft to assign'}>
                  Open route & schedule {freq}x weekly
                </button>
              </div>
            </>
          ) : null}
        </div>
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
