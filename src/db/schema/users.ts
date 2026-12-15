import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { accountStatusEnum, userRoleEnum } from "./enums";

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cognitoSub: uuid("cognito_sub").notNull().unique(),
    fullName: varchar("full_name", { length: 150 }).notNull(),
    email: varchar("email", { length: 255 }).notNull(),
    phoneNumber: varchar("phone_number", { length: 25 }),
    role: userRoleEnum("role").notNull(),
    status: accountStatusEnum("status").notNull().default("ACTIVE"),
    timezone: varchar("timezone", { length: 100 }).notNull().default("UTC"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_users_email").on(sql`LOWER(${table.email})`),
    index("idx_users_role_status").on(table.role, table.status),
    check(
      "chk_users_full_name_not_blank",
      sql`${table.fullName} ~ '[^[:space:]]'`,
    ),
    check("chk_users_email_not_blank", sql`${table.email} ~ '[^[:space:]]'`),
    check(
      "chk_users_email_trimmed",
      sql`${table.email} = BTRIM(${table.email})`,
    ),
    check(
      "chk_users_phone_not_blank",
      sql`${table.phoneNumber} IS NULL OR ${table.phoneNumber} ~ '[^[:space:]]'`,
    ),
    check(
      "chk_users_timezone_not_blank",
      sql`${table.timezone} ~ '[^[:space:]]'`,
    ),
  ],
);
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
