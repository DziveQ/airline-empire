import { afterAll, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import * as E from '@ae/engine';

// Use the dev database next to the schema regardless of the working directory.
process.env.DATABASE_URL ??= 'file:' + fileURLToPath(new URL('../prisma/data/airline.db', import.meta.url));

const { encodeState, decodeState, newCursor, saveWorld, loadLatest } = await import('../src/persistence');
const { commandSchema } = await import('../src/commandSchema');
const { hashPassword, verifyPassword } = await import('../src/auth');
const { prisma } = await import('../src/db');

function smallWorld(id = 'w_test') {
  const w = E.createWorld({ id, name: 'Server test', seed: 3 });
  const p = E.addHumanCompany(w, { name: 'Test Air', code: 'TST', color: '#3b82f6', hqAirport: 'AMS', ownerUserId: 'u_test', startingPackage: 'full_service' });
  E.populateAI(w, 'AMS');
  E.finalizeWorld(w);
  return { w, p };
}

describe('snapshot encoding', () => {
  it('round-trips the whole world and continues identically', () => {
    const { w } = smallWorld();
    E.advance(w, 24 * 10);
    const restored = decodeState(encodeState(w));
    expect(restored).toEqual(w);
    E.advance(w, 24 * 10);
    E.advance(restored, 24 * 10);
    expect(JSON.stringify(restored)).toBe(JSON.stringify(w));
  });

  it('compresses the snapshot', () => {
    const { w } = smallWorld();
    expect(encodeState(w).length).toBeLessThan(JSON.stringify(w).length / 3);
  });

  it('refuses saves from another format version', () => {
    const { w } = smallWorld();
    const bad = encodeState({ ...w, version: E.STATE_VERSION + 1 });
    expect(() => decodeState(bad)).toThrow(/not supported/);
  });
});

describe('database save and load', () => {
  const userId = 'u_t_' + randomBytes(4).toString('hex');
  const worldId = 'w_t_' + randomBytes(4).toString('hex');
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('saves snapshots with mirrors and loads the latest one', async () => {
    await prisma.user.create({ data: { id: userId, username: userId, passwordHash: 'x' } });
    const { w } = smallWorld(worldId);
    for (const c of Object.values(w.companies)) if (!c.isAI) c.ownerUserId = userId;
    await prisma.world.create({ data: { id: worldId, name: w.name, seed: w.seed, creatorId: userId } });
    const cursor = newCursor(w);
    await saveWorld(w, cursor);
    E.advance(w, 24 * 5);
    await saveWorld(w, cursor);
    const loaded = await loadLatest(worldId);
    expect(loaded?.tick).toBe(w.tick);
    expect(JSON.stringify(loaded)).toBe(JSON.stringify(w));
    const companies = await prisma.company.count({ where: { worldId } });
    expect(companies).toBe(Object.keys(w.companies).length);
    const financials = await prisma.dailyFinancial.count({ where: { company: { worldId } } });
    expect(financials).toBeGreaterThan(0);
  });

  it('keeps the mirrors of worlds with identical engine ids apart', async () => {
    // Same seed and setup, so both worlds use the same company ids (co1, co2...).
    const otherId = 'w_t_' + randomBytes(4).toString('hex');
    const { w } = smallWorld(otherId);
    for (const c of Object.values(w.companies)) if (!c.isAI) c.ownerUserId = userId;
    await prisma.world.create({ data: { id: otherId, name: w.name, seed: w.seed, creatorId: userId } });
    const cursor = newCursor(w);
    await saveWorld(w, cursor);
    E.advance(w, 24 * 5);
    await saveWorld(w, cursor);
    for (const id of [worldId, otherId]) {
      expect(await prisma.company.count({ where: { worldId: id } })).toBe(Object.keys(w.companies).length);
      expect(await prisma.dailyFinancial.count({ where: { company: { worldId: id } } })).toBeGreaterThan(0);
    }
  });
});

describe('command validation', () => {
  it('accepts well-formed commands', () => {
    expect(commandSchema.safeParse({ type: 'route.open', origin: 'AMS', destination: 'BCN' }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'finance.loan', amount: 500_000_000, termMonths: 36 }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'company.budgets', maintenancePolicy: 'intensive' }).success).toBe(true);
  });

  it('rejects unknown types, missing fields and wrong types', () => {
    expect(commandSchema.safeParse({ type: 'cheat.money' }).success).toBe(false);
    expect(commandSchema.safeParse({ type: 'route.open', origin: 'AMS' }).success).toBe(false);
    expect(commandSchema.safeParse({ type: 'staff.hire', category: 'pilots', count: 'lots' }).success).toBe(false);
  });
});

describe('passwords', () => {
  it('verifies the right password and rejects a wrong one', async () => {
    const h = await hashPassword('correct horse');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('correct horse', h)).toBe(true);
    expect(await verifyPassword('wrong', h)).toBe(false);
  });
});
