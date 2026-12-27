/**
 * Game time runs in real time: 1 game second = 1 real second, all in UTC.
 *
 * Internally a tick is one UTC hour counted from the world epoch. The epoch
 * (`epochDay`, days since 1970-01-01) is always a Monday at 00:00 UTC, so
 * `dayOf(tick) % 7` is the weekday (0 = Monday) and `hourOf(tick)` is the UTC
 * hour. Calendar dates (months, leap years) come from the real UTC calendar.
 */
export const HOURS_PER_DAY = 24;
/** Average year length; used for ages and depreciation only. */
export const DAYS_PER_YEAR = 365;
export const MINUTES_PER_WEEK = 7 * 24 * 60;
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const WEEKDAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export interface GameDate {
  year: number;
  month: number; // 0-11
  day: number; // 1-31
  hour: number;
  weekday: number; // 0 = Monday
  dayOfYear: number;
  absDay: number;
}

export function dayOf(tick: number): number {
  return Math.floor(tick / HOURS_PER_DAY);
}

export function hourOf(tick: number): number {
  return ((tick % HOURS_PER_DAY) + HOURS_PER_DAY) % HOURS_PER_DAY;
}

/** The Monday on or before a UTC timestamp, as days since 1970-01-01. */
export function mondayEpochDay(ms: number): number {
  const day = Math.floor(ms / DAY_MS);
  // 1970-01-01 was a Thursday (index 3 with Monday = 0).
  return day - ((day + 3) % 7);
}

/** UTC timestamp of the start of a tick. */
export function tickToMs(tick: number, epochDay: number): number {
  return epochDay * DAY_MS + tick * HOUR_MS;
}

/** The tick that contains a UTC timestamp. */
export function msToTick(ms: number, epochDay: number): number {
  return Math.floor((ms - epochDay * DAY_MS) / HOUR_MS);
}

/** Calendar parts of one UTC day; cached because demand asks for them per city pair. */
const dayCache = new Map<number, { year: number; month: number; day: number; dayOfYear: number }>();
function calendarDay(unixDay: number) {
  let hit = dayCache.get(unixDay);
  if (!hit) {
    const d = new Date(unixDay * DAY_MS);
    const year = d.getUTCFullYear();
    hit = { year, month: d.getUTCMonth(), day: d.getUTCDate(), dayOfYear: Math.round((unixDay * DAY_MS - Date.UTC(year, 0, 1)) / DAY_MS) };
    if (dayCache.size > 5000) dayCache.clear();
    dayCache.set(unixDay, hit);
  }
  return hit;
}

export function toDate(tick: number, epochDay: number): GameDate {
  const absDay = dayOf(tick);
  const c = calendarDay(epochDay + absDay);
  return { year: c.year, month: c.month, day: c.day, hour: hourOf(tick), weekday: ((absDay % 7) + 7) % 7, dayOfYear: c.dayOfYear, absDay };
}

export function formatDate(tick: number, epochDay: number, withHour = true): string {
  const d = toDate(tick, epochDay);
  const base = `${d.day} ${MONTH_NAMES[d.month]} ${d.year}`;
  return withHour ? `${base} ${String(d.hour).padStart(2, '0')}:00` : base;
}

export function formatDay(absDay: number, epochDay: number): string {
  return formatDate(absDay * HOURS_PER_DAY, epochDay, false);
}

/** Minute of the week (0 = Monday 00:00 UTC) at the start of a tick. */
export function minuteOfWeek(tick: number): number {
  return ((((dayOf(tick) % 7) + 7) % 7) * 24 + hourOf(tick)) * 60;
}

/** True when the given world day is the first day of a calendar month. */
export function isMonthStartDay(absDay: number, epochDay: number): boolean {
  return calendarDay(epochDay + absDay).day === 1;
}

/** Absolute month index (year * 12 + month) of a world day. */
export function monthIndexOfDay(absDay: number, epochDay: number): number {
  const c = calendarDay(epochDay + absDay);
  return c.year * 12 + c.month;
}

export function monthLabel(monthIndex: number): string {
  return `${MONTH_NAMES[monthIndex % 12]} ${Math.floor(monthIndex / 12)}`;
}
