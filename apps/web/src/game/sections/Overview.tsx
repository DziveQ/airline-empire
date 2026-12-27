import { useMemo, useState } from 'react';
import { PlaneLanding, Wrench, Clock, Plane } from 'lucide-react';
import { useGame, useView, type ViewData } from '../../api';
import { money, num, pct, CATEGORY_LABEL } from '../../format';
import { Card, Kpi, Spinner, MoneyArea, NumberLine, ScoreBar, Bar2, Empty, Tabs, Donut, AlertList, C, SectionLabel, Badge, HeroStat } from '../../ui';
import { Photo, aircraftPhotoKey, newsPhotoKey } from '../../art/Photo';
import { MapCanvas } from '../MapCanvas';
import { FlightBoard } from '../FlightBoard';
import { AirlineLogo } from '../../art/AirlineLogo';
import { AircraftArt } from '../../art/AircraftArt';

type Dash = ViewData['dashboard'];

const NEWS_TONE: Record<string, 'blue' | 'green' | 'red' | 'amber' | 'slate' | 'violet'> = {
  economy: 'amber',
  company: 'blue',
  competitor: 'violet',
  event: 'red',
  airport: 'slate',
  industry: 'slate',
  achievement: 'green',
  warning: 'red',
};

function Headquarters({ d, fleet }: { d: Dash; fleet?: ViewData['fleet'] }) {
  const { goto } = useGame();
  const h = d.header;
  // Show the most common aircraft type in the fleet in the airline's livery.
  const flagship = useMemo(() => {
    if (!fleet?.length) return null;
    const count = new Map<string, { n: number; a: ViewData['fleet'][number] }>();
    for (const a of fleet) count.set(a.modelId, { n: (count.get(a.modelId)?.n ?? 0) + 1, a });
    return [...count.values()].sort((x, y) => y.n - x.n)[0].a;
  }, [fleet]);
  const m = d.market;
  const l30 = d.last30;
  return (
    <Photo k="apron" className="rounded-[10px] border border-navy-line min-h-[252px]" position="center 60%">
      <div className="absolute inset-0 scrim-l" />
      <div className="relative z-[1] grid min-h-[252px] lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex flex-col justify-between gap-4 p-5 min-w-0">
          <div className="flex items-center gap-4">
            <AirlineLogo code={h.code} color={h.color} size={64} />
            <div className="min-w-0">
              <div className="micro !text-[#8fb3d9]">Airline headquarters · {d.hqCity}</div>
              <h1 className="text-[30px] leading-[36px] font-semibold tracking-[-0.02em] text-white truncate">{h.name}</h1>
              <div className="text-sm text-navy-text truncate">
                <span className="font-mono">{h.code}</span> · {h.positioningLabel} carrier · Level {h.level} · {d.aircraftCount} aircraft · {d.destinations} destinations
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <HeroStat label="Cash" value={money(d.cash)} tone={d.cash < 0 ? 'text-[#ff8a7e]' : undefined} sub={`Valuation ${money(d.valuation)}`} />
            <HeroStat label="Revenue · 30 days" value={money(l30.revenue)} sub={`Yesterday ${money(d.yesterday?.revenue ?? 0)}`} />
            <HeroStat label="Net profit · 30 days" value={money(l30.profit, { sign: true })} tone={l30.profit >= 0 ? 'text-[#5fd394]' : 'text-[#ff8a7e]'} sub={`Yesterday ${money(d.yesterday?.profit ?? 0, { sign: true })}`} />
            <HeroStat label="Reputation" value={`${Math.round(h.reputation)} / 100`} sub={`Credit rating ${d.creditRating}`} />
            <HeroStat label="Market position" value={m.rank ? `#${m.rank} of ${m.of}` : 'Unranked'} sub={`${pct(m.share, 2)} passenger share`} />
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button className="btn-primary" onClick={() => goto('routes', 'new')}>
              Plan a route
            </button>
            {[
              ['Buy aircraft', 'market'],
              ['Flight operations', 'operations'],
              ['Network map', 'map'],
            ].map(([label, to]) => (
              <button key={to} className="inline-flex items-center h-[28px] px-3 rounded-[6px] text-sm font-medium border border-white/20 bg-navy-3/50 text-white hover:bg-white/10 cursor-pointer" onClick={() => goto(to)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="hidden lg:flex items-end p-4">
          {flagship ? (
            <div className="w-full rounded-[8px] border border-white/12 bg-navy-3/75 p-3">
              <AircraftArt category={flagship.category} name={flagship.model} freighter={flagship.freighter} color={h.color} code={h.code} airline={h.name} registration={flagship.registration} className="w-full h-auto" />
              <div className="mt-1 flex justify-between text-[11px] text-navy-dim">
                <span>Flagship type · your livery</span>
                <span className="text-navy-text">
                  {flagship.manufacturer} {flagship.model}
                </span>
              </div>
            </div>
          ) : (
            <div className="w-full rounded-[8px] border border-white/12 bg-navy-3/75 p-4 text-sm text-navy-text">No aircraft yet. Visit the market to lease your first jet.</div>
          )}
        </div>
      </div>
    </Photo>
  );
}

/** Own network with live aircraft, framed on the airline's airports. */
function NetworkCard({ d }: { d: Dash }) {
  const { goto } = useGame();
  const airports = useView('airports');
  const map = useView('map');
  const o = d.ops;
  const codes = useMemo(() => {
    const s = new Set<string>();
    for (const r of map.data?.routes ?? []) if (r.own) { s.add(r.origin); s.add(r.destination); }
    for (const b of map.data?.bases ?? []) if (b.own) s.add(b.airport);
    return [...s].sort();
  }, [map.data]);
  const counters = [
    { icon: Plane, label: 'In the air', value: o.aircraft.airborne, cls: 'text-[#3fd3e3]' },
    { icon: PlaneLanding, label: 'On the ground', value: o.aircraft.ground, cls: 'text-white' },
    { icon: Wrench, label: 'Maintenance', value: o.aircraft.maintenance, cls: o.aircraft.maintenance ? 'text-[#f2b54b]' : 'text-white' },
    { icon: Clock, label: 'Delayed today', value: o.today.delayed, cls: o.today.delayed ? 'text-[#f2b54b]' : 'text-white' },
  ];
  return (
    <div className="relative h-full min-h-[360px] overflow-hidden rounded-[10px] border border-navy-line">
      {airports.data && (
        <MapCanvas
          airports={airports.data}
          map={map.data}
          layers={{ competitorRoutes: false, allAirports: false, flights: true, congestion: false, demand: false }}
          height="h-full"
          frameClass=""
          fill
          legend={false}
          fitTo={codes.length ? codes : undefined}
          fitInset={[0, 0]}
        />
      )}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-[2] flex items-start justify-between gap-2 p-3">
        <div className="pointer-events-auto rounded-[8px] border border-navy-line bg-navy/90 px-3 py-1.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <span className="live-dot" /> Live network
          </div>
          <div className="text-[11px] text-navy-dim">
            {d.routeCount} routes · {o.today.landed + o.today.airborne} of {o.today.total} flights flown today
          </div>
        </div>
        <button className="pointer-events-auto btn-sm inline-flex items-center h-[24px] px-2 rounded-[5px] text-xs font-medium border border-navy-line bg-navy/90 text-navy-text hover:text-white cursor-pointer" onClick={() => goto('map')}>
          Open map
        </button>
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] flex gap-2 p-3">
        {counters.map((c) => (
          <div key={c.label} className="chip-dark !bg-navy/90 flex items-center gap-2">
            <c.icon size={14} className="text-navy-dim" />
            <div>
              <div className={`text-base font-semibold tabular-nums leading-none ${c.cls}`}>{c.value}</div>
              <div className="text-[10.5px] text-navy-dim">{c.label}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function FleetGallery({ fleet }: { fleet?: ViewData['fleet'] }) {
  const { goto } = useGame();
  const list = [...(fleet ?? [])].sort((a, b) => b.profit30 - a.profit30).slice(0, 4);
  return (
    <Card title="Fleet" actions={<button className="btn-ghost btn-sm" onClick={() => goto('fleet')}>All {fleet?.length ?? 0} aircraft</button>} bodyClass="p-2">
      {list.length === 0 ? (
        <Photo k="factory" className="h-[220px] rounded-[6px]">
          <div className="absolute inset-0 scrim-b" />
          <div className="absolute bottom-3 left-3 right-3 z-[1] text-white">
            <div className="font-semibold">No aircraft yet</div>
            <button className="btn-primary btn-sm mt-1.5" onClick={() => goto('market')}>
              Visit the aircraft market
            </button>
          </div>
        </Photo>
      ) : (
        <div className="space-y-1.5">
          {list.map((a) => (
            <button key={a.id} onClick={() => goto('fleet', a.id)} className="flex w-full items-stretch gap-2.5 rounded-[6px] border border-line-2 bg-panel p-1.5 text-left cursor-pointer hover:border-line-3 hover:bg-hover">
              <Photo k={aircraftPhotoKey(a.model, a.category)} small credit={false} className="h-[58px] w-[92px] shrink-0 rounded-[4px]" />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-mono text-sm font-semibold text-ink">{a.registration}</span>
                  <span className={`text-xs font-semibold tabular-nums ${a.profit30 >= 0 ? 'text-good' : 'text-bad'}`}>{money(a.profit30, { sign: true })}</span>
                </div>
                <div className="truncate text-xs text-ink-3">
                  {a.manufacturer} {a.model} · {a.status === 'active' ? `based ${a.base}` : a.status}
                </div>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  <MiniBar label="Condition" value={a.condition / 100} tone={a.condition < 50 ? 'bg-bad' : a.condition < 70 ? 'bg-warn' : 'bg-good'} />
                  <MiniBar label="Use" value={a.utilization} tone="bg-accent" />
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </Card>
  );
}

function MiniBar({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div>
      <div className="flex justify-between text-[10px] text-ink-4">
        <span>{label}</span>
        <span className="tabular-nums">{Math.round(value * 100)}%</span>
      </div>
      <div className="h-[4px] rounded-full bg-line-2">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, value * 100)}%` }} />
      </div>
    </div>
  );
}

function PerformanceCharts({ d }: { d: Dash }) {
  const [tab, setTab] = useState<'money' | 'pax' | 'fleet' | 'lf' | 'cash' | 'share'>('money');
  const enough = d.history.length >= 2;
  return (
    <Card title="Performance" bodyClass="px-3 pt-0 pb-3">
      <Tabs
        tabs={[
          { id: 'money', label: 'Revenue & profit' },
          { id: 'pax', label: 'Passengers' },
          { id: 'fleet', label: 'Fleet' },
          { id: 'lf', label: 'Load factor' },
          { id: 'cash', label: 'Cash & valuation' },
          { id: 'share', label: 'Market share' },
        ]}
        value={tab}
        onChange={setTab}
      />
      {!enough ? (
        <Empty>Charts fill in as days pass. Run the clock to start collecting history.</Empty>
      ) : tab === 'money' ? (
        <MoneyArea
          data={d.history}
          height={250}
          series={[
            { key: 'revenue', label: 'Revenue', color: C.revenue },
            { key: 'expenses', label: 'Expenses', color: C.expenses },
            { key: 'profit', label: 'Profit', color: C.profit },
          ]}
        />
      ) : tab === 'pax' ? (
        <NumberLine data={d.lfHistory} height={250} series={[{ key: 'pax', label: 'Passengers per day', color: C.pax }]} />
      ) : tab === 'fleet' ? (
        <NumberLine data={d.lfHistory} height={250} series={[{ key: 'fleet', label: 'Aircraft', color: C.fleet }]} />
      ) : tab === 'lf' ? (
        <NumberLine data={d.lfHistory} height={250} series={[{ key: 'loadFactor', label: 'Load factor %', color: C.lf }]} format={(v) => `${v.toFixed(0)}%`} />
      ) : tab === 'cash' ? (
        <MoneyArea
          data={d.history}
          height={250}
          series={[
            { key: 'cash', label: 'Cash', color: C.cash },
            { key: 'valuation', label: 'Valuation', color: C.valuation },
          ]}
        />
      ) : d.share.length < 2 ? (
        <Empty>Weekly market share appears after the first week.</Empty>
      ) : (
        <NumberLine data={d.share} height={250} series={[{ key: 'share', label: 'Share %', color: C.lf }]} format={(v) => `${v.toFixed(2)}%`} />
      )}
    </Card>
  );
}

export function Overview() {
  const { goto } = useGame();
  const { data: d } = useView('dashboard');
  const fleet = useView('fleet');
  const ops = useView('operations');
  if (!d) return <Spinner />;
  const l30 = d.last30;
  const empty = d.aircraftCount === 0 || d.routeCount === 0;
  const hist = d.history;
  const spark = (k: 'revenue' | 'profit' | 'cash' | 'pax') => hist.slice(-30).map((h) => h[k]);
  const expenses = d.expenses30.slice(0, 7).map((e) => ({ label: CATEGORY_LABEL[e.id] ?? e.id, value: e.value }));
  const otherExp = d.expenses30.slice(7).reduce((s, e) => s + e.value, 0);
  if (otherExp > 0) expenses.push({ label: 'Other', value: otherExp });
  return (
    <div className="space-y-2.5">
      <Headquarters d={d} fleet={fleet.data} />

      {empty && (
        <div className="card p-3 border-accent/40 bg-sel/50">
          <div className="micro text-accent mb-1">Getting started</div>
          <ol className="text-sm text-ink-2 list-decimal ml-5 space-y-1">
            <li>
              Open a route from your HQ in{' '}
              <button className="text-accent underline cursor-pointer" onClick={() => goto('routes', 'new')}>
                Routes → Plan new route
              </button>{' '}
              (the estimator shows expected demand and profit).
            </li>
            <li>Assign aircraft to the route (route page → Assign aircraft) to build weekly rotations.</li>
            <li>
              Hire crew in{' '}
              <button className="text-accent underline cursor-pointer" onClick={() => goto('employees')}>
                Employees
              </button>
              : flights without crew are cancelled.
            </li>
            <li>The world runs in real time: flights depart on schedule, even while the game is closed.</li>
          </ol>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2">
        <Kpi label="Daily passengers" value={num(d.yesterday?.pax ?? 0)} sub={`${num(l30.pax)} in 30 days`} trend={spark('pax')} trendColor={C.pax} />
        <Kpi label="Load factor · 30 days" value={pct(l30.loadFactor, 1)} sub={`${num(l30.flights)} flights`} trend={d.lfHistory.slice(-30).map((x) => x.loadFactor)} trendColor={C.lf} />
        <Kpi label="Revenue · 30 days" value={money(l30.revenue)} sub={`Yesterday ${money(d.yesterday?.revenue ?? 0)}`} trend={spark('revenue')} trendColor={C.revenue} onClick={() => goto('finance')} />
        <Kpi label="Cash balance" value={money(d.cash)} tone={d.cash < 0 ? 'text-bad' : undefined} sub={`${money(d.loanOutstanding)} loans outstanding`} trend={spark('cash')} trendColor={C.cash} onClick={() => goto('finance')} />
        <Kpi label="Market share" value={pct(d.market.share, 2)} sub={d.market.rank ? `Rank ${d.market.rank} of ${d.market.of}` : 'Weekly passenger share'} trend={d.share.slice(-12).map((x) => x.share)} trendColor={C.lf} onClick={() => goto('competitors')} />
      </div>

      <div className="grid gap-2.5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <NetworkCard d={d} />
        <div className="space-y-2.5">
          <FlightBoard flights={ops.data?.flights ?? []} kind="dep" limit={6} onOpen={(f) => goto('routes', f.routeId)} />
          <FlightBoard flights={ops.data?.flights ?? []} kind="arr" limit={4} onOpen={(f) => goto('routes', f.routeId)} />
        </div>
      </div>

      <div className="grid gap-2.5 xl:grid-cols-[minmax(0,1fr)_400px]">
        <PerformanceCharts d={d} />
        <FleetGallery fleet={fleet.data} />
      </div>

      <div className="grid gap-2.5 lg:grid-cols-2 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <Card title="Industry news" actions={<button className="btn-ghost btn-sm" onClick={() => goto('news')}>All news</button>} bodyClass="p-2">
          {d.newsFeed.length === 0 ? (
            <Empty>No news yet.</Empty>
          ) : (
            <div className="space-y-1">
              {d.newsFeed.slice(0, 5).map((n, i) =>
                i === 0 ? (
                  <Photo key={n.id} k={newsPhotoKey(n.category, n.headline)} small className="h-[128px] rounded-[6px]">
                    <div className="absolute inset-0 scrim-b" />
                    <div className="absolute bottom-2 left-2.5 right-2.5 z-[1] text-white">
                      <div className="flex items-center gap-1.5 text-[10.5px] uppercase tracking-[0.07em] text-white/70">
                        <span className="rounded-[3px] bg-bad px-1 py-px font-semibold text-white">Latest</span> {n.own ? 'Your airline' : n.category} · {n.date}
                      </div>
                      <div className="text-[15px] font-semibold leading-snug">{n.headline}</div>
                    </div>
                  </Photo>
                ) : (
                  <div key={n.id} className="flex gap-2.5 rounded-[6px] p-1 hover:bg-hover">
                    <Photo k={newsPhotoKey(n.category, n.headline)} small credit={false} className="h-[44px] w-[66px] shrink-0 rounded-[4px]" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Badge tone={NEWS_TONE[n.category] ?? 'slate'}>{n.own ? 'Your airline' : n.category}</Badge>
                        <span className="text-[11px] text-ink-4 tabular-nums">{n.date}</span>
                      </div>
                      <div className="text-sm leading-snug text-ink line-clamp-2">{n.headline}</div>
                    </div>
                  </div>
                ),
              )}
            </div>
          )}
        </Card>
        <Card title="Alerts" actions={<span className="text-xs text-ink-4 tabular-nums">{d.alerts.length}</span>}>
          <AlertList alerts={d.alerts} onOpen={(a) => goto(a.section, a.param)} />
          <div className="mt-2 pt-2 border-t border-line-2 grid grid-cols-3 gap-2 text-xs">
            <div>
              <div className="micro">Loans</div>
              <div className="tabular-nums text-ink">{money(d.loanOutstanding)}</div>
            </div>
            <div>
              <div className="micro">Loan / month</div>
              <div className="tabular-nums text-ink">{money(d.loanMonthly)}</div>
            </div>
            <div>
              <div className="micro">Leases / month</div>
              <div className="tabular-nums text-ink">{money(d.leaseMonthly)}</div>
            </div>
          </div>
        </Card>
        <Card title="Operating expenses · 30 days" actions={<button className="btn-ghost btn-sm" onClick={() => goto('finance')}>Finance</button>}>
          {expenses.length ? <Donut data={expenses} height={150} centerValue={money(expenses.reduce((s, e) => s + e.value, 0))} centerLabel="Total" /> : <Empty>No expenses recorded yet.</Empty>}
        </Card>
      </div>

      <div className="grid gap-2 lg:grid-cols-2">
        <Card title="Brand & reputation">
          <div className="grid sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
            {(
              [
                ['Overall', d.reputation.overall],
                ['Punctuality', d.reputation.punctuality],
                ['Safety', d.reputation.safety],
                ['Service', d.reputation.service],
                ['Value', d.reputation.value],
                ['Cabin', d.reputation.cabin],
                ['Employees', d.reputation.employees],
                ['Awareness', d.awareness],
                ['Satisfaction', d.satisfaction],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex items-center justify-between gap-2">
                <span className="muted w-24">{k}</span>
                <ScoreBar value={v} />
              </div>
            ))}
          </div>
        </Card>
        <Card title="Research in progress" actions={<button className="btn-ghost btn-sm" onClick={() => goto('research')}>Open R&amp;D</button>}>
          {d.research.length === 0 ? (
            <div className="text-sm text-ink-3">No active research. Start a project to unlock new capabilities.</div>
          ) : (
            <div className="space-y-2.5">
              {d.research.map((r) => (
                <div key={r.id}>
                  <div className="flex justify-between text-sm mb-1">
                    <span>{r.name}</span>
                    <span className="tabular-nums text-ink-3">{pct(r.progress)}</span>
                  </div>
                  <Bar2 value={r.progress} />
                </div>
              ))}
            </div>
          )}
          {d.notifications.length > 0 && (
            <div className="mt-3 pt-2 border-t border-line-2">
              <SectionLabel>Recent notifications</SectionLabel>
              <ul className="space-y-1">
                {d.notifications.slice(0, 4).map((n) => (
                  <li key={n.id} className="text-sm text-ink-2 truncate" title={n.body}>
                    {n.headline}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
