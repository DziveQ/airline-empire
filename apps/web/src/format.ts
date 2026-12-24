/** Money values from the server are integer cents. */
export function money(cents: number | null | undefined, opts: { compact?: boolean; sign?: boolean } = {}): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '-';
  const v = cents / 100;
  const sign = v < 0 ? '-' : opts.sign && v > 0 ? '+' : '';
  const a = Math.abs(v);
  const compact = opts.compact ?? true;
  if (compact) {
    if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
    if (a >= 1e4) return `${sign}$${(a / 1e3).toFixed(1)}K`;
  }
  return `${sign}$${a.toLocaleString('en-US', { maximumFractionDigits: a < 100 ? 2 : 0 })}`;
}

export function num(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  return v.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

export function compactNum(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}K`;
  return num(v);
}

export function pct(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  return `${(v * 100).toFixed(digits)}%`;
}

export function minutesToClock(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Minute-of-week to "Mon 07:30". */
export function weekTime(min: number): string {
  const m = ((Math.round(min) % 10080) + 10080) % 10080;
  return `${WEEKDAYS[Math.floor(m / 1440)]} ${minutesToClock(m % 1440)}`;
}

export function tone(v: number): string {
  return v > 0 ? 'text-good' : v < 0 ? 'text-bad' : 'text-slate-300';
}

export const CATEGORY_LABEL: Record<string, string> = {
  ticketRevenue: 'Ticket revenue',
  cargoRevenue: 'Cargo revenue',
  ancillaryRevenue: 'Ancillary revenue',
  otherIncome: 'Other income',
  fuel: 'Fuel',
  airportFees: 'Airport fees',
  navigation: 'Navigation',
  handling: 'Ground handling',
  catering: 'Catering',
  maintenance: 'Maintenance',
  distribution: 'Distribution',
  salaries: 'Salaries',
  training: 'Training',
  leases: 'Aircraft leases',
  insurance: 'Insurance',
  marketing: 'Marketing',
  research: 'Research',
  infrastructure: 'Infrastructure',
  administration: 'Administration',
  carbon: 'Carbon',
  compensation: 'Passenger compensation',
  interest: 'Interest',
  depreciation: 'Depreciation',
  tax: 'Tax',
  assetSales: 'Asset sales',
  otherExpense: 'Other expenses',
};
