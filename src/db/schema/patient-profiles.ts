import { sql } from "drizzle-orm";
import {
  check,
  date,
  numeric,
  pgTable,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { diabetesTypeEnum } from "./enums";
import { users } from "./users";

export const patientProfiles = pgTable(
  "patient_profiles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .unique()
      .references(() => users.id, {
        onDelete: "no action",
        onUpdate: "no action",
      }),
    dateOfBirth: date("date_of_birth"),
    diabetesType: diabetesTypeEnum("diabetes_type")
      .notNull()
      .default("UNKNOWN"),
    diagnosisDate: date("diagnosis_date"),
    heightCm: numeric("height_cm", { precision: 5, scale: 2 }),
    weightKg: numeric("weight_kg", { precision: 6, scale: 2 }),
    targetGlucoseMin: numeric("target_glucose_min", { precision: 7, scale: 2 }),
    targetGlucoseMax: numeric("target_glucose_max", { precision: 7, scale: 2 }),
    onboardingCompletedAt: timestamp("onboarding_completed_at", {
      withTimezone: true,
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("chk_patient_profiles_height_positive", sql`(${table.heightCm} > 0)`),
    check("chk_patient_profiles_weight_positive", sql`(${table.weightKg} > 0)`),
    check(
      "chk_patient_profiles_glucose_targets",
      sql`( (${table.targetGlucoseMin} IS NULL AND ${table.targetGlucoseMax} IS NULL) OR (${table.targetGlucoseMin} IS NOT NULL AND ${table.targetGlucoseMax} IS NOT NULL AND ${table.targetGlucoseMin} > 0 AND ${table.targetGlucoseMax} > ${table.targetGlucoseMin}) )`,
    ),
    check(
      "chk_patient_profiles_diagnosis_date",
      sql`(${table.diagnosisDate} IS NULL OR ${table.dateOfBirth} IS NULL OR ${table.diagnosisDate} >= ${table.dateOfBirth})`,
    ),
    check(
      "chk_patient_profiles_onboarding_birth_date",
      sql`(${table.onboardingCompletedAt} IS NULL OR ${table.dateOfBirth} IS NOT NULL)`,
    ),
  ],
);
export type PatientProfile = typeof patientProfiles.$inferSelect;
export type NewPatientProfile = typeof patientProfiles.$inferInsert;
