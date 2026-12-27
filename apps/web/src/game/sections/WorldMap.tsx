import { useEffect, useRef, useState } from 'react';
import { Layers, Landmark, PlaneTakeoff, PlaneLanding, Clock3, Inbox as Inbox_, Newspaper, AlertTriangle, X, Plus, Minus, Maximize2 } from 'lucide-react';
import { openFlightRelease } from '../FlightRelease';
import { openAircraft3D } from '../AircraftViewer';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { useGame, useGameState, useView, useNow, type ViewData } from '../../api';
import { money, num, pct, localTime, utcOffsetLabel } from '../../format';
import { Spinner, KV, Badge, Meter, SectionLabel, C } from '../../ui';
import { MapCanvas, DEFAULT_LAYERS, MAP, type MapLayers, type MapApi } from '../MapCanvas';
import { Globe3D } from '../Globe3D';
import { GamePanel } from '../GameUI';
import { AirlineLogo } from '../../art/AirlineLogo';
import { Photo, airportPhotoKey, aircraftPhotoKey, newsPhotoKey } from '../../art/Photo';

type MapRoute = ViewData['map']['routes'][number];
type Airport = ViewData['airports'][number];

const LAYER_LABELS: [keyof MapLayers, string, string][] = [
  ['competitorRoutes', 'Competitors', 'Rivals'],
  ['allAirports', 'All airports', 'Airports'],
  ['flights', 'Live flights', 'Flights'],
  ['congestion', 'Congestion', 'Slots'],
  ['demand', 'Demand', 'Demand'],
];

function loadLayers(): MapLayers {
  try {
    return { ...DEFAULT_LAYERS, ...JSON.parse(localStorage.getItem('ae.mapLayers') ?? '{}') };
  } catch {
    return DEFAULT_LAYERS;
  }
}

