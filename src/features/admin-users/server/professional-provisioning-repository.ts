import "server-only";

import { randomUUID } from "node:crypto";
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { professionalProvisioningOperations as operations } from "@/db/schema/professional-provisioning";

export type ProvisioningOperation = typeof operations.$inferSelect;
export type ProvisioningIntent = Pick<
  typeof operations.$inferInsert,
  | "userPoolId"
  | "normalizedEmail"
  | "requestedRole"
  | "requestedBy"
  | "requestedFullName"
>;
type OperationUpdate = Partial<
  Pick<
    ProvisioningOperation,
    | "stage"
    | "pendingWrite"
    | "lastErrorCode"
    | "reviewRequired"
    | "cognitoSub"
    | "cognitoUsername"
    | "requestedFullName"
    | "completedAt"
  >
> & { markInvitationAttempt?: boolean };
export type ProvisioningDispatch = <T>(write: () => Promise<T>) => Promise<T>;

export const INVITATION_COOLDOWN_MS = 5 * 60_000;
const claimDeadline = sql`clock_timestamp() + interval '60 seconds'`;

export async function reserveProfessionalOperation(intent: ProvisioningIntent) {
  const { db } = await import("@/db");
  const [created] = await db
    .insert(operations)
    .values({ id: randomUUID(), ...intent })
    .onConflictDoNothing({
      target: [operations.userPoolId, operations.normalizedEmail],
    })
    .returning();
  if (created) return { operation: created, created: true } as const;
  const [existing] = await db
    .select()
    .from(operations)
    .where(
      and(
        eq(operations.userPoolId, intent.userPoolId),
        eq(operations.normalizedEmail, intent.normalizedEmail),
      ),
    );
  if (!existing) throw new Error("Reservation could not be resolved");
  return { operation: existing, created: false } as const;
}

export async function getProfessionalOperation(pool: string, id: string) {
  const { db } = await import("@/db");
  const [operation] = await db
    .select()
    .from(operations)
    .where(and(eq(operations.userPoolId, pool), eq(operations.id, id)));
  return operation;
}

export const PROVISIONING_PAGE_SIZE = 25;

export async function listProfessionalOperations(
  pool: string,
  before?: string,
) {
  const { db } = await import("@/db");
  return db
    .select()
    .from(operations)
    .where(
      and(
        eq(operations.userPoolId, pool),
        or(
          isNull(operations.completedAt),
          isNotNull(operations.pendingWrite),
          isNotNull(operations.reviewRequired),
          isNotNull(operations.lastErrorCode),
        ),
        before ? lt(operations.id, before) : undefined,
      ),
    )
    .orderBy(desc(operations.id))
    .limit(PROVISIONING_PAGE_SIZE + 1);
}

export async function lookupProfessionalOperations(
  pool: string,
  subjects: string[],
) {
  if (!subjects.length) return [];
  const { db } = await import("@/db");
  return db
    .select({
      id: operations.id,
      stage: operations.stage,
      pendingWrite: operations.pendingWrite,
      reviewRequired: operations.reviewRequired,
      cognitoSub: operations.cognitoSub,
      cognitoUsername: operations.cognitoUsername,
    })
    .from(operations)
    .where(
      and(
        eq(operations.userPoolId, pool),
        inArray(operations.cognitoSub, subjects),
      ),
    );
}

export async function withProfessionalClaim<T>(
  pool: string,
  id: string,
  run: (
    operation: ProvisioningOperation,
    update: (data: OperationUpdate) => Promise<ProvisioningOperation>,
    dispatch: ProvisioningDispatch,
  ) => Promise<T>,
) {
  const { db } = await import("@/db");
  const claimId = randomUUID();
  const identity = and(eq(operations.userPoolId, pool), eq(operations.id, id));
  const [claimed] = await db
    .update(operations)
    .set({ claimId, claimExpiresAt: claimDeadline })
    .where(
      and(
        identity,
        isNull(operations.reviewRequired),
        or(
          isNull(operations.claimId),
          lte(operations.claimExpiresAt, sql`clock_timestamp()`),
        ),
      ),
    )
    .returning();
  if (!claimed) return undefined;
  const ownsClaim = and(identity, eq(operations.claimId, claimId));
  try {
    const activeClaim = and(
      ownsClaim,
      gt(operations.claimExpiresAt, sql`clock_timestamp()`),
    );
    const update = async ({
      markInvitationAttempt,
      ...data
    }: OperationUpdate) => {
      const [saved] = await db
        .update(operations)
        .set({
          ...data,
          claimExpiresAt: claimDeadline,
          ...(markInvitationAttempt
            ? { lastInvitationAttemptAt: sql`clock_timestamp()` }
            : {}),
        })
        .where(
          and(
            activeClaim,
            markInvitationAttempt
              ? or(
                  isNull(operations.lastInvitationAttemptAt),
                  lte(
                    operations.lastInvitationAttemptAt,
                    sql`clock_timestamp() - (${INVITATION_COOLDOWN_MS} * interval '1 millisecond')`,
                  ),
                )
              : undefined,
          ),
        )
        .returning();
      if (!saved)
        throw new Error(
          "Provisioning claim expired or invitation cooling down",
        );
      return saved;
    };
    const dispatch: ProvisioningDispatch = (write) =>
      db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL statement_timeout = '4s'`);
        await tx.execute(
          sql`SET LOCAL idle_in_transaction_session_timeout = '10s'`,
        );
        // The attempt is already committed. This lock fences a stale worker before dispatch.
        const [active] = await tx
          .select({ id: operations.id })
          .from(operations)
          .where(and(activeClaim, isNotNull(operations.pendingWrite)))
          .for("update");
        if (!active) throw new Error("Provisioning write claim expired");
        return write();
      });
    return await run(claimed, update, dispatch);
  } finally {
    await db
      .update(operations)
      .set({ claimId: null, claimExpiresAt: null })
      .where(ownsClaim);
  }
}
