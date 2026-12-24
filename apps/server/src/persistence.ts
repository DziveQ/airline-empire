/**
 * Snapshot persistence. The authoritative world state is one gzip JSON blob;
 * queryable mirrors (companies, daily financials, public news) are written in
 * the same transaction so they never drift from the snapshot.
 */
import { gzipSync, gunzipSync } from 'node:zlib';
import { STATE_VERSION, valuation, type WorldState } from '@ae/engine';
import { prisma } from './db';

const KEEP_SNAPSHOTS = 3;

export function encodeState(state: WorldState): Buffer {
  return gzipSync(Buffer.from(JSON.stringify(state)), { level: 6 });
}

export function decodeState(data: Uint8Array): WorldState {
  const state = JSON.parse(gunzipSync(data).toString('utf8')) as WorldState;
  if (state.version !== STATE_VERSION) {
    throw new Error(`Save format v${state.version} is not supported by this server (v${STATE_VERSION}).`);
  }
  return state;
}

export interface SaveCursor {
  /** Last day whose financials were mirrored. */
  financialDay: number;
  /** News ids already mirrored. */
  newsSeen: Set<string>;
}

export function newCursor(state: WorldState): SaveCursor {
  const day = Math.floor(state.tick / 24);
  return { financialDay: day - 1, newsSeen: new Set(state.news.map((n) => n.id)) };
}

/** Write a snapshot plus mirrors in one transaction. */
export async function saveWorld(state: WorldState, cursor: SaveCursor): Promise<void> {
  const data = encodeState(state);
  const companies = Object.values(state.companies);
  const financialRows: { companyId: string; day: number; category: string; amountCents: bigint }[] = [];
  let maxDay = cursor.financialDay;
  for (const c of companies) {
    for (const d of c.history) {
      if (d.day <= cursor.financialDay) continue;
      maxDay = Math.max(maxDay, d.day);
      for (const [category, amount] of Object.entries(d.byCategory)) {
        if (!amount) continue;
        financialRows.push({ companyId: c.id, day: d.day, category, amountCents: BigInt(Math.round(amount)) });
      }
    }
  }
  const freshNews = state.news.filter((n) => !n.private && !cursor.newsSeen.has(n.id));

  await prisma.$transaction(async (tx) => {
    await tx.worldSnapshot.create({ data: { worldId: state.id, tick: state.tick, data: new Uint8Array(data) } });
    const old = await tx.worldSnapshot.findMany({ where: { worldId: state.id }, orderBy: { id: 'desc' }, skip: KEEP_SNAPSHOTS, select: { id: true } });
    if (old.length) await tx.worldSnapshot.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
    await tx.world.update({ where: { id: state.id }, data: { tick: state.tick } });
    for (const c of companies) {
      const fleetSize = Object.values(state.aircraft).filter((a) => a.companyId === c.id).length;
      const routeCount = Object.values(state.routes).filter((r) => r.companyId === c.id).length;
      const row = {
        name: c.name,
        code: c.code,
        status: c.status,
        cashCents: BigInt(Math.round(c.cash)),
        valuationCents: BigInt(Math.round(valuation(state, c))),
        fleetSize,
        routeCount,
        reputation: c.reputation.overall,
        level: c.level,
      };
      await tx.company.upsert({
        where: { id: c.id },
        create: { id: c.id, worldId: state.id, userId: c.ownerUserId, isAI: !!c.ai, ...row },
        update: row,
      });
    }
    if (financialRows.length) {
      // SQLite has no skipDuplicates; rows are new by construction (cursor).
      for (let i = 0; i < financialRows.length; i += 500) {
        await tx.dailyFinancial.createMany({ data: financialRows.slice(i, i + 500) });
      }
    }
    if (freshNews.length) {
      await tx.newsItem.createMany({
        data: freshNews.map((n) => ({ id: `${state.id}:${n.id}`, worldId: state.id, tick: n.tick, category: n.category, headline: n.headline, body: n.body, companyId: n.companyId ?? null })),
      });
    }
  });
  cursor.financialDay = maxDay;
  // News ids pruned from the state never come back, so the set stays bounded.
  cursor.newsSeen = new Set(state.news.map((n) => n.id));
}

export async function loadLatest(worldId: string): Promise<WorldState | null> {
  const snap = await prisma.worldSnapshot.findFirst({ where: { worldId }, orderBy: { id: 'desc' } });
  if (!snap) return null;
  return decodeState(snap.data);
}
