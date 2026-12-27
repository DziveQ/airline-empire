/**
 * Snapshot persistence. The authoritative world state is one gzip JSON blob;
 * queryable mirrors (companies, daily financials, public news) are written in
 * the same transaction so they never drift from the snapshot.
 */
import { gzipSync, gunzipSync } from 'node:zlib';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATE_VERSION, upgradeState, valuation, type WorldState } from '@ae/engine';
import { prisma } from './db';

const KEEP_SNAPSHOTS = 3;

export function encodeState(state: WorldState): Buffer {
  return gzipSync(Buffer.from(JSON.stringify(state)), { level: 6 });
}

export function decodeState(data: Uint8Array): WorldState {
  const state = JSON.parse(gunzipSync(data).toString('utf8')) as WorldState;
  if (!(state.version <= STATE_VERSION)) {
    throw new Error(`Save format v${state.version} is not supported: it is newer than this server (v${STATE_VERSION}).`);
  }
  return upgradeState(state, Date.now());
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
        financialRows.push({ companyId: mirrorId(state, c.id), day: d.day, category, amountCents: BigInt(Math.round(amount)) });
      }
    }
  }
  const freshNews = state.news.filter((n) => !n.private && !cursor.newsSeen.has(n.id));

  await prisma.$transaction(async (tx) => {
    await tx.worldSnapshot.create({ data: { worldId: state.id, tick: state.tick, data: new Uint8Array(data) } });
    const old = await tx.worldSnapshot.findMany({ where: { worldId: state.id }, orderBy: { id: 'desc' }, skip: KEEP_SNAPSHOTS, select: { id: true } });
    if (old.length) await tx.worldSnapshot.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
    await tx.world.update({ where: { id: state.id }, data: { tick: state.tick } });
    await writeCompanies(tx, state);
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

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Upsert the Company mirror rows of one world. */
async function writeCompanies(tx: Tx, state: WorldState): Promise<void> {
  for (const c of Object.values(state.companies)) {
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
      where: { id: mirrorId(state, c.id) },
      create: { id: mirrorId(state, c.id), worldId: state.id, userId: c.ownerUserId, isAI: !!c.ai, ...row },
      update: row,
    });
  }
}

/**
 * Repairs Company mirrors written before ids were namespaced by world: legacy
 * rows are renamed, and worlds whose rows another world overwrote get theirs
 * rebuilt from the latest snapshot. Safe to run on every start.
 */
export async function repairCompanyMirrors(): Promise<void> {
  const legacy = await prisma.company.findMany({ where: { NOT: { id: { contains: ':' } } }, select: { id: true, worldId: true } });
  for (const c of legacy) await prisma.company.update({ where: { id: c.id }, data: { id: `${c.worldId}:${c.id}` } });
  const orphaned = await prisma.world.findMany({ where: { companies: { none: {} } }, select: { id: true } });
  for (const w of orphaned) {
    const state = await loadLatest(w.id).catch(() => null);
    if (state) await prisma.$transaction((tx) => writeCompanies(tx, state));
  }
}

/**
 * Engine company ids (co1, co2, ...) repeat in every world, so the mirror
 * tables key companies by world and engine id together.
 */
function mirrorId(state: WorldState, companyId: string): string {
  return `${state.id}:${companyId}`;
}

export async function loadLatest(worldId: string): Promise<WorldState | null> {
  const snap = await prisma.worldSnapshot.findFirst({ where: { worldId }, orderBy: { id: 'desc' } });
  if (!snap) return null;
  return decodeState(snap.data);
}

/**
 * Before a save-format change is applied to existing worlds, copy the SQLite
 * database once (prisma/data/backups/airline.pre-v<N>.db). Worlds are migrated
 * lazily on load, so the copy holds every world in its old format.
 */
export function backupDatabaseBeforeMigration(): string | null {
  const url = process.env.DATABASE_URL ?? '';
  if (!url.startsWith('file:')) return null;
  const prismaDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'prisma');
  const db = resolve(prismaDir, url.slice('file:'.length));
  if (!existsSync(db)) return null;
  const dir = join(dirname(db), 'backups');
  const target = join(dir, `airline.pre-v${STATE_VERSION}.db`);
  if (existsSync(target)) return null;
  mkdirSync(dir, { recursive: true });
  copyFileSync(db, target);
  return target;
}
