import { sql } from "drizzle-orm";
import { check, pgTable, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cognitoSub: uuid("cognito_sub").unique(),
    fullName: varchar("full_name", { length: 150 }).notNull(),
    photoObjectKey: varchar("photo_object_key", { length: 128 }),
    timezone: varchar("timezone", { length: 100 }).notNull().default("UTC"),
    notificationOnboardingCutover: timestamp(
      "notification_onboarding_cutover",
      {
        withTimezone: true,
      },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "chk_users_full_name_not_blank",
      sql`${table.fullName} ~ '[^[:space:]]'`,
    ),
    check(
      "chk_users_timezone_not_blank",
      sql`${table.timezone} ~ '[^[:space:]]'`,
    ),
  ],
);
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