function AirportPanel({ code }: { code: string }) {
  const { goto } = useGame();
  const { data: a } = useView('airport', code);
  if (!a) return <Spinner />;
  return (
    <div className="space-y-3 fade-in">
      <Photo k={airportPhotoKey(a.code, a.size)} small className="-mx-3 -mt-3 h-[130px]">
        <div className="absolute inset-0 scrim-b" />
        <span className="absolute right-2 top-1.5 z-[1] text-[10px] text-white/60">Representative photo</span>
        <div className="absolute inset-x-3 bottom-2 z-[1] text-white">
          <div className="flex items-baseline gap-2">
            <span className="font-mono text-lg font-semibold">{a.code}</span>
            <span className="text-base font-semibold">{a.city}</span>
          </div>
          <div className="text-xs text-white/75">
            {a.name} · {a.countryName}
          </div>
        </div>
      </Photo>
      <div>
        <div className="flex flex-wrap gap-1.5 mt-1.5">
          <Badge tone="blue">Size {a.size}</Badge>
          {a.isBase && <Badge tone="green">Your base</Badge>}
          {!a.open && <Badge tone="red">Closed</Badge>}
          {a.closed && <Badge tone="amber">Weather closure</Badge>}
          {a.strike && <Badge tone="amber">Strike</Badge>}
        </div>
      </div>
      <div>
        <KV k="Catchment" v={`${num(a.pop, 1)}M people`} />
        <KV k="Longest runway" v={`${num(a.runwayM)} m`} />
        <KV k="Passenger fee" v={money(a.paxFee * 100)} />
        <KV k="Landing fee" v={`${money(a.landingFee * 100)} / t`} />
        <KV k="Gates" v={num(a.gates)} />
      </div>
      <Meter label="Slot utilization" value={a.slotUtilization} display={pct(a.slotUtilization)} tone={a.slotUtilization > 0.9 ? 'bg-bad' : a.slotUtilization > 0.7 ? 'bg-warn' : 'bg-good'} />
      <div>
        <SectionLabel>Airlines operating</SectionLabel>
        {a.airlines.length === 0 ? (
          <div className="text-xs text-ink-3">No airline serves this airport yet.</div>
        ) : (
          <div className="space-y-1">
            {a.airlines.slice(0, 5).map((x) => (
              <div key={x.code} className="flex items-center gap-2 text-sm">
                <AirlineLogo code={x.code} color={x.color} size={18} />
                <span className="truncate">{x.name}</span>
                <span className="ml-auto text-xs text-ink-3 tabular-nums">{x.routes} routes</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div>
        <SectionLabel>Market opportunities</SectionLabel>
        {a.opportunities.slice(0, 5).map((o) => (
          <div key={o.code} className="flex justify-between text-sm py-0.5">
            <span>
              <span className="font-mono">{o.code}</span> <span className="muted">{o.city}</span>
            </span>
            <span className="tabular-nums muted">
              {num(o.dailyDemand)}/day{o.competitors ? ` · ${o.competitors} rivals` : ''}
            </span>
          </div>
        ))}
      </div>
      <div className="flex gap-1.5">
        <button className="btn-ghost btn-sm flex-1" onClick={() => goto('airports', a.code)}>
          Airport profile
        </button>
        <button className="btn-primary btn-sm flex-1" onClick={() => goto('routes', `new:${a.code}`)}>
          Plan route here
        </button>
      </div>
    </div>
  );
}

function OwnRoutePanel({ id }: { id: string }) {
  const { goto } = useGame();
  const { data: r } = useView('route', id);
  if (!r) return <Spinner />;
  const c = r.costs30;
  return (
    <div className="space-y-3 fade-in">
      <div>
        <div className="font-mono text-lg font-semibold">
          {r.origin} – {r.destination}
        </div>
        <div className="text-sm text-ink-3">
          {r.originCity} to {r.destinationCity} · {num(r.distanceKm)} km
        </div>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        <div className="tile">
          <div className="micro">Load factor</div>
          <div className="text-base font-semibold tabular-nums">{pct(r.loadFactor)}</div>
        </div>
        <div className="tile">
          <div className="micro">Weekly</div>
          <div className="text-base font-semibold tabular-nums">{r.weeklyFlights}×</div>
        </div>
        <div className="tile">
          <div className="micro">Profit 7d</div>
          <div className={`text-base font-semibold tabular-nums ${r.profit7 >= 0 ? 'text-good' : 'text-bad'}`}>{money(r.profit7, { sign: true })}</div>
        </div>
      </div>
      <div>
        <KV k="Aircraft assigned" v={r.assigned.length ? r.assigned.map((a) => a.registration).join(', ') : 'None'} />
        <KV k="Fares (Y / J / F)" v={`${money(r.prices.Y)} / ${money(r.prices.J)} / ${money(r.prices.F)}`} />
        <KV k="Passengers (7 days)" v={num(r.pax7)} />
        <KV k="Daily demand (both ways)" v={num(r.segments.reduce((s, x) => s + x.daily, 0))} />
        <KV k="Revenue (7 days)" v={money(r.revenue7)} />
        <KV k="Operating cost (7 days)" v={money(r.cost7)} />
        <KV k="Competitors on route" v={r.competitors.filter((x) => !x.isYou).length} />
      </div>
      {c.total > 0 && (
        <div>
          <SectionLabel>Direct costs · {c.days} days</SectionLabel>
          <div className="flex h-[8px] rounded-full overflow-hidden">
            {[
              [c.fuel, '#c98a12'],
              [c.fees, '#2a66ad'],
              [c.maint, '#6a52b8'],
              [c.service, '#12a4b6'],
              [c.other, '#8a919b'],
            ].map(([v, col], i) => (
              <div key={i} style={{ width: `${((v as number) / c.total) * 100}%`, background: col as string }} />
            ))}
          </div>
          <div className="grid grid-cols-2 gap-x-3 mt-1.5 text-xs text-ink-3">
            <span>Fuel {money(c.fuel)}</span>
            <span>Airport & nav {money(c.fees)}</span>
            <span>Maintenance {money(c.maint)}</span>
            <span>Catering {money(c.service)}</span>
          </div>
        </div>
      )}
      <button className="btn-primary btn-sm w-full" onClick={() => goto('routes', r.id)}>
        Manage route
      </button>
    </div>
  );
}

function CompetitorRoutePanel({ r }: { r: MapRoute }) {
  return (
    <div className="space-y-3 fade-in">
      <div className="flex items-center gap-2">
        <AirlineLogo code={r.companyCode} color={r.color} size={30} />
        <div>
          <div className="font-mono text-lg font-semibold leading-tight">
            {r.origin} – {r.destination}
          </div>
          <div className="text-sm text-ink-3">{r.companyName}</div>
        </div>
      </div>
      <KV k="Distance" v={`${num(r.distanceKm)} km`} />
      <KV k="Flight in progress" v={r.active ? 'Yes' : 'No'} />
      <p className="text-xs text-ink-3">Competitor revenue and loads are not public. Compare their network in Competitors.</p>
    </div>
  );
}

type Selection = { kind: 'airport'; code: string } | { kind: 'route'; route: MapRoute } | { kind: 'flight'; id: string } | null;

/** An aircraft in the air: live progress, and for own flights the load and aircraft. */
function FlightPanel({ id }: { id: string }) {
  const { goto } = useGame();
  const map = useView('map');
  const ops = useView('operations');
  const f = map.data?.flights.find((x) => x.id === id);
  if (!f) return <div className="text-sm text-ink-3">This flight has landed.</div>;
  const own = f.own ? ops.data?.flights.find((x) => x.id === id) : undefined;
  const route = map.data?.routes.find((r) => r.id === f.routeId);
  return (
    <div className="space-y-3 fade-in">
      {own && <Photo k={aircraftPhotoKey(own.model, '')} small className="-mx-3 -mt-3 h-[120px]" />}
      <div className="flex items-center gap-2">
        {route && <AirlineLogo code={route.companyCode} color={route.color} size={30} />}
        <div>
          <div className="font-mono text-lg font-semibold leading-tight">{own ? own.flightNo : `${f.from} – ${f.to}`}</div>
          <div className="text-sm text-ink-3">{own ? `${own.fromCity} to ${own.toCity}` : route?.companyName}</div>
        </div>
      </div>
      <div>
        <div className="mb-1 flex justify-between text-xs text-ink-3">
          <span className="font-mono">{f.from}</span>
          <span className="tabular-nums">{pct(f.progress)} flown</span>
          <span className="font-mono">{f.to}</span>
        </div>
        <div className="h-[5px] rounded-full bg-white/8">
          <div className="h-full rounded-full bg-flight" style={{ width: `${f.progress * 100}%` }} />
        </div>
      </div>
      {own ? (
        <>
          <div>
            <KV k="Aircraft" v={`${own.registration} · ${own.model}`} />
            <KV k="Phase" v={own.phaseLabel} />
            <KV k="Off-block / ETA (UTC)" v={`${own.etd} / ${own.eta}`} />
            <KV k="Passengers" v={`${num(own.pax)} of ${num(own.seats)} (${pct(own.seats ? own.pax / own.seats : 0)})`} />
            {own.cargoKg > 0 && <KV k="Cargo" v={`${num(own.cargoKg)} kg`} />}
            <KV k="Delay" v={own.delayMin > 0 ? <span className="text-warn">+{own.delayMin} min</span> : 'On time'} />
          </div>
          <div className="flex gap-1.5">
            <button className="btn-ghost btn-sm flex-1" onClick={() => goto('fleet', own.aircraftId)}>
              Aircraft
            </button>
            <button className="btn-ghost btn-sm flex-1" onClick={() => goto('routes', own.routeId)}>
              Route
            </button>
            <button className="btn-primary btn-sm flex-1" onClick={() => openFlightRelease(own.id)}>
              Flight release
            </button>
          </div>
          <div className="flex gap-1.5">
            <button className="btn-ghost btn-sm flex-1" onClick={() => openAircraft3D(own.aircraftId)}>
              3D view and upgrades
            </button>
          </div>
        </>
      ) : (
        <p className="text-xs text-ink-3">Competitor load and revenue are not public. Compare their network in Competitors.</p>
      )}
    </div>
  );
}

/** Income, costs and result over the last 60 days, with 30-day totals. */
function FinancePanel() {
  const { goto } = useGame();
  const { data: d } = useView('dashboard');
  const hist = (d?.history ?? []).slice(-60);
  const l30 = d?.last30;
  return (
    <GamePanel id="map.finance" title="Financial overview" icon={Landmark} actions={<button className="hud-btn !h-[26px] !text-xs" onClick={() => goto('finance')}>Finance</button>} bodyClass="p-0">
      {hist.length < 2 ? (
        <div className="p-3 text-sm text-ink-3">The chart fills in as days pass: one point per day, closed at 00:00 UTC.</div>
      ) : (
        <div className="px-1 pt-2">
          <ResponsiveContainer width="100%" height={150}>
            <LineChart data={hist} margin={{ top: 4, right: 10, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
              <XAxis dataKey="label" stroke="#697083" fontSize={10} tickLine={false} axisLine={false} minTickGap={40} />
              <YAxis stroke="#697083" fontSize={10} tickLine={false} axisLine={false} width={48} tickFormatter={(v) => money(Number(v), { compact: true })} />
              <Tooltip contentStyle={{ background: '#1b1e27', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 8, fontSize: 12 }} labelStyle={{ color: '#f2f4f8' }} formatter={(v) => money(Number(v))} />
              <Line type="monotone" dataKey="revenue" name="Income" stroke={C.revenue} strokeWidth={1.6} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="expenses" name="Costs" stroke={C.lf} strokeWidth={1.6} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="profit" name="Result" stroke={C.profit} strokeWidth={1.6} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      {l30 && <div className="border-t border-line px-3 pt-1.5 text-[9.5px] font-semibold uppercase tracking-[0.09em] text-ink-4">Last 30 days</div>}
      {l30 && (
        <div className="grid grid-cols-3">
          {[
            ['Income', money(l30.revenue), C.revenue, ''],
            ['Costs', money(l30.expenses), C.lf, ''],
            ['Result', money(l30.profit, { sign: true }), C.profit, l30.profit >= 0 ? 'text-good' : 'text-bad'],
          ].map(([k, v, col, cls]) => (
            <div key={k} className="border-r border-line px-3 py-2 last:border-r-0">
              <div className="flex items-center gap-1.5 text-[9.5px] font-semibold uppercase tracking-[0.09em] text-ink-4">
                <span className="h-[8px] w-[3px] rounded-full" style={{ background: col }} />
                {k}
              </div>
              <div className={`text-[14px] font-semibold tabular-nums ${cls || 'text-ink'}`}>{v}</div>
            </div>
          ))}
        </div>
      )}
    </GamePanel>
  );
}

const FLIGHT_STATUS: Record<string, { label: string; cls: string }> = {
  scheduled: { label: 'Scheduled', cls: 'text-ink-3' },
  delayed: { label: 'Delayed', cls: 'text-warn' },
  airborne: { label: 'Airborne', cls: 'text-flight' },
  landed: { label: 'Landed', cls: 'text-good' },
  cancelled: { label: 'Cancelled', cls: 'text-bad' },
};

function RecentFlights({ onPick }: { onPick: (id: string) => void }) {
  const { goto } = useGame();
  const { data } = useView('operations');
  const rows = (data?.flights ?? [])
    .filter((f) => f.phase !== 'scheduled' && f.phase !== 'planned')
    .sort((a, b) => b.etdAt - a.etdAt)
    .slice(0, 12);
  return (
    <GamePanel id="map.flights" title="Recent flights" icon={PlaneTakeoff} grow actions={<button className="hud-btn !h-[26px] !text-xs" onClick={() => goto('operations')}>Boards</button>} bodyClass="p-1.5">
      {!data ? null : data.flights.length === 0 ? (
        <div className="p-2 text-sm text-ink-3">
          No flights today.{' '}
          <button className="cursor-pointer text-[#7aa8ff] hover:underline" onClick={() => goto('routes', 'new')}>
            Open your first route
          </button>{' '}
          and assign an aircraft.
        </div>
      ) : rows.length === 0 ? (
        <div className="p-2 text-sm text-ink-3">No departures yet today. Next: {data.flights[0]?.flightNo} at {data.flights[0]?.std}.</div>
      ) : (
        rows.map((f) => {
          const base = FLIGHT_STATUS[f.status] ?? FLIGHT_STATUS.scheduled;
          const st = { label: f.status === 'airborne' && f.delayMin > 0 ? `${f.phaseLabel} +${f.delayMin}m` : f.phaseLabel, cls: f.waitingAircraft ? 'text-warn' : base.cls };
          return (
            <button key={f.id} onClick={() => (f.phase === 'airborne' ? onPick(f.id) : openFlightRelease(f.id))} className="flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2 py-1.5 text-left transition-colors hover:bg-white/5 active:bg-white/8">
              <span className={`grid h-[28px] w-[28px] shrink-0 place-items-center rounded-[7px] ${f.status === 'airborne' ? 'bg-flight/15 text-flight' : f.status === 'cancelled' ? 'bg-bad/15 text-bad' : 'bg-white/6 text-ink-3'}`}>
                {f.status === 'landed' ? <PlaneLanding size={14} /> : <PlaneTakeoff size={14} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex justify-between gap-2 text-[12.5px]">
                  <span className="font-mono font-semibold text-ink">{f.flightNo}</span>
                  <span className={`text-[11.5px] ${st.cls}`}>{st.label}</span>
                </span>
                <span className="flex justify-between gap-2 text-[11px] text-ink-4">
                  <span className="truncate">
                    {f.from} → {f.to} · {f.registration}
                  </span>
                  <span className="tabular-nums">
                    {f.std} · {f.seats ? pct(f.pax / f.seats) : '–'}
                  </span>
                </span>
              </span>
            </button>
          );
        })
      )}
    </GamePanel>
  );
}

/** Analog clock face. */
function ClockFace({ hour, minute }: { hour: number; minute: number }) {
  const ha = ((hour % 12) + minute / 60) * 30;
  const ma = minute * 6;
  return (
    <svg viewBox="-20 -20 40 40" className="h-[46px] w-[46px]" aria-hidden>
      <circle r={18.5} fill="#e9ecf2" stroke="rgba(255,255,255,0.25)" strokeWidth={1} />
      {Array.from({ length: 12 }, (_, i) => {
        const a = (i * Math.PI) / 6;
        return <line key={i} x1={Math.sin(a) * 14.5} y1={-Math.cos(a) * 14.5} x2={Math.sin(a) * 16.5} y2={-Math.cos(a) * 16.5} stroke="#2a2f3a" strokeWidth={i % 3 === 0 ? 1.4 : 0.7} />;
      })}
      <line x1={0} y1={2} x2={0} y2={-9} stroke="#12141b" strokeWidth={2} strokeLinecap="round" transform={`rotate(${ha})`} />
      <line x1={0} y1={2.5} x2={0} y2={-13.5} stroke="#12141b" strokeWidth={1.2} strokeLinecap="round" transform={`rotate(${ma})`} />
      <circle r={1.4} fill="#f0524f" />
    </svg>
  );
}

/** Live local time at the airline's key airports (IANA zones, daylight saving included). */
function WorldClocks({ airports }: { airports: Airport[] }) {
  const s = useGameState().data!;
  const map = useView('map');
  const now = useNow(15_000);
  const byCode = new Map(airports.map((a) => [a.code, a]));
  const keys: string[] = [];
  const push = (c?: string) => c && byCode.has(c) && !keys.includes(c) && keys.push(c);
  push(s.header.hq);
  for (const b of map.data?.bases ?? []) if (b.own) push(b.airport);
  const served = [...new Set((map.data?.routes ?? []).filter((r) => r.own).flatMap((r) => [r.origin, r.destination]))].map((c) => byCode.get(c)!).filter(Boolean);
  served.sort((a, b) => b.size - a.size || b.pop - a.pop).forEach((a) => push(a.code));
  ['LHR', 'JFK', 'DXB', 'HND', 'SYD'].forEach((c) => push(c));
  return (
    <GamePanel id="map.clocks" title="World clocks" icon={Clock3} bodyClass="px-2 py-2.5">
      <div className="grid grid-cols-4 gap-1">
        {keys.slice(0, 4).map((c) => {
          const a = byCode.get(c)!;
          const [hh, mm] = localTime(a.tz, now).split(':').map(Number);
          const wd = new Intl.DateTimeFormat('en-GB', { timeZone: a.tz, weekday: 'short' }).format(now);
          return (
            <div key={c} className="flex min-w-0 flex-col items-center text-center" title={`${a.city} (${a.tz})`}>
              <ClockFace hour={hh} minute={mm} />
              <div className="mt-1 max-w-full truncate text-[12px] font-semibold text-ink">{a.city}</div>
              <div className="whitespace-nowrap text-[10.5px] tabular-nums text-ink-3">
                {localTime(a.tz, now)} · <span className="font-mono">{c}</span>
              </div>
              <div className="whitespace-nowrap text-[10px] tabular-nums text-ink-4">
                {wd} · {utcOffsetLabel(a.tz, now)}
              </div>
            </div>
          );
        })}
      </div>
    </GamePanel>
  );
}

function Inbox() {
  const { goto } = useGame();
  const s = useGameState().data!;
  const live = useView('header').data ?? s.header;
  const { data: d } = useView('dashboard');
  const notes = d?.notifications.slice(0, 8) ?? [];
  const critical = live.alerts.filter((a) => a.level === 'critical').length;
  return (
    <GamePanel
      id="map.inbox"
      title={
        <span className="inline-flex items-center gap-2">
          Inbox
          {live.alerts.length > 0 && <span className={`rounded-[5px] px-1.5 text-[10.5px] leading-[17px] font-semibold ${critical ? 'bg-bad text-white' : 'bg-warn text-black'}`}>{live.alerts.length}</span>}
        </span>
      }
      icon={Inbox_}
      grow
      bodyClass="p-1.5"
    >
      {live.alerts.length === 0 && notes.length === 0 && <div className="p-2 text-sm text-ink-3">All clear. Nothing needs your attention.</div>}
      {live.alerts.map((a, i) => (
        <button key={`a${i}`} onClick={() => goto(a.section, a.param)} className="flex w-full cursor-pointer gap-2.5 rounded-[8px] px-2 py-1.5 text-left hover:bg-white/5">
          <span className={`mt-0.5 grid h-[22px] w-[22px] shrink-0 place-items-center rounded-[6px] ${a.level === 'critical' ? 'bg-bad/20 text-bad' : a.level === 'warning' ? 'bg-warn/15 text-warn' : 'bg-accent/15 text-[#7aa8ff]'}`}>
            <AlertTriangle size={12} />
          </span>
          <span className="min-w-0">
            <span className="block text-[12.5px] leading-snug text-ink">{a.text}</span>
            <span className={`text-[10.5px] font-semibold uppercase tracking-[0.07em] ${a.level === 'critical' ? 'text-bad' : a.level === 'warning' ? 'text-warn' : 'text-ink-4'}`}>{a.level === 'critical' ? 'Must respond' : a.level}</span>
          </span>
        </button>
      ))}
      {notes.length > 0 && <div className="px-2 pt-2 pb-1 text-[9.5px] font-semibold uppercase tracking-[0.09em] text-ink-4">Messages</div>}
      {notes.map((n) => (
        <div key={n.id} className="rounded-[8px] px-2 py-1.5" title={n.body}>
          <div className="text-[12.5px] leading-snug text-ink-2">{n.headline}</div>
        </div>
      ))}
    </GamePanel>
  );
}

function WorldNews() {
  const { goto } = useGame();
  const { data: d } = useView('dashboard');
  const items = d?.newsFeed.slice(0, 6) ?? [];
  return (
    <GamePanel id="map.news" title="World news" icon={Newspaper} grow actions={<button className="hud-btn !h-[26px] !text-xs" onClick={() => goto('news')}>All</button>} bodyClass="p-1.5">
      {items.length === 0 && <div className="p-2 text-sm text-ink-3">No news yet.</div>}
      {items.map((n) => (
        <button key={n.id} onClick={() => goto('news')} className="flex w-full cursor-pointer gap-2.5 rounded-[8px] p-1.5 text-left hover:bg-white/5">
          <span className="min-w-0 flex-1">
            <span className={`block text-[9.5px] font-semibold uppercase tracking-[0.09em] ${n.own ? 'text-[#7aa8ff]' : n.category === 'event' ? 'text-bad' : 'text-ink-4'}`}>
              {n.own ? 'Your airline' : n.category} · {n.date.replace(/\s\d\d:\d\d$/, '')}
            </span>
            <span className="line-clamp-2 text-[12.5px] leading-snug text-ink">{n.headline}</span>
          </span>
          <Photo k={newsPhotoKey(n.category, n.headline)} small credit={false} className="h-[44px] w-[64px] shrink-0 rounded-[6px]" />
        </button>
      ))}
    </GamePanel>
  );
}

function Inspector({ sel, onClose }: { sel: NonNullable<Selection>; onClose: () => void }) {
  const title = sel.kind === 'airport' ? 'Airport' : sel.kind === 'flight' ? 'Flight' : sel.route.own ? 'Your route' : 'Competitor route';
  return (
    <section className="glass window-in pointer-events-auto flex min-h-0 flex-col overflow-hidden">
      <header className="flex h-[38px] shrink-0 items-center gap-2 border-b border-line pl-3 pr-1.5">
        <h2 className="flex-1 text-[13px] font-semibold">{title}</h2>
        <button className="hud-btn !h-[26px] !min-w-[26px] !px-0" onClick={onClose} aria-label="Close inspector" title="Close (Esc)">
          <X size={14} />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {sel.kind === 'airport' ? <AirportPanel key={sel.code} code={sel.code} /> : sel.kind === 'flight' ? <FlightPanel id={sel.id} /> : sel.route.own ? <OwnRoutePanel id={sel.route.id} /> : <CompetitorRoutePanel r={sel.route} />}
      </div>
    </section>
  );
}

/**
 * The persistent world map behind every screen. On the map screen it shows
 * floating panels, a toolbar and a contextual inspector; under a window it
 * is dimmed. It stays mounted, so zoom and position survive screen changes.
 */
export function MapStage({ active, area }: { active: boolean; area: { top: number; left: number; right: number; bottom: number } }) {
  const s = useGameState().data!;
  const airports = useView('airports');
  const map = useView('map');
  const [sel, setSel] = useState<Selection>(null);
  const [layers, setLayers] = useState<MapLayers>(loadLayers);
  const [mode, setMode] = useState<'2d' | '3d'>(() => (localStorage.getItem('ae.mapMode') === '3d' ? '3d' : '2d'));
  const [wide, setWide] = useState(() => window.innerWidth >= 1600);
  const mapApi = useRef<MapApi | null>(null);
  useEffect(() => {
    const onResize = () => setWide(window.innerWidth >= 1600);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  // Esc clears the inspector on the map screen.
  useEffect(() => {
    if (!active || !sel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape' && !document.querySelector('[role="dialog"]')) setSel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, sel]);
  const pickMode = (m: '2d' | '3d') => {
    setMode(m);
    localStorage.setItem('ae.mapMode', m);
  };
  const toggle = (k: keyof MapLayers) => {
    const next = { ...layers, [k]: !layers[k] };
    setLayers(next);
    localStorage.setItem('ae.mapLayers', JSON.stringify(next));
  };
  const m = map.data;
  const own = m?.routes.filter((r) => r.own) ?? [];
  const fitTo = m ? [...new Set([...m.bases.filter((b) => b.own).map((b) => b.airport), ...own.flatMap((r) => [r.origin, r.destination])])] : undefined;
  const colL = wide ? 340 : 300;
  const colR = wide ? 330 : 300;
  if (!airports.data) return <div className="absolute inset-0 bg-ws" />;
  const selectedAirport = sel?.kind === 'airport' ? sel.code : null;
  return (
    <>
      <div className="absolute inset-0">
        {mode === '2d' ? (
          <MapCanvas
            airports={airports.data}
            map={m}
            layers={layers}
            selected={selectedAirport}
            onSelect={(c) => setSel(c ? { kind: 'airport', code: c } : null)}
            selectedRoute={sel?.kind === 'route' ? sel.route.id : null}
            onSelectRoute={(r) => setSel(r ? { kind: 'route', route: r } : null)}
            selectedFlight={sel?.kind === 'flight' ? sel.id : null}
            onSelectFlight={(id) => setSel(id ? { kind: 'flight', id } : null)}
            height="h-full"
            frameClass=""
            fill
            fitTo={fitTo}
            fitInset={[area.left + colL + 10, colR + 20]}
            controls={false}
            apiRef={mapApi}
            legend={false}
          />
        ) : (
          <Globe3D airports={airports.data} map={m} showCompetitors={layers.competitorRoutes} showAllAirports={layers.allAirports} selected={selectedAirport} onSelect={(c) => setSel(c ? { kind: 'airport', code: c } : null)} height="h-full" />
        )}
      </div>
      {/* Vignette keeps the panels legible and the map centre bright */}
      <div aria-hidden className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse 70% 70% at 50% 50%, transparent 55%, rgb(0 0 0 / 0.55) 100%)' }} />
      {!active && <div className="absolute inset-0 z-10 bg-[rgb(4_5_8/0.62)] transition-opacity duration-200" />}

      {active && (
        <>
          <div className="pointer-events-none absolute z-20 flex flex-col gap-2.5" style={{ top: area.top, bottom: area.bottom, left: area.left, width: colL }}>
            <FinancePanel />
            <RecentFlights onPick={(id) => setSel({ kind: 'flight', id })} />
          </div>
          <div className="pointer-events-none absolute z-20 flex flex-col gap-2.5" style={{ top: area.top, bottom: area.bottom, right: area.right, width: colR }}>
            {sel ? (
              <Inspector sel={sel} onClose={() => setSel(null)} />
            ) : (
              <>
                <WorldClocks airports={airports.data} />
                <Inbox />
                <WorldNews />
              </>
            )}
          </div>
          {/* Floating map toolbar */}
          <div className="pointer-events-none absolute z-20 flex justify-center" style={{ left: area.left + colL + 10, right: area.right + colR + 10, bottom: area.bottom }}>
            <div className="glass pointer-events-auto flex max-w-full items-center gap-0.5 p-1">
              {(['2d', '3d'] as const).map((md) => (
                <button key={md} className={`hud-btn !h-[28px] !text-xs ${mode === md ? 'hud-btn-on' : ''}`} onClick={() => pickMode(md)} aria-pressed={mode === md}>
                  {md === '2d' ? 'Flat' : 'Globe'}
                </button>
              ))}
              <span className="mx-1 h-[18px] w-px bg-line" />
              <Layers size={13} className="mx-1 shrink-0 text-ink-4" />
              {LAYER_LABELS.filter(([k]) => mode === '2d' || k === 'competitorRoutes' || k === 'allAirports').map(([k, full, short]) => (
                <button key={k} onClick={() => toggle(k)} aria-pressed={layers[k]} title={full} className={`hud-btn !h-[28px] !px-2 !text-xs ${layers[k] ? '!bg-white/10 !text-white' : '!text-ink-4'}`}>
                  <span className={`h-[6px] w-[6px] rounded-full ${layers[k] ? 'bg-good' : 'bg-white/15'}`} />
                  {wide ? full : short}
                </button>
              ))}
              {mode === '2d' && (
                <>
                  <span className="mx-1 h-[18px] w-px bg-line" />
                  <button className="hud-btn !h-[28px]" onClick={() => mapApi.current?.zoomOut()} aria-label="Zoom out" title="Zoom out">
                    <Minus size={14} />
                  </button>
                  <button className="hud-btn !h-[28px]" onClick={() => mapApi.current?.zoomIn()} aria-label="Zoom in" title="Zoom in">
                    <Plus size={14} />
                  </button>
                  <button className="hud-btn !h-[28px]" onClick={() => mapApi.current?.reset()} aria-label="Reset view" title="Reset view">
                    <Maximize2 size={13} />
                  </button>
                  <span className="mx-1 h-[18px] w-px bg-line" />
                  <LegendToggle />
                </>
              )}
            </div>
          </div>
          {own.length === 0 && (
            <div className="pointer-events-none absolute z-20 flex justify-center" style={{ left: area.left + colL + 10, right: area.right + colR + 10, top: area.top + 8 }}>
              <div className="glass pointer-events-auto flex items-center gap-3 px-3 py-2">
                <span className="text-sm text-ink-2">No routes yet.</span>
                <OpenFirstRoute />
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}

function OpenFirstRoute() {
  const { goto } = useGame();
  return (
    <button className="btn-primary btn-sm" onClick={() => goto('routes', 'new')}>
      Open your first route
    </button>
  );
}

const LEGEND: [string, string, string][] = [
  ['line', MAP.profit, 'Profitable route'],
  ['line', MAP.loss, 'Loss-making route'],
  ['line', MAP.own, 'New route (no data yet)'],
  ['line', MAP.active, 'Flight in progress'],
  ['line', MAP.competitor, 'Competitor route (dimmed)'],
  ['ring', MAP.hub, 'Your base'],
];

/** Legend as a collapsible popover on the toolbar. */
function LegendToggle() {
  const [open, setOpen] = useState(() => localStorage.getItem('ae.mapLegend') === '1');
  const flip = () => {
    setOpen(!open);
    localStorage.setItem('ae.mapLegend', open ? '0' : '1');
  };
  return (
    <div className="relative">
      <button className={`hud-btn !h-[28px] !text-xs ${open ? '!bg-white/10 !text-white' : ''}`} onClick={flip} aria-expanded={open}>
        Legend
      </button>
      {open && (
        <div className="glass window-in absolute bottom-[38px] right-0 w-[220px] space-y-1 px-3 py-2 text-[11.5px] text-ink-2">
          {LEGEND.map(([kind, color, label]) => (
            <div key={label} className="flex items-center gap-2">
              {kind === 'ring' ? <span className="h-2.5 w-2.5 rounded-full border-2 bg-white" style={{ borderColor: color }} /> : <span className="h-0 w-4 border-t-2" style={{ borderColor: color, opacity: color === MAP.competitor ? 0.5 : 1 }} />}
              {label}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
