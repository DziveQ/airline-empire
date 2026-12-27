/**
 * Interactive SVG world map (d3-geo Natural Earth projection, pan and zoom).
 * Routes are great circles colored by profitability; live aircraft move
 * along them with their heading. Layers switch on airport congestion and
 * catchment demand.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { geoNaturalEarth1, geoPath, geoInterpolate, geoGraticule10, type GeoPermissibleObjects } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import world from 'world-atlas/countries-110m.json';
import { Plus, Minus, Maximize2 } from 'lucide-react';
import { useNow, type ViewData } from '../api';

const W = 1000;
const H = 520;
const projection = geoNaturalEarth1().fitExtent([[4, 4], [W - 4, H - 4]], { type: 'Sphere' });
const path = geoPath(projection);
const topo = world as unknown as Topology<{ countries: GeometryCollection }>;
const countries = feature(topo, topo.objects.countries);
const countryPaths = countries.features.map((f, i) => ({ id: String(f.id ?? i), d: path(f as GeoPermissibleObjects) ?? '' }));
const spherePath = path({ type: 'Sphere' }) ?? '';
const graticulePath = path(geoGraticule10()) ?? '';

type Airport = ViewData['airports'][number];
type MapData = ViewData['map'];
type MapRoute = MapData['routes'][number];

export interface MapLayers {
  competitorRoutes: boolean;
  allAirports: boolean;
  flights: boolean;
  congestion: boolean;
  demand: boolean;
}

export const DEFAULT_LAYERS: MapLayers = { competitorRoutes: true, allAirports: true, flights: true, congestion: false, demand: false };

/** Map palette (dark operations theme). */
export const MAP = {
  ocean: '#08090d',
  land: '#161920',
  border: '#262a33',
  grid: '#0f1117',
  own: '#3f86ff',
  profit: '#22c58b',
  loss: '#f0524f',
  active: '#3fd3e3',
  competitor: '#8d94a5',
  planned: '#f5b63f',
  airport: '#596073',
  base: '#ffffff',
  hub: '#22c58b',
};

/** Imperative zoom controls, for toolbars rendered outside the map. */
export interface MapApi {
  zoomIn: () => void;
  zoomOut: () => void;
  reset: () => void;
}

const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export interface MapCanvasProps {
  airports: Airport[];
  map?: MapData;
  /** Back-compat shorthands; `layers` wins when given. */
  showCompetitors?: boolean;
  showAllAirports?: boolean;
  layers?: MapLayers;
  selected?: string | null;
  onSelect?: (code: string | null) => void;
  selectedRoute?: string | null;
  onSelectRoute?: (route: MapRoute | null) => void;
  /** Planned routes drawn dashed. */
  highlight?: [string, string][];
  height?: string;
  overlay?: ReactNode;
  legend?: boolean;
  /** Airport codes to frame once, when they first become available. */
  fitTo?: string[];
  /** Draw competitor routes in their airline's color (single-airline network view). */
  tintCompetitors?: boolean;
  /** Fill the container and crop the map instead of letterboxing it. */
  fill?: boolean;
  /** Extra classes for the outer frame (border, radius). */
  frameClass?: string;
  /** Called when an aircraft is clicked. */
  onSelectFlight?: (id: string | null) => void;
  selectedFlight?: string | null;
  /** Hide the built-in zoom buttons (use apiRef from a toolbar instead). */
  controls?: boolean;
  apiRef?: { current: MapApi | null };
  /** Position classes for the legend; it can be collapsed. */
  legendClass?: string;
  /** Screen pixels covered by overlay panels on the left and right; fitTo frames the area between them. */
  fitInset?: [number, number];
}

const PLANE = 'M 6 0 L 1.4 -0.9 L -0.6 -5 L -1.8 -5 L -0.6 -0.9 L -3.4 -0.8 L -4.6 -2.2 L -5.4 -2.2 L -4.6 0 L -5.4 2.2 L -4.6 2.2 L -3.4 0.8 L -0.6 0.9 L -1.8 5 L -0.6 5 L 1.4 0.9 Z';

