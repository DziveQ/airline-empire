/**
 * Local time at an airport, from its IANA time zone (daylight saving
 * included). Offsets are cached per zone and UTC day, so repeated lookups
 * during a simulation are cheap. The result depends only on the time zone
 * data of the runtime, never on the wall clock.
 */
import { AIRPORTS } from '../data/airports';
import { airportTimeZone } from '../data/timezones';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** Marks a UTC day with a daylight-saving change. */
const MIXED = -100_000;
const dayCache = new Map<string, Map<number, number>>();
const zoneOf = new Map<string, string>();
const offsetCache = new Map<string, number>();
const formatters = new Map<string, Intl.DateTimeFormat>();

function zone(code: string): string {
  let z = zoneOf.get(code);
  if (!z) {
    z = airportTimeZone(code, AIRPORTS[code]?.country ?? '');
    zoneOf.set(code, z);
  }
  return z;
}

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
    formatters.set(tz, f);
  }
  return f;
}

function rawOffsetMin(tz: string, at: number): number {
  const parts = Object.fromEntries(formatter(tz).formatToParts(at).map((p) => [p.type, p.value]));
  const local = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute));
  return Math.round((local - at) / 60_000);
}

/**
 * Minutes to add to UTC to get local time at a time zone. Cached per UTC
 * day when the offset is the same at both ends of the day, else per hour
 * (the days with a daylight-saving change).
 */
function zoneOffsetMin(tz: string, ms: number): number {
  let days = dayCache.get(tz);
  if (!days) dayCache.set(tz, (days = new Map()));
  const day = Math.floor(ms / DAY_MS);
  let off = days.get(day);
  if (off === undefined) {
    const a = rawOffsetMin(tz, day * DAY_MS);
    const b = rawOffsetMin(tz, day * DAY_MS + DAY_MS - HOUR_MS);
    off = a === b ? a : MIXED;
    if (days.size > 4000) days.clear();
    days.set(day, off);
  }
  if (off !== MIXED) return off;
  const hourKey = Math.floor(ms / HOUR_MS);
  const key = `${tz}|${hourKey}`;
  let h = offsetCache.get(key);
  if (h === undefined) {
    h = rawOffsetMin(tz, hourKey * HOUR_MS);
    if (offsetCache.size > 20_000) offsetCache.clear();
    offsetCache.set(key, h);
  }
  return h;
}

export function utcOffsetMin(code: string, ms: number): number {
  return zoneOffsetMin(zone(code), ms);
}

/** Local minute of the day (0-1439) at an airport. */
export function localMinuteOfDay(code: string, ms: number): number {
  const m = Math.floor((ms + utcOffsetMin(code, ms) * 60_000) / 60_000);
  return ((m % 1440) + 1440) % 1440;
}
