/**
 * Schematic aerial view of an airport. The layout is seeded by the IATA
 * code and scaled by airport size; it is illustrative, not a real chart.
 * Only the longest runway length comes from game data.
 */
function rng(seed: string) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

export function AirportArt({ code, size, runwayM, className = '', dark = false }: { code: string; size: number; runwayM: number; className?: string; dark?: boolean }) {
  const W = 640;
  const H = 260;
  const r = rng(code);
  const angle = Math.round(r() * 60 - 30);
  const runways = size >= 5 ? 4 : size >= 4 ? 3 : size >= 3 ? 2 : 1;
  const len = 240 + Math.min(1, runwayM / 4200) * 230;
  const land = dark ? '#173353' : '#e3e1d6';
  const grass = dark ? '#1c3a5c' : '#d3d8c3';
  const rw = dark ? '#3b4a5e' : '#4b525d';
  const twy = dark ? '#2b3f58' : '#a9aeb5';
  const apron = dark ? '#284462' : '#cfd1d3';
  const term = dark ? '#7f93ad' : '#9aa3af';
  const mark = '#ffffff';
  const cx = W / 2;
  const cy = H / 2;
  // Parallel runways spaced vertically; the fourth is a crosswind runway.
  const parallel = Math.min(runways, 3);
  const gap = 62;
  const ys = Array.from({ length: parallel }, (_, i) => (i - (parallel - 1) / 2) * gap);
  const terminalY = parallel > 1 ? (ys[0] + ys[1]) / 2 : ys[0] + 46;
  const piers = 2 + Math.round(size * 0.8);
  const termW = 70 + size * 36;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={className} role="img" aria-label={`${code} airport schematic`} preserveAspectRatio="xMidYMid slice">
      <rect width={W} height={H} fill={land} />
      {Array.from({ length: 7 }, (_, i) => (
        <rect key={i} x={r() * W - 60} y={r() * H - 40} width={80 + r() * 160} height={40 + r() * 80} fill={grass} opacity={0.7} transform={`rotate(${Math.round(r() * 20 - 10)} ${cx} ${cy})`} />
      ))}
      <g transform={`rotate(${angle} ${cx} ${cy})`}>
        {/* Airfield boundary */}
        <rect x={cx - len / 2 - 40} y={cy + ys[0] - 40} width={len + 80} height={ys[ys.length - 1] - ys[0] + 80 + (parallel === 1 ? 60 : 0)} rx={18} fill={grass} />
        {/* Taxiways */}
        {ys.map((y) => (
          <rect key={`t${y}`} x={cx - len / 2 + 10} y={cy + y + 16} width={len - 20} height={4} fill={twy} />
        ))}
        {Array.from({ length: 5 }, (_, i) => (
          <rect key={`c${i}`} x={cx - len / 2 + 30 + (i * (len - 60)) / 4} y={cy + ys[0]} width={4} height={Math.max(30, ys[ys.length - 1] - ys[0] + 20)} fill={twy} />
        ))}
        {/* Runways */}
        {ys.map((y, i) => (
          <g key={`r${y}`}>
            <rect x={cx - len / 2 - (i % 2) * 20} y={cy + y - 6} width={len - (i > 0 ? 40 : 0)} height={12} fill={rw} />
            <line x1={cx - len / 2 + 14} y1={cy + y} x2={cx + len / 2 - 14 - (i > 0 ? 40 : 0)} y2={cy + y} stroke={mark} strokeWidth={1.2} strokeDasharray="9 7" opacity={0.85} />
            {[0, 1].map((e) => (
              <g key={e}>
                {Array.from({ length: 4 }, (_, j) => (
                  <rect key={j} x={e ? cx + len / 2 - 12 - (i > 0 ? 40 : 0) - (i % 2) * 20 : cx - len / 2 + 3 - (i % 2) * 20} y={cy + y - 4.5 + j * 2.6} width={8} height={1.2} fill={mark} opacity={0.9} />
                ))}
              </g>
            ))}
          </g>
        ))}
        {runways >= 4 && <rect x={cx - 6} y={cy - len * 0.42} width={12} height={len * 0.84} fill={rw} transform={`rotate(58 ${cx} ${cy})`} />}
        {/* Apron and terminal with piers */}
        <rect x={cx - termW / 2 - 20} y={cy + terminalY - 22} width={termW + 40} height={44} rx={4} fill={apron} />
        <rect x={cx - termW / 2} y={cy + terminalY - 7} width={termW} height={14} rx={3} fill={term} />
        {Array.from({ length: piers }, (_, i) => (
          <rect key={`p${i}`} x={cx - termW / 2 + 8 + (i * (termW - 16)) / Math.max(1, piers - 1) - 2} y={cy + terminalY - 19} width={4} height={38} fill={term} />
        ))}
        {/* Parked aircraft */}
        {Array.from({ length: piers * 2 }, (_, i) => {
          const px = cx - termW / 2 + 8 + (Math.floor(i / 2) * (termW - 16)) / Math.max(1, piers - 1) + (i % 2 ? 7 : -7);
          const py = cy + terminalY + (i % 4 < 2 ? -15 : 15);
          return r() > 0.35 ? <path key={`a${i}`} d={`M ${px} ${py - 5} L ${px + 1} ${py + 5} M ${px - 4} ${py} L ${px + 4} ${py}`} stroke={dark ? '#e8eef6' : '#ffffff'} strokeWidth={1.6} strokeLinecap="round" /> : null;
        })}
        {/* Tower */}
        <circle cx={cx + termW / 2 + 32} cy={cy + terminalY} r={5} fill={term} stroke={dark ? '#a9bbd0' : '#6d7682'} strokeWidth={1} />
      </g>
    </svg>
  );
}
