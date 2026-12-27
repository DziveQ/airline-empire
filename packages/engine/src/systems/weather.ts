/**
 * Deterministic weather and upper winds.
 *
 * This is a simplified climate model, not a real forecast: conditions come
 * from a hash of (world seed, airport, time block), shaped by latitude,
 * season and each airport's weather-risk index. Because it is a pure
 * function of time, dispatch can "forecast" a destination's weather and the
 * same value applies when the flight arrives. It never draws from the world
 * RNG, so asking for weather does not change the simulation.
 */
import { hashString } from '../core/rng';
import { AIRPORTS } from '../data/airports';
import { toDate } from '../core/time';
import type { WorldState } from '../types';

export type WeatherPhenomenon = 'none' | 'rain' | 'thunderstorm' | 'snow' | 'fog' | 'mist';
/** Flight categories as used in aviation weather: VMC, marginal, IMC, low IMC. */
export type WeatherCategory = 'VMC' | 'MVMC' | 'IMC' | 'LIMC';

export interface Weather {
  category: WeatherCategory;
  phenomenon: WeatherPhenomenon;
  windDir: number;
  windKt: number;
  visM: number;
  /** Cloud ceiling in feet, null when there is no ceiling. */
  ceilingFt: number | null;
  tempC: number;
  /** A METAR-style summary, for display only. */
  summary: string;
}

const HOUR_MS = 3_600_000;

/** Uniform [0, 1) from a world seed and keys. */
function noise(seed: number, ...keys: (string | number)[]): number {
  return hashString(`${seed}|${keys.join('|')}`) / 4294967296;
}

function monthOf(state: WorldState, ms: number): number {
  return toDate(Math.floor(ms / HOUR_MS) - state.epochDay * 24, state.epochDay).month;
}

// Pure-function caches (keyed by seed, so worlds never share entries).
const wxCache = new Map<string, Weather>();
const windCache = new Map<string, number>();

/** Surface weather at an airport at a UTC time. Conditions change in 3-hour blocks. */
export function weatherAt(state: WorldState, code: string, ms: number): Weather {
  const key = `${state.seed}|${state.epochDay}|${code}|${Math.floor(ms / HOUR_MS)}`;
  let w = wxCache.get(key);
  if (!w) {
    if (wxCache.size > 50_000) wxCache.clear();
    w = computeWeather(state, code, Math.floor(ms / HOUR_MS) * HOUR_MS);
    wxCache.set(key, w);
  }
  return w;
}

