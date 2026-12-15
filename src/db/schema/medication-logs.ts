import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { medicationStatusEnum } from "./enums";
import { prescriptions } from "./prescriptions";

export const medicationLogs = pgTable(
  "medication_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    prescriptionId: uuid("prescription_id")
      .notNull()
      .references(() => prescriptions.id, {
        onDelete: "no action",
        onUpdate: "no action",
      }),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
    takenAt: timestamp("taken_at", { withTimezone: true }),
    status: medicationStatusEnum("status").notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("medication_logs_prescription_id_scheduled_at_key").on(
      table.prescriptionId,
      table.scheduledAt,
    ),
    index("idx_medication_scheduled_status").on(
      table.scheduledAt,
      table.status,
    ),
    check(
      "chk_medication_logs_taken_at",
      sql`( (${table.status} = 'TAKEN' AND ${table.takenAt} IS NOT NULL) OR (${table.status} <> 'TAKEN' AND ${table.takenAt} IS NULL) )`,
    ),
  ],
);
export type MedicationLog = typeof medicationLogs.$inferSelect;
export type NewMedicationLog = typeof medicationLogs.$inferInsert;
