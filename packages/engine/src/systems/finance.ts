/**
 * LoanManager, LeaseManager (payments) and company financial statements.
 */
import type { Company, DayFinance, LedgerCategory, Loan, MonthFinance, WorldState } from '../types';
import { REVENUE_CATEGORIES } from '../types';
import { annuityPayment, cents, type Cents } from '../core/money';
import { dayOf, monthIndexOfDay } from '../core/time';
import { GameError } from '../core/util';
import { book, bookNonCash, moveCash, newId, pushNews } from './ledger';
import { getModifiers } from './modifiers';
import { marketValue, ratingSpread, monthlyDepreciation, aircraftAge } from './fleet';
import { MODELS } from '../data/aircraft';
import { facilityCost, type FacilityId } from '../data/progression';
import { AIRPORTS } from '../data/airports';

export const TAX_RATE = 0.21;
export const OVERDRAFT_SPREAD = 0.12;
export const BANKRUPTCY_DAYS = 60;
export const BANKRUPTCY_DAYS_INSOLVENT = 30;

const NON_OPERATING: LedgerCategory[] = ['interest', 'tax', 'assetSales'];

export function sumLedger(l: Partial<Record<LedgerCategory, Cents>>, filter?: (k: LedgerCategory) => boolean): Cents {
  let s = 0;
  for (const k in l) if (!filter || filter(k as LedgerCategory)) s += l[k as LedgerCategory] ?? 0;
  return s;
}

export function revenueOf(l: Partial<Record<LedgerCategory, Cents>>): Cents {
  return sumLedger(l, (k) => REVENUE_CATEGORIES.includes(k));
}

/** Expenses as a positive number. */
export function expensesOf(l: Partial<Record<LedgerCategory, Cents>>): Cents {
  return -sumLedger(l, (k) => !REVENUE_CATEGORIES.includes(k));
}

export function operatingProfitOf(l: Partial<Record<LedgerCategory, Cents>>): Cents {
  return sumLedger(l, (k) => !NON_OPERATING.includes(k));
}

// ------------------------------------------------------------------ Balance sheet

export interface BalanceSheet {
  cash: Cents;
  aircraftBook: Cents;
  aircraftMarket: Cents;
  infrastructure: Cents;
  deposits: Cents;
  totalAssets: Cents;
  loans: Cents;
  financeLeases: Cents;
  overdraft: Cents;
  totalLiabilities: Cents;
  equity: Cents;
}

export function infrastructureValue(state: WorldState, c: Company): Cents {
  let v = 0;
  for (const b of Object.values(c.bases)) {
    const size = AIRPORTS[b.airport].size;
    for (const [f, lvl] of Object.entries(b.facilities)) {
      for (let l = 1; l <= lvl; l++) v += facilityCost(f as FacilityId, l, size).cost * 0.6;
    }
  }
  return cents(v);
}

export function balanceSheet(state: WorldState, c: Company): BalanceSheet {
  let aircraftBook = 0;
  let aircraftMarket = 0;
  let deposits = 0;
  let financeLeases = 0;
  for (const ac of Object.values(state.aircraft)) {
    if (ac.companyId !== c.id) continue;
    if (ac.ownership === 'owned' || ac.lease?.type === 'finance') {
      aircraftBook += ac.bookValue;
      aircraftMarket += marketValue(state, ac);
    }
    if (ac.lease) {
      deposits += ac.lease.deposit;
      if (ac.lease.type === 'finance') {
        const monthsLeft = Math.max(0, Math.ceil((ac.lease.endDay - dayOf(state.tick)) / 30.4));
        financeLeases += ac.lease.monthlyPayment * monthsLeft * 0.85;
      }
    }
  }
  const loans = Object.values(state.loans).filter((l) => l.companyId === c.id).reduce((s, l) => s + l.outstanding, 0);
  const infrastructure = infrastructureValue(state, c);
  const cash = Math.max(0, c.cash);
  const overdraft = Math.max(0, -c.cash);
  const totalAssets = cash + aircraftBook + infrastructure + deposits;
  const totalLiabilities = loans + cents(financeLeases) + overdraft;
  return {
    cash,
    aircraftBook,
    aircraftMarket,
    infrastructure,
    deposits,
    totalAssets,
    loans,
    financeLeases: cents(financeLeases),
    overdraft,
    totalLiabilities,
    equity: totalAssets - totalLiabilities,
  };
}

