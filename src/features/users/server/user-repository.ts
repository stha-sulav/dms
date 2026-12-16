import "server-only";

import { and, eq } from "drizzle-orm";
import type { db } from "@/db";
import { type User, users } from "@/db/schema/users";
import { ensurePatientProfile } from "@/features/patients/server/patient-profile-repository";

export type ApplicationUser = Pick<
  User,
  "id" | "cognitoSub" | "fullName" | "timezone"
>;

const userColumns = {
  id: users.id,
  cognitoSub: users.cognitoSub,
  fullName: users.fullName,
  timezone: users.timezone,
};

function selectBySubject(connection: Pick<typeof db, "select">, sub: string) {
  return connection
    .select(userColumns)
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
  { fullName, timezone }: Pick<ApplicationUser, "fullName" | "timezone">,
): Promise<boolean> {
  const { db } = await import("@/db");
  const [updated] = await db
    .update(users)
    .set({ fullName, timezone })
    .where(and(eq(users.id, identity.id), eq(users.cognitoSub, identity.sub)))
    .returning({ id: users.id });
  return updated !== undefined;
}

export interface UserSynchronizationQueries {
  lockUserByCognitoSub(sub: string): Promise<ApplicationUser | undefined>;
  createProfile(identity: {
    cognitoSub: string;
    fullName: string;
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
            .returning(userColumns);
          return user;
        },
        ensurePatientProfile: (userId) => ensurePatientProfile(tx, userId),
      });
    },
    { isolationLevel: "read committed" },
  );
}
