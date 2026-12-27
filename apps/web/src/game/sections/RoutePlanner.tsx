/**
 * Route planning screen: a full-height network map with the route set-up
 * panel on the left and the destination airport plus the forecast on the
 * right. All figures come from the server's estimate endpoint, which uses
 * the live demand model; opportunities come from the origin airport view.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowLeft, Search, PlaneTakeoff, PlaneLanding, AlertTriangle } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api, useCommand, useGame, useGameState, useView, type ViewData } from '../../api';
import { money, num, pct, tone } from '../../format';
import { Badge, Meter } from '../../ui';
import { Photo, aircraftPhotoKey, airportPhotoKey } from '../../art/Photo';
import { AircraftArt } from '../../art/AircraftArt';
import { AirportArt } from '../../art/AirportArt';
import { MapCanvas } from '../MapCanvas';

export type Estimate = {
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

type Airport = ViewData['airports'][number];
type Model = ViewData['market']['newAircraft'][number];

const SEG_LABEL: Record<string, string> = { premium: 'Premium (F)', businessJ: 'Business (J)', leisureJ: 'Premium leisure (J)', businessY: 'Business (Y)', leisureY: 'Leisure (Y)', budget: 'Budget (Y)' };
const FREQS = [3, 7, 10, 14, 21];

function distanceKm(a: Airport, b: Airport): number {
  const R = 6371;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function Step({ n, title, children, aside }: { n: number; title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="px-3 py-2.5 border-b border-line-2 last:border-b-0">
      <div className="flex items-center gap-2 mb-1.5">
        <span className="grid place-items-center h-[18px] w-[18px] rounded-full bg-navy text-white text-[10.5px] font-semibold">{n}</span>
        <span className="micro !text-ink-3">{title}</span>
        <span className="ml-auto text-xs text-ink-4">{aside}</span>
      </div>
      {children}
    </section>
  );
}

function SizeBars({ size }: { size: number }) {
  return (
    <span className="inline-flex items-end gap-[2px]" title={`Airport size ${size} of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={`w-[3px] rounded-[1px] ${i <= size ? 'bg-accent' : 'bg-line'}`} style={{ height: 3 + i * 2 }} />
      ))}
    </span>
  );
}

/** Compact airport card with a representative photo. */
function AirportCard({ a, role, extra }: { a: Airport; role: 'origin' | 'destination'; extra?: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-[8px] border border-line bg-panel">
      <Photo k={airportPhotoKey(a.code, a.size)} small className="h-[76px]" fallback={<AirportArt code={a.code} size={a.size} runwayM={a.runwayM} />}>
        <div className="absolute inset-0 scrim-b" />
        <div className="absolute left-2.5 bottom-1.5 right-2.5 z-[1] flex items-end justify-between gap-2 text-white">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10.5px] uppercase tracking-[0.07em] text-white/70">
              {role === 'origin' ? <PlaneTakeoff size={12} /> : <PlaneLanding size={12} />}
              {role}
            </div>
            <div className="truncate text-base font-semibold leading-tight">
              <span className="font-mono">{a.code}</span> · {a.city}
            </div>
          </div>
          <span className="shrink-0 text-[10px] text-white/60">Representative photo</span>
        </div>
      </Photo>
      <div className="grid grid-cols-4 divide-x divide-line-2 text-center">
        <Fig label="Size" value={<SizeBars size={a.size} />} />
        <Fig label="Runway" value={`${num(a.runwayM)} m`} />
        <Fig label="Gates" value={num(a.gates)} />
        <Fig label="Slots" value={pct(a.slotUtilization, 0)} tone={a.slotUtilization > 0.9 ? 'text-bad' : a.slotUtilization > 0.7 ? 'text-warn' : undefined} />
      </div>
      {extra}
    </div>
  );
}

function Fig({ label, value, tone: t }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="px-1 py-1.5">
      <div className="text-[10px] uppercase tracking-[0.06em] text-ink-4">{label}</div>
      <div className={`text-sm font-semibold tabular-nums ${t ?? 'text-ink'}`}>{value}</div>
    </div>
  );
}

