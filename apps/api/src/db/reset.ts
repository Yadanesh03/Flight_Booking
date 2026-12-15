import { sql } from 'drizzle-orm';
import { config } from '../platform/config.js';
import { closeDb, db } from '../platform/db.js';
import { logger } from '../platform/logger.js';
import { cacheRedis, closeRedis, coordRedis } from '../platform/redis.js';
import { runMigrations } from './migrate.js';

const log = logger.child({ module: 'platform' });

/**
 * `npm run db:reset -- --yes`: DEVELOPMENT ONLY. Drops every table in the configured database,
 * re-applies the migrations and empties both Redis databases (sessions, holds, caches), so the next
 * `npm run seed` starts from a clean slate. Refuses to run without `--yes` or outside development.
 */
async function main(): Promise<void> {
  if (config.nodeEnv !== 'development') throw new Error(`Refusing to reset: NODE_ENV is ${config.nodeEnv}, not development.`);
  if (!process.argv.includes('--yes')) {
    throw new Error('This deletes ALL data in the dev database and both Redis databases. Re-run with --yes to confirm.');
  }
  const database = new URL(config.databaseUrl).pathname.replace('/', '');
  const [rows] = (await db.execute(
    sql`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'`
  )) as unknown as [Array<{ name: string }>];
  await db.execute(sql`SET FOREIGN_KEY_CHECKS = 0`);
  try {
    for (const { name } of rows) await db.execute(sql.raw(`DROP TABLE \`${name}\``));
  } finally {
    await db.execute(sql`SET FOREIGN_KEY_CHECKS = 1`);
  }
  log.warn({ database, tables: rows.length }, 'dropped all tables');
  await Promise.all([cacheRedis.flushdb(), coordRedis.flushdb()]);
  log.warn('flushed redis-cache and redis-coord');
  await runMigrations();
}

main()
  .then(() => Promise.all([closeDb(), closeRedis()]))
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    log.error({ err: error instanceof Error ? error.message : error }, 'reset failed');
    process.exit(1);
  });
