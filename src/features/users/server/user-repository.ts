import "server-only";

import { eq, sql } from "drizzle-orm";
import type { db } from "@/db";
import { type User, users } from "@/db/schema/users";

export type ApplicationUser = Pick<
  User,
  "id" | "cognitoSub" | "fullName" | "email" | "role" | "status" | "timezone"
>;

const userColumns = {
  id: users.id,
  cognitoSub: users.cognitoSub,
  fullName: users.fullName,
  email: users.email,
  role: users.role,
  status: users.status,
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
  findEmailOwner(email: string): Promise<string | undefined>;
  createPublicPatient(
    identity: Pick<ApplicationUser, "cognitoSub" | "email" | "fullName">,
  ): Promise<ApplicationUser | undefined>;
  updateEmail(sub: string, email: string): Promise<ApplicationUser | undefined>;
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
        async findEmailOwner(email) {
          const [owner] = await tx
            .select({ cognitoSub: users.cognitoSub })
            .from(users)
            .where(sql`lower(${users.email}) = lower(${email})`);
          return owner?.cognitoSub;
        },
        async createPublicPatient(identity) {
          const [user] = await tx
            .insert(users)
            .values({
              cognitoSub: identity.cognitoSub,
              email: identity.email,
              fullName: identity.fullName,
              role: "PATIENT",
            })
            .onConflictDoNothing()
            .returning(userColumns);
          return user;
        },
        async updateEmail(sub, email) {
          const [user] = await tx
            .update(users)
            .set({ email })
            .where(eq(users.cognitoSub, sub))
            .returning(userColumns);
          return user;
        },
      });
    },
    { isolationLevel: "read committed" },
  );
}
