import { sql } from 'drizzle-orm';
import { bigint, datetime, foreignKey, index, mysqlEnum, mysqlTable, uniqueIndex, varchar } from 'drizzle-orm/mysql-core';

/**
 * `auth` module tables (Architecture spec 8.1).
 * DECISION: drizzle's `datetime` builder has no `onUpdateNow()`, so the generated migration is
 * patched (scripts/patch-migration-sql.mjs) to add `ON UPDATE CURRENT_TIMESTAMP(3)` to `updated_at`.
 */
export const users = mysqlTable(
  'users',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    name: varchar('name', { length: 100 }).notNull(),
    /** Lowercased + trimmed. */
    email: varchar('email', { length: 255 }).notNull(),
    /** NULL for accounts that only ever signed in with an OAuth provider. */
    passwordHash: varchar('password_hash', { length: 100 }),
    role: mysqlEnum('role', ['USER', 'ADMIN']).notNull().default('USER'),
    createdAt: datetime('created_at', { mode: 'date', fsp: 3 })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime('updated_at', { mode: 'date', fsp: 3 })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`)
  },
  (table) => [uniqueIndex('uq_users_email').on(table.email)]
);

/**
 * External identities linked to a user (OAuth 2.0 sign-in). One row per (provider, provider user id);
 * a user may have several providers linked.
 */
export const oauthAccounts = mysqlTable(
  'oauth_accounts',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    userId: bigint('user_id', { mode: 'number', unsigned: true }).notNull(),
    provider: mysqlEnum('provider', ['google', 'github']).notNull(),
    providerUserId: varchar('provider_user_id', { length: 255 }).notNull(),
    /** The verified email the provider reported when the identity was linked. */
    email: varchar('email', { length: 255 }).notNull(),
    createdAt: datetime('created_at', { mode: 'date', fsp: 3 })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`)
  },
  (table) => [
    uniqueIndex('uq_oauth_provider_subject').on(table.provider, table.providerUserId),
    index('idx_oauth_user').on(table.userId),
    foreignKey({ name: 'fk_oauth_user', columns: [table.userId], foreignColumns: [users.id] }).onDelete('cascade')
  ]
);

export type OAuthAccountRow = typeof oauthAccounts.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