export function trailing(c: Company, days: number) {
  const h = c.history.slice(-days);
  let revenue = 0;
  let expenses = 0;
  let operating = 0;
  let depreciation = 0;
  let interest = 0;
  for (const d of h) {
    revenue += d.revenue;
    expenses += d.expenses;
    operating += operatingProfitOf(d.byCategory);
    depreciation += -(d.byCategory.depreciation ?? 0);
    interest += -(d.byCategory.interest ?? 0);
  }
  return { revenue, expenses, operating, ebitda: operating + depreciation, interest, days: h.length };
}

/** Company valuation = book equity + 3x trailing annualized operating profit (floored at book). */
export function valuation(state: WorldState, c: Company): Cents {
  const bs = balanceSheet(state, c);
  const t = trailing(c, 365);
  const annualOp = t.days > 0 ? (t.operating * 365) / Math.max(30, t.days) : 0;
  return Math.max(0, bs.equity + Math.max(0, cents(annualOp * 3)));
}

// ------------------------------------------------------------------ Credit

export function computeCreditRating(state: WorldState, c: Company): string {
  const bs = balanceSheet(state, c);
  const t = trailing(c, 180);
  const ebitdaAnnual = t.days > 0 ? (t.ebitda * 365) / Math.max(30, t.days) : 0;
  const debt = bs.loans + bs.financeLeases + bs.overdraft;
  const leverage = ebitdaAnnual > 0 ? debt / ebitdaAnnual : debt > 0 ? 99 : 0;
  const equityRatio = bs.totalAssets > 0 ? bs.equity / bs.totalAssets : 0;
  let score = 50;
  score += leverage < 1 ? 25 : leverage < 2.5 ? 15 : leverage < 4 ? 5 : leverage < 6 ? -5 : -20;
  score += equityRatio > 0.6 ? 15 : equityRatio > 0.35 ? 8 : equityRatio > 0.15 ? 0 : equityRatio > 0 ? -10 : -30;
  score += c.cash > 0 ? Math.min(10, (c.cash / Math.max(1, t.expenses / Math.max(1, t.days))) / 9) : -25;
  score += t.operating > 0 ? 8 : t.days > 30 ? -8 : 0;
  if (c.negativeCashDays > 0) score -= 15;
  if (score >= 95) return 'AAA';
  if (score >= 85) return 'AA';
  if (score >= 75) return 'A';
  if (score >= 62) return 'BBB';
  if (score >= 50) return 'BB';
  if (score >= 38) return 'B';
  if (score >= 20) return 'CCC';
  return 'D';
}

export interface LoanOffer {
  maxAmount: Cents;
  rates: { termMonths: number; annualRate: number }[];
  rating: string;
}

/** Credit limit: share of tangible assets plus EBITDA capacity minus existing debt. */
export function loanOffer(state: WorldState, c: Company): LoanOffer {
  const bs = balanceSheet(state, c);
  const t = trailing(c, 180);
  const ebitdaAnnual = t.days > 0 ? (t.ebitda * 365) / Math.max(30, t.days) : 0;
  const rating = c.creditRating;
  const ratingF: Record<string, number> = { AAA: 1.2, AA: 1.1, A: 1.0, BBB: 0.85, BB: 0.7, B: 0.5, CCC: 0.25, D: 0 };
  const capacity = (bs.aircraftMarket * 0.55 + bs.infrastructure * 0.3 + Math.max(0, ebitdaAnnual) * 2.5 + cents(20e6 * 100 * state.economy.inflationIndex)) * (ratingF[rating] ?? 0.5);
  const maxAmount = Math.max(0, cents(capacity - bs.loans - bs.financeLeases));
  const mods = getModifiers(state, c);
  const base = state.economy.baseRate + ratingSpread(rating) - mods.loanRate;
  const rates = [12, 36, 60, 120].map((termMonths) => ({ termMonths, annualRate: Math.max(0.005, base + (termMonths > 60 ? 0.012 : termMonths > 36 ? 0.007 : termMonths > 12 ? 0.003 : 0)) }));
  return { maxAmount, rates, rating };
}

