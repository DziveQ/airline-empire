import { useMemo, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useCommand, useGame, useView } from '../../api';
import { money, num, pct } from '../../format';
import { Card, PageHeader, Spinner, Empty, KV, Badge, Stat } from '../../ui';
import type { SectionProps } from '../Shell';

export function Airports({ param }: SectionProps) {
  if (param) return <AirportDetail code={param} />;
  return <AirportList />;
}

const REGIONS = ['all', 'EU', 'NA', 'LA', 'AS', 'ME', 'AF', 'OC'];

function AirportList() {
  const { goto } = useGame();
  const { data } = useView('airports');
  const [q, setQ] = useState('');
  const [region, setRegion] = useState('all');
  const [minSize, setMinSize] = useState(1);
  const [onlyMine, setOnlyMine] = useState(false);
  const rows = useMemo(
    () =>
      (data ?? [])
        .filter((a) => (region === 'all' || a.region === region) && a.size >= minSize && (!onlyMine || a.isBase || a.ownRoutes > 0))
        .filter((a) => !q || `${a.code} ${a.city} ${a.name} ${a.countryName}`.toLowerCase().includes(q.toLowerCase()))
        .sort((a, b) => b.size - a.size || b.pop - a.pop),
    [data, q, region, minSize, onlyMine],
  );
  if (!data) return <Spinner />;
  return (
    <div className="space-y-2">
      <PageHeader title="Airports" subtitle={`${data.length} airports worldwide · capacity, fees, slots and demand drivers`} />
      <Card
        bodyClass="overflow-x-auto max-h-[calc(100vh-150px)]"
        title={`${rows.length} shown`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <input className="input w-52" placeholder="Search..." value={q} onChange={(e) => setQ(e.target.value)} />
            <select className="input w-auto" value={region} onChange={(e) => setRegion(e.target.value)}>
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r === 'all' ? 'All regions' : r}
                </option>
              ))}
            </select>
            <select className="input w-auto" value={minSize} onChange={(e) => setMinSize(Number(e.target.value))}>
              {[1, 2, 3, 4, 5].map((s) => (
                <option key={s} value={s}>
                  Size ≥ {s}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-sm text-ink-2">
              <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} /> My network
            </label>
          </div>
        }
      >
        <table className="tbl">
          <thead>
            <tr>
              <th>Airport</th>
              <th>Country</th>
              <th className="num">Size</th>
              <th className="num">Catchment</th>
              <th className="num">Tourism</th>
              <th className="num">Business</th>
              <th className="num">Runway</th>
              <th className="num">Pax fee</th>
              <th className="num">Slots used</th>
              <th className="num">Your / other routes</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.code} className="clickable" onClick={() => goto('airports', a.code)}>
                <td>
                  <span className="font-mono font-semibold">{a.code}</span> {a.city} <span className="text-xs muted">{a.name}</span>
                </td>
                <td className="muted">{a.countryName}</td>
                <td className="num">{a.size}</td>
                <td className="num">{num(a.pop, 1)}M</td>
                <td className="num">{pct(a.tourism)}</td>
                <td className="num">{pct(a.business)}</td>
                <td className="num">{num(a.runwayM)} m</td>
                <td className="num">${a.paxFee.toFixed(0)}</td>
                <td className={`num ${a.slotUtilization > 0.9 ? 'text-bad' : a.slotUtilization > 0.75 ? 'text-warn' : ''}`}>{pct(a.slotUtilization)}</td>
                <td className="num">
                  {a.ownRoutes} / {a.competitorRoutes}
                </td>
                <td>
                  {a.isBase && <Badge tone="green">Base</Badge>} {!a.open && <Badge tone="red">Closed</Badge>} {a.closed && <Badge tone="amber">Weather</Badge>} {a.strike && <Badge tone="amber">Strike</Badge>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

function AirportDetail({ code }: { code: string }) {
  const { goto } = useGame();
  const { data: a, error } = useView('airport', code);
  const cmd = useCommand();
  if (error) return <Empty>Airport not found.</Empty>;
  if (!a) return <Spinner />;
  return (
    <div className="space-y-2">
      <PageHeader
        title={`${a.code} · ${a.name}`}
        subtitle={`${a.city}, ${a.countryName}`}
        actions={
          <>
            <button className="btn-ghost" onClick={() => goto('airports')}>
              <ArrowLeft size={16} /> Airports
            </button>
            <button className="btn-primary" onClick={() => goto('routes', `new:${a.code}`)}>
              Plan route here
            </button>
          </>
        }
      />
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
        <Stat label="Size" value={a.size} sub={`${a.gates} gates`} />
        <Stat label="Catchment" value={`${num(a.pop, 1)}M`} sub={`Tourism ${pct(a.tourism)} · Business ${pct(a.business)}`} />
        <Stat label="Runway" value={`${num(a.runwayM)} m`} />
        <Stat label="Slot utilization" value={pct(a.slotUtilization)} sub={`${num(a.slotCapacityWeek)} slots/week`} tone={a.slotUtilization > 0.9 ? 'text-bad' : undefined} />
        <Stat label="Congestion" value={pct(a.congestion)} sub={`Weather risk ${pct(a.weatherRisk)}`} />
        <Stat label="Terminal capacity" value={`${num(a.terminalCapacity)}/day`} />
      </div>
      <div className="grid gap-2 xl:grid-cols-3">
        <Card title="Fees & status">
          <KV k="Landing fee" v={`$${a.landingFee.toFixed(2)} per tonne MTOW`} />
          <KV k="Passenger fee" v={`$${a.paxFee.toFixed(2)} per departing passenger`} />
          <KV k="Fuel price factor" v={a.fuelMultiplier.toFixed(2)} />
          <KV k="Status" v={!a.open ? 'Not yet open' : a.closed ? 'Closed (weather)' : a.strike ? 'Strike' : 'Operating'} />
          <div className="mt-2 space-y-2">
            {a.isBase ? (
              <div className="text-sm text-good">This is one of your bases.</div>
            ) : a.canOpenBase ? (
              <div className="flex flex-col gap-2">
                <button className="btn-primary" disabled={cmd.pending} onClick={() => cmd.run({ type: 'base.open', airport: a.code, hub: true })}>
                  Open hub ({money(a.baseCost)})
                </button>
                <button className="btn-ghost" disabled={cmd.pending} onClick={() => cmd.run({ type: 'base.open', airport: a.code, hub: false })}>
                  Open outstation base ({money(a.baseCostSmall)})
                </button>
              </div>
            ) : (
              <div className="text-xs text-ink-3">Reach a higher company level to open more bases.</div>
            )}
          </div>
        </Card>
        <Card title="Airlines here">
          {a.airlines.length === 0 ? (
            <div className="text-sm text-ink-3">No simulated airline serves this airport yet.</div>
          ) : (
            a.airlines.map((x) => (
              <KV
                key={x.code}
                k={
                  <span>
                    <span className="inline-block h-2 w-2 mr-2" style={{ background: x.color }} />
                    {x.name}
                  </span>
                }
                v={`${x.routes} routes`}
              />
            ))
          )}
          <div className="mt-2">
            <div className="label">Route opening cost from your bases</div>
            {a.routeCostFrom.map((r) => (
              <KV key={r.base} k={`From ${r.base}`} v={r.base === a.code ? '-' : money(r.cost)} />
            ))}
          </div>
        </Card>
        <Card title="Biggest markets from here" bodyClass="card-b max-h-[420px] overflow-y-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Destination</th>
                <th className="num">Distance</th>
                <th className="num">Pax/day</th>
                <th className="num">Airlines</th>
              </tr>
            </thead>
            <tbody>
              {a.opportunities.map((o) => (
                <tr key={o.code} className="clickable" onClick={() => goto('airports', o.code)}>
                  <td>
                    <span className="font-mono">{o.code}</span> <span className="muted">{o.city}</span>
                  </td>
                  <td className="num">{num(o.distanceKm)} km</td>
                  <td className="num">{num(o.dailyDemand)}</td>
                  <td className="num">{o.competitors}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </div>
  );
}
