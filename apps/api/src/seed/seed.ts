import { config } from '../platform/config.js';
import { closeDb } from '../platform/db.js';
import { logger } from '../platform/logger.js';
import { closeRedis, waitForRedis } from '../platform/redis.js';
import { runMigrations } from '../db/migrate.js';
import { seedDemoBookings } from './bookings.js';
import { seedCatalog } from './catalog.js';

const log = logger.child({ module: 'seed' });

/**
 * `npm run seed`: deterministic (fixed PRNG seed) and idempotent. Demo users and demo bookings are
 * development conveniences and are skipped when NODE_ENV=production.
 */
async function main(): Promise<void> {
  await runMigrations();
  const redis = await waitForRedis(5000);
  if (!redis.cache || !redis.coord) throw new Error(`Redis must be running to seed: ${JSON.stringify(redis)}`);

  // `npm run seed -- --days=30` schedules further ahead (default 14 days from today).
  const daysArg = process.argv.find((arg) => arg.startsWith('--days='));
  const days = daysArg === undefined ? undefined : Number(daysArg.slice('--days='.length));
  if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > 90)) throw new Error('--days must be a whole number from 1 to 90');

  const catalog = await seedCatalog({
    ...(days === undefined ? {} : { days }),
    demoUsers: !config.isProduction,
    adminEmail: config.seedAdminEmail,
    adminPassword: config.seedAdminPassword
  });
  const bookings = config.isProduction ? undefined : await seedDemoBookings();
  log.info({ catalog, bookings }, 'seed complete');
}

main()
  .then(() => Promise.all([closeDb(), closeRedis()]))
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    log.error({ err: error }, 'seed failed');
    process.exit(1);
  });