function computeWeather(state: WorldState, code: string, ms: number): Weather {
  const ap = AIRPORTS[code];
  const block = Math.floor(ms / (3 * HOUR_MS));
  const month = monthOf(state, ms);
  const absLat = Math.abs(ap.lat);
  // Seasonal phase: 0 at the warmest month (July north, January south).
  const warmMonth = ap.lat >= 0 ? 6 : 0;
  const season = Math.cos(((month - warmMonth) / 12) * 2 * Math.PI); // 1 summer, -1 winter
  const localHour = (((ms / HOUR_MS + ap.lon / 15) % 24) + 24) % 24;
  const diurnal = -Math.cos(((localHour - 3) / 24) * 2 * Math.PI); // coldest ~03:00, warmest ~15:00
  const tempC = Math.round(28 - 0.45 * absLat + season * 0.25 * absLat + diurnal * 5 + (noise(state.seed, 't', code, block) - 0.5) * 6);
  const winter = season < -0.3;
  const risk = ap.weatherRisk;
  const r = noise(state.seed, 'w', code, block);
  const pTs = tempC > 20 ? 0.02 + 0.1 * risk : 0;
  const pFog = (localHour < 9 || localHour > 21 ? 0.03 : 0.005) + 0.04 * risk;
  const pPrecip = 0.1 + 0.25 * risk + (winter ? 0.1 : 0);
  let phenomenon: WeatherPhenomenon = 'none';
  if (r < pTs) phenomenon = 'thunderstorm';
  else if (r < pTs + pFog) phenomenon = 'fog';
  else if (r < pTs + pFog + pPrecip) phenomenon = tempC <= 1 ? 'snow' : 'rain';
  else if (r < pTs + pFog + pPrecip + 0.05) phenomenon = 'mist';
  const r2 = noise(state.seed, 'v', code, block);
  let visM = 9999;
  let ceilingFt: number | null = r2 < 0.5 ? null : 1500 + Math.round(r2 * 30) * 100;
  if (phenomenon === 'fog') {
    visM = 150 + Math.round(r2 * 6) * 50;
    ceilingFt = 100 + Math.round(r2 * 2) * 100;
  } else if (phenomenon === 'snow') {
    visM = 800 + Math.round(r2 * 24) * 100;
    ceilingFt = 400 + Math.round(r2 * 10) * 100;
  } else if (phenomenon === 'thunderstorm') {
    visM = 2000 + Math.round(r2 * 40) * 100;
    ceilingFt = 1500 + Math.round(r2 * 20) * 100;
  } else if (phenomenon === 'rain') {
    visM = 4000 + Math.round(r2 * 50) * 100;
    ceilingFt = 800 + Math.round(r2 * 25) * 100;
  } else if (phenomenon === 'mist') {
    visM = 2000 + Math.round(r2 * 30) * 100;
  }
  const windKt = Math.round(3 + noise(state.seed, 's', code, block) * (12 + 18 * risk) + (phenomenon === 'thunderstorm' ? 12 : 0));
  const windDir = Math.round((noise(state.seed, 'd', code, block) * 36)) * 10 || 360;
  const ceil = ceilingFt ?? 99999;
  const category: WeatherCategory = visM < 1600 || ceil < 500 ? 'LIMC' : visM < 5000 || ceil < 1000 ? 'IMC' : visM < 8000 || ceil < 3000 ? 'MVMC' : 'VMC';
  const code3: Record<WeatherPhenomenon, string> = { none: '', rain: 'RA', thunderstorm: 'TSRA', snow: 'SN', fog: 'FG', mist: 'BR' };
  const vis = visM >= 9999 ? '9999' : String(visM).padStart(4, '0');
  const cloud = ceilingFt === null ? 'FEW040' : `BKN${String(Math.round(ceilingFt / 100)).padStart(3, '0')}`;
  const t = (v: number) => (v < 0 ? `M${String(-v).padStart(2, '0')}` : String(v).padStart(2, '0'));
  const summary = `${String(windDir).padStart(3, '0')}${String(windKt).padStart(2, '0')}KT ${vis}${code3[phenomenon] ? ' ' + code3[phenomenon] : ''} ${cloud} ${t(tempC)}`;
  return { category, phenomenon, windDir, windKt, visM, ceilingFt, tempC, summary };
}

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Points along the great circle from a to b (inclusive), with the track bearing at each. */
export function greatCirclePoints(a: { lat: number; lon: number }, b: { lat: number; lon: number }, n: number): { lat: number; lon: number; track: number }[] {
  const φ1 = rad(a.lat);
  const λ1 = rad(a.lon);
  const φ2 = rad(b.lat);
  const λ2 = rad(b.lon);
  const d = 2 * Math.asin(Math.sqrt(Math.sin((φ2 - φ1) / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin((λ2 - λ1) / 2) ** 2));
  const out: { lat: number; lon: number; track: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const f = n === 0 ? 0 : i / n;
    let φ = φ1;
    let λ = λ1;
    if (d > 1e-9) {
      const A = Math.sin((1 - f) * d) / Math.sin(d);
      const B = Math.sin(f * d) / Math.sin(d);
      const x = A * Math.cos(φ1) * Math.cos(λ1) + B * Math.cos(φ2) * Math.cos(λ2);
      const y = A * Math.cos(φ1) * Math.sin(λ1) + B * Math.cos(φ2) * Math.sin(λ2);
      const z = A * Math.sin(φ1) + B * Math.sin(φ2);
      φ = Math.atan2(z, Math.sqrt(x * x + y * y));
      λ = Math.atan2(y, x);
    }
    // Initial bearing from this point towards the destination.
    const yb = Math.sin(λ2 - λ) * Math.cos(φ2);
    const xb = Math.cos(φ) * Math.sin(φ2) - Math.sin(φ) * Math.cos(φ2) * Math.cos(λ2 - λ);
    const track = i === n && n > 0 ? out[i - 1].track : (deg(Math.atan2(yb, xb)) + 360) % 360;
    out.push({ lat: deg(φ), lon: deg(λ), track });
  }
  return out;
}

/**
 * Average wind component along the route at cruise level, in knots
 * (positive = tailwind). Simplified jet-stream model: westerlies peak near
 * 35 degrees latitude, stronger in winter, with day-to-day variation.
 */
export function routeWindKt(state: WorldState, from: string, to: string, ms: number, flightLevel: number): number {
  const key = `${state.seed}|${state.epochDay}|${from}|${to}|${Math.floor(ms / (24 * HOUR_MS))}|${flightLevel}`;
  let v = windCache.get(key);
  if (v === undefined) {
    if (windCache.size > 50_000) windCache.clear();
    v = computeWind(state, from, to, ms, flightLevel);
    windCache.set(key, v);
  }
  return v;
}

function computeWind(state: WorldState, from: string, to: string, ms: number, flightLevel: number): number {
  const a = AIRPORTS[from];
  const b = AIRPORTS[to];
  const pts = greatCirclePoints(a, b, 8);
  const day = Math.floor(ms / (24 * HOUR_MS));
  const month = monthOf(state, ms);
  const levelFactor = Math.min(1, Math.max(0.3, flightLevel / 350));
  let sum = 0;
  for (const p of pts) {
    const absLat = Math.abs(p.lat);
    const winterHemisphere = p.lat >= 0 ? month <= 2 || month >= 10 : month >= 4 && month <= 8;
    const seasonF = winterHemisphere ? 1.3 : 0.75;
    const westerly = (15 + 75 * Math.exp(-(((absLat - 35) / 11) ** 2))) * seasonF;
    const variation = (noise(state.seed, 'jet', day, Math.round(p.lon / 30), Math.round(p.lat / 15)) - 0.5) * 40;
    const u = (westerly + variation) * levelFactor; // eastward component
    sum += u * Math.sin(rad(p.track));
  }
  return Math.round(sum / pts.length);
}

const trackCache = new Map<string, number>();

/** Initial great-circle track in degrees. */
export function initialTrack(from: string, to: string): number {
  const key = `${from}|${to}`;
  let t = trackCache.get(key);
  if (t === undefined) {
    t = greatCirclePoints(AIRPORTS[from], AIRPORTS[to], 1)[0].track;
    trackCache.set(key, t);
  }
  return t;
}