function congestionColor(u: number): string {
  if (u >= 0.9) return '#ff6b5e';
  if (u >= 0.7) return '#f2b54b';
  if (u >= 0.4) return '#d8d36a';
  return '#34c27a';
}

/** Smallest airport size class drawn at a zoom level (5 = mega hub). */
function minSizeAt(k: number): number {
  return k < 1.6 ? 4 : k < 2.6 ? 3 : k < 4.5 ? 2 : 1;
}

export function MapCanvas({ airports, map, showCompetitors = true, showAllAirports = true, layers, selected, onSelect, selectedRoute, onSelectRoute, highlight = [], height = 'h-[560px]', overlay, legend = true, fitTo, tintCompetitors = false, fill = false, frameClass = 'rounded-[8px] border border-navy-line', fitInset, onSelectFlight, selectedFlight, controls = true, apiRef, legendClass = 'left-2 bottom-2' }: MapCanvasProps) {
  const [legendOpen, setLegendOpen] = useState(() => localStorage.getItem('ae.mapLegend') !== '0');
  const L: MapLayers = layers ?? { ...DEFAULT_LAYERS, competitorRoutes: showCompetitors, allAirports: showAllAirports };
  const [t, setT] = useState({ k: 1, x: 0, y: 0 });
  const fitted = useRef('');
  const fitKey = fitTo?.join(',') ?? '';
  useEffect(() => {
    if (fitted.current === fitKey || !fitKey) return;
    const pts = fitKey
      .split(',')
      .map((c) => airports.find((a) => a.code === c))
      .map((a) => (a ? projection([a.lon, a.lat]) : null))
      .filter((p): p is [number, number] => !!p);
    if (!pts.length) return;
    fitted.current = fitKey;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    // Visible part of the map in SVG units, minus any overlay panels.
    const rect = svgRef.current?.getBoundingClientRect();
    const scale = rect && rect.width > 0 ? (fill ? Math.max(rect.width / W, rect.height / H) : Math.min(rect.width / W, rect.height / H)) : 1;
    const visW = rect && rect.width > 0 ? Math.min(W, rect.width / scale) : W;
    const visH = rect && rect.height > 0 ? Math.min(H, rect.height / scale) : H;
    const insetL = (fitInset?.[0] ?? 0) / scale;
    const insetR = (fitInset?.[1] ?? 0) / scale;
    const availW = Math.max(80, visW - insetL - insetR);
    const k = Math.max(1, Math.min(8, availW / (Math.max(Math.max(...xs) - Math.min(...xs), 60) + 60), visH / (Math.max(Math.max(...ys) - Math.min(...ys), 40) + 70)));
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
    const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    const viewCx = (W - visW) / 2 + insetL + availW / 2;
    setT(clamp({ k, x: viewCx - cx * k, y: H / 2 - cy * k }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, airports]);
  const [hover, setHover] = useState<{ kind: 'airport' | 'route'; id: string; x: number; y: number } | null>(null);
  const drag = useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // In fill mode part of the map is cropped; let panning reach those edges and the area under overlay panels.
  const clamp = (v: { k: number; x: number; y: number }) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!fill || !rect || rect.width === 0) return clampT(v);
    const scale = Math.max(rect.width / W, rect.height / H);
    const mx = (W - rect.width / scale) / 2 + Math.max(fitInset?.[0] ?? 0, fitInset?.[1] ?? 0) / scale;
    const my = (H - rect.height / scale) / 2;
    return clampT(v, mx, my);
  };
  const byCode = useMemo(() => new Map(airports.map((a) => [a.code, a])), [airports]);
  const pos = useMemo(() => {
    const m = new Map<string, [number, number]>();
    for (const a of airports) {
      const p = projection([a.lon, a.lat]);
      if (p) m.set(a.code, p as [number, number]);
    }
    return m;
  }, [airports]);

  const routeLines = useMemo(() => {
    if (!map) return [];
    const seen = new Set<string>();
    const out: { r: MapRoute; d: string }[] = [];
    for (const r of map.routes) {
      if (!r.own && !L.competitorRoutes) continue;
      const key = `${r.companyId}:${[r.origin, r.destination].sort().join('-')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const a = byCode.get(r.origin);
      const b = byCode.get(r.destination);
      if (!a || !b) continue;
      out.push({ r, d: path({ type: 'LineString', coordinates: [[a.lon, a.lat], [b.lon, b.lat]] }) ?? '' });
    }
    return out;
  }, [map, byCode, L.competitorRoutes]);

  // Aircraft move in real time: position from departure and arrival timestamps.
  const now = useNow(L.flights && map?.flights.length ? 1000 : 60_000);
  const flights = useMemo(() => {
    if (!map || !L.flights) return [];
    return map.flights
      .filter((f) => f.own || L.competitorRoutes)
      .map((f) => {
        const a = byCode.get(f.from);
        const b = byCode.get(f.to);
        if (!a || !b) return null;
        const progress = f.arrAt > f.depAt ? Math.min(1, Math.max(0, (now - f.depAt) / (f.arrAt - f.depAt))) : f.progress;
        const interp = geoInterpolate([a.lon, a.lat], [b.lon, b.lat]);
        const p = projection(interp(progress));
        const q = projection(interp(Math.min(1, progress + 0.01)));
        const p0 = projection(interp(Math.max(0, progress - 0.01)));
        if (!p || !q || !p0) return null;
        const heading = (Math.atan2(q[1] - p0[1], q[0] - p0[0]) * 180) / Math.PI;
        // Flown part of the track, for own flights.
        const steps = 16;
        const trail = f.own ? path({ type: 'LineString', coordinates: Array.from({ length: steps + 1 }, (_, i) => interp((i / steps) * progress)) }) ?? '' : '';
        return { id: f.id, x: p[0], y: p[1], heading, color: f.color, own: f.own, trail };
      })
      .filter(Boolean) as { id: string; x: number; y: number; heading: number; color: string; own: boolean; trail: string }[];
  }, [map, byCode, L.flights, L.competitorRoutes, now]);

  const highlightLines = highlight
    .map(([o, d]) => {
      const a = byCode.get(o);
      const b = byCode.get(d);
      return a && b ? path({ type: 'LineString', coordinates: [[a.lon, a.lat], [b.lon, b.lat]] }) ?? '' : '';
    })
    .filter(Boolean);

  const ownBases = new Set(map?.bases.filter((b) => b.own).map((b) => b.airport) ?? []);
  const otherBases = new Map((map?.bases.filter((b) => !b.own) ?? []).map((b) => [b.airport, b.color]));
  const servedOwn = new Set<string>();
  for (const r of map?.routes ?? [])
    if (r.own) {
      servedOwn.add(r.origin);
      servedOwn.add(r.destination);
    }
  const maxPop = useMemo(() => Math.max(1, ...airports.map((a) => a.pop)), [airports]);

  const toSvg = (clientX: number, clientY: number) => {
    const rect = svgRef.current!.getBoundingClientRect();
    // meet letterboxes, slice crops: account for either.
    const scale = fill ? Math.max(rect.width / W, rect.height / H) : Math.min(rect.width / W, rect.height / H);
    const ox = (rect.width - W * scale) / 2;
    const oy = (rect.height - H * scale) / 2;
    return { x: (clientX - rect.left - ox) / scale, y: (clientY - rect.top - oy) / scale };
  };

  const zoomAt = (px: number, py: number, factor: number) =>
    setT((old) => {
      const k = Math.max(1, Math.min(14, old.k * factor));
      return clamp({ k, x: px - ((px - old.x) * k) / old.k, y: py - ((py - old.y) * k) / old.k });
    });

  const onWheel = (e: React.WheelEvent) => {
    const p = toSvg(e.clientX, e.clientY);
    zoomAt(p.x, p.y, e.deltaY < 0 ? 1.2 : 1 / 1.2);
  };

  if (apiRef) apiRef.current = { zoomIn: () => zoomAt(W / 2, H / 2, 1.5), zoomOut: () => zoomAt(W / 2, H / 2, 1 / 1.5), reset: () => setT({ k: 1, x: 0, y: 0 }) };

  const r = (base: number) => base / Math.sqrt(t.k);
  const ownBasePos = [...ownBases].map((c) => pos.get(c)).filter(Boolean) as [number, number][];
  /** True when a point is within ~18 screen pixels of one of your bases. */
  const nearOwnBase = (p: [number, number]) => ownBasePos.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) * t.k < 18);
  const hoverAt = (e: React.MouseEvent, kind: 'airport' | 'route', id: string) => {
    const rect = svgRef.current!.getBoundingClientRect();
    setHover({ kind, id, x: e.clientX - rect.left, y: e.clientY - rect.top });
  };

  const routeColor = (rt: MapRoute) => (!rt.own ? MAP.competitor : rt.profit7 === null || rt.loadFactor === null ? MAP.own : rt.profit7 < 0 ? MAP.loss : MAP.profit);
  const hoverRoute = hover?.kind === 'route' ? routeLines.find((l) => l.r.id === hover.id)?.r : undefined;
  const hoverAirport = hover?.kind === 'airport' ? byCode.get(hover.id) : undefined;

  return (
    <div className={`relative w-full ${height} overflow-hidden ${frameClass} select-none`} style={{ background: MAP.ocean }}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio={fill ? 'xMidYMid slice' : 'xMidYMid meet'}
        className="w-full h-full cursor-grab active:cursor-grabbing"
        onWheel={onWheel}
        onMouseDown={(e) => {
          const p = toSvg(e.clientX, e.clientY);
          drag.current = { x: p.x, y: p.y, tx: t.x, ty: t.y, moved: false };
        }}
        onMouseMove={(e) => {
          if (!drag.current) return;
          const p = toSvg(e.clientX, e.clientY);
          const dx = p.x - drag.current.x;
          const dy = p.y - drag.current.y;
          if (Math.abs(dx) + Math.abs(dy) > 3) drag.current.moved = true;
          setT((old) => clamp({ k: old.k, x: drag.current!.tx + dx, y: drag.current!.ty + dy }));
        }}
        onMouseUp={() => {
          if (drag.current && !drag.current.moved) {
            onSelect?.(null);
            onSelectRoute?.(null);
          }
          drag.current = null;
        }}
        onMouseLeave={() => (drag.current = null)}
      >
        <g transform={`translate(${t.x},${t.y}) scale(${t.k})`}>
          <path d={spherePath} fill={MAP.ocean} />
          <path d={graticulePath} fill="none" stroke={MAP.grid} strokeWidth={0.6 / t.k} />
          {countryPaths.map((c) => (
            <path key={c.id} d={c.d} fill={MAP.land} stroke={MAP.border} strokeWidth={0.5 / t.k} />
          ))}


          {/* Demand: catchment population as soft circles */}
          {L.demand &&
            airports.map((a) => {
              const p = pos.get(a.code);
              if (!p || a.pop < 1.5) return null;
              return <circle key={`d${a.code}`} cx={p[0]} cy={p[1]} r={(3 + Math.sqrt(a.pop / maxPop) * 22) / Math.sqrt(t.k)} fill="#3d8bfd" fillOpacity={0.12} pointerEvents="none" />;
            })}

          {/* Competitor routes */}
          {routeLines
            .filter((l) => !l.r.own)
            .map((l) => (
              <path key={l.r.id} d={l.d} fill="none" stroke={selectedRoute === l.r.id ? '#c9d6e6' : tintCompetitors ? l.r.color : MAP.competitor} strokeOpacity={selectedRoute === l.r.id || tintCompetitors ? 0.9 : 0.13} strokeWidth={(selectedRoute === l.r.id ? 1.6 : tintCompetitors ? 1.3 : 0.6) / t.k} pointerEvents="none" />
            ))}
          {/* Own routes */}
          {routeLines
            .filter((l) => l.r.own)
            .map((l) => (
              <g key={l.r.id} pointerEvents="none" opacity={selectedRoute && selectedRoute !== l.r.id ? 0.45 : 1}>
                <path d={l.d} fill="none" stroke={routeColor(l.r)} strokeOpacity={0.16} strokeWidth={(selectedRoute === l.r.id ? 9 : 6) / t.k} strokeLinecap="round" />
                <path d={l.d} fill="none" stroke={routeColor(l.r)} strokeOpacity={0.95} strokeWidth={(selectedRoute === l.r.id ? 2.6 : 1.5) / t.k} strokeLinecap="round" />
              </g>
            ))}
          {/* Route hit areas */}
          {onSelectRoute &&
            routeLines.map((l) => (
              <path
                key={`h${l.r.id}`}
                d={l.d}
                fill="none"
                stroke="transparent"
                strokeWidth={(l.r.own ? 8 : 5) / t.k}
                className="cursor-pointer"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectRoute(l.r);
                  onSelect?.(null);
                }}
                onMouseMove={(e) => hoverAt(e, 'route', l.r.id)}
                onMouseLeave={() => setHover(null)}
              />
            ))}
          {highlightLines.map((d, i) => (
            <g key={i}>
              <path d={d} fill="none" stroke={MAP.planned} strokeOpacity={0.22} strokeWidth={6 / t.k} strokeLinecap="round" />
              <path d={d} fill="none" stroke={MAP.planned} strokeWidth={2 / t.k} strokeDasharray={`${5 / t.k} ${4 / t.k}`} className="dash-flow" style={{ ['--dash-to' as string]: `${-18 / t.k}` }} />
            </g>
          ))}
          {/* Flown track of own aircraft */}
          {flights
            .filter((f) => f.own && f.trail)
            .map((f) => (
              <path key={`tr${f.id}`} d={f.trail} fill="none" stroke={MAP.active} strokeWidth={2 / t.k} strokeOpacity={0.9} pointerEvents="none" />
            ))}

          {/* Airports */}
          {airports.map((a) => {
            const p = pos.get(a.code);
            if (!p) return null;
            const own = ownBases.has(a.code);
            const served = servedOwn.has(a.code);
            const other = otherBases.get(a.code);
            const important = own || served || !!other || selected === a.code;
            if (!L.allAirports && !important) return null;
            // Major airports first; smaller ones appear as you zoom in.
            if (!important && a.size < minSizeAt(t.k)) return null;
            // Keep the area around your bases (and their labels) clear.
            if (!important && nearOwnBase(p)) return null;
            const base = 0.7 + a.size * 0.42;
            const fill = own ? MAP.base : served ? MAP.active : L.congestion ? congestionColor(a.slotUtilization) : other ?? (a.open ? MAP.airport : '#3b4a5e');
            const rad = r(own ? base + 1.8 : served ? base + 0.6 : base) / t.k;
            return (
              <g key={a.code}>
                {own && <circle cx={p[0]} cy={p[1]} r={rad + 5 / t.k} fill={MAP.hub} fillOpacity={0.16} pointerEvents="none" />}
                {own && <circle cx={p[0]} cy={p[1]} r={rad + 2.2 / t.k} fill="none" stroke={MAP.hub} strokeWidth={1.2 / t.k} />}
                {own && <circle cx={p[0]} cy={p[1]} r={rad + 2.2 / t.k} fill="none" stroke={MAP.hub} strokeWidth={1 / t.k} className="ping-ring" pointerEvents="none" />}
                {other && !own && <circle cx={p[0]} cy={p[1]} r={rad + 1.4 / t.k} fill="none" stroke={other} strokeWidth={0.9 / t.k} strokeOpacity={0.9} />}
                <circle
                  cx={p[0]}
                  cy={p[1]}
                  r={rad}
                  fill={fill}
                  fillOpacity={own || served ? 1 : 0.85}
                  stroke={selected === a.code ? MAP.planned : 'none'}
                  strokeWidth={2 / t.k}
                  className="cursor-pointer"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelect?.(a.code);
                    onSelectRoute?.(null);
                  }}
                  onMouseMove={(e) => hoverAt(e, 'airport', a.code)}
                  onMouseLeave={() => setHover(null)}
                />
              </g>
            );
          })}

          {/* Aircraft */}
          {flights.map((f) => {
            const sel = selectedFlight === f.id;
            return (
              <g
                key={f.id}
                transform={`translate(${f.x} ${f.y})`}
                style={{ transition: reducedMotion ? undefined : 'transform 1.2s linear' }}
                className={onSelectFlight ? 'cursor-pointer' : undefined}
                pointerEvents={onSelectFlight ? 'all' : 'none'}
                onMouseDown={(e) => onSelectFlight && e.stopPropagation()}
                onClick={(e) => {
                  if (!onSelectFlight) return;
                  e.stopPropagation();
                  onSelectFlight(f.id);
                }}
              >
                {onSelectFlight && <circle r={7 / t.k} fill="transparent" />}
                {(sel || f.own) && <circle r={(sel ? 6 : 4) / t.k} fill={sel ? MAP.planned : MAP.active} fillOpacity={sel ? 0.3 : 0.14} />}
                <path d={PLANE} transform={`rotate(${f.heading}) scale(${(f.own ? 1.5 : 0.85) / t.k})`} fill={f.own ? '#ffffff' : f.color} fillOpacity={f.own ? 1 : 0.55} stroke={f.own ? MAP.active : 'none'} strokeWidth={0.8} />
              </g>
            );
          })}
          {/* Labels last, with a dark halo, so dots and aircraft never cover them */}
          {airports.map((a) => {
            const p = pos.get(a.code);
            if (!p) return null;
            const own = ownBases.has(a.code);
            const served = servedOwn.has(a.code);
            if (!(own || (served && t.k >= 1.4) || (a.size >= 5 && t.k >= 3.5 && L.allAirports))) return null;
            const base = 0.7 + a.size * 0.42;
            const rad = r(own ? base + 1.8 : served ? base + 0.6 : base) / t.k;
            return (
              <text key={`l${a.code}`} x={p[0] + rad + 3 / t.k} y={p[1] - rad - 1.5 / t.k} fontSize={(own ? 10 : 8.5) / t.k} fill={own ? '#ffffff' : '#c8cdd8'} stroke="#08090d" strokeWidth={3 / t.k} strokeLinejoin="round" paintOrder="stroke" fontFamily="IBM Plex Mono, monospace" fontWeight={own ? 600 : 500} pointerEvents="none">
                {a.code}
              </text>
            );
          })}
        </g>
      </svg>

      {hoverAirport && (
        <div className="pointer-events-none absolute z-10 rounded-[6px] border border-navy-line bg-navy/95 px-2 py-1.5 text-xs text-navy-text shadow-[0_6px_18px_rgb(0_0_0/0.3)]" style={{ left: hover!.x + 14, top: hover!.y + 12 }}>
          <div className="font-semibold text-white">
            <span className="font-mono">{hoverAirport.code}</span> · {hoverAirport.city}
          </div>
          <div>{hoverAirport.name}</div>
          <div className="text-navy-dim mt-0.5">
            {hoverAirport.countryName} · size {hoverAirport.size} · slots {Math.round(hoverAirport.slotUtilization * 100)}% used
          </div>
        </div>
      )}
      {hoverRoute && (
        <div className="pointer-events-none absolute z-10 rounded-[6px] border border-navy-line bg-navy/95 px-2 py-1.5 text-xs text-navy-text shadow-[0_6px_18px_rgb(0_0_0/0.3)]" style={{ left: hover!.x + 14, top: hover!.y + 12 }}>
          <div className="font-semibold text-white font-mono">
            {hoverRoute.origin} – {hoverRoute.destination}
          </div>
          <div>
            {hoverRoute.own ? 'Your route' : hoverRoute.companyName} · {Math.round(hoverRoute.distanceKm).toLocaleString()} km
          </div>
          {hoverRoute.own && hoverRoute.loadFactor !== null && <div className="text-navy-dim">Load factor {Math.round(hoverRoute.loadFactor * 100)}% (7 days)</div>}
        </div>
      )}

      {controls && <div className="absolute right-2 top-2 flex flex-col rounded-[6px] overflow-hidden border border-navy-line bg-navy/90">
        <button className="grid place-items-center h-[28px] w-[28px] text-navy-text hover:bg-white/10 hover:text-white cursor-pointer" onClick={() => zoomAt(W / 2, H / 2, 1.5)} aria-label="Zoom in">
          <Plus size={14} />
        </button>
        <button className="grid place-items-center h-[28px] w-[28px] text-navy-text hover:bg-white/10 hover:text-white cursor-pointer border-t border-navy-line" onClick={() => zoomAt(W / 2, H / 2, 1 / 1.5)} aria-label="Zoom out">
          <Minus size={14} />
        </button>
        <button className="grid place-items-center h-[28px] w-[28px] text-navy-text hover:bg-white/10 hover:text-white cursor-pointer border-t border-navy-line" onClick={() => setT({ k: 1, x: 0, y: 0 })} aria-label="Reset view">
          <Maximize2 size={12} />
        </button>
      </div>}

      {legend && !legendOpen && (
        <button className={`absolute ${legendClass} rounded-[8px] border border-line bg-[rgb(18_20_27/0.88)] px-2.5 h-[28px] text-[11px] text-ink-2 hover:text-white cursor-pointer backdrop-blur-md`} onClick={() => { setLegendOpen(true); localStorage.setItem('ae.mapLegend', '1'); }}>
          Show legend
        </button>
      )}
      {legend && legendOpen && (
        <div className={`absolute ${legendClass} rounded-[10px] border border-line bg-[rgb(18_20_27/0.88)] backdrop-blur-md px-2.5 py-1.5 text-[11px] text-ink-2 space-y-0.5`}>
          <button className="mb-0.5 flex w-full items-center justify-between gap-3 text-[9.5px] font-semibold uppercase tracking-[0.09em] text-ink-4 hover:text-white cursor-pointer" onClick={() => { setLegendOpen(false); localStorage.setItem('ae.mapLegend', '0'); }} aria-label="Hide legend">
            Legend <Minus size={11} />
          </button>
          {[
            ['line', MAP.profit, 'Profitable route'],
            ['line', MAP.loss, 'Loss-making route'],
            ['line', MAP.own, 'New route (no data yet)'],
            ['line', MAP.active, 'Flight in progress'],
            ...(L.competitorRoutes ? [['line', MAP.competitor, 'Competitor route']] : []),
            ...(highlight.length ? [['dash', MAP.planned, 'Planned route']] : []),
            ['ring', MAP.base, 'Your base'],
            ...(L.congestion ? [['dot', '#ff6b5e', 'Congested airport']] : []),
          ].map(([kind, color, label]) => (
            <div key={label} className="flex items-center gap-2">
              {kind === 'ring' ? (
                <span className="h-2.5 w-2.5 rounded-full border-2" style={{ borderColor: MAP.active, background: color }} />
              ) : kind === 'dot' ? (
                <span className="h-2 w-2 rounded-full" style={{ background: color }} />
              ) : (
                <span className="w-4 h-0 border-t-2" style={{ borderColor: color, borderStyle: kind === 'dash' ? 'dashed' : 'solid' }} />
              )}
              {label}
            </div>
          ))}
        </div>
      )}
      {overlay}
    </div>
  );
}

function clampT(t: { k: number; x: number; y: number }, mx = 0, my = 0) {
  const minX = W - W * t.k - mx;
  const minY = H - H * t.k - my;
  return { k: t.k, x: Math.min(mx, Math.max(minX, t.x)), y: Math.min(my, Math.max(minY, t.y)) };
}
