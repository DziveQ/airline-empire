/**
 * Generated airline logo: a livery-colored mark with one of four glyphs,
 * picked from the airline code so each airline keeps the same logo.
 */
import { readableOn } from './AircraftArt';

function hash(s: string): number {
  let h = 0;
  for (const ch of s) h = (h * 33 + ch.charCodeAt(0)) >>> 0;
  return h;
}

const GLYPHS = [
  // Tail swoosh
  (c: string) => <path d="M11 30 L23 9 L31 9 L21 30 Z M9 33 C16 27 25 25 33 27" fill="none" stroke={c} strokeWidth={2.6} strokeLinejoin="round" strokeLinecap="round" />,
  // Globe
  (c: string) => (
    <g fill="none" stroke={c} strokeWidth={2.2}>
      <circle cx={20} cy={20} r={10.5} />
      <ellipse cx={20} cy={20} rx={4.5} ry={10.5} />
      <path d="M9.5 20 H30.5 M11.5 14 H28.5 M11.5 26 H28.5" strokeWidth={1.6} />
    </g>
  ),
  // Bird chevron
  (c: string) => <path d="M8 24 C14 20 18 14 20 9 C22 14 26 20 32 24 C26 22 22 23 20 29 C18 23 14 22 8 24 Z" fill={c} />,
  // Compass star
  (c: string) => <path d="M20 7 L23 17 L33 20 L23 23 L20 33 L17 23 L7 20 L17 17 Z" fill={c} />,
];

export function AirlineLogo({ code, color, size = 36, className = '' }: { code: string; color: string; size?: number; className?: string }) {
  const ink = readableOn(color);
  const glyph = GLYPHS[hash(code) % GLYPHS.length];
  return (
    <svg viewBox="0 0 40 40" width={size} height={size} className={`shrink-0 ${className}`} role="img" aria-label={`${code} logo`}>
      <rect width={40} height={40} rx={8} fill={color} />
      {glyph(ink)}
    </svg>
  );
}
