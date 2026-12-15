import { sql } from "drizzle-orm";
import {
  check,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { mealTypeEnum } from "./enums";
import { patientProfiles } from "./patient-profiles";

export const mealLogs = pgTable(
  "meal_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patientProfiles.id, {
        onDelete: "no action",
        onUpdate: "no action",
      }),
    mealType: mealTypeEnum("meal_type").notNull(),
    foodName: varchar("food_name", { length: 255 }).notNull(),
    calories: numeric("calories", { precision: 8, scale: 2 }),
    carbohydratesG: numeric("carbohydrates_g", { precision: 8, scale: 2 }),
    proteinG: numeric("protein_g", { precision: 8, scale: 2 }),
    fatG: numeric("fat_g", { precision: 8, scale: 2 }),
    consumedAt: timestamp("consumed_at", { withTimezone: true }).notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_meals_patient_time").on(
      table.patientId,
      table.consumedAt.desc(),
    ),
    check(
      "chk_meal_logs_food_not_blank",
      sql`${table.foodName} ~ '[^[:space:]]'`,
    ),
    check("chk_meal_logs_calories", sql`(${table.calories} >= 0)`),
    check("chk_meal_logs_carbs", sql`(${table.carbohydratesG} >= 0)`),
    check("chk_meal_logs_protein", sql`(${table.proteinG} >= 0)`),
    check("chk_meal_logs_fat", sql`(${table.fatG} >= 0)`),
  ],
);
export type MealLog = typeof mealLogs.$inferSelect;
export type NewMealLog = typeof mealLogs.$inferInsert;
