import "server-only";

import { sql } from "drizzle-orm";

export async function withAccountAccessLock<T>(
  userPool: string,
  subject: string,
  execute: () => Promise<T>,
) {
  const { db } = await import("@/db");
  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL statement_timeout = '3s'`);
    await tx.execute(
      sql`SET LOCAL idle_in_transaction_session_timeout = '20s'`,
    );
    const key = JSON.stringify(["admin-account-access", userPool, subject]);
    const result = await tx.execute<{ acquired: boolean }>(
      sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) AS acquired`,
    );
    const acquired = result.rows[0]?.acquired;
    if (typeof acquired !== "boolean")
      throw new Error("Account access lock response unavailable");
    if (!acquired) return { status: "busy" } as const;
    return { status: "completed", value: await execute() } as const;
  });
}
