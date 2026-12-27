import { useMemo, useState } from 'react';
import { ArrowLeft, ShoppingCart, Trash2, Wrench, LayoutGrid, List } from 'lucide-react';
import { openAircraft3D } from '../AircraftViewer';
import { specFor } from '../../three/specs';
import { useCommand, useGame, useGameState, useView, type ViewData } from '../../api';
import { AircraftArt } from '../../art/AircraftArt';
import { money, num, pct, tone, weekTime, minutesToClock } from '../../format';
import { Card, PageHeader, Spinner, Empty, Stat, KV, ConfirmButton, Field, Badge, Bar2, SimpleBars, Meter, C, PageHero, HeroStat, Donut, CHART_COLORS } from '../../ui';
import { Photo, aircraftPhotoKey } from '../../art/Photo';
import type { SectionProps } from '../Shell';

export function Fleet({ param }: SectionProps) {
  if (param) return <AircraftDetail id={param} />;
  return <FleetList />;
}

const STATUS_TONE: Record<string, 'green' | 'amber' | 'red' | 'blue' | 'slate'> = { active: 'green', maintenance: 'amber', grounded: 'red', delivering: 'blue', refit: 'amber' };
const STATUS_LABEL: Record<string, string> = { active: 'In service', maintenance: 'Maintenance', grounded: 'Grounded', delivering: 'Delivering', refit: 'Refit' };

type Ac = ViewData['fleet'][number];
type SortKey = 'registration' | 'profit' | 'age' | 'condition' | 'utilization';

function useLivery() {
  const h = useGameState().data?.header;
  return { color: h?.color ?? '#2a66ad', code: h?.code ?? '', name: h?.name ?? '' };
}

function LocationLine({ a }: { a: Ac }) {
  const l = a.location;
  if (a.status === 'delivering') return <span className="text-accent">Awaiting delivery{a.statusUntil ? ` · ${a.statusUntil}` : ''}</span>;
  if (a.status !== 'active') return <span className="text-warn">{STATUS_LABEL[a.status]} at {a.base}{a.statusUntil ? ` until ${a.statusUntil}` : ''}</span>;
  if (l.state === 'air')
    return (
      <span className="text-flight inline-flex items-center gap-1.5">
        <span className="live-dot" /> {l.from} → {l.to} · {pct(l.progress ?? 0)}
      </span>
    );
  return <span className="text-ink-3">On ground at {l.at}</span>;
}