/** Sectors up to this length count as short (about 2 hours of block time in a jet). */
const SHORT_KM = 1500;

export function RoutePlanner({ initialDest }: { initialDest?: string }) {
  const { worldId, goto } = useGame();
  const airports = useView('airports');
  const fleet = useView('fleet');
  const market = useView('market');
  const hubs = useView('hubs');
  const map = useView('map');
  const game = useGameState();
  const cmd = useCommand();
  const bases = hubs.data?.bases.map((b) => b.airport) ?? [];
  const [origin, setOrigin] = useState('');
  const [dest, setDest] = useState(initialDest ?? '');
  const [search, setSearch] = useState('');
  const [modelId, setModelId] = useState('');
  const [aircraftId, setAircraftId] = useState('');
  const [freq, setFreq] = useState(7);
  const [prices, setPrices] = useState<{ F: number; J: number; Y: number; cargo: number } | null>(null);
  const [showFares, setShowFares] = useState(false);

  useEffect(() => {
    if (!origin && bases.length) setOrigin(bases[0]);
  }, [bases, origin]);
  useEffect(() => {
    if (!modelId && fleet.data?.length) setModelId(fleet.data[0].modelId);
    else if (!modelId && market.data) setModelId(market.data.newAircraft.find((m) => m.allowed && m.category === 'narrowbody')?.id ?? '');
  }, [fleet.data, market.data, modelId]);
  useEffect(() => setPrices(null), [origin, dest]);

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
  const originDetail = useView('airport', origin || undefined, !!origin);
  const destDetail = useView('airport', dest || undefined, !!dest);
  const openCost = destDetail.data?.routeCostFrom.find((x) => x.base === origin)?.cost;

  const byCode = useMemo(() => new Map((airports.data ?? []).map((a) => [a.code, a])), [airports.data]);
  const model: Model | undefined = market.data?.newAircraft.find((m) => m.id === modelId);
  const range = model?.rangeKm ?? 0;
  const o = byCode.get(origin);
  const d = byCode.get(dest);

  // Short sectors first by default: in a real-time world they give results within hours.
  const [shortFirst, setShortFirst] = useState(true);
  const destList = useMemo(() => {
    const q = search.toLowerCase();
    const from = byCode.get(origin);
    return (airports.data ?? [])
      .filter((a) => a.code !== origin && a.open && (!q || `${a.code} ${a.city} ${a.name} ${a.countryName}`.toLowerCase().includes(q)))
      .map((a) => ({ a, km: from ? distanceKm(from, a) : 0 }))
      .sort((x, y) => Number(range > 0 && x.km > range) - Number(range > 0 && y.km > range) || (shortFirst ? Number(x.km > SHORT_KM) - Number(y.km > SHORT_KM) : 0) || y.a.size - x.a.size || y.a.pop - x.a.pop)
      .slice(0, 60);
  }, [airports.data, search, origin, byCode, range, shortFirst]);

  if (!airports.data || !fleet.data || !market.data || !hubs.data) return <div className="h-[calc(100vh-192px)] rounded-[10px] bg-navy" />;
  const e = est.data;
  const models = market.data.newAircraft.filter((m) => m.allowed);
  const ownModels = new Set(fleet.data.map((a) => a.modelId));
  const ownModelList = models.filter((m) => ownModels.has(m.id));
  const otherModels = models.filter((m) => !ownModels.has(m.id)).sort((a, b) => a.seatUnits - b.seatUnits);
  const h = game.data?.header;
  const livery = h ? { color: h.color, code: h.code, airline: h.name } : undefined;

  const open = async (assign: boolean) => {
    const r = await cmd.run({ type: 'route.open', origin, destination: dest });
    if (!r.ok) return;
    const routeId = r.data!.routeId as string;
    if (prices) await cmd.run({ type: 'route.setPrices', routeId, F: prices.F, J: prices.J, Y: prices.Y, cargo: prices.cargo }, { quiet: true });
    if (assign && aircraftId) await cmd.run({ type: 'schedule.add', aircraftId, routeId, count: freq });
    goto('routes', routeId);
  };

  const costWeek = e ? e.flightCostWeek + e.ownershipWeek + e.crewWeek : 0;

  return (
    <div className="relative h-[calc(100vh-192px)] min-h-[540px] overflow-hidden rounded-[10px] border border-navy-line bg-navy">
      <MapCanvas
        airports={airports.data}
        map={map.data}
        layers={{ competitorRoutes: true, allAirports: true, flights: true, congestion: false, demand: false }}
        selected={dest || null}
        onSelect={(c) => c && c !== origin && setDest(c)}
        highlight={ready ? [[origin, dest]] : []}
        height="h-full"
        frameClass=""
        fill
        legend={false}
        fitTo={origin ? [origin, ...(dest ? [dest] : [])] : undefined}
        fitInset={[372, 430]}
      />

      {/* Title chip */}
      <div className="pointer-events-none absolute left-[372px] top-3 right-[420px] z-[3] flex items-center gap-2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-[8px] border border-navy-line bg-navy/90 px-3 py-1.5 shadow-[0_6px_18px_rgb(0_0_0/0.3)]">
          <button className="text-navy-text hover:text-white cursor-pointer" onClick={() => goto('routes')} aria-label="Back to routes">
            <ArrowLeft size={15} />
          </button>
          <div className="leading-tight">
            <div className="text-sm font-semibold text-white">Route planning</div>
            <div className="text-[11px] text-navy-dim">{o && d ? `${o.city} to ${d.city}` : 'Click an airport on the map or search for a destination'}</div>
          </div>
        </div>
        {o && d && range > 0 && distanceKm(o, d) > range && (
          <div className="pointer-events-auto flex items-center gap-1.5 rounded-[8px] border border-bad-line bg-bad-bg px-2.5 py-1.5 text-xs text-bad">
            <AlertTriangle size={13} /> Beyond the {model?.name} range ({num(range)} km)
          </div>
        )}
      </div>

      {/* Set-up panel */}
      <aside className="absolute left-3 top-3 bottom-3 z-[3] flex w-[350px] flex-col overflow-hidden rounded-[10px] border border-line bg-panel shadow-[0_12px_32px_rgb(0_0_0/0.35)]">
        <div className="flex-1 overflow-y-auto">
          <Step n={1} title="Origin" aside="Your bases">
            <div className="flex flex-wrap gap-1 mb-2">
              {bases.map((b) => (
                <button key={b} onClick={() => setOrigin(b)} className={`h-[24px] rounded-[5px] border px-2 text-xs cursor-pointer ${origin === b ? 'border-accent bg-sel text-accent font-semibold' : 'border-line bg-panel text-ink-2 hover:border-line-3'}`}>
                  <span className="font-mono">{b}</span> {byCode.get(b)?.city}
                </button>
              ))}
            </div>
            {o && <AirportCard a={o} role="origin" />}
          </Step>

          <Step n={2} title="Destination" aside={dest ? <button className="text-accent cursor-pointer" onClick={() => setDest('')}>Clear</button> : `${destList.length} shown`}>
            <div className="relative mb-1.5">
              <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-ink-4" />
              <input className="input pl-7" placeholder="City, airport or country" value={search} onChange={(ev) => setSearch(ev.target.value)} />
            </div>
            <div className="mb-1.5 flex items-center gap-1 text-[11px]">
              <span className="text-ink-4">Sort</span>
              <button className={`hud-btn !h-[22px] !text-[11px] ${shortFirst ? 'hud-btn-on' : ''}`} aria-pressed={shortFirst} onClick={() => setShortFirst(true)} title={`Sectors under ${SHORT_KM.toLocaleString()} km first: flights finish within a few hours`}>
                Short sectors
              </button>
              <button className={`hud-btn !h-[22px] !text-[11px] ${!shortFirst ? 'hud-btn-on' : ''}`} aria-pressed={!shortFirst} onClick={() => setShortFirst(false)}>
                Largest airports
              </button>
            </div>
            <div className="max-h-[156px] overflow-y-auto rounded-[6px] border border-line-2">
              {destList.map(({ a, km }) => {
                const outOfRange = range > 0 && km > range;
                return (
                  <button key={a.code} onClick={() => setDest(a.code)} className={`flex w-full items-center gap-2 px-2 py-1 text-left text-sm cursor-pointer border-b border-line-2 last:border-b-0 ${dest === a.code ? 'bg-sel' : 'hover:bg-hover'} ${outOfRange ? 'opacity-50' : ''}`}>
                    <span className="w-[34px] font-mono font-semibold text-ink">{a.code}</span>
                    <span className="min-w-0 flex-1 truncate">
                      {a.city} <span className="text-ink-4 text-xs">{a.countryName}</span>
                    </span>
                    <span className="text-xs tabular-nums text-ink-3">{num(km)} km</span>
                    <SizeBars size={a.size} />
                  </button>
                );
              })}
            </div>
          </Step>

          <Step n={3} title="Aircraft" aside={model ? `${num(model.rangeKm)} km range` : undefined}>
            {model && (
              <div className="mb-2 overflow-hidden rounded-[8px] border border-line">
                <Photo k={aircraftPhotoKey(model.name, model.category)} small className="h-[92px]" fallback={livery && <AircraftArt name={model.name} category={model.category} freighter={model.category === 'freighter'} {...livery} className="w-[80%]" />}>
                  <div className="absolute inset-0 scrim-b" />
                  <div className="absolute left-2.5 bottom-1.5 z-[1] text-white">
                    <div className="text-[10px] uppercase tracking-[0.07em] text-white/65">{model.manufacturer} · type photo</div>
                    <div className="text-base font-semibold leading-tight">{model.name}</div>
                  </div>
                </Photo>
                <div className="grid grid-cols-4 divide-x divide-line-2 text-center">
                  <Fig label="Seats" value={num(config ? config.F + config.J + config.Y : model.seatUnits)} />
                  <Fig label="Range" value={`${num(model.rangeKm / 1000, 1)}k km`} />
                  <Fig label="Speed" value={`${num(model.speedKmh)} km/h`} />
                  <Fig label="Fuel" value={`${model.fuelKgPerKm.toFixed(1)} kg/km`} />
                </div>
              </div>
            )}
            {ownModelList.length > 0 && (
              <div className="mb-1.5 flex flex-wrap gap-1">
                {ownModelList.map((m) => (
                  <button key={m.id} onClick={() => { setModelId(m.id); setAircraftId(''); }} className={`h-[24px] rounded-[5px] border px-2 text-xs cursor-pointer ${modelId === m.id ? 'border-accent bg-sel text-accent font-semibold' : 'border-line bg-panel text-ink-2 hover:border-line-3'}`}>
                    {m.name} <span className="text-ink-4">×{fleet.data!.filter((a) => a.modelId === m.id).length}</span>
                  </button>
                ))}
              </div>
            )}
            <select className="input" value={ownModels.has(modelId) ? '' : modelId} onChange={(ev) => { if (ev.target.value) { setModelId(ev.target.value); setAircraftId(''); } }}>
              <option value="">{ownModelList.length ? 'Plan with a type you do not own…' : 'Choose an aircraft type…'}</option>
              {otherModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} · {m.seatUnits} seats · {num(m.rangeKm)} km
                </option>
              ))}
            </select>
            {aircraftOfModel.length > 0 && (
              <div className="mt-2">
                <div className="label">Assign one of your aircraft (optional)</div>
                <div className="flex flex-wrap gap-1">
                  {aircraftOfModel.map((a) => (
                    <button key={a.id} onClick={() => setAircraftId(aircraftId === a.id ? '' : a.id)} className={`rounded-[5px] border px-2 py-0.5 text-left text-xs cursor-pointer ${aircraftId === a.id ? 'border-accent bg-sel' : 'border-line bg-panel hover:border-line-3'}`}>
                      <div className="font-mono font-semibold text-ink">{a.registration}</div>
                      <div className="text-[10.5px] text-ink-4">
                        {a.base} · {pct(a.utilization, 0)} used
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </Step>

          <Step n={4} title="Weekly round trips" aside={`${freq} per week`}>
            <div className="flex gap-1 mb-1.5">
              {FREQS.map((f) => (
                <button key={f} onClick={() => setFreq(f)} className={`h-[24px] flex-1 rounded-[5px] border text-xs cursor-pointer ${freq === f ? 'border-accent bg-sel text-accent font-semibold' : 'border-line bg-panel text-ink-2 hover:border-line-3'}`}>
                  {f}×
                </button>
              ))}
            </div>
            <input type="range" min={1} max={28} value={freq} onChange={(ev) => setFreq(Number(ev.target.value))} className="w-full accent-[#1f6bff]" />
          </Step>
        </div>
      </aside>

      {/* Destination and forecast panel */}
      <aside className="absolute right-12 top-3 bottom-3 z-[3] flex w-[372px] flex-col overflow-hidden rounded-[10px] border border-line bg-panel shadow-[0_12px_32px_rgb(0_0_0/0.35)]">
        {!d ? (
          <Opportunities origin={o} detail={originDetail.data} byCode={byCode} range={range} onPick={setDest} />
        ) : (
          <div className="flex-1 overflow-y-auto">
            <div className="p-3 border-b border-line-2">
              <AirportCard
                a={d}
                role="destination"
                extra={
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 border-t border-line-2 px-2.5 py-1.5 text-xs text-ink-3">
                    <span>{d.countryName}</span>
                    <span>Catchment {num(d.pop, 1)}M</span>
                    <span>Tourism {num(d.tourism, 1)}</span>
                    <span>Business {num(d.business, 1)}</span>
                    {(d.closed || d.strike) && <Badge tone="red">{d.closed ? 'Closed' : 'Strike'}</Badge>}
                  </div>
                }
              />
            </div>
            {est.isLoading || !e ? (
              <div className="p-4 text-sm text-ink-3">{est.error ? <span className="text-bad">{est.error.message}</span> : 'Running the demand model…'}</div>
            ) : (
              <Forecast e={e} freq={freq} costWeek={costWeek} openCost={openCost} prices={prices} setPrices={setPrices} showFares={showFares} setShowFares={setShowFares} />
            )}
          </div>
        )}
        {d && e && (
          <div className="border-t border-line bg-head p-2.5">
            {!e.feasible && <div className="mb-1.5 text-xs text-bad">Not feasible: {e.reason}</div>}
            <div className="flex gap-1.5">
              <button className="btn-ghost flex-1" disabled={cmd.pending || !e.feasible} onClick={() => open(false)}>
                Open route only
              </button>
              <button className="btn-primary flex-[1.4]" disabled={cmd.pending || !e.feasible || !aircraftId} onClick={() => open(true)} title={aircraftId ? undefined : 'Select one of your aircraft in step 3'}>
                Open & fly {freq}× weekly
              </button>
            </div>
            {!aircraftId && <div className="mt-1 text-[11px] text-ink-4">Select one of your aircraft in step 3 to schedule it right away.</div>}
          </div>
        )}
      </aside>
    </div>
  );
}

function Opportunities({ origin, detail, byCode, range, onPick }: { origin?: Airport; detail?: ViewData['airport']; byCode: Map<string, Airport>; range: number; onPick: (c: string) => void }) {
  const list = (detail?.opportunities ?? []).slice(0, 14);
  const max = Math.max(1, ...list.map((x) => x.dailyDemand));
  return (
    <div className="flex-1 overflow-y-auto">
      {origin && (
        <Photo k={airportPhotoKey(origin.code, origin.size)} small className="h-[120px]">
          <div className="absolute inset-0 scrim-b" />
          <div className="absolute left-3 bottom-2 z-[1] text-white">
            <div className="micro !text-white/70">Route opportunities</div>
            <div className="text-lg font-semibold leading-tight">Strongest markets from {origin.city}</div>
          </div>
        </Photo>
      )}
      <div className="px-3 pt-2 pb-1 text-xs text-ink-3">Daily passengers in both directions, from the simulation's demand model. Markets nobody flies yet have no competition. Click one to plan it.</div>
      <div className="px-2 pb-2">
        {list.map((x) => {
          const a = byCode.get(x.code);
          const outOfRange = range > 0 && x.distanceKm > range;
          return (
            <button key={x.code} onClick={() => onPick(x.code)} className="flex w-full items-center gap-2 rounded-[6px] px-1.5 py-1.5 text-left cursor-pointer hover:bg-hover">
              <Photo k={a ? airportPhotoKey(a.code, a.size) : ''} small credit={false} className="h-[34px] w-[48px] shrink-0 rounded-[4px]" />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-1.5">
                  <span className="font-mono text-sm font-semibold text-ink">{x.code}</span>
                  <span className="truncate text-sm text-ink-2">{x.city}</span>
                </div>
                <div className="mt-0.5 h-[4px] rounded-full bg-line-2">
                  <div className="h-full rounded-full bg-accent" style={{ width: `${(x.dailyDemand / max) * 100}%` }} />
                </div>
              </div>
              <div className="w-[86px] text-right leading-tight">
                <div className="text-sm font-semibold tabular-nums text-ink">{num(x.dailyDemand)}/day</div>
                <div className={`text-[11px] ${outOfRange ? 'text-bad' : 'text-ink-4'}`}>
                  {num(x.distanceKm)} km · {x.competitors === 0 ? 'open' : `${x.competitors} rival${x.competitors === 1 ? '' : 's'}`}
                </div>
              </div>
            </button>
          );
        })}
        {!list.length && <div className="p-3 text-sm text-ink-3">Loading markets…</div>}
      </div>
    </div>
  );
}

function Forecast({ e, freq, costWeek, openCost, prices, setPrices, showFares, setShowFares }: { e: Estimate; freq: number; costWeek: number; openCost?: number; prices: Estimate['prices'] | null; setPrices: (p: Estimate['prices'] | null) => void; showFares: boolean; setShowFares: (v: boolean) => void }) {
  const segMax = Math.max(1, ...Object.values(e.segments));
  const rev = Math.max(1, e.revenueWeek, costWeek);
  return (
    <div>
      <div className="grid grid-cols-3 divide-x divide-line-2 border-b border-line-2 text-center">
        <Fig label="Distance" value={`${num(e.distanceKm)} km`} />
        <Fig label="Block time" value={`${Math.floor(e.blockMin / 60)}h ${Math.round(e.blockMin % 60)}m`} />
        <Fig label="Rotation" value={`${e.rotationHours.toFixed(1)} h`} />
      </div>
      <div className="p-3 space-y-3">
        <div className="flex items-end justify-between">
          <div>
            <div className="micro">Forecast profit per week</div>
            <div className={`text-[26px] leading-[30px] font-semibold tabular-nums ${tone(e.profitWeek)}`}>{money(e.profitWeek, { sign: true })}</div>
            <div className="text-[11px] text-ink-4">Accuracy ±{pct(1 - e.accuracy, 0)} · {freq} round trips</div>
          </div>
          <div className="text-right">
            <div className="micro">Passengers / day</div>
            <div className="text-lg font-semibold tabular-nums">{num(e.expectedDailyPax)}</div>
            <div className="text-[11px] text-ink-4">of {num(e.marketDailyPax)} in the market</div>
          </div>
        </div>

        <div>
          <Meter label="Expected load factor" value={Math.min(1, e.loadFactor)} display={pct(e.loadFactor)} tone={e.loadFactor >= e.breakEvenLoadFactor ? 'bg-good' : 'bg-bad'} />
          <div className="relative h-0">
            <span className="absolute -top-[9px] h-[9px] w-[2px] bg-ink" style={{ left: `${Math.min(100, e.breakEvenLoadFactor * 100)}%` }} title="Break-even load factor" />
          </div>
          <div className="mt-1 text-[11px] text-ink-4">Break-even at {pct(Math.min(1.5, e.breakEvenLoadFactor))}</div>
        </div>

        <div className="space-y-1">
          <div className="micro">Weekly economics</div>
          <EconBar label="Revenue" value={e.revenueWeek} max={rev} color="bg-accent" />
          <EconBar label="Flight costs" value={e.flightCostWeek} max={rev} color="bg-[#c98a12]" negative />
          <EconBar label="Aircraft ownership" value={e.ownershipWeek} max={rev} color="bg-[#8b6bc2]" negative />
          <EconBar label="Crew" value={e.crewWeek} max={rev} color="bg-steel" negative />
          <div className="flex justify-between border-t border-line-2 pt-1 text-sm">
            <span className="text-ink-3">Route opening cost (one-time)</span>
            <span className="tabular-nums">{openCost === undefined ? '–' : money(openCost)}</span>
          </div>
        </div>

        <div>
          <div className="micro mb-1">Demand by segment (daily)</div>
          {Object.entries(e.segments).map(([k, v]) => (
            <div key={k} className="flex items-center gap-2 text-xs">
              <span className="w-[112px] text-ink-3">{SEG_LABEL[k] ?? k}</span>
              <div className="h-[6px] flex-1 rounded-full bg-line-2">
                <div className="h-full rounded-full bg-flight" style={{ width: `${(v / segMax) * 100}%` }} />
              </div>
              <span className="w-[40px] text-right tabular-nums">{num(v)}</span>
            </div>
          ))}
        </div>

        <div>
          <div className="micro mb-1">Competition on this market</div>
          {e.competitors.length === 0 ? (
            <div className="text-xs text-ink-3">No simulated airline flies it directly. Incumbent carriers still take part of the market.</div>
          ) : (
            e.competitors.map((c) => (
              <div key={c.companyId} className="flex items-center gap-2 py-0.5 text-xs">
                <span className="h-2.5 w-2.5 rounded-[2px]" style={{ background: c.color }} />
                <span className="flex-1 truncate">
                  {c.name} {c.isYou && <Badge tone="blue">You</Badge>}
                </span>
                <span className="tabular-nums text-ink-3">{c.weeklyFlights}/wk</span>
                <span className="w-[56px] text-right tabular-nums">{money(c.prices.Y)}</span>
              </div>
            ))
          )}
        </div>

        <div className="rounded-[6px] border border-line-2">
          <button className="flex w-full items-center justify-between px-2.5 py-1.5 text-xs cursor-pointer hover:bg-hover" onClick={() => setShowFares(!showFares)}>
            <span className="font-medium text-ink-2">Fares</span>
            <span className="tabular-nums text-ink-3">
              Y {money((prices ?? e.prices).Y)} · J {money((prices ?? e.prices).J)} · F {money((prices ?? e.prices).F)} {showFares ? '▴' : '▾'}
            </span>
          </button>
          {showFares && (
            <div className="border-t border-line-2 p-2.5">
              <div className="grid grid-cols-4 gap-1.5">
                {(['Y', 'J', 'F', 'cargo'] as const).map((k) => (
                  <label key={k} className="block">
                    <span className="label">{k === 'cargo' ? 'Cargo ¢/kg' : `${k} $`}</span>
                    <input
                      className="input px-1.5"
                      type="number"
                      value={k === 'cargo' ? (prices ?? e.prices).cargo : Math.round((prices ?? e.prices)[k] / 100)}
                      onChange={(ev) => {
                        const base = prices ?? e.prices;
                        const v = Math.max(0, Number(ev.target.value) || 0);
                        setPrices({ ...base, [k]: k === 'cargo' ? Math.round(v) : Math.round(v * 100) });
                      }}
                    />
                  </label>
                ))}
              </div>
              {prices && (
                <button className="mt-1.5 text-xs text-accent cursor-pointer" onClick={() => setPrices(null)}>
                  Reset to recommended fares
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function EconBar({ label, value, max, color, negative }: { label: string; value: number; max: number; color: string; negative?: boolean }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-[112px] text-ink-3">{label}</span>
      <div className="h-[8px] flex-1 rounded-[2px] bg-line-2">
        <div className={`h-full rounded-[2px] ${color}`} style={{ width: `${Math.min(100, (value / max) * 100)}%` }} />
      </div>
      <span className="w-[72px] text-right tabular-nums">{money(negative ? -value : value)}</span>
    </div>
  );
}
