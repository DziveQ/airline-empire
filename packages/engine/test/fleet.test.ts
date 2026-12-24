import { describe, expect, it } from 'vitest';
import { E, days, fleetOf, newGame, ok } from './helpers';

describe('aircraft purchasing', () => {
  it('buying a new aircraft for cash deducts the price and delivers it later', () => {
    const { w, p } = newGame();
    p.cash = E.cents(200_000_000 * 100);
    const cash0 = p.cash;
    const id = ok(w, p, { type: 'fleet.buyNew', modelId: 'a320neo', base: 'AMS', preset: 'balanced' }).aircraftId as string;
    const ac = w.aircraft[id];
    expect(ac.ownership).toBe('owned');
    expect(ac.status).toBe('delivering');
    expect(cash0 - p.cash).toBe(ac.purchasePrice);
    expect(Number.isInteger(p.cash)).toBe(true);
    // Delivery completes within a year.
    for (let d = 0; d < 365 && w.aircraft[id].status === 'delivering'; d++) days(w, 1);
    expect(w.aircraft[id].status).toBe('active');
  });

  it('rejects a purchase the airline cannot afford and leaves state unchanged', () => {
    const { w, p } = newGame();
    p.cash = E.cents(1_000_000 * 100);
    const before = fleetOf(w, p).length;
    const r = E.executeCommand(w, p.id, { type: 'fleet.buyNew', modelId: 'a359', base: 'AMS' });
    expect(r.ok).toBe(false);
    expect(fleetOf(w, p).length).toBe(before);
    expect(p.cash).toBe(E.cents(1_000_000 * 100));
  });

  it('loan-financed purchase only takes the down payment and creates a secured loan', () => {
    const { w, p } = newGame();
    const cash0 = p.cash;
    const id = ok(w, p, { type: 'fleet.buyNew', modelId: 'a320neo', base: 'AMS', financing: 'loan', downPaymentPct: 0.2 }).aircraftId as string;
    const ac = w.aircraft[id];
    const loan = w.loans[ac.loanId!];
    expect(loan.kind).toBe('aircraft');
    expect(loan.outstanding).toBe(E.cents(ac.purchasePrice * 0.8));
    // Down payment plus the 1% arrangement fee.
    expect(cash0 - p.cash).toBe(ac.purchasePrice - loan.principal + E.cents(loan.principal * 0.01));
  });

  it('selling an owned aircraft adds cash and repays its loan', () => {
    const { w, p } = newGame({ pkg: 'regional' });
    const owned = fleetOf(w, p).find((a) => a.ownership === 'owned' && a.status !== 'delivering');
    if (!owned) {
      const id = ok(w, p, { type: 'fleet.buyNew', modelId: 'atr72', base: 'AMS', financing: 'loan' }).aircraftId as string;
      for (let d = 0; d < 400 && w.aircraft[id].status === 'delivering'; d++) days(w, 1);
    }
    const ac = fleetOf(w, p).find((a) => a.ownership === 'owned' && a.status !== 'delivering')!;
    const loanId = ac.loanId;
    const cash0 = p.cash;
    ok(w, p, { type: 'fleet.sell', aircraftId: ac.id });
    expect(w.aircraft[ac.id]).toBeUndefined();
    if (loanId) expect(w.loans[loanId]).toBeUndefined();
    else expect(p.cash).toBeGreaterThan(cash0);
  });

  it('used aircraft can be bought from the market listing', () => {
    const { w, p } = newGame();
    // Some listings need research (freighters, widebodies); buy the first one allowed.
    const listing = w.usedMarket.find((l) => {
      if (l.price > p.cash / 2) return false;
      const m = E.MODELS[l.modelId];
      return !m.freighter && m.category !== 'widebody' && m.category !== 'jumbo';
    });
    expect(listing).toBeDefined();
    const cash0 = p.cash;
    ok(w, p, { type: 'fleet.buyUsed', listingId: listing!.id, base: 'AMS' });
    expect(cash0 - p.cash).toBe(listing!.price);
    expect(w.usedMarket.find((l) => l.id === listing!.id)).toBeUndefined();
  });
});

describe('leasing', () => {
  it('operating lease charges a deposit and monthly payments', () => {
    const { w, p } = newGame();
    const cash0 = p.cash;
    const id = ok(w, p, { type: 'fleet.lease', modelId: 'a320neo', leaseType: 'operating', termMonths: 72, base: 'AMS' }).aircraftId as string;
    const ac = w.aircraft[id];
    expect(ac.ownership).toBe('leased');
    expect(cash0 - p.cash).toBe(ac.lease!.deposit);
    expect(ac.lease!.monthlyPayment).toBeGreaterThan(0);
    // Monthly payment is roughly 0.68% of value per month.
    expect(ac.lease!.monthlyPayment / ac.purchasePrice).toBeGreaterThan(0.004);
    expect(ac.lease!.monthlyPayment / ac.purchasePrice).toBeLessThan(0.012);
  });

  it('leased aircraft cannot be sold, but can be returned early with a penalty', () => {
    const { w, p } = newGame();
    const ac = fleetOf(w, p).find((a) => a.lease?.type === 'operating')!;
    expect(ac).toBeDefined();
    const sell = E.executeCommand(w, p.id, { type: 'fleet.sell', aircraftId: ac.id });
    expect(sell.ok).toBe(false);
    ok(w, p, { type: 'fleet.returnLease', aircraftId: ac.id });
    expect(w.aircraft[ac.id]).toBeUndefined();
  });

  it('lease payments are booked monthly', () => {
    const { w, p } = newGame();
    days(w, 65);
    const m = p.months.at(-1)!;
    expect(m.byCategory.leases ?? 0).toBeLessThan(0);
  });
});
