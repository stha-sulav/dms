import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  pgTable,
  text,
  time,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { prescriptionStatusEnum } from "./enums";
import { patientProfiles } from "./patient-profiles";
import { users } from "./users";

export const prescriptions = pgTable(
  "prescriptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patientProfiles.id, {
        onDelete: "no action",
        onUpdate: "no action",
      }),
    doctorId: uuid("doctor_id")
      .notNull()
      .references(() => users.id, {
        onDelete: "no action",
        onUpdate: "no action",
      }),
    medicationName: varchar("medication_name", { length: 255 }).notNull(),
    dosage: varchar("dosage", { length: 100 }).notNull(),
    frequency: varchar("frequency", { length: 150 }).notNull(),
    instructions: text("instructions"),
    reminderTimes: time("reminder_times")
      .array()
      .notNull()
      .default(sql`'{}'::time[]`),
    startDate: date("start_date").notNull(),
    endDate: date("end_date"),
    status: prescriptionStatusEnum("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_prescriptions_patient_status").on(table.patientId, table.status),
    index("idx_prescriptions_doctor").on(table.doctorId),
    check(
      "chk_prescriptions_medication_not_blank",
      sql`${table.medicationName} ~ '[^[:space:]]'`,
    ),
    check(
      "chk_prescriptions_dosage_not_blank",
      sql`${table.dosage} ~ '[^[:space:]]'`,
    ),
    check(
      "chk_prescriptions_frequency_not_blank",
      sql`${table.frequency} ~ '[^[:space:]]'`,
    ),
    check(
      "chk_prescriptions_dates",
      sql`(${table.endDate} IS NULL OR ${table.endDate} >= ${table.startDate})`,
    ),
    check(
      "chk_prescriptions_reminder_times",
      sql`(array_position(${table.reminderTimes}, NULL) IS NULL)`,
    ),
  ],
);
export type Prescription = typeof prescriptions.$inferSelect;
export type NewPrescription = typeof prescriptions.$inferInsert;
