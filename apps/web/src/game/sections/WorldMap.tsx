import { useState } from 'react';
import { Layers } from 'lucide-react';
import { useGame, useView, type ViewData } from '../../api';
import { money, num, pct } from '../../format';
import { Card, PageHeader, Spinner, KV, Badge, Meter, SectionLabel } from '../../ui';
import { MapCanvas, DEFAULT_LAYERS, type MapLayers } from '../MapCanvas';
import { Globe3D } from '../Globe3D';
import { AirlineLogo } from '../../art/AirlineLogo';

type MapRoute = ViewData['map']['routes'][number];

const LAYER_LABELS: [keyof MapLayers, string][] = [
  ['competitorRoutes', 'Competitors'],
  ['allAirports', 'All airports'],
  ['flights', 'Live flights'],
  ['congestion', 'Congestion'],
  ['demand', 'Demand'],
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
      <div>
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-lg font-semibold">{a.code}</span>
          <span className="text-base font-semibold">{a.city}</span>
        </div>
        <div className="text-sm text-ink-3">
          {a.name} · {a.countryName}
        </div>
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

export function WorldMap() {
  const airports = useView('airports');
  const map = useView('map');
  const [selected, setSelected] = useState<string | null>(null);
  const [route, setRoute] = useState<MapRoute | null>(null);
  const [layers, setLayers] = useState<MapLayers>(loadLayers);
  const [mode, setMode] = useState<'2d' | '3d'>(() => (localStorage.getItem('ae.mapMode') === '3d' ? '3d' : '2d'));
  const pickMode = (m: '2d' | '3d') => {
    setMode(m);
    localStorage.setItem('ae.mapMode', m);
  };
  const toggle = (k: keyof MapLayers) => {
    const next = { ...layers, [k]: !layers[k] };
    setLayers(next);
    localStorage.setItem('ae.mapLayers', JSON.stringify(next));
  };
  if (!airports.data) return <Spinner />;
  const m = map.data;
  const own = m?.routes.filter((r) => r.own) ?? [];
  const ownFlights = m?.flights.filter((f) => f.own).length ?? 0;
  const losing = own.filter((r) => r.profit7 !== null && r.loadFactor !== null && r.profit7 < 0).length;
  const mapH = 'h-[calc(100vh-196px)] min-h-[460px]';
  return (
    <div className="space-y-2">
      <PageHeader
        title="World Map"
        subtitle={
          <span className="inline-flex items-center gap-2">
            <span className="live-dot" />
            {ownFlights} of your aircraft airborne · {m?.flights.length ?? 0} flights worldwide · {own.length} routes{losing ? `, ${losing} losing money` : ''}
          </span>
        }
        actions={
          <>
            <div className="flex items-center gap-0.5 p-[3px] rounded-[7px] bg-panel border border-line">
              {(['2d', '3d'] as const).map((md) => (
                <button key={md} onClick={() => pickMode(md)} className={`h-[24px] px-2.5 rounded-[5px] text-xs font-medium cursor-pointer ${mode === md ? 'bg-sel text-accent' : 'text-ink-3 hover:text-ink'}`}>
                  {md === '2d' ? 'Flat map' : 'Globe'}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-0.5 p-[3px] rounded-[7px] bg-panel border border-line">
              <Layers size={13} className="mx-1 text-ink-4" />
              {LAYER_LABELS.filter(([k]) => mode === '2d' || k === 'competitorRoutes' || k === 'allAirports').map(([k, label]) => (
                <button key={k} onClick={() => toggle(k)} aria-pressed={layers[k]} className={`h-[24px] px-2 rounded-[5px] text-xs font-medium cursor-pointer ${layers[k] ? 'bg-sel text-accent' : 'text-ink-3 hover:text-ink'}`}>
                  {label}
                </button>
              ))}
            </div>
          </>
        }
      />
      <div className="grid gap-2 xl:grid-cols-[1fr_340px]">
        {mode === '2d' ? (
          <MapCanvas airports={airports.data} map={m} layers={layers} selected={selected} onSelect={setSelected} selectedRoute={route?.id ?? null} onSelectRoute={setRoute} height={mapH} fitTo={m ? [...new Set([...m.bases.filter((b) => b.own).map((b) => b.airport), ...own.flatMap((r) => [r.origin, r.destination])])] : undefined} />
        ) : (
          <Globe3D airports={airports.data} map={m} showCompetitors={layers.competitorRoutes} showAllAirports={layers.allAirports} selected={selected} onSelect={setSelected} focus={m?.bases.find((b) => b.own)?.airport} height={mapH} />
        )}
        <Card title={route ? (route.own ? 'Your route' : 'Competitor route') : selected ? 'Airport' : 'Map'} className={`${mapH} overflow-y-auto`}>
          {route ? (
            route.own ? (
              <OwnRoutePanel key={route.id} id={route.id} />
            ) : (
              <CompetitorRoutePanel r={route} />
            )
          ) : selected ? (
            <AirportPanel key={selected} code={selected} />
          ) : (
            <div className="text-sm text-ink-3 space-y-3">
              <p>Click an airport or a route to inspect it. Scroll to zoom, drag to {mode === '2d' ? 'pan' : 'rotate the globe'}.</p>
              <div>
                <SectionLabel>Your network</SectionLabel>
                <KV k="Routes" v={own.length} />
                <KV k="Profitable (7 days)" v={own.filter((r) => r.profit7 !== null && r.profit7 >= 0 && r.loadFactor !== null).length} />
                <KV k="Losing money" v={losing} />
                <KV k="Aircraft airborne" v={ownFlights} />
              </div>
              <div>
                <SectionLabel>Layers</SectionLabel>
                <ul className="space-y-1 text-xs">
                  <li>Congestion colors airports by slot use (green to red).</li>
                  <li>Demand shows catchment population as soft circles.</li>
                  <li>Competitor routes are grey; their aircraft use their colors.</li>
                </ul>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
