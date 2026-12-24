/**
 * Money arithmetic. Every balance, price and ledger amount in the game is an
 * integer number of cents. Floats are only allowed inside formulas; the
 * result must pass through `cents()` before it touches a balance.
 * JS integers are exact up to 2^53 (~9e15 cents = $90 trillion).
 */
export type Cents = number;

/** Round a (possibly fractional) cent amount to whole cents, half away from zero. */
export function cents(value: number): Cents {
  if (!Number.isFinite(value)) throw new Error(`Invalid money value: ${value}`);
  const r = Math.round(Math.abs(value));
  return value < 0 ? -r : r;
}

export function dollars(amount: number): Cents {
  return cents(amount * 100);
}

export function toDollars(c: Cents): number {
  return c / 100;
}

/** Multiply cents by a rate and round. */
export function mul(c: Cents, factor: number): Cents {
  return cents(c * factor);
}

/** Standard annuity payment per period. */
export function annuityPayment(principal: Cents, ratePerPeriod: number, periods: number): Cents {
  if (periods <= 0) return principal;
  if (ratePerPeriod === 0) return cents(principal / periods);
  const f = Math.pow(1 + ratePerPeriod, periods);
  return cents((principal * ratePerPeriod * f) / (f - 1));
}

export function formatMoney(c: Cents): string {
  const d = c / 100;
  const abs = Math.abs(d);
  const sign = d < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e4) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}
