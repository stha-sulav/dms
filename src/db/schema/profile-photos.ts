import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  pgTable,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { users } from "./users";

export const profilePhotoUploads = pgTable(
  "profile_photo_uploads",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    generation: bigint("generation", { mode: "bigint" }).notNull(),
    format: varchar("format", { length: 4 })
      .$type<"jpg" | "png" | "webp">()
      .notNull(),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    sourceETag: varchar("source_etag", { length: 64 }),
    sourceVersion: varchar("source_version", { length: 1024 }),
    status: varchar("status", { length: 12 })
      .$type<
        | "STAGING"
        | "PROCESSING"
        | "PROMOTED"
        | "SUPERSEDED"
        | "CANCELLED"
        | "FAILED"
        | "EXPIRED"
      >()
      .notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("profile_photo_upload_owner_id_unique").on(t.userId, t.id),
    unique("profile_photo_upload_generation_unique").on(t.userId, t.generation),
    index("idx_profile_photo_upload_expiry").on(t.status, t.expiresAt),
    check("chk_photo_upload_generation", sql`${t.generation} > 0`),
    check("chk_photo_upload_format", sql`${t.format} IN ('jpg','png','webp')`),
    check("chk_photo_upload_sha256", sql`${t.sha256} ~ '^[a-f0-9]{64}$'`),
    check(
      "chk_photo_upload_status",
      sql`${t.status} IN ('STAGING','PROCESSING','PROMOTED','SUPERSEDED','CANCELLED','FAILED','EXPIRED')`,
    ),
    check(
      "chk_photo_upload_source",
      sql`${t.status} NOT IN ('PROCESSING','PROMOTED') OR ${t.sourceETag} IS NOT NULL`,
    ),
  ],
);

export const profilePhotoState = pgTable(
  "profile_photo_state",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id),
    generation: bigint("generation", { mode: "bigint" }).notNull(),
    mode: varchar("mode", { length: 8 })
      .$type<"LEGACY" | "RESIZED" | "CLEARED">()
      .notNull(),
    activeUploadId: uuid("active_upload_id"),
  },
  (t) => [
    foreignKey({
      name: "profile_photo_state_active_owner_fk",
      columns: [t.userId, t.activeUploadId],
      foreignColumns: [profilePhotoUploads.userId, profilePhotoUploads.id],
    }),
    check("chk_photo_state_generation", sql`${t.generation} > 0`),
    check(
      "chk_photo_state_mode",
      sql`${t.mode} IN ('LEGACY','RESIZED','CLEARED') AND ((${t.mode} = 'RESIZED') = (${t.activeUploadId} IS NOT NULL))`,
    ),
  ],
);
