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
import { exerciseIntensityEnum } from "./enums";
import { patientProfiles } from "./patient-profiles";

export const exerciseLogs = pgTable(
  "exercise_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patientProfiles.id, {
        onDelete: "no action",
        onUpdate: "no action",
      }),
    activityName: varchar("activity_name", { length: 150 }).notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    intensity: exerciseIntensityEnum("intensity").notNull(),
    caloriesBurned: numeric("calories_burned", { precision: 8, scale: 2 }),
    performedAt: timestamp("performed_at", { withTimezone: true }).notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_exercise_patient_time").on(
      table.patientId,
      table.performedAt.desc(),
    ),
    check(
      "chk_exercise_logs_activity_not_blank",
      sql`${table.activityName} ~ '[^[:space:]]'`,
    ),
    check("chk_exercise_logs_duration", sql`(${table.durationMinutes} > 0)`),
    check("chk_exercise_logs_calories", sql`(${table.caloriesBurned} >= 0)`),
  ],
);
export type ExerciseLog = typeof exerciseLogs.$inferSelect;
export type NewExerciseLog = typeof exerciseLogs.$inferInsert;
