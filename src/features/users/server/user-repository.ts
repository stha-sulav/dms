import "server-only";

import { and, eq, sql } from "drizzle-orm";
import type { db } from "@/db";
import { type User, users } from "@/db/schema/users";
import { onboardingCutover } from "@/features/notifications/server/notification-capture";
import { ensurePatientProfile } from "@/features/patients/server/patient-profile-repository";

export type ApplicationUser = Pick<
  User,
  "id" | "cognitoSub" | "fullName" | "timezone" | "photoObjectKey"
> & { notificationOnboardingCutover?: Date | null };

const userColumns = {
  id: users.id,
  cognitoSub: users.cognitoSub,
  fullName: users.fullName,
  timezone: users.timezone,
  photoObjectKey: users.photoObjectKey,
};

function selectBySubject(connection: Pick<typeof db, "select">, sub: string) {
  return connection
    .select({
      ...userColumns,
      ...(onboardingCutover() && {
        notificationOnboardingCutover: users.notificationOnboardingCutover,
      }),
    })
    .from(users)
    .where(eq(users.cognitoSub, sub));
}

export async function findUserByCognitoSub(
  sub: string,
): Promise<ApplicationUser | undefined> {
  const { db } = await import("@/db");
  const [user] = await selectBySubject(db, sub);
  return user;
}

export async function updateUserProfile(
  identity: { id: string; sub: string },
  { fullName }: Pick<ApplicationUser, "fullName">,
): Promise<boolean> {
  const { db } = await import("@/db");
  const [updated] = await db
    .update(users)
    .set({ fullName })
    .where(and(eq(users.id, identity.id), eq(users.cognitoSub, identity.sub)))
    .returning({ id: users.id });
  return updated !== undefined;
}

export async function projectCognitoName(
  identity: { id: string; sub: string },
  readCurrentName: () => Promise<string | undefined>,
) {
  const { db } = await import("@/db");
  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL statement_timeout = '3s'`);
    await tx.execute(sql`SET LOCAL idle_in_transaction_session_timeout = '8s'`);
    const owner = and(
      eq(users.id, identity.id),
      eq(users.cognitoSub, identity.sub),
    );
    const [user] = await tx
      .select({ fullName: users.fullName })
      .from(users)
      .where(owner)
      .for("update");
    if (!user) return "row-missing";

    // Read Cognito after acquiring the lock so a delayed request cannot
    // project a snapshot captured before another projection committed.
    const name = await readCurrentName();
    if (name === undefined) return "unconfirmed";
    if (user.fullName === name) return "current";

    const [updated] = await tx
      .update(users)
      .set({ fullName: name })
      .where(and(owner, eq(users.fullName, user.fullName)))
      .returning({ id: users.id });
    return updated ? "updated" : "row-not-updated";
  });
}

export interface UserSynchronizationQueries {
  lockUserByCognitoSub(sub: string): Promise<ApplicationUser | undefined>;
  createProfile(identity: {
    cognitoSub: string;
    fullName: string;
    timezone?: string;
    notificationOnboardingCutover?: Date;
  }): Promise<ApplicationUser | undefined>;
  ensurePatientProfile(userId: string): Promise<void>;
}

export async function withUserSynchronization<T>(
  synchronize: (queries: UserSynchronizationQueries) => Promise<T>,
): Promise<T> {
  const { db } = await import("@/db");
  return db.transaction(
    async (tx) => {
      return synchronize({
        async lockUserByCognitoSub(sub) {
          const [user] = await selectBySubject(tx, sub).for("update");
          return user;
        },
        async createProfile(identity) {
          const [user] = await tx
            .insert(users)
            .values(identity)
            .onConflictDoNothing({ target: users.cognitoSub })
            .returning({
              ...userColumns,
              ...(identity.notificationOnboardingCutover && {
                notificationOnboardingCutover:
                  users.notificationOnboardingCutover,
              }),
            });
          return user;
        },
        ensurePatientProfile: (userId) => ensurePatientProfile(tx, userId),
      });
    },
    { isolationLevel: "read committed" },
  );
}