function AircraftCard({ a, livery, onOpen }: { a: Ac; livery: ReturnType<typeof useLivery>; onOpen: () => void }) {
  return (
    <button className="card text-left overflow-hidden hover:border-line-3 cursor-pointer flex flex-col fade-in group" onClick={onOpen}>
      <Photo k={aircraftPhotoKey(a.model, a.category)} small className="h-[150px]" imgClassName="transition-transform duration-500 group-hover:scale-[1.03]">
        <div className="absolute inset-0 scrim-b" />
        <div className="absolute left-2 top-2 z-[1] flex gap-1">
          <Badge tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status] ?? a.status}</Badge>
          {a.cCheckDue && <Badge tone="amber">C-check due</Badge>}
        </div>
        <span className="absolute right-2 top-2 z-[1] rounded-[4px] bg-black/45 px-1.5 py-px text-[10.5px] font-semibold uppercase tracking-[0.06em] text-white/85">{a.ownership === 'leased' ? `${a.leaseType} lease` : 'Owned'}</span>
        <div className="absolute inset-x-3 bottom-2 z-[1] flex items-end justify-between gap-2 text-white">
          <div className="min-w-0">
            <div className="font-mono text-lg font-semibold leading-tight">{a.registration}</div>
            <div className="truncate text-sm text-white/80">
              {a.manufacturer} {a.model}
              {a.name ? <span className="text-white/60"> · “{a.name}”</span> : null}
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className={`text-base font-semibold tabular-nums ${a.profit30 >= 0 ? 'text-[#5fd394]' : 'text-[#ff8a7e]'}`}>{money(a.profit30, { sign: true })}</div>
            <div className="text-[10px] uppercase tracking-[0.07em] text-white/60">30-day profit</div>
          </div>
        </div>
      </Photo>
      <div className="flex items-center gap-2 border-b border-line-2 bg-head px-2 h-[46px]">
        <AircraftArt category={a.category} name={a.model} freighter={a.freighter} color={livery.color} code={livery.code} airline={livery.name} registration={a.registration} className="h-[40px] w-auto flex-1" />
        <span className="micro shrink-0">Your livery</span>
      </div>
      <div className="p-3 space-y-2 flex-1 flex flex-col">
        <div className="text-xs">
          <LocationLine a={a} />
        </div>
        <div className="grid grid-cols-4 gap-1 text-center">
          {[
            [a.freighter ? `${num(a.cargoKg / 1000)} t` : num(a.seats), a.freighter ? 'Payload' : 'Seats'],
            [`${num(a.rangeKm / 1000, 1)}k`, 'Range km'],
            [a.fuelKgPerKm.toFixed(1), 'Fuel kg/km'],
            [`${a.age.toFixed(1)}`, 'Age yrs'],
          ].map(([v, k]) => (
            <div key={k} className="tile px-1 py-1">
              <div className="text-sm font-semibold tabular-nums">{v}</div>
              <div className="text-[10px] text-ink-4 leading-tight">{k}</div>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Meter label="Condition" value={a.condition} max={100} display={`${num(a.condition)}%`} />
          <Meter label="Utilization" value={a.utilization} display={`${num(a.weeklyHours)}h/wk`} tone="bg-accent" />
        </div>
        <div className="mt-auto pt-1 flex flex-wrap gap-1 min-h-[20px]">
          {a.routes.length ? (
            a.routes.slice(0, 4).map((r) => (
              <span key={r} className="pill bg-head border border-line-2 text-ink-2 font-mono">
                {r}
              </span>
            ))
          ) : (
            <span className="text-xs text-warn">No routes assigned</span>
          )}
          {a.routes.length > 4 && <span className="pill bg-head text-ink-3">+{a.routes.length - 4}</span>}
        </div>
      </div>
    </button>
  );
}

function FleetList() {
  const { goto } = useGame();
  const { data } = useView('fleet');
  const livery = useLivery();
  const [filter, setFilter] = useState('');
  const [view, setView] = useState<'cards' | 'table'>(() => (localStorage.getItem('ae.fleetView') === 'table' ? 'table' : 'cards'));
  const [maker, setMaker] = useState('all');
  const [cat, setCat] = useState('all');
  const [status, setStatus] = useState('all');
  const [own, setOwn] = useState('all');
  const [sort, setSort] = useState<SortKey>('registration');
  const rows = useMemo(() => {
    if (!data) return [];
    const r = data.filter(
      (a) =>
        (!filter || `${a.registration} ${a.model} ${a.base} ${a.name ?? ''} ${a.routes.join(' ')}`.toLowerCase().includes(filter.toLowerCase())) &&
        (maker === 'all' || a.manufacturer === maker) &&
        (cat === 'all' || a.category === cat) &&
        (status === 'all' || (status === 'airborne' ? a.location.state === 'air' : status === 'idle' ? a.rotations === 0 && a.status === 'active' : a.status === status)) &&
        (own === 'all' || a.ownership === own),
    );
    const by: Record<SortKey, (x: Ac, y: Ac) => number> = {
      registration: (x, y) => x.registration.localeCompare(y.registration),
      profit: (x, y) => y.profit30 - x.profit30,
      age: (x, y) => x.age - y.age,
      condition: (x, y) => x.condition - y.condition,
      utilization: (x, y) => y.utilization - x.utilization,
    };
    return r.sort(by[sort]);
  }, [data, filter, maker, cat, status, own, sort]);
  if (!data) return <Spinner />;
  const value = data.reduce((s, a) => s + a.value, 0);
  const avgAge = data.length ? data.reduce((s, a) => s + a.age, 0) / data.length : 0;
  const idle = data.filter((a) => a.rotations === 0 && a.status === 'active').length;
  const airborne = data.filter((a) => a.location.state === 'air').length;
  const avgUtil = data.length ? data.reduce((s, a) => s + a.utilization, 0) / data.length : 0;
  const makers = [...new Set(data.map((a) => a.manufacturer))].sort();
  const cats = [...new Set(data.map((a) => a.category))].sort();
  const pickView = (v: 'cards' | 'table') => {
    setView(v);
    localStorage.setItem('ae.fleetView', v);
  };
  return (
    <div className="space-y-2">
      <PageHero
        photo="hangar"
        position="center 40%"
        kicker="Fleet management"
        title="Fleet"
        subtitle="Every aircraft with its livery, position, condition and earnings. Open one to manage its schedule, cabin, maintenance and ownership."
        actions={
          <>
            <div className="flex items-center gap-0.5 p-[3px] rounded-[7px] bg-navy-3/70 border border-white/15">
              {(['cards', 'table'] as const).map((v) => (
                <button key={v} onClick={() => pickView(v)} className={`h-[24px] px-2.5 rounded-[5px] text-xs font-medium cursor-pointer inline-flex items-center gap-1 ${view === v ? 'bg-white/15 text-white' : 'text-navy-text hover:text-white'}`}>
                  {v === 'cards' ? <LayoutGrid size={12} /> : <List size={12} />} {v === 'cards' ? 'Cards' : 'Table'}
                </button>
              ))}
            </div>
            <button className="btn-primary" onClick={() => goto('market')}>
              <ShoppingCart size={15} /> Acquire aircraft
            </button>
          </>
        }
      >
        <HeroStat label="Aircraft" value={data.length} sub={`${data.filter((a) => a.ownership === 'owned').length} owned · ${data.filter((a) => a.ownership === 'leased').length} leased`} />
        <HeroStat label="Airborne now" value={<span className="text-[#3fd3e3]">{airborne}</span>} sub={`${data.filter((a) => a.status === 'maintenance').length} in maintenance`} />
        <HeroStat label="Fleet market value" value={money(value)} />
        <HeroStat label="Average age" value={`${avgAge.toFixed(1)} yrs`} />
        <HeroStat label="Average utilization" value={pct(avgUtil)} sub="airborne or turning" />
        <HeroStat label="Idle aircraft" value={idle} tone={idle ? 'text-[#f2b54b]' : undefined} sub="no schedule" />
      </PageHero>
      <div className="card px-3 py-2 flex flex-wrap items-center gap-2">
        <input className="input w-56" placeholder="Search registration, type, route..." value={filter} onChange={(e) => setFilter(e.target.value)} />
        <select className="input w-auto" value={maker} onChange={(e) => setMaker(e.target.value)} aria-label="Manufacturer">
          <option value="all">All manufacturers</option>
          {makers.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <select className="input w-auto capitalize" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
          <option value="all">All categories</option>
          {cats.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="all">Any status</option>
          <option value="airborne">Airborne now</option>
          <option value="active">In service</option>
          <option value="idle">Idle (no schedule)</option>
          <option value="maintenance">Maintenance</option>
          <option value="delivering">Delivering</option>
        </select>
        <select className="input w-auto" value={own} onChange={(e) => setOwn(e.target.value)} aria-label="Ownership">
          <option value="all">Owned and leased</option>
          <option value="owned">Owned</option>
          <option value="leased">Leased</option>
        </select>
        <label className="ml-auto flex items-center gap-1.5 text-xs text-ink-3">
          Sort
          <select className="input w-auto" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
            <option value="registration">Registration</option>
            <option value="profit">30-day profit</option>
            <option value="utilization">Utilization</option>
            <option value="condition">Condition (worst first)</option>
            <option value="age">Age (newest first)</option>
          </select>
        </label>
      </div>
      {data.length === 0 ? (
        <Card>
          <Empty>No aircraft. Visit the Market to buy or lease your first aircraft.</Empty>
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <Empty>No aircraft match these filters.</Empty>
        </Card>
      ) : view === 'cards' ? (
        <div className="grid gap-2.5 xl:grid-cols-[minmax(0,1fr)_320px] items-start">
          <div className="grid gap-2.5 sm:grid-cols-2 2xl:grid-cols-3">
            {rows.map((a) => (
              <AircraftCard key={a.id} a={a} livery={livery} onOpen={() => goto('fleet', a.id)} />
            ))}
          </div>
          <FleetSide data={data} />
        </div>
      ) : (
        <Card bodyClass="overflow-x-auto" title={`${rows.length} aircraft`}>
          <table className="tbl">
            <thead>
              <tr>
                <th>Registration</th>
                <th>Type</th>
                <th>Status</th>
                <th>Position</th>
                <th>Ownership</th>
                <th className="num">Seats</th>
                <th className="num">Age</th>
                <th>Condition</th>
                <th>Utilization</th>
                <th>Routes</th>
                <th className="num">Profit 30d</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id} className="clickable" onClick={() => goto('fleet', a.id)}>
                  <td className="font-mono font-semibold">{a.registration}</td>
                  <td>{a.model}</td>
                  <td>
                    <Badge tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status] ?? a.status}</Badge>
                    {a.cCheckDue && <span className="ml-1"><Badge tone="amber">C-check due</Badge></span>}
                  </td>
                  <td className="text-xs">
                    <LocationLine a={a} />
                  </td>
                  <td className="muted">{a.ownership === 'leased' ? `${a.leaseType} lease` : 'owned'}</td>
                  <td className="num">{a.seats || `${num(a.cargoKg / 1000)} t`}</td>
                  <td className="num">{a.age.toFixed(1)}</td>
                  <td className="min-w-[90px]">
                    <Bar2 value={a.condition} max={100} tone={a.condition > 75 ? 'bg-good' : a.condition > 55 ? 'bg-warn' : 'bg-bad'} />
                  </td>
                  <td className="min-w-[110px]">
                    <div className="flex items-center gap-2">
                      <Bar2 value={a.weeklyHours} max={a.capHours} />
                      <span className="text-xs tabular-nums muted">{num(a.weeklyHours)}h</span>
                    </div>
                  </td>
                  <td className="text-xs muted max-w-[220px] truncate">{a.routes.join(', ') || '-'}</td>
                  <td className={`num ${tone(a.profit30)}`}>{money(a.profit30, { sign: true })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

/** Side column for the fleet gallery: type mix, maintenance watch and the market. */
function FleetSide({ data }: { data: Ac[] }) {
  const { goto } = useGame();
  const mix = new Map<string, number>();
  for (const a of data) mix.set(a.model, (mix.get(a.model) ?? 0) + 1);
  const mixData = [...mix.entries()].sort((x, y) => y[1] - x[1]).map(([label, value], i) => ({ label, value, color: CHART_COLORS[i % CHART_COLORS.length] }));
  const watch = [...data].filter((a) => a.status !== 'delivering').sort((x, y) => x.condition - y.condition).slice(0, 4);
  const deliveries = data.filter((a) => a.status === 'delivering');
  return (
    <div className="space-y-2.5">
      <Card title="Fleet mix">
        <Donut data={mixData} height={120} centerValue={String(data.length)} centerLabel="aircraft" format={(v) => `${v} aircraft`} />
      </Card>
      <Card title="Maintenance watch" actions={<Wrench size={13} className="text-ink-4" />}>
        {watch.length === 0 ? (
          <div className="text-sm text-ink-3">No aircraft in service yet.</div>
        ) : (
          <div className="space-y-2">
            {watch.map((a) => (
              <button key={a.id} onClick={() => goto('fleet', a.id)} className="block w-full text-left cursor-pointer">
                <div className="flex justify-between text-xs">
                  <span className="font-mono font-semibold text-ink">{a.registration}</span>
                  <span className={a.cCheckDue ? 'text-warn' : 'text-ink-4'}>{a.cCheckDue ? 'C-check due' : `${num(a.hoursSinceC)} h since C-check`}</span>
                </div>
                <Bar2 value={a.condition} max={100} tone={a.condition > 75 ? 'bg-good' : a.condition > 55 ? 'bg-warn' : 'bg-bad'} />
              </button>
            ))}
          </div>
        )}
        {deliveries.length > 0 && (
          <div className="mt-2.5 border-t border-line-2 pt-2">
            <div className="micro mb-1">On order</div>
            {deliveries.map((a) => (
              <div key={a.id} className="flex justify-between text-xs">
                <span>{a.model}</span>
                <span className="text-accent">{a.statusUntil ?? 'pending'}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
      <Photo k="factory" className="h-[170px] rounded-[8px] border border-navy-line">
        <div className="absolute inset-0 scrim-b" />
        <div className="absolute inset-x-3 bottom-3 z-[1] text-white">
          <div className="micro !text-white/70">Aircraft market</div>
          <div className="text-sm font-semibold leading-snug">New and used aircraft, leases and factory slots</div>
          <button className="btn-primary btn-sm mt-1.5" onClick={() => goto('market')}>
            Browse the market
          </button>
        </div>
      </Photo>
    </div>
  );
}

function AircraftHero({ a, onBack }: { a: ViewData['aircraft']; onBack: () => void }) {
  const livery = useLivery();
  return (
    <Photo k={aircraftPhotoKey(a.model, a.category)} className="rounded-[10px] border border-navy-line text-white" position="center 55%">
      <div className="absolute inset-0 scrim-l" />
      <div className="relative z-[1] grid lg:grid-cols-[1fr_1.15fr] items-stretch">
        <div className="p-4 lg:p-5 flex flex-col">
          <button className="self-start inline-flex items-center gap-1 text-xs text-navy-dim hover:text-white cursor-pointer mb-2" onClick={onBack}>
            <ArrowLeft size={13} /> Fleet
          </button>
          <div className="micro text-navy-dim">
            {a.manufacturer} · {a.category}
          </div>
          <h1 className="text-2xl font-semibold tracking-[-0.01em]">
            <span className="font-mono">{a.registration}</span>
            {a.name ? <span className="text-navy-text font-normal"> “{a.name}”</span> : null}
          </h1>
          <div className="text-sm text-navy-text">
            {a.model} · based at {a.base} · {a.ownership === 'leased' ? `${a.leaseType} lease` : 'owned'}
          </div>
          <div className="mt-2 text-sm">
            {a.location.state === 'air' ? (
              <span className="text-[#4fd6e5] inline-flex items-center gap-1.5">
                <span className="live-dot" /> Airborne {a.location.from} → {a.location.to} ({pct(a.location.progress ?? 0)})
              </span>
            ) : (
              <span className="text-navy-text">
                {STATUS_LABEL[a.status] ?? a.status}
                {a.status === 'active' ? ` · on ground at ${a.location.at}` : a.statusUntil ? ` until ${a.statusUntil}` : ''}
              </span>
            )}
          </div>
          {specFor(a.modelId) && (
            <button className="btn btn-primary btn-sm mt-3 self-start" onClick={() => openAircraft3D(a.id)}>
              3D view and upgrades
            </button>
          )}
          <div className="mt-auto pt-4 grid grid-cols-3 gap-px rounded-[6px] overflow-hidden bg-navy-line border border-navy-line">
            {[
              [a.freighter ? 'Payload' : 'Seats', a.freighter ? `${num(a.cargoKg / 1000)} t` : `${a.seats}`],
              ['Range', `${num(a.rangeKm)} km`],
              ['Cruise', `${num(a.speedKmh)} km/h`],
            ].map(([k, v]) => (
              <div key={k} className="bg-navy-2 px-3 py-2">
                <div className="text-[10px] font-semibold uppercase tracking-[0.07em] text-navy-dim">{k}</div>
                <div className="text-base font-semibold tabular-nums">{v}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="relative min-h-[230px] flex items-end p-4">
          <div className="w-full rounded-[8px] border border-white/12 bg-navy-3/75 p-3">
            <AircraftArt category={a.category} name={a.model} freighter={a.freighter} color={livery.color} code={livery.code} airline={livery.name} registration={a.registration} toScale={false} className="w-full h-auto max-h-[150px]" />
            <div className="mt-1 flex justify-between text-[11px] text-navy-dim">
              <span>{a.registration} in your livery</span>
              <span>Photo: {a.manufacturer} {a.model} type</span>
            </div>
          </div>
        </div>
      </div>
    </Photo>
  );
}

function AircraftDetail({ id }: { id: string }) {
  const { goto } = useGame();
  const { data: a, error } = useView('aircraft', id);
  const cmd = useCommand();
  if (error) return <Empty>Aircraft not found (it may have been sold or returned).</Empty>;
  if (!a) return <Spinner />;
  const perf = a.perf.map((p) => ({ label: `D${p.day}`, revenue: p.revenue, cost: p.cost }));
  return (
    <div className="space-y-2">
      <AircraftHero a={a} onBack={() => goto('fleet')} />
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
        <Stat label="Status" value={<span className="capitalize">{a.status}</span>} sub={a.statusUntil ? `until ${a.statusUntil}` : undefined} />
        <Stat label="Condition" value={`${num(a.condition)}%`} sub={`Breakdown risk ${pct(a.breakdownRisk, 2)}/flight`} tone={a.condition > 75 ? 'text-good' : a.condition > 55 ? 'text-warn' : 'text-bad'} />
        <Stat label="Weekly block hours" value={num(a.weeklyBlockHours, 1)} sub={`${num(a.weeklyHours)}h busy of ${num(a.capHours)}h cap`} />
        <Stat label="Age" value={`${a.age.toFixed(1)} yrs`} sub={`${num(a.flightHours)} FH · ${num(a.cycles)} cycles`} />
        <Stat label="Market value" value={money(a.value)} sub={`Book ${money(a.bookValue)}`} />
        <Stat label="Profit 30d" value={money(a.profit30, { sign: true })} tone={tone(a.profit30)} sub={`${a.flights30} flights`} />
      </div>
      <div className="grid gap-2 xl:grid-cols-3">
        <Card title="Weekly schedule" className="xl:col-span-2" bodyClass="card-b overflow-x-auto">
          <ScheduleStrip a={a} />
          {a.rotationsDetail.length === 0 ? (
            <Empty>
              No rotations. Assign this aircraft from a route page or{' '}
              <button className="text-accent underline cursor-pointer" onClick={() => goto('routes', 'new')}>
                plan a new route
              </button>
              .
            </Empty>
          ) : (
            <table className="tbl mt-2">
              <thead>
                <tr>
                  <th>Route</th>
                  <th>Departs</th>
                  <th>Arrives</th>
                  <th>Return departs</th>
                  <th>Back at base</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {[...a.rotationsDetail].sort((x, y) => x.start - y.start).map((r) => (
                  <tr key={r.id}>
                    <td>
                      <button className="font-mono text-accent hover:underline cursor-pointer" onClick={() => goto('routes', r.routeId)}>
                        {r.route}
                      </button>
                    </td>
                    <td>{weekTime(r.start)}</td>
                    <td>{minutesToClock(r.outArr)}</td>
                    <td>{minutesToClock(r.inDep)}</td>
                    <td>{minutesToClock(r.inArr)}</td>
                    <td className="text-right">
                      <button className="btn-ghost btn-sm" onClick={() => cmd.run({ type: 'schedule.remove', aircraftId: a.id, rotationId: r.id })}>
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {a.rotationsDetail.length > 0 && (
            <div className="flex justify-end mt-2">
              <ConfirmButton className="btn-ghost btn-sm" onConfirm={() => cmd.run({ type: 'schedule.clear', aircraftId: a.id })}>
                Clear whole schedule
              </ConfirmButton>
            </div>
          )}
        </Card>
        <Card title="Specifications">
          <KV k="Cabin" v={a.freighter ? `${num(a.cargoKg / 1000)} t freighter` : `F${a.config.F} J${a.config.J} Y${a.config.Y} (${a.seats} seats)`} />
          <KV k="Range" v={`${num(a.rangeKm)} km`} />
          <KV k="Cruise speed" v={`${num(a.speedKmh)} km/h`} />
          <KV k="Belly cargo" v={`${num(a.cargoKg)} kg`} />
          <KV k="Hours since A-check" v={num(a.hoursSinceA)} />
          <KV k="Hours since C-check" v={num(a.hoursSinceC)} />
          <KV k="Last C-check" v={a.lastCDay} />
          <KV k="Fuel burn" v={`${a.fuelKgPerKm.toFixed(1)} kg/km`} />
          {a.ownership === 'owned' && a.purchasePrice > 0 && (
            <>
              <KV k="Purchase price" v={money(a.purchasePrice)} />
              <KV k="Depreciation to date" v={`${money(a.purchasePrice - a.bookValue)} (${pct(1 - a.bookValue / a.purchasePrice)})`} />
            </>
          )}
          {a.lease && (
            <>
              <KV k="Lease payment" v={`${money(a.lease.monthlyPayment)}/mo`} />
              <KV k="Lease ends" v={a.lease.endDate} />
            </>
          )}
          {a.loan && <KV k="Aircraft loan" v={`${money(a.loan.outstanding)} (${money(a.loan.monthly)}/mo)`} />}
        </Card>
      </div>
      <div className="grid gap-2 xl:grid-cols-3">
        <AircraftActions a={a} />
        <Card title="Daily revenue vs cost (30 days)" className="xl:col-span-2">
          {perf.length < 2 ? (
            <Empty>No flights yet.</Empty>
          ) : (
            <SimpleBars
              data={perf}
              format={(v) => money(v)}
              series={[
                { key: 'revenue', label: 'Revenue', color: C.revenue },
                { key: 'cost', label: 'Flight cost', color: C.expenses },
              ]}
            />
          )}
        </Card>
      </div>
    </div>
  );
}

/** Visual week strip: each day row shows busy blocks. */
function ScheduleStrip({ a }: { a: ViewData['aircraft'] }) {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const blocks = a.rotationsDetail.flatMap((r) => {
    // Split rotations that cross midnight or the week boundary into day segments.
    const segs: { day: number; from: number; to: number; route: string }[] = [];
    // Timings are absolute minutes from the rotation start and may run past Sunday.
    let s = r.start;
    const e = Math.min(r.end, r.start + 10080);
    while (s < e) {
      const dayStart = Math.floor(s / 1440) * 1440;
      const segEnd = Math.min(e, dayStart + 1440);
      segs.push({ day: Math.floor(s / 1440) % 7, from: s - dayStart, to: segEnd - dayStart, route: r.route });
      s = segEnd;
    }
    return segs;
  });
  return (
    <div className="space-y-1 min-w-[560px]">
      <div className="grid grid-cols-[40px_1fr] text-[10px] text-ink-4">
        <span />
        <div className="flex justify-between">
          {[0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => (
            <span key={h}>{String(h).padStart(2, '0')}</span>
          ))}
        </div>
      </div>
      {days.map((d, i) => (
        <div key={d} className="grid grid-cols-[40px_1fr] items-center">
          <span className="text-xs text-ink-3">{d}</span>
          <div className="relative h-5 bg-field border border-line-2">
            {blocks
              .filter((b) => b.day === i)
              .map((b, j) => (
                <div key={j} className="absolute top-0.5 bottom-0.5 bg-accent text-[9px] text-white overflow-hidden px-1 leading-4" style={{ left: `${(b.from / 1440) * 100}%`, width: `${Math.max(0.6, ((b.to - b.from) / 1440) * 100)}%` }} title={b.route}>
                  {b.to - b.from > 120 ? b.route : ''}
                </div>
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function AircraftActions({ a }: { a: ViewData['aircraft'] }) {
  const { goto } = useGame();
  const cmd = useCommand();
  const hubs = useView('hubs');
  const [preset, setPreset] = useState('balanced');
  const [base, setBase] = useState('');
  const [name, setName] = useState(a.name ?? '');
  const [term, setTerm] = useState(72);
  const bases = (hubs.data?.bases ?? []).map((b) => b.airport).filter((b) => b !== a.base);
  return (
    <Card title="Management">
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          <button className="btn-ghost btn-sm" disabled={cmd.pending} onClick={() => cmd.run({ type: 'fleet.cCheck', aircraftId: a.id })}>
            <Wrench size={13} /> Start C-check
          </button>
          {a.ownership === 'owned' && (
            <ConfirmButton className="btn-danger btn-sm" confirmText={`Sell for ~${money(a.value)}?`} onConfirm={async () => (await cmd.run({ type: 'fleet.sell', aircraftId: a.id })).ok && goto('fleet')}>
              Sell aircraft
            </ConfirmButton>
          )}
          {a.lease?.type === 'operating' && (
            <ConfirmButton className="btn-danger btn-sm" confirmText="Return early (penalty may apply)?" onConfirm={async () => (await cmd.run({ type: 'fleet.returnLease', aircraftId: a.id })).ok && goto('fleet')}>
              Return to lessor
            </ConfirmButton>
          )}
        </div>
        {!a.freighter && (
          <div className="flex items-end gap-2">
            <Field label="Cabin refit (5 days)">
              <select className="input" value={preset} onChange={(e) => setPreset(e.target.value)}>
                <option value="high_density">High density (all economy)</option>
                <option value="economy">Economy</option>
                <option value="balanced">Balanced (small business cabin)</option>
                <option value="business">Business heavy</option>
                <option value="premium">Premium (first + business)</option>
              </select>
            </Field>
            <button className="btn-ghost" disabled={cmd.pending} onClick={() => cmd.run({ type: 'fleet.reconfigure', aircraftId: a.id, preset: preset as 'balanced' })}>
              Refit
            </button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <Field label="Transfer base (ferry flight)">
            <select className="input" value={base} onChange={(e) => setBase(e.target.value)}>
              <option value="">Select base...</option>
              {bases.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </Field>
          <button className="btn-ghost" disabled={!base || cmd.pending} onClick={() => cmd.run({ type: 'fleet.transfer', aircraftId: a.id, base })}>
            Transfer
          </button>
        </div>
        {a.ownership === 'owned' && (
          <div className="flex items-end gap-2">
            <Field label="Sale & leaseback term (months)">
              <input className="input" type="number" min={24} max={144} value={term} onChange={(e) => setTerm(Number(e.target.value))} />
            </Field>
            <ConfirmButton className="btn-ghost" confirmText="Sell & lease back?" onConfirm={() => cmd.run({ type: 'fleet.saleLeaseback', aircraftId: a.id, termMonths: term })}>
              Raise cash
            </ConfirmButton>
          </div>
        )}
        <div className="flex items-end gap-2">
          <Field label="Aircraft name">
            <input className="input" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
          </Field>
          <button className="btn-ghost" onClick={() => cmd.run({ type: 'fleet.rename', aircraftId: a.id, name })}>
            Save
          </button>
        </div>
      </div>
    </Card>
  );
}
