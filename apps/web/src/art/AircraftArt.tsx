/**
 * Side-view aircraft illustration in the airline's livery. Shape comes from
 * the model category and name (engine count, T-tail, upper deck), so every
 * model in the game gets a recognizable profile without photo assets.
 */
import { useId } from 'react';

export interface AircraftArtProps {
  category: string;
  name: string;
  freighter?: boolean;
  color: string;
  /** Airline code painted on the tail. */
  code?: string;
  registration?: string;
  /** Airline name painted on the fuselage. */
  airline?: string;
  className?: string;
  /** Keep relative size between categories (true) or fill the frame (false). */
  toScale?: boolean;
}

interface Shape {
  L: number;
  H: number;
  props: boolean;
  highWing: boolean;
  tTail: boolean;
  rearEngines: boolean;
  engines: 2 | 4;
  hump: boolean;
  doubleDeck: boolean;
}

export function aircraftShape(category: string, name: string, freighter: boolean): Shape {
  const n = name.toLowerCase();
  const four = /747|a340|a380|a346|a343|744|748|146/.test(n);
  const base: Shape = { L: 380, H: 30, props: false, highWing: false, tTail: false, rearEngines: false, engines: four ? 4 : 2, hump: /747|744|748/.test(n), doubleDeck: /a380/.test(n) };
  const turbo = category === 'turboprop' || /atr|dash|q400|dhc|saab|340|1900|c208|caravan|twin otter/.test(n);
  if (turbo) return { ...base, L: 290, H: 25, props: true, highWing: !/saab|340|1900|beech/.test(n), tTail: /atr|dash|q400|dhc-8|dhc8/.test(n), engines: 2 };
  switch (category) {
    case 'regional':
      return { ...base, L: 320, H: 26, rearEngines: /crj|e145|erj|e135/.test(n), tTail: /crj|e145|erj|e135/.test(n) };
    case 'widebody':
      return { ...base, L: 425, H: 40 };
    case 'jumbo':
      return { ...base, L: 450, H: base.doubleDeck ? 50 : 44 };
    case 'freighter':
      if (/747|748|777|a350|a35|md-11|md11|a330|767/.test(n)) return { ...base, L: /747|748|777/.test(n) ? 440 : 420, H: /747|748/.test(n) ? 44 : 40 };
      return { ...base, L: 360, H: 30 };
    default:
      return base;
  }
  void freighter;
}

/** Relative luminance check to pick readable ink on a livery color. */
export function readableOn(hex: string): string {
  const m = hex.replace('#', '');
  const v = m.length === 3 ? m.split('').map((c) => parseInt(c + c, 16)) : [0, 2, 4].map((i) => parseInt(m.slice(i, i + 2), 16));
  const [r, g, b] = v.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? '#0e2643' : '#ffffff';
}

