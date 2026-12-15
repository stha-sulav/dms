import "server-only";

import { sql } from "drizzle-orm";
import {
  logProvisioningError,
  logProvisioningFailure,
} from "./patient-provisioning-diagnostics";

export async function withPatientProvisioning<T>(
  poolId: string,
  sub: string,
  run: (
    state: { completed: boolean; hasProfile: boolean },
    complete: () => Promise<void>,
  ) => Promise<T>,
) {
  let stage: string | undefined = "database-initialization";
  try {
    const { db } = await import("@/db");
    stage = "database-transaction-start";
    return await db.transaction(async (tx) => {
      // Serialize this workflow across app instances. Cognito changes survive a rollback.
      const lockKey = JSON.stringify([
        "public-patient-provisioning",
        poolId,
        sub,
      ]);
      stage = "database-lock-timeout-setting";
      await tx.execute(sql`SET LOCAL lock_timeout = '3s'`);
      stage = "database-advisory-lock";
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`,
      );
      stage = "database-state-read";
      const result = await tx.execute<{
        completed: boolean;
        hasProfile: boolean;
      }>(sql`
      SELECT EXISTS (SELECT 1 FROM public.public_patient_provisioning
        WHERE user_pool_id = ${poolId} AND cognito_sub = ${sub}) AS completed,
        EXISTS (SELECT 1 FROM users WHERE cognito_sub = ${sub}) AS "hasProfile"
    `);
      const state = result.rows[0];
      if (!state) {
        logProvisioningFailure(stage, "PROVISIONING_STATE_MISSING");
        stage = undefined;
        throw new Error("Patient provisioning state is unavailable");
      }
      // The caller records Cognito failures inside the transaction callback.
      stage = undefined;
      const outcome = await run(state, async () => {
        stage = "database-completion-write";
        await tx.execute(sql`INSERT INTO public.public_patient_provisioning (user_pool_id, cognito_sub)
        VALUES (${poolId}, ${sub}) ON CONFLICT DO NOTHING`);
      });
      stage = "database-commit";
      return outcome;
    });
  } catch (error) {
    if (stage) logProvisioningError(stage, error);
    throw error;
  }
}
