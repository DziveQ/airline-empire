import Fastify from 'fastify';
import { registerRoutes } from './routes';
import { registry } from './runtime';
import { prisma } from './db';
import { backupDatabaseBeforeMigration, repairCompanyMirrors } from './persistence';

const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? '127.0.0.1';

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, disableRequestLogging: true, bodyLimit: 256 * 1024 });

app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
  req.log.error(err);
  const status = (err as { statusCode?: number }).statusCode ?? 500;
  void reply.code(status).send({ error: status >= 500 ? 'Internal server error.' : err.message });
});

const backup = backupDatabaseBeforeMigration();
if (backup) app.log.info(`Database backed up to ${backup} before migrating saves`);
await repairCompanyMirrors();
await registerRoutes(app);
registry.start();

async function shutdown(signal: string) {
  app.log.info(`${signal}: saving worlds before exit`);
  try {
    await registry.saveAll();
    await app.close();
    await prisma.$disconnect();
  } finally {
    process.exit(0);
  }
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ port: PORT, host: HOST });
