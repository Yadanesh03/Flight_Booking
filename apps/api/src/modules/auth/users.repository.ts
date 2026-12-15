import { and, eq } from 'drizzle-orm';
import type { OAuthProvider } from '@flight/shared';
import type { Executor } from '../../platform/db.js';
import { oauthAccounts, users, type NewUserRow, type OAuthAccountRow, type UserRow } from './schema.js';

/** Data access only: no business rules here. */
export const usersRepository = {
  async findByEmail(executor: Executor, email: string): Promise<UserRow | undefined> {
    const rows = await executor.select().from(users).where(eq(users.email, email)).limit(1);
    return rows[0];
  },

  async findById(executor: Executor, id: number): Promise<UserRow | undefined> {
    const rows = await executor.select().from(users).where(eq(users.id, id)).limit(1);
    return rows[0];
  },

  /** Returns the new user's id. Throws a MySQL ER_DUP_ENTRY error when the email exists. */
  async insert(executor: Executor, values: NewUserRow): Promise<number> {
    const [result] = await executor.insert(users).values(values);
    return result.insertId;
  },

  async findOAuthAccount(executor: Executor, provider: OAuthProvider, providerUserId: string): Promise<OAuthAccountRow | undefined> {
    const rows = await executor
      .select()
      .from(oauthAccounts)
      .where(and(eq(oauthAccounts.provider, provider), eq(oauthAccounts.providerUserId, providerUserId)))
      .limit(1);
    return rows[0];
  },

  async listOAuthProviders(executor: Executor, userId: number): Promise<OAuthProvider[]> {
    const rows = await executor.select({ provider: oauthAccounts.provider }).from(oauthAccounts).where(eq(oauthAccounts.userId, userId));
    return rows.map((r) => r.provider).sort();
  },

  /** Throws ER_DUP_ENTRY (uq_oauth_provider_subject) when this identity is already linked. */
  async insertOAuthAccount(
    executor: Executor,
    values: { userId: number; provider: OAuthProvider; providerUserId: string; email: string }
  ): Promise<void> {
    await executor.insert(oauthAccounts).values(values);
  }
};
