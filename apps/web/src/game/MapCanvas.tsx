/**
 * Interactive SVG world map (d3-geo projection, pan and zoom). Routes are
 * drawn as great circles; live flights move along them.
 */
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { geoNaturalEarth1, geoPath, geoInterpolate, type GeoPermissibleObjects } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import world from 'world-atlas/countries-110m.json';
import type { ViewData } from '../api';

const W = 1000;
const H = 520;
const projection = geoNaturalEarth1().fitExtent([[4, 4], [W - 4, H - 4]], { type: 'Sphere' });
const path = geoPath(projection);
const topo = world as unknown as Topology<{ countries: GeometryCollection }>;
const countries = feature(topo, topo.objects.countries);
const countryPaths = countries.features.map((f, i) => ({ id: String(f.id ?? i), d: path(f as GeoPermissibleObjects) ?? '' }));
const spherePath = path({ type: 'Sphere' }) ?? '';

type Airport = ViewData['airports'][number];
type MapData = ViewData['map'];

export interface MapCanvasProps {
  airports: Airport[];
  map?: MapData;
  showCompetitors?: boolean;
  showAllAirports?: boolean;
  selected?: string | null;
  onSelect?: (code: string | null) => void;
  /** Extra great-circle lines to draw (e.g. a planned route). */
  highlight?: [string, string][];
  height?: string;
  overlay?: ReactNode;
}

