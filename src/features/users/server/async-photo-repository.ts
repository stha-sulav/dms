import "server-only";

import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import {
  profilePhotoState as states,
  profilePhotoUploads as uploads,
} from "@/db/schema/profile-photos";
import { withProfilePhotoOwner } from "./profile-photo-repository";

type Upload = typeof uploads.$inferSelect;
type Tx = Parameters<Parameters<typeof import("@/db").db.transaction>[0]>[0];
const pending = ["STAGING", "PROCESSING"] as const;
const expiresAfterMinutes = 15;

async function advance(tx: Tx, userId: string, removing: boolean) {
  const [head] = await tx
    .insert(states)
    .values({
      userId,
      generation: BigInt(1),
      mode: removing ? "CLEARED" : "LEGACY",
    })
    .onConflictDoUpdate({
      target: states.userId,
      set: {
        generation: sql`${states.generation} + 1`,
        ...(removing && { mode: "CLEARED" as const, activeUploadId: null }),
      },
    })
    .returning();
  await tx
    .update(uploads)
    .set({
      status: removing ? "CANCELLED" : "SUPERSEDED",
      updatedAt: sql`now()`,
    })
    .where(and(eq(uploads.userId, userId), inArray(uploads.status, pending)));
  return head;
}

export function reservePhoto(
  userId: string,
  subject: string,
  format: Upload["format"],
  sha256: string,
) {
  return withProfilePhotoOwner(userId, subject, async (tx) => {
    const head = await advance(tx, userId, false);
    const [upload] = await tx
      .insert(uploads)
      .values({
        id: randomUUID(),
        userId,
        generation: head.generation,
        format,
        sha256,
        status: "STAGING",
        expiresAt: sql`now() + ${expiresAfterMinutes} * interval '1 minute'`,
      })
      .returning();
    return upload;
  });
}

export function removeAsyncPhoto(userId: string, subject: string) {
  return withProfilePhotoOwner(userId, subject, (tx) =>
    advance(tx, userId, true),
  );
}

export async function readPhotoState(userId: string) {
  const { db } = await import("@/db");
  const [row] = await db
    .select({ head: states, latest: uploads })
    .from(states)
    .leftJoin(
      uploads,
      and(
        eq(uploads.userId, states.userId),
        eq(uploads.generation, states.generation),
      ),
    )
    .where(eq(states.userId, userId));
  return row;
}

export async function readActivePhoto(userId: string) {
  const { db } = await import("@/db");
  const [row] = await db
    .select({ mode: states.mode, id: uploads.id, format: uploads.format })
    .from(states)
    .leftJoin(
      uploads,
      and(
        eq(uploads.userId, states.userId),
        eq(uploads.id, states.activeUploadId),
        eq(uploads.status, "PROMOTED"),
      ),
    )
    .where(eq(states.userId, userId));
  return row;
}

export async function recordPhotoSource(
  upload: Upload,
  source: { sourceETag: string; sourceVersion?: string },
) {
  const { db } = await import("@/db");
  const [updated] = await db
    .update(uploads)
    .set({
      ...source,
      status: "PROCESSING",
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(uploads.userId, upload.userId),
        eq(uploads.id, upload.id),
        eq(uploads.status, "STAGING"),
        gt(uploads.expiresAt, sql`now()`),
      ),
    )
    .returning();
  return updated;
}

export async function finishUnsuccessfulPhoto(
  upload: Upload,
  status: "FAILED" | "EXPIRED",
) {
  const { db } = await import("@/db");
  await db
    .update(uploads)
    .set({ status, updatedAt: sql`now()` })
    .where(
      and(
        eq(uploads.userId, upload.userId),
        eq(uploads.id, upload.id),
        eq(uploads.status, upload.status),
        inArray(uploads.status, pending),
        status === "EXPIRED" ? sql`${uploads.expiresAt} <= now()` : undefined,
      ),
    );
}

export async function promotePhoto(upload: Upload, subject: string) {
  return withProfilePhotoOwner(upload.userId, subject, async (tx) => {
    const [head] = await tx
      .select()
      .from(states)
      .where(eq(states.userId, upload.userId))
      .for("update");
    if (head?.generation !== upload.generation) return false;
    if (head.activeUploadId === upload.id) return true;
    const [promoted] = await tx
      .update(uploads)
      .set({ status: "PROMOTED", updatedAt: sql`now()` })
      .where(
        and(
          eq(uploads.userId, upload.userId),
          eq(uploads.id, upload.id),
          eq(uploads.status, "PROCESSING"),
          eq(uploads.sourceETag, upload.sourceETag ?? ""),
          upload.sourceVersion === null
            ? isNull(uploads.sourceVersion)
            : eq(uploads.sourceVersion, upload.sourceVersion),
          gt(uploads.expiresAt, sql`now()`),
        ),
      )
      .returning({ id: uploads.id });
    if (!promoted) return false;
    await tx
      .update(states)
      .set({ activeUploadId: upload.id, mode: "RESIZED" })
      .where(eq(states.userId, upload.userId));
    return true;
  });
}
