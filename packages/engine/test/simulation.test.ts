import { describe, expect, it } from 'vitest';
import { aiExpand } from '../src/systems/ai';
import { E, days, fleetOf, flyAmsBcn, hasOverlap, newGame } from './helpers';

describe('time progression', () => {
  it('one tick is one hour and 24 ticks advance the calendar by one day', () => {
    const { w } = newGame();
    const t0 = w.tick;
    const c0 = E.toDate(w.tick, w.epochDay);
    E.advance(w, 24);
    const c1 = E.toDate(w.tick, w.epochDay);
    expect(w.tick).toBe(t0 + 24);
    expect(c1.absDay).toBe(c0.absDay + 1);
    expect(c1.hour).toBe(c0.hour);
  });

  it('a year has 365 days and closes 12 months', () => {
    const { w, p } = newGame();
    const y0 = E.toDate(w.tick, w.epochDay).year;
    days(w, 365);
    expect(E.toDate(w.tick, w.epochDay).year).toBe(y0 + 1);
    expect(p.months.length).toBeGreaterThanOrEqual(12);
    expect(p.history.length).toBeGreaterThanOrEqual(300);
  });

  it('the economy moves over time', () => {
    const { w } = newGame();
    const fuel0 = w.economy.fuelPrice;
    days(w, 120);
    expect(w.economy.fuelPrice).not.toBe(fuel0);
    expect(w.economy.history.length).toBeGreaterThan(100);
  });
});

describe('determinism and save/load', () => {
  it('the same seed and commands produce the same world', () => {
    const a = newGame({ seed: 7, ai: true });
    const b = newGame({ seed: 7, ai: true });
    flyAmsBcn(a);
    flyAmsBcn(b);
    days(a.w, 60);
    days(b.w, 60);
    expect(JSON.stringify(a.w)).toBe(JSON.stringify(b.w));
  });

  it('a JSON round trip mid-game continues exactly like the uninterrupted game', () => {
    const a = newGame({ seed: 11, ai: true });
    flyAmsBcn(a);
    days(a.w, 30);
    const restored = JSON.parse(JSON.stringify(a.w)) as typeof a.w;
    days(a.w, 30);
    days(restored, 30);
    expect(JSON.stringify(restored)).toBe(JSON.stringify(a.w));
  });

  it('different seeds produce different worlds', () => {
    const a = newGame({ seed: 1, ai: true });
    const b = newGame({ seed: 2, ai: true });
    days(a.w, 10);
    days(b.w, 10);
    expect(a.w.economy.fuelPrice).not.toBe(b.w.economy.fuelPrice);
  });
});

describe('AI competitors', () => {
  it('AI airlines start with fleets and routes and follow the scheduling rules', () => {
    const { w } = newGame({ ai: true });
    const ais = Object.values(w.companies).filter((c) => c.isAI);
    expect(ais.length).toBeGreaterThanOrEqual(5);
    for (const c of ais) {
      expect(fleetOf(w, c).length).toBeGreaterThan(0);
      expect(Object.values(w.routes).some((r) => r.companyId === c.id)).toBe(true);
    }
    days(w, 120);
    for (const c of ais) {
      if (c.status !== 'active') continue;
      for (const ac of fleetOf(w, c)) {
        expect(hasOverlap(w, ac), `${c.code} ${ac.registration}`).toBe(false);
        for (const rot of ac.rotations) {
          const r = w.routes[rot.routeId];
          expect(r?.companyId).toBe(c.id);
          expect(r.origin).toBe(ac.base);
        }
      }
    }
  });

  it('AI airlines keep changing their networks over time', () => {
    const { w } = newGame({ ai: true });
    const snapshot = () =>
      Object.values(w.routes)
        .filter((r) => w.companies[r.companyId].isAI)
        .map((r) => r.id)
        .sort()
        .join();
    const fleetCount = () => Object.values(w.aircraft).filter((a) => w.companies[a.companyId].isAI).length;
    const r0 = snapshot();
    const f0 = fleetCount();
    days(w, 180);
    expect(snapshot() !== r0 || fleetCount() !== f0).toBe(true);
  });

  it('AI expansion obeys cash limits: a broke AI does not expand', () => {
    const { w } = newGame({ ai: true });
    const ai = Object.values(w.companies).find((c) => c.isAI)!;
    ai.cash = 0;
    const fleet0 = fleetOf(w, ai).length;
    for (let i = 0; i < 5; i++) aiExpand(w, ai, true);
    expect(fleetOf(w, ai).filter((a) => a.ownership === 'owned' && a.status === 'delivering').length).toBe(0);
    expect(ai.cash).toBeGreaterThanOrEqual(0);
    expect(fleetOf(w, ai).length).toBeGreaterThanOrEqual(fleet0);
  });

  it('an AI airline that runs out of money can go bankrupt', () => {
    const { w } = newGame({ ai: true });
    const ai = Object.values(w.companies).find((c) => c.isAI)!;
    ai.cash = E.cents(-2_000_000_000 * 100);
    days(w, 75);
    expect(ai.status).toBe('bankrupt');
    expect(fleetOf(w, ai).length).toBe(0);
    expect(w.news.some((n) => n.headline.includes(ai.name) && n.headline.includes('bankruptcy'))).toBe(true);
  });
});
