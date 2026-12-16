import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { assignmentStatusEnum, careScopeEnum } from "./enums";
import { patientProfiles } from "./patient-profiles";
import { users } from "./users";

export const careAssignments = pgTable(
  "care_assignments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patientProfiles.id, {
        onDelete: "no action",
        onUpdate: "no action",
      }),
    providerId: uuid("provider_id")
      .notNull()
      .references(() => users.id, {
        onDelete: "no action",
        onUpdate: "no action",
      }),
    status: assignmentStatusEnum("status").notNull().default("PENDING"),
    careScope: careScopeEnum("care_scope"),
    assignedAt: timestamp("assigned_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("uq_care_current_assignment")
      .on(table.patientId, table.providerId)
      .where(sql`${table.status} IN ('PENDING', 'ACTIVE')`),
    index("idx_care_provider_status").on(table.providerId, table.status),
    index("idx_care_patient_status").on(table.patientId, table.status),
    check(
      "chk_care_assignments_revocation_status",
      sql`( (${table.status} = 'REVOKED' AND ${table.revokedAt} IS NOT NULL) OR (${table.status} <> 'REVOKED' AND ${table.revokedAt} IS NULL) )`,
    ),
    check(
      "chk_care_assignments_revocation_date",
      sql`${table.revokedAt} IS NULL OR ${table.revokedAt} >= ${table.assignedAt}`,
    ),
  ],
);
export type CareAssignment = typeof careAssignments.$inferSelect;
export type NewCareAssignment = typeof careAssignments.$inferInsert;
