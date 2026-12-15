import { sql } from "drizzle-orm";
import {
  check,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { glucoseContextEnum } from "./enums";
import { patientProfiles } from "./patient-profiles";

export const glucoseReadings = pgTable(
  "glucose_readings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patientProfiles.id, {
        onDelete: "no action",
        onUpdate: "no action",
      }),
    glucoseMgDl: numeric("glucose_mg_dl", { precision: 7, scale: 2 }).notNull(),
    context: glucoseContextEnum("context").notNull(),
    measuredAt: timestamp("measured_at", { withTimezone: true }).notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_glucose_patient_time").on(
      table.patientId,
      table.measuredAt.desc(),
    ),
    check("chk_glucose_readings_positive", sql`(${table.glucoseMgDl} > 0)`),
  ],
);
export type GlucoseReading = typeof glucoseReadings.$inferSelect;
export type NewGlucoseReading = typeof glucoseReadings.$inferInsert;
