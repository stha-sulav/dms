import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { careAssignments } from "./care-assignments";
import { users } from "./users";

export const notificationOutbox = pgTable(
  "notification_outbox",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventType: text("event_type").notNull(),
    userId: uuid("user_id"),
    assignmentId: uuid("assignment_id"),
    onboardingRole: text("onboarding_role"),
    onboardingName: varchar("onboarding_name", { length: 150 }),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    attemptId: uuid("attempt_id"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    exhaustedAt: timestamp("exhausted_at", { withTimezone: true }),
    lastFailure: text("last_failure"),
  },
  (outbox) => [
    foreignKey({
      name: "notification_outbox_user_fk",
      columns: [outbox.userId],
      foreignColumns: [users.id],
    }),
    foreignKey({
      name: "notification_outbox_assignment_fk",
      columns: [outbox.assignmentId],
      foreignColumns: [careAssignments.id],
    }),
    unique("notification_outbox_once_per_user").on(
      outbox.eventType,
      outbox.userId,
    ),
    unique("notification_outbox_once_per_assignment").on(
      outbox.eventType,
      outbox.assignmentId,
    ),
    index("idx_notification_outbox_due")
      .on(outbox.nextAttemptAt, outbox.id)
      .where(
        sql`${outbox.deliveredAt} IS NULL AND ${outbox.exhaustedAt} IS NULL`,
      ),
    check(
      "chk_notification_event_source",
      sql`
    (${outbox.eventType} = 'USER_FIRST_LOGIN' AND ${outbox.userId} IS NOT NULL AND ${outbox.assignmentId} IS NULL
      AND ${outbox.onboardingRole} IS NOT NULL AND ${outbox.onboardingRole} IN ('PATIENT','DOCTOR','NUTRITIONIST')
      AND ${outbox.onboardingName} IS NOT NULL AND ${outbox.onboardingName} ~ '[^[:space:]]')
    OR
    (${outbox.eventType} IN ('PATIENT_DOCTOR_ASSIGNED','PATIENT_NUTRITIONIST_ASSIGNED',
      'PATIENT_DOCTOR_ASSIGNMENT_REVOKED','PATIENT_NUTRITIONIST_ASSIGNMENT_REVOKED')
      AND ${outbox.assignmentId} IS NOT NULL AND ${outbox.userId} IS NULL
      AND ${outbox.onboardingRole} IS NULL AND ${outbox.onboardingName} IS NULL)
  `,
    ),
    check(
      "chk_notification_event_dispatch",
      sql`
    ${outbox.attempts} BETWEEN 0 AND 8 AND ((${outbox.attempts} = 0) = (${outbox.attemptId} IS NULL))
    AND (${outbox.publishedAt} IS NULL OR ${outbox.attemptId} IS NOT NULL)
    AND (${outbox.deliveredAt} IS NULL OR (${outbox.publishedAt} IS NOT NULL AND ${outbox.exhaustedAt} IS NULL))
    AND (${outbox.exhaustedAt} IS NULL OR ${outbox.attempts} = 8)
    AND (${outbox.lastFailure} IS NULL OR ${outbox.lastFailure} IN ('publish-unconfirmed','delivery-unconfirmed'))
  `,
    ),
  ],
);
