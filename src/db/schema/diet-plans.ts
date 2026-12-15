import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { dietPlanStatusEnum } from "./enums";
import { patientProfiles } from "./patient-profiles";
import { users } from "./users";

export const dietPlans = pgTable(
  "diet_plans",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patientProfiles.id, {
        onDelete: "no action",
        onUpdate: "no action",
      }),
    nutritionistId: uuid("nutritionist_id")
      .notNull()
      .references(() => users.id, {
        onDelete: "no action",
        onUpdate: "no action",
      }),
    title: varchar("title", { length: 200 }).notNull(),
    description: text("description"),
    dailyCalorieTarget: numeric("daily_calorie_target", {
      precision: 8,
      scale: 2,
    }),
    dailyCarbTargetG: numeric("daily_carb_target_g", {
      precision: 8,
      scale: 2,
    }),
    startDate: date("start_date").notNull(),
    endDate: date("end_date"),
    status: dietPlanStatusEnum("status").notNull().default("DRAFT"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_diet_patient_status").on(table.patientId, table.status),
    index("idx_diet_nutritionist").on(table.nutritionistId),
    check(
      "chk_diet_plans_title_not_blank",
      sql`${table.title} ~ '[^[:space:]]'`,
    ),
    check("chk_diet_plans_calories", sql`(${table.dailyCalorieTarget} > 0)`),
    check("chk_diet_plans_carbs", sql`(${table.dailyCarbTargetG} >= 0)`),
    check(
      "chk_diet_plans_dates",
      sql`(${table.endDate} IS NULL OR ${table.endDate} >= ${table.startDate})`,
    ),
  ],
);
export type DietPlan = typeof dietPlans.$inferSelect;
export type NewDietPlan = typeof dietPlans.$inferInsert;
