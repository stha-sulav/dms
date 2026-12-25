import "server-only";

import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { notifications } from "@/db/schema/notifications";
import {
  getPermissionAccess,
  requirePermission,
} from "@/features/authorization/server/authorization";

const PAGE_SIZE = 20;
const permission = "notifications:access-own";

function deliveredTo(recipientId: string) {
  return and(
    eq(notifications.userId, recipientId),
    eq(notifications.status, "SENT"),
  );
}

export async function readMyNotifications(page: number) {
  const access = await getPermissionAccess(permission);
  if (access.status !== "allowed") return access;
  const { db } = await import("@/db");
  const rows = await db
    .select({
      id: notifications.id,
      type: notifications.type,
      createdAt: notifications.createdAt,
      readAt: notifications.readAt,
      deduplicationKey: notifications.deduplicationKey,
    })
    .from(notifications)
    .where(deliveredTo(access.user.id))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(PAGE_SIZE + 1)
    .offset((page - 1) * PAGE_SIZE);
  return {
    status: "ready",
    rows: rows.slice(0, PAGE_SIZE),
    hasNext: rows.length > PAGE_SIZE,
  } as const;
}

export async function markMyNotificationRead(id: string) {
  const recipient = await requirePermission(permission);
  const { db } = await import("@/db");
  await db
    .update(notifications)
    .set({ readAt: sql`now()` })
    .where(
      and(
        deliveredTo(recipient.id),
        eq(notifications.id, id),
        isNull(notifications.readAt),
      ),
    );
}
