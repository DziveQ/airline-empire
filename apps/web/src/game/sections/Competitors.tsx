import { useState } from 'react';
import { useView, type ViewData } from '../../api';
import { money, num, pct, tone } from '../../format';
import { Card, PageHeader, Spinner, Badge, SimpleBars, ScoreBar, Meter, SectionLabel, KV, C } from '../../ui';
import { MapCanvas } from '../MapCanvas';
import { AirlineLogo } from '../../art/AirlineLogo';

const PERSONALITY: Record<string, string> = {
  aggressive_lcc: 'Aggressive low-cost',
  premium_intl: 'Premium international',
  regional: 'Regional',
  conservative: 'Financially conservative',
  lcc: 'Low-cost',
  flag_carrier: 'Flag carrier',
  cargo: 'Cargo specialist',
};

type Co = ViewData['competitors'][number];

function strategy(c: Co) {
  return `${c.personality ? (PERSONALITY[c.personality] ?? c.personality) : 'Player airline'} · ${c.positioning}`;
}

function ProfileCard({ c, rank, selected, onClick }: { c: Co; rank: number; selected: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className={`card text-left p-3 cursor-pointer flex flex-col gap-2 hover:border-line-3 ${selected ? 'outline-2 outline-accent -outline-offset-1' : ''} ${c.status === 'bankrupt' ? 'opacity-60' : ''}`}>
      <div className="flex items-center gap-2.5">
        <AirlineLogo code={c.code} color={c.color} size={34} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="font-semibold truncate">{c.name}</span>
            {c.isYou && <Badge tone="blue">You</Badge>}
            {c.status === 'bankrupt' && (c.acquiredBy ? <Badge tone="slate">Acquired by {c.acquiredBy}</Badge> : <Badge tone="red">Bankrupt</Badge>)}
          </div>
          <div className="text-xs text-ink-3 truncate">{strategy(c)}</div>
        </div>
        <div className="text-right shrink-0">
          <div className="micro">Rank</div>
          <div className="text-base font-semibold tabular-nums">#{rank}</div>
        </div>
      </div>
      <div className="grid grid-cols-4 gap-1 text-center">
        {[
          [c.fleet, 'Aircraft'],
          [c.routes, 'Routes'],
          [pct(c.marketShare, 1), 'Share'],
          [pct(c.loadFactor), 'Load'],
        ].map(([v, k]) => (
          <div key={k as string} className="tile px-1 py-1">
            <div className="text-sm font-semibold tabular-nums">{v}</div>
            <div className="text-[10px] text-ink-4">{k}</div>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between text-xs">
        <span className="text-ink-3">
          Hubs <span className="font-mono text-ink-2">{c.hubs.join(' ') || '-'}</span>
        </span>
        <span className={`font-semibold tabular-nums ${tone(c.profit30)}`}>{money(c.profit30, { sign: true })} / 30d</span>
      </div>
      <Meter label="Reputation" value={c.reputation} max={100} display={num(c.reputation)} tone="bg-accent" />
    </button>
  );
}

/** Routes this airline flies that you also fly, with frequencies and economy fares. */
function Overlap({ c }: { c: Co }) {
  if (c.isYou) return null;
  return (
    <Card title={`Route overlap with ${c.name}`} actions={<span className="text-xs text-ink-3">{c.overlap.length} shared airport pair{c.overlap.length === 1 ? '' : 's'}</span>}>
      {c.overlap.length === 0 ? (
        <div className="text-sm text-ink-3">You do not compete with {c.name} on any route.</div>
      ) : (
        <table className="tbl">
          <thead>
            <tr>
              <th>Route</th>
              <th className="num">Distance</th>
              <th className="num">Your flights / wk</th>
              <th className="num">Their flights / wk</th>
              <th className="num">Your economy fare</th>
              <th className="num">Their economy fare</th>
              <th className="num">Difference</th>
            </tr>
          </thead>
          <tbody>
            {c.overlap.map((o) => {
              const diff = o.theirY > 0 ? o.yourY / o.theirY - 1 : 0;
              return (
                <tr key={o.pair}>
                  <td className="font-mono">{o.pair}</td>
                  <td className="num">{num(o.distanceKm)} km</td>
                  <td className="num">{o.yourWeekly}</td>
                  <td className="num">{o.theirWeekly}</td>
                  <td className="num">{money(o.yourY)}</td>
                  <td className="num">{money(o.theirY)}</td>
                  <td className={`num ${Math.abs(diff) < 0.03 ? 'text-ink-3' : diff > 0 ? 'text-warn' : 'text-good'}`}>
                    {diff > 0 ? '+' : ''}
                    {pct(diff, 0)} {Math.abs(diff) < 0.03 ? '' : diff > 0 ? 'dearer' : 'cheaper'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function Profile({ c, all }: { c: Co; all: Co[] }) {
  const airports = useView('airports');
  const map = useView('map');
  const m = map.data;
  const routes = m?.routes.filter((r) => r.companyId === c.id) ?? [];
  const routeIds = new Set(routes.map((r) => r.id));
  const filtered = m ? { routes, flights: m.flights.filter((f) => routeIds.has(f.routeId)), bases: m.bases.filter((b) => b.companyId === c.id) } : undefined;
  const active = all.filter((x) => x.status === 'active');
  const avg = (f: (x: Co) => number) => (active.length ? active.reduce((s, x) => s + f(x), 0) / active.length : 0);
  const margin = c.revenue30 > 0 ? c.profit30 / c.revenue30 : 0;
  return (
    <section className="hero">
      <div className="grid xl:grid-cols-[1fr_1.3fr]">
        <div className="p-4 lg:p-5 flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <AirlineLogo code={c.code} color={c.color} size={48} />
            <div>
              <div className="micro text-navy-dim">
                {c.code} · {c.region ?? 'Global'}
              </div>
              <h2 className="text-xl font-semibold leading-tight">{c.name}</h2>
              <div className="text-sm text-navy-text">{strategy(c)}</div>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-px rounded-[6px] overflow-hidden bg-navy-line border border-navy-line">
            {[
              ['Valuation', money(c.valuation)],
              ['Revenue 30d', money(c.revenue30)],
              ['Margin 30d', pct(margin, 1)],
              ['Passengers 30d', num(c.pax30)],
              ['Credit rating', c.creditRating],
              ['Debt', money(c.debt)],
            ].map(([k, v]) => (
              <div key={k} className="bg-navy-2 px-3 py-2">
                <div className="text-[10px] font-semibold uppercase tracking-[0.07em] text-navy-dim">{k}</div>
                <div className="text-base font-semibold tabular-nums">{v}</div>
              </div>
            ))}
          </div>
          <div className="text-xs text-navy-text space-y-1">
            <div className="flex justify-between">
              <span>Load factor vs industry average</span>
              <span className="tabular-nums">
                {pct(c.loadFactor)} vs {pct(avg((x) => x.loadFactor))}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Fleet vs industry average</span>
              <span className="tabular-nums">
                {c.fleet} vs {num(avg((x) => x.fleet), 1)}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Brand awareness</span>
              <span className="tabular-nums">{Math.round(c.awareness)}%</span>
            </div>
          </div>
        </div>
        <div className="border-t xl:border-t-0 xl:border-l border-navy-line">
          {airports.data && (
            <MapCanvas key={c.id} airports={airports.data} map={filtered} layers={{ competitorRoutes: true, allAirports: false, flights: true, congestion: false, demand: false }} tintCompetitors legend={false} height="h-full min-h-[280px]" fitTo={filtered ? [...new Set([...filtered.bases.map((b) => b.airport), ...routes.flatMap((r) => [r.origin, r.destination])])] : undefined} />
          )}
        </div>
      </div>
    </section>
  );
}

export function Competitors() {
  const { data } = useView('competitors');
  const [sel, setSel] = useState<string | null>(null);
  if (!data) return <Spinner />;
  const rows = [...data].sort((a, b) => b.valuation - a.valuation);
  const current = rows.find((r) => r.id === sel) ?? rows.find((r) => !r.isYou) ?? rows[0];
  const chart = rows.filter((r) => r.status === 'active').map((r) => ({ label: r.code, revenue: r.revenue30, profit: r.profit30 }));
  return (
    <div className="space-y-2">
      <PageHeader title="Competitors" subtitle="AI airlines follow the same economic rules as you: they buy, lease, borrow, set fares and can go bankrupt. Select an airline to see its network." />
      {current && <Profile c={current} all={rows} />}
      {current && <Overlap c={current} />}
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {rows.map((c, i) => (
          <ProfileCard key={c.id} c={c} rank={i + 1} selected={c.id === current?.id} onClick={() => setSel(c.id)} />
        ))}
      </div>
      <div className="grid gap-2 xl:grid-cols-[1.4fr_1fr]">
        <Card title="League table" bodyClass="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>#</th>
                <th>Airline</th>
                <th className="num">Pax 30d</th>
                <th className="num">Revenue 30d</th>
                <th className="num">Profit 30d</th>
                <th>Reputation</th>
                <th className="num">Rating</th>
                <th className="num">Valuation</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c, i) => (
                <tr key={c.id} className={`clickable ${c.isYou ? 'bg-sel' : ''}`} onClick={() => setSel(c.id)}>
                  <td className="muted">{i + 1}</td>
                  <td>
                    <span className="inline-flex items-center gap-2">
                      <AirlineLogo code={c.code} color={c.color} size={18} />
                      <span className="font-medium">{c.name}</span>
                    </span>
                  </td>
                  <td className="num">{num(c.pax30)}</td>
                  <td className="num">{money(c.revenue30)}</td>
                  <td className={`num ${tone(c.profit30)}`}>{money(c.profit30, { sign: true })}</td>
                  <td className="min-w-[100px]">
                    <ScoreBar value={c.reputation} />
                  </td>
                  <td className="num">{c.creditRating}</td>
                  <td className="num">{money(c.valuation)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="Revenue and profit, last 30 days">
          <SimpleBars
            data={chart}
            format={(v) => money(v)}
            series={[
              { key: 'revenue', label: 'Revenue', color: C.revenue },
              { key: 'profit', label: 'Profit', color: C.profit },
            ]}
          />
          <SectionLabel>Industry</SectionLabel>
          <KV k="Airlines tracked" v={rows.length} />
          <KV k="Bankrupt" v={rows.filter((r) => r.status === 'bankrupt' && !r.acquiredBy).length} />
          <KV k="Taken over" v={rows.filter((r) => r.acquiredBy).length} />
        </Card>
      </div>
    </div>
  );
}
