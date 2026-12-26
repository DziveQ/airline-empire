import { useMemo, useState } from 'react';
import { PlaneTakeoff, PlaneLanding, Wrench, Clock, Plane } from 'lucide-react';
import { useGame, useView, type ViewData } from '../../api';
import { money, num, pct, CATEGORY_LABEL } from '../../format';
import { Card, Kpi, Spinner, MoneyArea, NumberLine, ScoreBar, Bar2, Empty, Tabs, Donut, AlertList, C, SectionLabel, Badge } from '../../ui';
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
  // Show the most common aircraft type in the fleet on the hero.
  const flagship = useMemo(() => {
    if (!fleet?.length) return null;
    const count = new Map<string, { n: number; a: ViewData['fleet'][number] }>();
    for (const a of fleet) count.set(a.modelId, { n: (count.get(a.modelId)?.n ?? 0) + 1, a });
    return [...count.values()].sort((x, y) => y.n - x.n)[0].a;
  }, [fleet]);
  const m = d.market;
  return (
    <section className="hero">
      <div className="grid lg:grid-cols-[1fr_440px] items-center">
        <div className="p-4 lg:p-5 min-w-0">
          <div className="flex items-center gap-3.5">
            <AirlineLogo code={h.code} color={h.color} size={58} />
            <div className="min-w-0">
              <div className="micro text-navy-dim">Airline headquarters</div>
              <h1 className="text-2xl font-semibold tracking-[-0.01em] truncate">{h.name}</h1>
              <div className="text-sm text-navy-text truncate">
                <span className="font-mono">{h.code}</span> · HQ {d.hqCity} ({h.hq}) · {h.positioningLabel} carrier
              </div>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-px rounded-[6px] overflow-hidden bg-navy-line border border-navy-line">
            {[
              ['Reputation', `${Math.round(h.reputation)} / 100`],
              ['Company level', `Level ${h.level}`],
              ['Market position', m.rank ? `#${m.rank} of ${m.of}` : 'Unranked'],
              ['Credit rating', d.creditRating],
            ].map(([k, v]) => (
              <div key={k} className="bg-navy-2 px-3 py-2">
                <div className="text-[10px] font-semibold uppercase tracking-[0.07em] text-navy-dim">{k}</div>
                <div className="text-base font-semibold tabular-nums">{v}</div>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <button className="btn-primary btn-sm" onClick={() => goto('routes', 'new')}>
              Plan route
            </button>
            <button className="btn-sm inline-flex items-center h-[24px] px-2 rounded-[5px] text-xs font-medium border border-navy-line text-navy-text hover:bg-white/10 cursor-pointer" onClick={() => goto('market')}>
              Buy aircraft
            </button>
            <button className="btn-sm inline-flex items-center h-[24px] px-2 rounded-[5px] text-xs font-medium border border-navy-line text-navy-text hover:bg-white/10 cursor-pointer" onClick={() => goto('operations')}>
              Flight operations
            </button>
            <button className="btn-sm inline-flex items-center h-[24px] px-2 rounded-[5px] text-xs font-medium border border-navy-line text-navy-text hover:bg-white/10 cursor-pointer" onClick={() => goto('map')}>
              Live map
            </button>
          </div>
        </div>
        <div className="relative hidden lg:block h-full min-h-[190px] border-l border-navy-line bg-navy-2">
          {/* Apron backdrop: horizon line and stand markings */}
          <svg className="absolute inset-0 w-full h-full" preserveAspectRatio="none" viewBox="0 0 440 200" aria-hidden>
            <rect x={0} y={128} width={440} height={72} fill="#10294a" />
            <line x1={0} y1={128} x2={440} y2={128} stroke="#2a4a74" />
            {[60, 160, 260, 360].map((x) => (
              <line key={x} x1={x} y1={150} x2={x + 40} y2={150} stroke="#e8c45a" strokeOpacity={0.35} strokeWidth={2} />
            ))}
          </svg>
          {flagship ? (
            <div className="absolute inset-x-4 bottom-3">
              <AircraftArt category={flagship.category} name={flagship.model} freighter={flagship.freighter} color={h.color} code={h.code} airline={h.name} registration={flagship.registration} className="w-full h-auto" />
              <div className="text-right text-[11px] text-navy-dim -mt-1">
                Flagship type: {flagship.manufacturer} {flagship.model}
              </div>
            </div>
          ) : (
            <div className="absolute inset-0 grid place-items-center text-sm text-navy-dim">No aircraft yet</div>
          )}
        </div>
      </div>
    </section>
  );
}

function OpsSnapshot({ d }: { d: Dash }) {
  const { goto } = useGame();
  const o = d.ops;
  const counters = [
    { icon: Plane, label: 'In the air', value: o.aircraft.airborne, cls: 'text-flight' },
    { icon: PlaneLanding, label: 'On the ground', value: o.aircraft.ground, cls: 'text-ink' },
    { icon: Wrench, label: 'Maintenance', value: o.aircraft.maintenance, cls: o.aircraft.maintenance ? 'text-warn' : 'text-ink' },
    { icon: Clock, label: 'Delayed today', value: o.today.delayed, cls: o.today.delayed ? 'text-warn' : 'text-ink' },
  ];
  const Row = ({ f, kind }: { f: Dash['ops']['departures'][number]; kind: 'dep' | 'arr' }) => (
    <div className="flex items-center gap-2 h-[24px] text-xs font-mono">
      <span className="tabular-nums text-ink-2 w-[38px]">{kind === 'dep' ? f.etd : f.eta}</span>
      <span className="text-ink w-[58px] truncate">{f.flightNo}</span>
      <span className="text-ink-2 truncate flex-1">{kind === 'dep' ? `${f.from} → ${f.to}` : `${f.from} → ${f.to}`}</span>
      <span className={f.delayMin > 0 ? 'text-warn' : kind === 'arr' ? 'text-flight' : 'text-ink-4'}>{f.delayMin > 0 ? `+${f.delayMin}m` : kind === 'arr' ? 'Airborne' : 'On time'}</span>
    </div>
  );
  return (
    <Card
      title={
        <span className="inline-flex items-center gap-2">
          <span className="live-dot" /> Operations today
        </span>
      }
      actions={
        <button className="btn-ghost btn-sm" onClick={() => goto('operations')}>
          Open boards
        </button>
      }
    >
      <div className="grid grid-cols-4 gap-1.5">
        {counters.map((c) => (
          <div key={c.label} className="tile text-center px-1">
            <c.icon size={14} className="mx-auto text-ink-4" />
            <div className={`text-lg font-semibold tabular-nums ${c.cls}`}>{c.value}</div>
            <div className="text-[10.5px] text-ink-3 leading-tight">{c.label}</div>
          </div>
        ))}
      </div>
      <div className="mt-2.5">
        <SectionLabel right={<span className="text-xs text-ink-4 tabular-nums">{o.today.landed + o.today.airborne}/{o.today.total} flown</span>}>
          <span className="inline-flex items-center gap-1">
            <PlaneTakeoff size={12} /> Next departures
          </span>
        </SectionLabel>
        {o.departures.length ? o.departures.slice(0, 5).map((f) => <Row key={f.id} f={f} kind="dep" />) : <div className="text-xs text-ink-3 py-1">No more departures today.</div>}
      </div>
      <div className="mt-2">
        <SectionLabel>
          <span className="inline-flex items-center gap-1">
            <PlaneLanding size={12} /> Next arrivals
          </span>
        </SectionLabel>
        {o.arrivals.length ? o.arrivals.slice(0, 4).map((f) => <Row key={f.id} f={f} kind="arr" />) : <div className="text-xs text-ink-3 py-1">No aircraft in the air.</div>}
      </div>
    </Card>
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
  if (!d) return <Spinner />;
  const l30 = d.last30;
  const empty = d.aircraftCount === 0 || d.routeCount === 0;
  const hist = d.history;
  const spark = (k: 'revenue' | 'profit' | 'cash' | 'pax') => hist.slice(-30).map((h) => h[k]);
  const activeAircraft = d.aircraftCount - d.ops.aircraft.maintenance - d.ops.aircraft.delivering;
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
            <li>Press play (or Space) to start the clock and watch the money roll in, or out.</li>
          </ol>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2">
        <Kpi label="Revenue · 30 days" value={money(l30.revenue)} sub={`Yesterday ${money(d.yesterday?.revenue ?? 0)}`} trend={spark('revenue')} trendColor={C.revenue} onClick={() => goto('finance')} />
        <Kpi label="Net profit · 30 days" value={money(l30.profit, { sign: true })} tone={l30.profit >= 0 ? 'text-good' : 'text-bad'} sub={`Yesterday ${money(d.yesterday?.profit ?? 0, { sign: true })}`} trend={spark('profit')} trendColor={l30.profit >= 0 ? C.profit : C.expenses} onClick={() => goto('finance')} />
        <Kpi label="Cash balance" value={money(d.cash)} tone={d.cash < 0 ? 'text-bad' : undefined} sub={`Valuation ${money(d.valuation)}`} trend={spark('cash')} trendColor={C.cash} onClick={() => goto('finance')} />
        <Kpi label="Daily passengers" value={num(d.yesterday?.pax ?? 0)} sub={`${num(l30.pax)} in 30 days`} trend={spark('pax')} trendColor={C.pax} />
        <Kpi label="Load factor · 30 days" value={pct(l30.loadFactor, 1)} sub={`${num(l30.flights)} flights`} trend={d.lfHistory.slice(-30).map((x) => x.loadFactor)} trendColor={C.lf} />
        <Kpi label="Fleet size" value={d.aircraftCount} sub={`${d.ops.aircraft.delivering} on order or delivering`} onClick={() => goto('fleet')} />
        <Kpi label="Active aircraft" value={activeAircraft} sub={`${d.ops.aircraft.maintenance} in maintenance`} onClick={() => goto('fleet')} />
        <Kpi label="Active flights" value={<span className="text-flight">{d.activeFlights}</span>} sub={`${d.scheduledToday} scheduled today`} onClick={() => goto('operations')} />
        <Kpi label="Destinations" value={d.destinations} sub={`${d.routeCount} routes`} onClick={() => goto('routes')} />
        <Kpi label="Market share" value={pct(d.market.share, 2)} sub={d.market.rank ? `Rank ${d.market.rank} of ${d.market.of}` : 'Weekly passenger share'} trend={d.share.slice(-12).map((x) => x.share)} trendColor={C.lf} onClick={() => goto('competitors')} />
      </div>

      <div className="grid gap-2 xl:grid-cols-[1fr_380px]">
        <PerformanceCharts d={d} />
        <OpsSnapshot d={d} />
      </div>

      <div className="grid gap-2 lg:grid-cols-2 xl:grid-cols-3">
        <Card title="Operating expenses · 30 days" actions={<button className="btn-ghost btn-sm" onClick={() => goto('finance')}>Finance</button>}>
          {expenses.length ? <Donut data={expenses} height={150} centerValue={money(expenses.reduce((s, e) => s + e.value, 0))} centerLabel="Total" /> : <Empty>No expenses recorded yet.</Empty>}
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
        <Card title="Industry news" actions={<button className="btn-ghost btn-sm" onClick={() => goto('news')}>All news</button>} className="lg:col-span-2 xl:col-span-1">
          {d.newsFeed.length === 0 ? (
            <Empty>No news yet.</Empty>
          ) : (
            <ul className="divide-y divide-line-2 -mt-1">
              {d.newsFeed.slice(0, 6).map((n) => (
                <li key={n.id} className="py-1.5">
                  <div className="flex items-center gap-1.5 mb-0.5">
                    <Badge tone={NEWS_TONE[n.category] ?? 'slate'}>{n.own ? 'Your airline' : n.category}</Badge>
                    <span className="text-[11px] text-ink-4 tabular-nums">{n.date}</span>
                  </div>
                  <div className="text-sm text-ink leading-snug">{n.headline}</div>
                </li>
              ))}
            </ul>
          )}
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
