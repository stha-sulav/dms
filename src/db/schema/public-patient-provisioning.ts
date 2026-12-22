import {
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const publicPatientProvisioning = pgTable(
  "public_patient_provisioning",
  {
    userPoolId: text("user_pool_id").notNull(),
    cognitoSub: uuid("cognito_sub").notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      name: "public_patient_provisioning_pkey",
      columns: [table.userPoolId, table.cognitoSub],
    }),
  ],
);