/** Throws if banks would refuse this loan. Aircraft loans are secured, so half the amount is covered by collateral. */
export function assertLoanPossible(state: WorldState, c: Company, amount: Cents, termMonths: number, kind: Loan['kind']): void {
  const offer = loanOffer(state, c);
  if (!offer.rates.some((r) => r.termMonths === termMonths)) throw new GameError('Unsupported loan term.');
  if (amount <= 0) throw new GameError('Loan amount must be positive.');
  if (kind === 'emergency') return;
  if (offer.rating === 'D') throw new GameError('Your credit rating is D. No bank will lend to you.');
  const limit = kind === 'aircraft' ? offer.maxAmount + amount * 0.5 : offer.maxAmount;
  if (amount > limit) throw new GameError(`Credit limit exceeded. Banks will lend at most ${Math.floor(Math.max(0, limit) / 100).toLocaleString()} USD (rating ${offer.rating}).`);
}

export function takeLoan(state: WorldState, c: Company, amount: Cents, termMonths: number, kind: Loan['kind'] = 'term', aircraftId?: string): Loan {
  assertLoanPossible(state, c, amount, termMonths, kind);
  const offer = loanOffer(state, c);
  const rate = offer.rates.find((r) => r.termMonths === termMonths)!;
  const annual = rate.annualRate + (kind === 'emergency' ? 0.06 : kind === 'aircraft' ? -0.005 : 0);
  const fee = cents(amount * 0.01 * (1 - getModifiers(state, c).financingFees));
  const loan: Loan = {
    id: newId(state, 'ln'),
    companyId: c.id,
    kind,
    principal: amount,
    outstanding: amount,
    annualRate: annual,
    termMonths,
    monthsPaid: 0,
    monthlyPayment: annuityPayment(amount, annual / 12, termMonths),
    startDay: dayOf(state.tick),
    aircraftId,
  };
  state.loans[loan.id] = loan;
  moveCash(c, amount);
  book(c, 'interest', -fee);
  return loan;
}

/** Repay principal early (2% prepayment fee). */
export function repayLoan(state: WorldState, c: Company, loanId: string, amount?: Cents): Cents {
  const loan = state.loans[loanId];
  if (!loan || loan.companyId !== c.id) throw new GameError('Loan not found.');
  const pay = Math.min(loan.outstanding, amount ?? loan.outstanding);
  if (pay <= 0) throw new GameError('Nothing to repay.');
  const fee = cents(pay * 0.02);
  if (c.cash < pay + fee) throw new GameError('Not enough cash to repay this amount (including 2% prepayment fee).');
  moveCash(c, -pay);
  book(c, 'interest', -fee);
  loan.outstanding -= pay;
  if (loan.outstanding <= 0) {
    delete state.loans[loanId];
    for (const ac of Object.values(state.aircraft)) if (ac.loanId === loanId) delete ac.loanId;
  } else {
    const remaining = loan.termMonths - loan.monthsPaid;
    loan.monthlyPayment = annuityPayment(loan.outstanding, loan.annualRate / 12, Math.max(1, remaining));
  }
  return pay;
}

// ------------------------------------------------------------------ Periodic processing

/** Daily fixed costs: insurance, administration, base upkeep, marketing, R&D, overdraft interest. */
export function dailyFixedCosts(state: WorldState, c: Company): void {
  const mods = getModifiers(state, c);
  const infl = state.economy.inflationIndex;
  let hull = 0;
  let aircraftCount = 0;
  for (const ac of Object.values(state.aircraft)) {
    if (ac.companyId !== c.id) continue;
    aircraftCount++;
    hull += marketValue(state, ac);
  }
  const safetyF = 1 + Math.max(0, 70 - c.reputation.safety) / 100;
  book(c, 'insurance', -cents(((hull * 0.004) / 365) * safetyF));
  const bases = Object.keys(c.bases).length;
  book(c, 'administration', -cents((2000 + 900 * aircraftCount + 1500 * bases) * (1 - mods.adminCost) * c.ops.adminFactor * infl * 100));
  let upkeep = 0;
  for (const b of Object.values(c.bases)) {
    const size = AIRPORTS[b.airport].size;
    upkeep += (b.isHub ? 2500 : 800) * (0.5 + size * 0.25);
    for (const [f, lvl] of Object.entries(b.facilities)) if (lvl > 0) upkeep += (facilityCost(f as FacilityId, lvl, size).upkeepK * 1000) / 30;
  }
  for (const [, u] of Object.entries(c.upgrades)) void u;
  book(c, 'infrastructure', -cents(upkeep * infl * 100));
  if (c.marketingPerDay > 0) book(c, 'marketing', -c.marketingPerDay);
  if (c.research.budgetPerDay > 0) book(c, 'research', -c.research.budgetPerDay);
  if (c.cash < 0) {
    const rate = state.economy.baseRate + OVERDRAFT_SPREAD;
    book(c, 'interest', -cents((-c.cash * rate) / 365));
  }
}