export function MapCanvas({ airports, map, showCompetitors = true, showAllAirports = true, selected, onSelect, highlight = [], height = 'h-[560px]', overlay }: MapCanvasProps) {
  const [t, setT] = useState({ k: 1, x: 0, y: 0 });
  const [hover, setHover] = useState<{ code: string; x: number; y: number } | null>(null);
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
    return map.routes
      .filter((r) => r.own || showCompetitors)
      .filter((r) => {
        const key = `${r.companyId}:${[r.origin, r.destination].sort().join('-')}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((r) => {
        const a = byCode.get(r.origin);
        const b = byCode.get(r.destination);
        if (!a || !b) return null;
        const d = path({ type: 'LineString', coordinates: [[a.lon, a.lat], [b.lon, b.lat]] }) ?? '';
        return { id: r.id, d, color: r.color, own: r.own, profit: r.profit7 };
      })
      .filter(Boolean) as { id: string; d: string; color: string; own: boolean; profit: number | null }[];
  }, [map, byCode, showCompetitors]);

  const flights = useMemo(() => {
    if (!map) return [];
    return map.flights
      .filter((f) => f.own || showCompetitors)
      .map((f) => {
        const a = byCode.get(f.from);
        const b = byCode.get(f.to);
        if (!a || !b) return null;
        const p = projection(geoInterpolate([a.lon, a.lat], [b.lon, b.lat])(f.progress));
        return p ? { id: f.id, x: p[0], y: p[1], color: f.color, own: f.own } : null;
      })
      .filter(Boolean) as { id: string; x: number; y: number; color: string; own: boolean }[];
  }, [map, byCode, showCompetitors]);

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
  for (const r of map?.routes ?? []) if (r.own) {
    servedOwn.add(r.origin);
    servedOwn.add(r.destination);
  }

  const toSvg = (clientX: number, clientY: number) => {
    const rect = svgRef.current!.getBoundingClientRect();
    return { x: ((clientX - rect.left) / rect.width) * W, y: ((clientY - rect.top) / rect.height) * H };
  };

  const onWheel = (e: React.WheelEvent) => {
    const p = toSvg(e.clientX, e.clientY);
    setT((old) => {
      const k = Math.max(1, Math.min(12, old.k * (e.deltaY < 0 ? 1.2 : 1 / 1.2)));
      const x = p.x - ((p.x - old.x) * k) / old.k;
      const y = p.y - ((p.y - old.y) * k) / old.k;
      return clampT({ k, x, y });
    });
  };

  const r = (base: number) => base / Math.sqrt(t.k);

  return (
    <div className={`relative w-full ${height} overflow-hidden rounded-[8px] bg-[#cfdbe5] border border-line select-none`}>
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
          if (drag.current && !drag.current.moved) onSelect?.(null);
          drag.current = null;
        }}
        onMouseLeave={() => (drag.current = null)}
      >
        <g transform={`translate(${t.x},${t.y}) scale(${t.k})`}>
          <path d={spherePath} fill="#cfdbe5" />
          {countryPaths.map((c) => (
            <path key={c.id} d={c.d} fill="#f3f2ed" stroke="#aeaea7" strokeWidth={0.5 / t.k} />
          ))}
          {routeLines
            .filter((l) => !l.own)
            .map((l) => (
              <path key={l.id} d={l.d} fill="none" stroke={l.color} strokeOpacity={0.3} strokeWidth={0.8 / t.k} />
            ))}
          {routeLines
            .filter((l) => l.own)
            .map((l) => (
              <path key={l.id} d={l.d} fill="none" stroke={l.profit !== null && l.profit < 0 ? '#b02a20' : l.color} strokeOpacity={0.9} strokeWidth={1.6 / t.k} />
            ))}
          {highlightLines.map((d, i) => (
            <path key={i} d={d} fill="none" stroke="#b07d12" strokeWidth={2 / t.k} strokeDasharray={`${4 / t.k} ${3 / t.k}`} />
          ))}
          {airports.map((a) => {
            const p = pos.get(a.code);
            if (!p) return null;
            const own = ownBases.has(a.code);
            const served = servedOwn.has(a.code);
            const other = otherBases.get(a.code);
            if (!showAllAirports && !own && !served && !other && selected !== a.code) return null;
            const base = 0.9 + a.size * 0.45;
            return (
              <circle
                key={a.code}
                cx={p[0]}
                cy={p[1]}
                r={r(own ? base + 1.6 : base) / t.k}
                fill={own ? '#2c5d93' : served ? '#6f9cc9' : other ?? (a.open ? '#80858b' : '#b4b8bc')}
                fillOpacity={own || served ? 1 : other ? 0.85 : 0.7}
                stroke={selected === a.code ? '#b07d12' : own ? '#ffffff' : 'none'}
                strokeWidth={(selected === a.code ? 2 : 0.8) / t.k}
                className="cursor-pointer"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect?.(a.code);
                }}
                onMouseEnter={(e) => {
                  const rect = svgRef.current!.getBoundingClientRect();
                  setHover({ code: a.code, x: e.clientX - rect.left, y: e.clientY - rect.top });
                }}
                onMouseLeave={() => setHover(null)}
              />
            );
          })}
          {flights.map((f) => (
            <circle key={f.id} cx={f.x} cy={f.y} r={(f.own ? 2.4 : 1.5) / t.k} fill={f.own ? '#e0a526' : f.color} stroke={f.own ? '#4d3300' : 'none'} strokeWidth={0.5 / t.k} pointerEvents="none" />
          ))}
        </g>
      </svg>
      {hover && byCode.get(hover.code) && (
        <div className="pointer-events-none absolute z-10 border border-line-3 bg-field px-1.5 py-1 text-xs" style={{ left: hover.x + 12, top: hover.y + 12 }}>
          <div className="font-semibold text-ink">
            {hover.code} · {byCode.get(hover.code)!.city}
          </div>
          <div className="text-ink-3">{byCode.get(hover.code)!.name}</div>
        </div>
      )}
      <div className="absolute right-2 top-2 flex flex-col">
        <button className="btn-ghost btn-sm w-[22px] -mt-px" onClick={() => setT((o) => clampT({ k: Math.min(12, o.k * 1.5), x: W / 2 - ((W / 2 - o.x) * Math.min(12, o.k * 1.5)) / o.k, y: H / 2 - ((H / 2 - o.y) * Math.min(12, o.k * 1.5)) / o.k }))}>
          +
        </button>
        <button className="btn-ghost btn-sm w-[22px] -mt-px" onClick={() => setT((o) => clampT({ k: Math.max(1, o.k / 1.5), x: W / 2 - ((W / 2 - o.x) * Math.max(1, o.k / 1.5)) / o.k, y: H / 2 - ((H / 2 - o.y) * Math.max(1, o.k / 1.5)) / o.k }))}>
          −
        </button>
        <button className="btn-ghost btn-sm w-[22px] -mt-px text-[10px]" onClick={() => setT({ k: 1, x: 0, y: 0 })}>
          ⟲
        </button>
      </div>
      {overlay}
    </div>
  );
}

function clampT(t: { k: number; x: number; y: number }) {
  const minX = W - W * t.k;
  const minY = H - H * t.k;
  return { k: t.k, x: Math.min(0, Math.max(minX, t.x)), y: Math.min(0, Math.max(minY, t.y)) };
}
