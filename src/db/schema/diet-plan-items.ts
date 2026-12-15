import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { dietPlans } from "./diet-plans";
import { mealTypeEnum } from "./enums";

export const dietPlanItems = pgTable(
  "diet_plan_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    dietPlanId: uuid("diet_plan_id")
      .notNull()
      .references(() => dietPlans.id, {
        onDelete: "no action",
        onUpdate: "no action",
      }),
    dayNumber: integer("day_number").notNull(),
    mealType: mealTypeEnum("meal_type").notNull(),
    foodName: varchar("food_name", { length: 255 }).notNull(),
    portion: varchar("portion", { length: 100 }),
    calories: numeric("calories", { precision: 8, scale: 2 }),
    carbohydratesG: numeric("carbohydrates_g", { precision: 8, scale: 2 }),
    proteinG: numeric("protein_g", { precision: 8, scale: 2 }),
    fatG: numeric("fat_g", { precision: 8, scale: 2 }),
    instructions: text("instructions"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_diet_items_plan_day").on(table.dietPlanId, table.dayNumber),
    check(
      "chk_diet_plan_items_food_not_blank",
      sql`${table.foodName} ~ '[^[:space:]]'`,
    ),
    check("chk_diet_plan_items_day", sql`(${table.dayNumber} > 0)`),
    check("chk_diet_plan_items_calories", sql`(${table.calories} >= 0)`),
    check("chk_diet_plan_items_carbs", sql`(${table.carbohydratesG} >= 0)`),
    check("chk_diet_plan_items_protein", sql`(${table.proteinG} >= 0)`),
    check("chk_diet_plan_items_fat", sql`(${table.fatG} >= 0)`),
  ],
);
export type DietPlanItem = typeof dietPlanItems.$inferSelect;
export type NewDietPlanItem = typeof dietPlanItems.$inferInsert;
