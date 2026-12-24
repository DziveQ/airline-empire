import type { Company, LedgerCategory, WorldState, NewsItem } from '../types';
import { cents, type Cents } from '../core/money';

/** Book a P&L item that also moves cash. Revenue positive, expenses negative. */
export function book(c: Company, cat: LedgerCategory, amount: Cents): void {
  const a = cents(amount);
  if (a === 0) return;
  c.cash += a;
  c.ledger[cat] = (c.ledger[cat] ?? 0) + a;
}

/** P&L only (depreciation, gains/losses on disposal). */
export function bookNonCash(c: Company, cat: LedgerCategory, amount: Cents): void {
  const a = cents(amount);
  if (a === 0) return;
  c.ledger[cat] = (c.ledger[cat] ?? 0) + a;
}

/** Cash only (capex, loan principal, deposits, sale proceeds). */
export function moveCash(c: Company, amount: Cents): void {
  c.cash += cents(amount);
}

export function newId(state: WorldState, prefix: string): string {
  state.nextId += 1;
  return `${prefix}${state.nextId.toString(36)}`;
}

export function pushNews(state: WorldState, item: Omit<NewsItem, 'id' | 'tick'>): void {
  state.news.push({ id: newId(state, 'n'), tick: state.tick, ...item });
  if (state.news.length > 600) state.news.splice(0, state.news.length - 600);
}
