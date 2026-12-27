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
import type { ViewData } from '../api';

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
  ocean: '#0b1d33',
  land: '#203a5e',
  border: '#34557d',
  grid: '#13294a',
  own: '#3d8bfd',
  profit: '#34c27a',
  loss: '#ff6b5e',
  active: '#3fd3e3',
  competitor: '#7d8ea6',
  planned: '#f2b54b',
  airport: '#6f839e',
  base: '#ffffff',
};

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
}

const PLANE = 'M 6 0 L 1.4 -0.9 L -0.6 -5 L -1.8 -5 L -0.6 -0.9 L -3.4 -0.8 L -4.6 -2.2 L -5.4 -2.2 L -4.6 0 L -5.4 2.2 L -4.6 2.2 L -3.4 0.8 L -0.6 0.9 L -1.8 5 L -0.6 5 L 1.4 0.9 Z';

function congestionColor(u: number): string {
  if (u >= 0.9) return '#ff6b5e';
  if (u >= 0.7) return '#f2b54b';
  if (u >= 0.4) return '#d8d36a';
  return '#34c27a';
}

export function MapCanvas({ airports, map, showCompetitors = true, showAllAirports = true, layers, selected, onSelect, selectedRoute, onSelectRoute, highlight = [], height = 'h-[560px]', overlay, legend = true, fitTo, tintCompetitors = false }: MapCanvasProps) {
  const L: MapLayers = layers ?? { ...DEFAULT_LAYERS, competitorRoutes: showCompetitors, allAirports: showAllAirports };
  const [t, setT] = useState({ k: 1, x: 0, y: 0 });
  const fitted = useRef(false);
  const fitKey = fitTo?.join(',') ?? '';
  useEffect(() => {
    if (fitted.current || !fitKey) return;
    const pts = fitKey
      .split(',')
      .map((c) => airports.find((a) => a.code === c))
      .map((a) => (a ? projection([a.lon, a.lat]) : null))
      .filter((p): p is [number, number] => !!p);
    if (!pts.length) return;
    fitted.current = true;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const k = Math.max(1, Math.min(8, W / (Math.max(Math.max(...xs) - Math.min(...xs), 120) + 120), H / (Math.max(Math.max(...ys) - Math.min(...ys), 60) + 90)));
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
    const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    setT(clampT({ k, x: W / 2 - cx * k, y: H / 2 - cy * k }));
  }, [fitKey, airports]);
  const [hover, setHover] = useState<{ kind: 'airport' | 'route'; id: string; x: number; y: number } | null>(null);
  const drag = useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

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

  const flights = useMemo(() => {
    if (!map || !L.flights) return [];
    return map.flights
      .filter((f) => f.own || L.competitorRoutes)
      .map((f) => {
        const a = byCode.get(f.from);
        const b = byCode.get(f.to);
        if (!a || !b) return null;
        const interp = geoInterpolate([a.lon, a.lat], [b.lon, b.lat]);
        const p = projection(interp(f.progress));
        const q = projection(interp(Math.min(1, f.progress + 0.01)));
        const p0 = projection(interp(Math.max(0, f.progress - 0.01)));
        if (!p || !q || !p0) return null;
        const heading = (Math.atan2(q[1] - p0[1], q[0] - p0[0]) * 180) / Math.PI;
        // Flown part of the track, for own flights.
        const steps = 16;
        const trail = f.own ? path({ type: 'LineString', coordinates: Array.from({ length: steps + 1 }, (_, i) => interp((i / steps) * f.progress)) }) ?? '' : '';
        return { id: f.id, x: p[0], y: p[1], heading, color: f.color, own: f.own, trail };
      })
      .filter(Boolean) as { id: string; x: number; y: number; heading: number; color: string; own: boolean; trail: string }[];
  }, [map, byCode, L.flights, L.competitorRoutes]);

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
    // preserveAspectRatio meet: account for letterboxing.
    const scale = Math.min(rect.width / W, rect.height / H);
    const ox = (rect.width - W * scale) / 2;
    const oy = (rect.height - H * scale) / 2;
    return { x: (clientX - rect.left - ox) / scale, y: (clientY - rect.top - oy) / scale };
  };

  const zoomAt = (px: number, py: number, factor: number) =>
    setT((old) => {
      const k = Math.max(1, Math.min(14, old.k * factor));
      return clampT({ k, x: px - ((px - old.x) * k) / old.k, y: py - ((py - old.y) * k) / old.k });
    });

  const onWheel = (e: React.WheelEvent) => {
    const p = toSvg(e.clientX, e.clientY);
    zoomAt(p.x, p.y, e.deltaY < 0 ? 1.2 : 1 / 1.2);
  };

  const r = (base: number) => base / Math.sqrt(t.k);
  const hoverAt = (e: React.MouseEvent, kind: 'airport' | 'route', id: string) => {
    const rect = svgRef.current!.getBoundingClientRect();
    setHover({ kind, id, x: e.clientX - rect.left, y: e.clientY - rect.top });
  };

  const routeColor = (rt: MapRoute) => (!rt.own ? MAP.competitor : rt.profit7 === null || rt.loadFactor === null ? MAP.own : rt.profit7 < 0 ? MAP.loss : MAP.profit);
  const hoverRoute = hover?.kind === 'route' ? routeLines.find((l) => l.r.id === hover.id)?.r : undefined;
  const hoverAirport = hover?.kind === 'airport' ? byCode.get(hover.id) : undefined;

  return (
    <div className={`relative w-full ${height} overflow-hidden rounded-[8px] border border-navy-line select-none`} style={{ background: MAP.ocean }}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMid meet"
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
          setT((old) => clampT({ k: old.k, x: drag.current!.tx + dx, y: drag.current!.ty + dy }));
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
              <path key={l.r.id} d={l.d} fill="none" stroke={selectedRoute === l.r.id ? '#c9d6e6' : tintCompetitors ? l.r.color : MAP.competitor} strokeOpacity={selectedRoute === l.r.id || tintCompetitors ? 0.9 : 0.28} strokeWidth={(selectedRoute === l.r.id ? 1.6 : tintCompetitors ? 1.3 : 0.7) / t.k} pointerEvents="none" />
            ))}
          {/* Own routes */}
          {routeLines
            .filter((l) => l.r.own)
            .map((l) => (
              <path key={l.r.id} d={l.d} fill="none" stroke={routeColor(l.r)} strokeOpacity={selectedRoute && selectedRoute !== l.r.id ? 0.45 : 0.95} strokeWidth={(selectedRoute === l.r.id ? 3 : 1.7) / t.k} strokeLinecap="round" pointerEvents="none" />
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
            <path key={i} d={d} fill="none" stroke={MAP.planned} strokeWidth={2 / t.k} strokeDasharray={`${5 / t.k} ${4 / t.k}`} />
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
            if (!L.allAirports && !own && !served && !other && selected !== a.code) return null;
            const base = 0.7 + a.size * 0.42;
            const fill = own ? MAP.base : served ? MAP.active : L.congestion ? congestionColor(a.slotUtilization) : other ?? (a.open ? MAP.airport : '#3b4a5e');
            const rad = r(own ? base + 1.8 : served ? base + 0.6 : base) / t.k;
            return (
              <g key={a.code}>
                {own && <circle cx={p[0]} cy={p[1]} r={rad + 2.2 / t.k} fill="none" stroke={MAP.active} strokeWidth={1.2 / t.k} />}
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
                {(own || (served && t.k >= 2.2) || (a.size >= 5 && t.k >= 3.5)) && (
                  <text x={p[0] + rad + 2 / t.k} y={p[1] - rad - 1 / t.k} fontSize={(own ? 9 : 8) / t.k} fill={own ? '#ffffff' : '#c9d6e6'} fontFamily="IBM Plex Mono, monospace" fontWeight={own ? 600 : 400} pointerEvents="none">
                    {a.code}
                  </text>
                )}
              </g>
            );
          })}

          {/* Aircraft */}
          {flights.map((f) =>
            f.own ? (
              <path key={f.id} d={PLANE} transform={`translate(${f.x} ${f.y}) rotate(${f.heading}) scale(${1.5 / t.k})`} fill="#ffffff" stroke={MAP.active} strokeWidth={0.8} pointerEvents="none" style={{ transition: 'transform 900ms linear' }} />
            ) : (
              <path key={f.id} d={PLANE} transform={`translate(${f.x} ${f.y}) rotate(${f.heading}) scale(${0.85 / t.k})`} fill={f.color} fillOpacity={0.85} pointerEvents="none" />
            ),
          )}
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

      <div className="absolute right-2 top-2 flex flex-col rounded-[6px] overflow-hidden border border-navy-line bg-navy/90">
        <button className="grid place-items-center h-[28px] w-[28px] text-navy-text hover:bg-white/10 hover:text-white cursor-pointer" onClick={() => zoomAt(W / 2, H / 2, 1.5)} aria-label="Zoom in">
          <Plus size={14} />
        </button>
        <button className="grid place-items-center h-[28px] w-[28px] text-navy-text hover:bg-white/10 hover:text-white cursor-pointer border-t border-navy-line" onClick={() => zoomAt(W / 2, H / 2, 1 / 1.5)} aria-label="Zoom out">
          <Minus size={14} />
        </button>
        <button className="grid place-items-center h-[28px] w-[28px] text-navy-text hover:bg-white/10 hover:text-white cursor-pointer border-t border-navy-line" onClick={() => setT({ k: 1, x: 0, y: 0 })} aria-label="Reset view">
          <Maximize2 size={12} />
        </button>
      </div>

      {legend && (
        <div className="absolute left-2 bottom-2 rounded-[6px] border border-navy-line bg-navy/90 px-2.5 py-1.5 text-[11px] text-navy-text space-y-0.5">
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

function clampT(t: { k: number; x: number; y: number }) {
  const minX = W - W * t.k;
  const minY = H - H * t.k;
  return { k: t.k, x: Math.min(0, Math.max(minX, t.x)), y: Math.min(0, Math.max(minY, t.y)) };
}
