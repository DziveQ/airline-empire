/**
 * Game time. 1 tick = 1 game hour. Calendar uses 365-day years (no leap
 * days) so monthly and annual cycles are exact and deterministic.
 * The world always starts on Monday 1 January of `startYear`.
 */
export const HOURS_PER_DAY = 24;
export const DAYS_PER_YEAR = 365;
export const MINUTES_PER_WEEK = 7 * 24 * 60;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MONTH_START: number[] = [];
{
  let acc = 0;
  for (const d of MONTH_DAYS) {
    MONTH_START.push(acc);
    acc += d;
  }
}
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
  return tick % HOURS_PER_DAY;
}

export function toDate(tick: number, startYear: number): GameDate {
  const absDay = dayOf(tick);
  const year = startYear + Math.floor(absDay / DAYS_PER_YEAR);
  const dayOfYear = absDay % DAYS_PER_YEAR;
  let month = 11;
  for (let m = 0; m < 12; m++) {
    if (dayOfYear < MONTH_START[m] + MONTH_DAYS[m]) {
      month = m;
      break;
    }
  }
  return {
    year,
    month,
    day: dayOfYear - MONTH_START[month] + 1,
    hour: hourOf(tick),
    weekday: absDay % 7,
    dayOfYear,
    absDay,
  };
}

export function formatDate(tick: number, startYear: number, withHour = true): string {
  const d = toDate(tick, startYear);
  const base = `${d.day} ${MONTH_NAMES[d.month]} ${d.year}`;
  return withHour ? `${base} ${String(d.hour).padStart(2, '0')}:00` : base;
}

export function formatDay(absDay: number, startYear: number): string {
  return formatDate(absDay * HOURS_PER_DAY, startYear, false);
}

/** Minute of the week (0 = Monday 00:00) at the start of a tick. */
export function minuteOfWeek(tick: number): number {
  return ((dayOf(tick) % 7) * 24 + hourOf(tick)) * 60;
}

/** True when the given absolute day is the first day of a month. */
export function isMonthStartDay(absDay: number): boolean {
  return MONTH_START.includes(absDay % DAYS_PER_YEAR);
}

/** Months elapsed since world start for an absolute day. */
export function monthIndexOfDay(absDay: number): number {
  const d = toDate(absDay * HOURS_PER_DAY, 0);
  return d.year * 12 + d.month;
}

export function monthLabel(monthIndex: number, startYear: number): string {
  return `${MONTH_NAMES[monthIndex % 12]} ${startYear + Math.floor(monthIndex / 12)}`;
}
