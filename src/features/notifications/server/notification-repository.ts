import "server-only";

import { and, count, desc, eq, isNull, sql } from "drizzle-orm";
import { notifications } from "@/db/schema/notifications";
import type { ApplicationRole } from "@/features/authorization/role-policy";
import {
  getPermissionAccess,
  requirePermission,
} from "@/features/authorization/server/authorization";
import type { NotificationChange } from "../notification-feed";
import { notificationPreview } from "../notification-previews";

const PAGE_SIZE = 20;
const PREVIEW_SIZE = 5;
const permission = "notifications:access-own";

function visibleTo(recipientId: string, role: ApplicationRole) {
  return and(
    eq(notifications.userId, recipientId),
    eq(notifications.status, "SENT"),
    isNull(notifications.dismissedAt),
    role === "ADMIN"
      ? undefined
      : sql`not coalesce(starts_with(${notifications.deduplicationKey}, 'dms-app:USER_FIRST_LOGIN:'), false)`,
  );
}

type Database = typeof import("@/db").db;

function readVisible(
  db: Pick<Database, "select">,
  recipientId: string,
  role: ApplicationRole,
  limit: number,
  offset: number,
) {
  return db
    .select({
      id: notifications.id,
      type: notifications.type,
      createdAt: notifications.createdAt,
      readAt: notifications.readAt,
      deduplicationKey: notifications.deduplicationKey,
      onboardingMessage:
        role === "ADMIN"
          ? sql<string | null>`
        case when ${notifications.type} = 'SYSTEM'
          and starts_with(${notifications.deduplicationKey}, 'dms-app:USER_FIRST_LOGIN:')
          then ${notifications.message} end
      `
          : sql<null>`null`,
    })
    .from(notifications)
    .where(visibleTo(recipientId, role))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(limit)
    .offset(offset);
}

function toItems(rows: Awaited<ReturnType<typeof readVisible>>) {
  return rows.map(
    ({ id, type, createdAt, readAt, deduplicationKey, onboardingMessage }) => ({
      id,
      ...notificationPreview(type, deduplicationKey, onboardingMessage),
      createdAt: createdAt.toISOString(),
      unread: readAt === null,
    }),
  );
}

function toPage(rows: Awaited<ReturnType<typeof readVisible>>, page: number) {
  return {
    page,
    items: toItems(rows.slice(0, PAGE_SIZE)),
    hasNext: rows.length > PAGE_SIZE,
  };
}

export async function readMyNotifications(page: number) {
  const access = await getPermissionAccess(permission);
  if (access.status !== "allowed") return access;
  const { db } = await import("@/db");
  const rows = await readVisible(
    db,
    access.user.id,
    access.role,
    PAGE_SIZE + 1,
    (page - 1) * PAGE_SIZE,
  );
  return {
    status: "ready",
    inbox: toPage(rows, page),
  } as const;
}

export async function readMyNotificationFeed(page?: number) {
  const access = await getPermissionAccess(permission);
  if (access.status !== "allowed") return access;
  const { db } = await import("@/db");
  const recipientId = access.user.id;
  return db.transaction(
    async (tx) => {
      const [{ unreadCount }] = await tx
        .select({ unreadCount: count() })
        .from(notifications)
        .where(
          and(
            visibleTo(recipientId, access.role),
            isNull(notifications.readAt),
          ),
        );
      const rows = await readVisible(
        tx,
        recipientId,
        access.role,
        page === 1 ? PAGE_SIZE + 1 : PREVIEW_SIZE,
        0,
      );
      const inboxRows =
        page && page > 1
          ? await readVisible(
              tx,
              recipientId,
              access.role,
              PAGE_SIZE + 1,
              (page - 1) * PAGE_SIZE,
            )
          : rows;
      return {
        status: "ready",
        feed: {
          items: toItems(rows.slice(0, PREVIEW_SIZE)),
          unreadCount,
          ...(page ? { inbox: toPage(inboxRows, page) } : {}),
        },
      } as const;
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export async function updateMyNotifications(change: NotificationChange) {
  const recipient = await requirePermission(permission);
  const { db } = await import("@/db");
  const visible = visibleTo(recipient.id, recipient.role);
  if (change.type === "read-all") {
    await db
      .update(notifications)
      .set({ readAt: sql`now()` })
      .where(and(visible, isNull(notifications.readAt)));
    return true;
  }
  const updated = await db
    .update(notifications)
    .set(
      change.type === "dismiss"
        ? { dismissedAt: sql`now()` }
        : { readAt: sql`coalesce(${notifications.readAt}, now())` },
    )
    .where(and(visible, eq(notifications.id, change.id)))
    .returning({ id: notifications.id });
  return updated.length === 1;
}
