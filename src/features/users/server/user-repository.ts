import "server-only";

import { eq } from "drizzle-orm";
import type { db } from "@/db";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { type User, users } from "@/db/schema/users";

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
        async ensurePatientProfile(userId) {
          await tx
            .insert(patientProfiles)
            .values({ userId })
            .onConflictDoNothing({ target: patientProfiles.userId });
        },
      });
    },
    { isolationLevel: "read committed" },
  );
}
