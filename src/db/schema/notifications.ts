import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { notificationStatusEnum, notificationTypeEnum } from "./enums";
import { users } from "./users";

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, {
        onDelete: "no action",
        onUpdate: "no action",
      }),
    type: notificationTypeEnum("type").notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    message: text("message").notNull(),
    status: notificationStatusEnum("status").notNull().default("PENDING"),
    deduplicationKey: varchar("deduplication_key", { length: 255 }).unique(),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    readAt: timestamp("read_at", { withTimezone: true }),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_notifications_user_time").on(
      table.userId,
      table.createdAt.desc(),
    ),
    index("idx_notifications_unread")
      .on(table.userId, table.createdAt.desc())
      .where(sql`${table.readAt} IS NULL`),
    index("idx_notifications_pending")
      .on(table.scheduledAt)
      .where(sql`${table.status} = 'PENDING'`),
    check(
      "chk_notifications_title_not_blank",
      sql`${table.title} ~ '[^[:space:]]'`,
    ),
    check(
      "chk_notifications_message_not_blank",
      sql`${table.message} ~ '[^[:space:]]'`,
    ),
    check(
      "chk_notifications_sent_at",
      sql`(${table.status} <> 'SENT' OR ${table.sentAt} IS NOT NULL)`,
    ),
  ],
);
export type Notification = typeof notifications.$inferSelect;
export type NewNotification = typeof notifications.$inferInsert;
