/**
 * Username/password accounts with opaque session tokens. Passwords are
 * hashed with scrypt and a per-user salt; tokens are random and stored
 * server-side so they can be revoked.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from './db';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const SESSION_DAYS = 30;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, saltHex, hashHex] = stored.split('$');
  if (algo !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(expected, actual);
}

export async function createSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString('hex');
  await prisma.session.create({ data: { token, userId, expiresAt: new Date(Date.now() + SESSION_DAYS * 86400_000) } });
  return token;
}

export interface AuthUser {
  id: string;
  username: string;
}

/** Resolve the caller from `Authorization: Bearer <token>` (or `?token=` for EventSource). */
export async function userFromRequest(req: FastifyRequest): Promise<AuthUser | null> {
  const header = req.headers.authorization;
  let token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  if (!token) token = (req.query as Record<string, string> | undefined)?.token;
  if (!token) return null;
  const session = await prisma.session.findUnique({ where: { token }, include: { user: true } });
  if (!session || session.expiresAt < new Date()) return null;
  return { id: session.user.id, username: session.user.username };
}

/** Fastify preHandler: rejects unauthenticated requests. */
export async function requireUser(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const user = await userFromRequest(req);
  if (!user) {
    await reply.code(401).send({ error: 'Not signed in.' });
    return;
  }
  req.user = user;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthUser;
  }
}