/** Monthly: loan and lease payments, depreciation, tax, statements. */
export function monthlyFinance(state: WorldState, c: Company): void {
  const day = dayOf(state.tick);
  // Loans
  for (const loan of Object.values(state.loans)) {
    if (loan.companyId !== c.id) continue;
    const interest = cents((loan.outstanding * loan.annualRate) / 12);
    const principal = Math.min(loan.outstanding, loan.monthlyPayment - interest);
    book(c, 'interest', -interest);
    moveCash(c, -Math.max(0, principal));
    loan.outstanding -= Math.max(0, principal);
    loan.monthsPaid += 1;
    if (loan.outstanding <= 0 || loan.monthsPaid >= loan.termMonths) {
      if (loan.outstanding > 0) moveCash(c, -loan.outstanding);
      delete state.loans[loan.id];
      for (const ac of Object.values(state.aircraft)) if (ac.loanId === loan.id) delete ac.loanId;
      pushNews(state, { category: 'company', headline: `${c.name} repaid a loan in full`, body: `Loan of ${(loan.principal / 100).toLocaleString()} USD fully repaid.`, companyId: c.id, private: true });
    }
  }
  // Leases and depreciation
  for (const ac of Object.values(state.aircraft)) {
    if (ac.companyId !== c.id) continue;
    if (ac.lease && ac.status !== 'delivering') {
      if (ac.lease.type === 'operating') book(c, 'leases', -ac.lease.monthlyPayment);
      else {
        // Finance lease: interest part expensed, principal part reduces liability.
        book(c, 'leases', -cents(ac.lease.monthlyPayment * 0.25));
        moveCash(c, -cents(ac.lease.monthlyPayment * 0.75));
      }
    }
    if (ac.ownership === 'owned' || ac.lease?.type === 'finance') {
      const ageAtAcq = Math.max(0, (ac.acquiredDay - ac.builtDay) / 365);
      const dep = Math.min(ac.bookValue - ac.purchasePrice * 0.15, monthlyDepreciation(ac, ageAtAcq));
      if (dep > 0) {
        ac.bookValue -= dep;
        bookNonCash(c, 'depreciation', -dep);
      }
    }
  }
  // Upgrade upkeep
  // (handled in progression.monthlyUpgrades)
  void day;
}

/** Close the day: move ledger into history, update month accumulators. */
export function closeDay(state: WorldState, c: Company, day: number): DayFinance {
  const l = c.ledger;
  const revenue = revenueOf(l);
  const expenses = expensesOf(l);
  const fleet = Object.values(state.aircraft).filter((a) => a.companyId === c.id).length;
  const rec: DayFinance = {
    day,
    revenue,
    expenses,
    byCategory: { ...l },
    pax: c.todayStats.pax,
    cargoKg: c.todayStats.cargoKg,
    flights: c.todayStats.flights,
    seatsFlown: c.todayStats.seats,
    ask: c.todayStats.ask,
    rpk: c.todayStats.rpk,
    cash: c.cash,
    fleet,
    valuation: 0,
    sat: c.todayStats.pax > 0 ? +(c.todayStats.satisfactionSum / (c.todayStats.pax + (c.todayStats.cancelledPax ?? 0))).toFixed(2) : undefined,
    feedback: c.todayStats.feedback ? Object.fromEntries(Object.entries(c.todayStats.feedback).map(([k, v]) => [k, Math.round(v)])) : undefined,
  };
  c.history.push(rec);
  if (c.history.length > 730) c.history.splice(0, c.history.length - 730);
  rec.valuation = valuation(state, c);
  for (const k in l) c.monthAcc[k as LedgerCategory] = (c.monthAcc[k as LedgerCategory] ?? 0) + (l[k as LedgerCategory] ?? 0);
  c.monthStats.pax += c.todayStats.pax;
  c.monthStats.ask += c.todayStats.ask;
  c.monthStats.rpk += c.todayStats.rpk;
  c.stats.peakFleet = Math.max(c.stats.peakFleet, fleet);
  c.ledger = {};
  return rec;
}