export function AircraftArt({ category, name, freighter = false, color, code, registration, airline, className = '', toScale = true }: AircraftArtProps) {
  const uid = useId().replace(/:/g, '');
  const s = aircraftShape(category, name, freighter);
  const W = 480;
  const L = toScale ? s.L : 440;
  const k = L / s.L;
  const r = (s.H / 2) * k;
  const x0 = (W - L) / 2;
  const x1 = x0 + L;
  const cy = 10 + r * (s.tTail ? 3.15 : 3.45);
  const ground = cy + r * 2.15;
  const Hh = Math.round(ground + 10);
  const X = (f: number) => x0 + L * f;
  const ink = readableOn(color);
  const metal = '#f4f5f7';
  const shade = '#d9dde3';
  const lineCol = '#9aa3ae';
  const glass = '#26303c';

  // Fuselage outline, nose facing right.
  const noseStart = x1 - L * 0.11;
  const tailStart = X(0.24);
  const bellyEnd = X(0.3);
  const fus = [
    `M ${x0} ${cy - r * 0.55}`,
    `L ${tailStart} ${cy - r}`,
    s.hump ? `L ${x1 - L * 0.44} ${cy - r} C ${x1 - L * 0.36} ${cy - r * 1.55}, ${x1 - L * 0.2} ${cy - r * 1.5}, ${x1 - L * 0.1} ${cy - r * 0.85}` : `L ${noseStart} ${cy - r}`,
    `C ${x1 - L * 0.035} ${cy - r * 0.95}, ${x1} ${cy - r * 0.35}, ${x1} ${cy + r * 0.12}`,
    `C ${x1} ${cy + r * 0.62}, ${x1 - L * 0.05} ${cy + r}, ${noseStart} ${cy + r}`,
    `L ${bellyEnd} ${cy + r}`,
    `C ${X(0.16)} ${cy + r}, ${X(0.05)} ${cy - r * 0.15}, ${x0} ${cy - r * 0.55} Z`,
  ].join(' ');

  const finH = r * (s.tTail ? 2.2 : 2.5);
  const finBase = cy - r * 0.92;
  const fin = `M ${X(0.035)} ${finBase} L ${x0 + L * 0.005} ${finBase - finH} L ${X(0.075)} ${finBase - finH} L ${X(0.2)} ${finBase} Z`;
  const stabY = s.tTail ? finBase - finH + 2 : cy - r * 0.25;
  const stabX = s.tTail ? X(0.02) : X(0.01);
  const stab = `M ${stabX + L * 0.1} ${stabY} L ${stabX} ${stabY - r * 0.12} L ${stabX - L * 0.01} ${stabY + r * 0.18} L ${stabX + L * 0.07} ${stabY + r * 0.28} Z`;

  // Windows.
  const winY = cy - r * 0.42;
  const winRows = s.doubleDeck ? [winY - r * 0.42, winY + r * 0.1] : [winY];
  const winStart = tailStart + 6 * k;
  const winEnd = noseStart - 14 * k;
  const pitch = Math.max(6, 8 * k);
  const windows: number[] = [];
  if (!freighter) for (let x = winStart; x < winEnd; x += pitch) windows.push(x);
  const upperDeck = s.hump && !freighter ? Array.from({ length: 9 }, (_, i) => x1 - L * 0.38 + i * pitch) : [];

  // Wing and engines.
  const wingRootLE = X(s.props ? 0.6 : 0.58);
  const wing = s.highWing
    ? `M ${X(0.44)} ${cy - r * 1.02} L ${X(0.62)} ${cy - r * 1.02} L ${X(0.6)} ${cy - r * 0.82} L ${X(0.45)} ${cy - r * 0.82} Z`
    : `M ${wingRootLE} ${cy + r * 0.28} L ${X(0.41)} ${cy + r * 0.36} L ${X(0.29)} ${cy + r * 1.45} L ${X(0.345)} ${cy + r * 1.42} Z`;
  const nacelles: { x: number; y: number; w: number; h: number }[] = [];
  if (s.props) {
    nacelles.push({ x: X(0.54), y: s.highWing ? cy - r * 0.92 : cy + r * 0.25, w: L * 0.15, h: r * 0.55 });
  } else if (s.rearEngines) {
    nacelles.push({ x: X(0.13), y: cy - r * 0.72, w: L * 0.13, h: r * 0.58 });
  } else {
    const eh = r * (s.engines === 4 ? 0.62 : 0.78);
    nacelles.push({ x: X(0.5), y: cy + r * 0.72, w: L * 0.13, h: eh });
    if (s.engines === 4) nacelles.push({ x: X(0.4), y: cy + r * 1.08, w: L * 0.115, h: eh * 0.9 });
  }

  const gearY = cy + r;
  const doors = freighter ? [X(0.66)] : [noseStart - 6 * k, X(0.52), tailStart + 2 * k];
  const clip = `fus-${uid}`;

  return (
    <svg viewBox={`0 0 ${W} ${Hh}`} className={className} role="img" aria-label={`${name} illustration`}>
      <defs>
        <clipPath id={clip}>
          <path d={fus} />
        </clipPath>
      </defs>
      {/* Ground shadow */}
      <ellipse cx={x0 + L * 0.52} cy={ground + 4} rx={L * 0.42} ry={4.5} fill="#0e2643" opacity={0.1} />
      {/* Far-side horizontal stabilizer and wing */}
      {!s.highWing && <path d={stab} fill={shade} stroke={lineCol} strokeWidth={0.6} transform={`translate(${L * 0.012} ${-r * 0.1})`} />}
      {/* Landing gear */}
      <g fill="#3a434e">
        <rect x={x1 - L * 0.09} y={gearY - 2} width={2.4} height={ground - gearY - 3} />
        <circle cx={x1 - L * 0.088} cy={ground - 3} r={3.4} />
        <rect x={X(0.47)} y={gearY - 2} width={3} height={ground - gearY - 4} />
        <circle cx={X(0.465)} cy={ground - 4} r={4.6} />
        <circle cx={X(0.49)} cy={ground - 4} r={4.6} />
      </g>
      {/* Fuselage */}
      <path d={fus} fill={metal} stroke={lineCol} strokeWidth={0.8} />
      <g clipPath={`url(#${clip})`}>
        {/* Belly */}
        <rect x={x0} y={cy + r * 0.5} width={L} height={r} fill={shade} />
        {/* Cheatline */}
        <rect x={x0} y={cy + r * 0.08} width={L} height={r * 0.2} fill={color} />
        <rect x={x0} y={cy + r * 0.3} width={L} height={r * 0.05} fill={color} opacity={0.55} />
        {/* Tail sweep */}
        <path d={`M ${x0} ${cy - r * 2} L ${X(0.2)} ${cy - r * 2} L ${X(0.13)} ${cy + r * 2} L ${x0} ${cy + r * 2} Z`} fill={color} />
        {/* Windows */}
        {winRows.map((y, ri) =>
          windows.map((x) => (doors.some((d) => Math.abs(d - x) < 6 * k) ? null : <rect key={`${ri}-${x}`} x={x} y={y} width={3.4 * k + 0.6} height={4.6 * k + 0.6} rx={1.4} fill={glass} />)),
        )}
        {upperDeck.map((x) => (
          <rect key={`u${x}`} x={x} y={cy - r * 1.18} width={3.4 * k + 0.6} height={4.2 * k + 0.6} rx={1.4} fill={glass} />
        ))}
        {/* Doors */}
        {doors.map((d) => (
          <rect key={d} x={d - 3.5 * k} y={freighter ? cy - r * 0.75 : cy - r * 0.7} width={freighter ? 26 * k : 7 * k} height={freighter ? r * 1.05 : r * 1.1} rx={1.5} fill="none" stroke={lineCol} strokeWidth={0.7} />
        ))}
        {/* Cockpit */}
        <path d={`M ${x1 - L * 0.075} ${cy - r * 0.52} L ${x1 - L * 0.03} ${cy - r * 0.5} L ${x1 - L * 0.018} ${cy - r * 0.28} L ${x1 - L * 0.072} ${cy - r * 0.3} Z`} fill={glass} />
      </g>
      {/* Titles */}
      {airline && !freighter && (
        <text x={X(0.6)} y={winRows[0] - r * 0.16} fontSize={Math.max(7, r * 0.42)} fontWeight={700} fill={color} textAnchor="middle" fontFamily="IBM Plex Sans, sans-serif" letterSpacing={0.4}>
          {airline.toUpperCase()}
        </text>
      )}
      {freighter && (
        <text x={X(0.6)} y={cy - r * 0.2} fontSize={Math.max(7, r * 0.42)} fontWeight={700} fill={color} textAnchor="middle" fontFamily="IBM Plex Sans, sans-serif" letterSpacing={1}>
          {(airline ? `${airline} ` : '').toUpperCase()}CARGO
        </text>
      )}
      {registration && (
        <text x={X(0.24)} y={cy + r * 0.08 - 2} fontSize={Math.max(5, r * 0.26)} fill="#56606c" fontFamily="IBM Plex Mono, monospace">
          {registration}
        </text>
      )}
      {/* Wing */}
      <path d={wing} fill={shade} stroke={lineCol} strokeWidth={0.7} />
      {/* Engines */}
      {nacelles.map((n, i) => (
        <g key={i}>
          <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={n.h / 2} fill={s.props ? metal : color} stroke={lineCol} strokeWidth={0.6} />
          {!s.props && <rect x={n.x + n.w - 3} y={n.y + 1} width={3} height={n.h - 2} rx={1.4} fill="#c7ccd3" />}
          {!s.props && <rect x={n.x - n.w * 0.12} y={n.y + n.h * 0.25} width={n.w * 0.14} height={n.h * 0.5} rx={1} fill="#7d8692" />}
          {s.props && (
            <>
              <ellipse cx={n.x + n.w + 1.5} cy={n.y + n.h / 2} rx={2.2} ry={r * 1.35} fill="#26303c" opacity={0.18} />
              <ellipse cx={n.x + n.w + 1.5} cy={n.y + n.h / 2} rx={2.4} ry={2.4} fill={color} />
            </>
          )}
        </g>
      ))}
      {/* Fin and near stabilizer */}
      <path d={fin} fill={color} stroke={color} strokeWidth={0.6} />
      {code && (
        <text x={X(0.075)} y={finBase - finH * 0.38} fontSize={Math.max(7, r * 0.55)} fontWeight={700} fill={ink} textAnchor="middle" fontFamily="IBM Plex Sans, sans-serif" transform={`skewX(-14)`} style={{ transformBox: 'fill-box', transformOrigin: 'center' }}>
          {code}
        </text>
      )}
      <path d={stab} fill={s.tTail ? color : metal} stroke={lineCol} strokeWidth={0.6} />
      {s.highWing && <path d={wing} fill={metal} stroke={lineCol} strokeWidth={0.7} />}
    </svg>
  );
}
