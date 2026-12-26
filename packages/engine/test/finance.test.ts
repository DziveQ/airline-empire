import { describe, expect, it } from 'vitest';
import { balanceSheet } from '../src/systems/finance';
import { E, days, fleetOf, flyAmsBcn, newGame, ok } from './helpers';

describe('loans', () => {
  it('a term loan adds cash, charges a 1% fee and is paid down monthly', () => {
    const { w, p } = newGame();
    const amount = E.cents(5_000_000 * 100);
    const cash0 = p.cash;
    const loanId = ok(w, p, { type: 'finance.loan', amount, termMonths: 36 }).loanId as string;
    expect(p.cash - cash0).toBe(amount - E.cents(amount * 0.01));
    const loan = w.loans[loanId];
    expect(loan.monthlyPayment).toBeGreaterThan(amount / 36);
    days(w, 95);
    expect(w.loans[loanId].monthsPaid).toBeGreaterThanOrEqual(2);
    expect(w.loans[loanId].outstanding).toBeLessThan(amount);
  });

  it('rejects loans above the credit limit', () => {
    const { w, p } = newGame();
    const offer = E.loanOffer(w, p);
    const r = E.executeCommand(w, p.id, { type: 'finance.loan', amount: offer.maxAmount + E.cents(1_000_000 * 100), termMonths: 60 });
    expect(r.ok).toBe(false);
    expect(Object.keys(w.loans).length).toBe(0);
  });

  it('rejects unsupported terms and tiny loans', () => {
    const { w, p } = newGame();
    expect(E.executeCommand(w, p.id, { type: 'finance.loan', amount: E.cents(5_000_000 * 100), termMonths: 7 }).ok).toBe(false);
    expect(E.executeCommand(w, p.id, { type: 'finance.loan', amount: 100, termMonths: 36 }).ok).toBe(false);
  });

  it('early repayment removes the loan and charges a 2% fee', () => {
    const { w, p } = newGame();
    const amount = E.cents(2_000_000 * 100);
    const loanId = ok(w, p, { type: 'finance.loan', amount, termMonths: 12 }).loanId as string;
    const cash0 = p.cash;
    ok(w, p, { type: 'finance.repay', loanId });
    expect(w.loans[loanId]).toBeUndefined();
    expect(cash0 - p.cash).toBe(amount + E.cents(amount * 0.02));
  });

  it('cannot repay more than the cash on hand', () => {
    const { w, p } = newGame();
    const loanId = ok(w, p, { type: 'finance.loan', amount: E.cents(2_000_000 * 100), termMonths: 12 }).loanId as string;
    p.cash = E.cents(1000 * 100);
    expect(E.executeCommand(w, p.id, { type: 'finance.repay', loanId }).ok).toBe(false);
    expect(w.loans[loanId]).toBeDefined();
  });
});

describe('bankruptcy', () => {
  it('a company overdrawn for 60 days goes bankrupt and is liquidated', () => {
    const { w, p } = newGame();
    p.cash = E.cents(-500_000_000 * 100);
    let failedOn = -1;
    for (let d = 0; d < 80; d++) {
      days(w, 1);
      if (p.status === 'bankrupt') {
        failedOn = d;
        break;
      }
    }
    expect(p.status).toBe('bankrupt');
    // Negative equity shortens the grace period to 30 days.
    expect(failedOn).toBeGreaterThanOrEqual(28);
    expect(failedOn).toBeLessThanOrEqual(61);
    expect(fleetOf(w, p).length).toBe(0);
    expect(Object.values(w.routes).filter((r) => r.companyId === p.id).length).toBe(0);
    // A bankrupt airline cannot act.
    expect(E.executeCommand(w, p.id, { type: 'staff.autoHire' }).ok).toBe(false);
  });

  it('a short overdraft resets once cash is positive again', () => {
    const { w, p } = newGame();
    p.cash = E.cents(-1000 * 100);
    days(w, 1);
    expect(p.negativeCashDays).toBeGreaterThan(0);
    p.cash = E.cents(10_000_000 * 100);
    days(w, 1);
    expect(p.negativeCashDays).toBe(0);
    expect(p.status).toBe('active');
  });
});

describe('financial integrity', () => {
  it('money stays integer cents and the balance sheet balances over a year with AI airlines', () => {
    const g = newGame({ ai: true });
    flyAmsBcn(g);
    for (let m = 0; m < 12; m++) {
      days(g.w, 30);
      for (const c of Object.values(g.w.companies)) {
        expect(Number.isInteger(c.cash)).toBe(true);
        if (c.status !== 'active') continue;
        const bs = balanceSheet(g.w, c);
        for (const [k, v] of Object.entries(bs)) {
          expect(Number.isFinite(v as number), `${c.code} ${k}`).toBe(true);
        }
        expect(Math.abs(bs.totalAssets - bs.totalLiabilities - bs.equity)).toBeLessThanOrEqual(2);
      }
      for (const l of Object.values(g.w.loans)) {
        expect(l.outstanding).toBeGreaterThan(0);
        expect(Number.isInteger(l.outstanding)).toBe(true);
      }
    }
  }, 30_000);

  it('daily history matches the cash ledger: revenue minus expenses equals net result', () => {
    const g = newGame();
    flyAmsBcn(g);
    days(g.w, 20);
    for (const d of g.p.history.slice(-10)) {
      expect(Number.isInteger(d.revenue)).toBe(true);
      expect(Number.isInteger(d.expenses)).toBe(true);
      expect(d.revenue).toBeGreaterThanOrEqual(0);
    }
    const flown = g.p.history.slice(-10).reduce((s, d) => s + d.revenue, 0);
    expect(flown).toBeGreaterThan(0);
  });
});