/** Close the month: corporate tax with loss carry-forward and monthly statement. */
export function closeMonth(state: WorldState, c: Company, absDay: number): void {
  const preTax = sumLedger(c.monthAcc);
  let taxable = preTax + c.taxLossCarry;
  let tax = 0;
  if (taxable > 0) {
    tax = cents(taxable * TAX_RATE);
    c.taxLossCarry = 0;
  } else {
    c.taxLossCarry = taxable;
    taxable = 0;
  }
  if (tax > 0) {
    // Tax belongs to the month being closed, so it goes straight into that
    // month's statement (not into today's ledger).
    moveCash(c, -tax);
    c.monthAcc.tax = (c.monthAcc.tax ?? 0) - tax;
  }
  const acc = c.monthAcc;
  const debt = Object.values(state.loans).filter((l) => l.companyId === c.id).reduce((s, l) => s + l.outstanding, 0);
  const m: MonthFinance = {
    month: monthIndexOfDay(absDay - 1, state.epochDay),
    revenue: revenueOf(acc),
    expenses: expensesOf(acc),
    operatingProfit: operatingProfitOf(acc),
    netProfit: sumLedger(acc),
    byCategory: { ...acc },
    pax: c.monthStats.pax,
    ask: c.monthStats.ask,
    rpk: c.monthStats.rpk,
    cashEnd: c.cash,
    debtEnd: debt,
  };
  c.months.push(m);
  if (c.months.length > 240) c.months.shift();
  c.monthAcc = {};
  c.monthStats = { pax: 0, ask: 0, rpk: 0 };
}

/**
 * Bankruptcy rule: 60 consecutive days of negative cash, or 30 days of
 * negative cash while equity is negative. Returns true when the company fails.
 */
export function checkSolvency(state: WorldState, c: Company): boolean {
  if (c.status !== 'active') return false;
  if (c.cash < 0) c.negativeCashDays += 1;
  else c.negativeCashDays = 0;
  if (c.negativeCashDays === 0) return false;
  const equity = balanceSheet(state, c).equity;
  const limit = equity < 0 ? BANKRUPTCY_DAYS_INSOLVENT : BANKRUPTCY_DAYS;
  if ([1, 7, 15].includes(c.negativeCashDays) || c.negativeCashDays === limit - 7) {
    pushNews(state, {
      category: 'warning',
      headline: `Cash warning: ${c.name} is overdrawn`,
      body: `Overdraft for ${c.negativeCashDays} day(s). Bankruptcy after ${limit} consecutive days. Sell assets, cut routes, or raise financing.`,
      companyId: c.id,
      private: true,
    });
  }
  return c.negativeCashDays >= limit;
}

/** Liquidate a failed company: aircraft go to the used market, routes close. */
export function declareBankruptcy(state: WorldState, c: Company): void {
  c.status = 'bankrupt';
  for (const ac of Object.values(state.aircraft)) {
    if (ac.companyId !== c.id) continue;
    if (ac.ownership === 'owned') {
      state.usedMarket.push({
        id: newId(state, 'ul'),
        modelId: ac.modelId,
        ageYears: Math.round(aircraftAge(state, ac)),
        condition: Math.round(ac.condition),
        flightHours: Math.round(ac.flightHours),
        price: cents(marketValue(state, ac) * 0.8),
        seller: `${c.name} (liquidation)`,
        listedDay: dayOf(state.tick),
      });
    }
    delete state.aircraft[ac.id];
  }
  for (const r of Object.values(state.routes)) if (r.companyId === c.id) delete state.routes[r.id];
  for (const l of Object.values(state.loans)) if (l.companyId === c.id) delete state.loans[l.id];
  for (const ct of state.cargoContracts) if (ct.companyId === c.id) ct.companyId = undefined;
  state.cargoContracts = state.cargoContracts.filter((ct) => ct.companyId !== undefined || ct.startDay === undefined);
  pushNews(state, {
    category: 'competitor',
    headline: `${c.name} collapses into bankruptcy`,
    body: `${c.name} (${c.code}) has ceased operations after running out of cash. Its aircraft are being sold on the used market.`,
    companyId: c.id,
  });
}

export function aircraftModelName(id: string): string {
  return MODELS[id]?.name ?? id;
}
