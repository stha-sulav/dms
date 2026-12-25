import "server-only";

import { and, eq, isNull } from "drizzle-orm";
import { users } from "@/db/schema/users";

export async function changeProfilePhoto(
  id: string,
  sub: string,
  expectedKey: string | null,
  key: string | null,
) {
  const { db } = await import("@/db");
  const [updated] = await db
    .update(users)
    .set({ photoObjectKey: key })
    .where(
      and(
        eq(users.id, id),
        eq(users.cognitoSub, sub),
        expectedKey === null
          ? isNull(users.photoObjectKey)
          : eq(users.photoObjectKey, expectedKey),
      ),
    )
    .returning({ id: users.id });
  return updated !== undefined;
}

export async function withProfilePhotoOwner<T>(
  id: string,
  sub: string,
  operation: (
    tx: Parameters<Parameters<typeof import("@/db").db.transaction>[0]>[0],
  ) => Promise<T>,
) {
  const { db } = await import("@/db");
  return db.transaction(async (tx) => {
    const [owner] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, id), eq(users.cognitoSub, sub)))
      .for("update");
    return owner ? operation(tx) : undefined;
  });
}
