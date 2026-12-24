import { useState } from 'react';
import { ArrowLeft, ShoppingCart, Trash2, Wrench } from 'lucide-react';
import { useCommand, useGame, useView, type ViewData } from '../../api';
import { money, num, pct, tone, weekTime, minutesToClock } from '../../format';
import { Card, PageHeader, Spinner, Empty, Stat, KV, ConfirmButton, Field, Badge, Bar2, SimpleBars } from '../../ui';
import type { SectionProps } from '../Shell';

export function Fleet({ param }: SectionProps) {
  if (param) return <AircraftDetail id={param} />;
  return <FleetList />;
}

const STATUS_TONE: Record<string, 'green' | 'amber' | 'red' | 'blue' | 'slate'> = { active: 'green', maintenance: 'amber', grounded: 'red', delivering: 'blue', refit: 'amber' };

function FleetList() {
  const { goto } = useGame();
  const { data } = useView('fleet');
  const [filter, setFilter] = useState('');
  if (!data) return <Spinner />;
  const rows = data.filter((a) => !filter || `${a.registration} ${a.model} ${a.base} ${a.routes.join(' ')}`.toLowerCase().includes(filter.toLowerCase()));
  const value = data.reduce((s, a) => s + a.value, 0);
  const avgAge = data.length ? data.reduce((s, a) => s + a.age, 0) / data.length : 0;
  const idle = data.filter((a) => a.rotations === 0 && a.status !== 'delivering').length;
  return (
    <div className="space-y-2">
      <PageHeader
        title="Fleet"
        subtitle="Click an aircraft to manage its schedule, cabin, maintenance and ownership."
        actions={
          <button className="btn-primary" onClick={() => goto('market')}>
            <ShoppingCart size={16} /> Acquire aircraft
          </button>
        }
      />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Stat label="Aircraft" value={data.length} sub={`${data.filter((a) => a.ownership === 'owned').length} owned · ${data.filter((a) => a.ownership === 'leased').length} leased`} />
        <Stat label="Fleet market value" value={money(value)} />
        <Stat label="Average age" value={`${avgAge.toFixed(1)} yrs`} />
        <Stat label="Idle aircraft" value={idle} tone={idle ? 'text-warn' : undefined} sub="no schedule" />
      </div>
      <Card bodyClass="overflow-x-auto" title={`${rows.length} aircraft`} actions={<input className="input w-56" placeholder="Filter..." value={filter} onChange={(e) => setFilter(e.target.value)} />}>
        {data.length === 0 ? (
          <Empty>No aircraft. Visit the Market to buy or lease your first aircraft.</Empty>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Registration</th>
                <th>Type</th>
                <th>Status</th>
                <th>Base</th>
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
                    <Badge tone={STATUS_TONE[a.status]}>{a.status}</Badge>
                    {a.cCheckDue && <span className="ml-1"><Badge tone="amber">C-check due</Badge></span>}
                  </td>
                  <td className="font-mono">{a.base}</td>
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
        )}
      </Card>
    </div>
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
      <PageHeader
        title={`${a.registration}${a.name ? ` "${a.name}"` : ''}`}
        subtitle={`${a.manufacturer} ${a.model} · based at ${a.base} · ${a.ownership === 'leased' ? `${a.leaseType} lease` : 'owned'}`}
        actions={
          <button className="btn-ghost" onClick={() => goto('fleet')}>
            <ArrowLeft size={16} /> Fleet
          </button>
        }
      />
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
                { key: 'revenue', label: 'Revenue', color: '#2c5d93' },
                { key: 'cost', label: 'Flight cost', color: '#b02a20' },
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
