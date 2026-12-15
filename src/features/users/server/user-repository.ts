import "server-only";

import { eq, sql } from "drizzle-orm";
import type { db } from "@/db";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { type User, users } from "@/db/schema/users";
import type { ApplicationRole } from "@/features/authorization/role-policy";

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
  createProfile(
    identity: { cognitoSub: string; fullName: string },
    claims: { email: string; role: ApplicationRole },
  ): Promise<ApplicationUser | undefined>;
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
        async createProfile(identity, claims) {
          const legacy = await tx.execute(sql`
              SELECT attname FROM pg_attribute
              WHERE attrelid = 'users'::regclass AND NOT attisdropped
                AND attname IN ('email', 'role', 'status')
            `);
          if (legacy.rows.length === 3) {
            const inserted = await tx.execute<ApplicationUser>(sql`
                INSERT INTO users (cognito_sub, full_name, email, role)
                VALUES (${identity.cognitoSub}, ${identity.fullName}, ${claims.email}, ${claims.role})
                ON CONFLICT (cognito_sub) DO NOTHING
                RETURNING id, cognito_sub AS "cognitoSub", full_name AS "fullName", timezone
              `);
            return inserted.rows[0];
          }
          if (legacy.rows.length !== 0)
            throw new Error("Unexpected users schema for profile creation");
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
