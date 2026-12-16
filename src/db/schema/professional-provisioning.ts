import { sql } from "drizzle-orm";
import {
  check,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { users } from "./users";

export const professionalRoles = ["DOCTOR", "NUTRITIONIST"] as const;
export const provisioningStages = [
  "RESERVED",
  "ACCOUNT_CREATED",
  "GROUP_ASSIGNED",
  "READY_TO_INVITE",
  "INVITATION_ACCEPTED",
] as const;
export const provisioningWrites = ["create", "group", "invite"] as const;

export const professionalProvisioningOperations = pgTable(
  "professional_provisioning_operations",
  {
    id: uuid("id").primaryKey(),
    userPoolId: varchar("user_pool_id", { length: 128 }).notNull(),
    normalizedEmail: varchar("normalized_email", { length: 255 }).notNull(),
    requestedRole: text("requested_role", {
      enum: professionalRoles,
    }).notNull(),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id),
    requestedFullName: varchar("requested_full_name", { length: 150 }),
    cognitoUsername: varchar("cognito_username", { length: 128 }),
    cognitoSub: uuid("cognito_sub"),
    stage: text("stage", { enum: provisioningStages })
      .notNull()
      .default("RESERVED"),
    pendingWrite: text("pending_write", { enum: provisioningWrites }),
    lastErrorCode: varchar("last_error_code", { length: 48 }),
    reviewRequired: timestamp("review_required_at", { withTimezone: true }),
    claimId: uuid("claim_id"),
    claimExpiresAt: timestamp("claim_expires_at", { withTimezone: true }),
    lastInvitationAttemptAt: timestamp("last_invitation_attempt_at", {
      withTimezone: true,
    }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("uq_professional_pool_email").on(t.userPoolId, t.normalizedEmail),
    unique("uq_professional_pool_subject").on(t.userPoolId, t.cognitoSub),
    unique("uq_professional_pool_username").on(t.userPoolId, t.cognitoUsername),
    check(
      "chk_professional_role",
      sql`${t.requestedRole} IN ('DOCTOR', 'NUTRITIONIST')`,
    ),
    check(
      "chk_professional_email",
      sql`${t.normalizedEmail} = lower(btrim(${t.normalizedEmail})) AND position('@' in ${t.normalizedEmail}) > 1`,
    ),
    check(
      "chk_professional_stage",
      sql`${t.stage} IN ('RESERVED', 'ACCOUNT_CREATED', 'GROUP_ASSIGNED', 'READY_TO_INVITE', 'INVITATION_ACCEPTED')`,
    ),
    check(
      "chk_professional_identity",
      sql`(
      (${t.stage} = 'RESERVED' AND ${t.cognitoSub} IS NULL AND ${t.cognitoUsername} IS NULL AND ${t.requestedFullName} IS NOT NULL AND btrim(${t.requestedFullName}) <> '') OR
      (${t.stage} <> 'RESERVED' AND ${t.cognitoSub} IS NOT NULL AND ${t.cognitoUsername} IS NOT NULL AND ${t.requestedFullName} IS NULL)
    )`,
    ),
    check(
      "chk_professional_claim",
      sql`(${t.claimId} IS NULL) = (${t.claimExpiresAt} IS NULL)`,
    ),
    check(
      "chk_professional_completion",
      sql`(${t.stage} = 'INVITATION_ACCEPTED') = (${t.completedAt} IS NOT NULL) AND (${t.completedAt} IS NULL OR ${t.lastInvitationAttemptAt} IS NOT NULL)`,
    ),
    check(
      "chk_professional_pending_write",
      sql`${t.pendingWrite} IS NULL OR
      (${t.pendingWrite} = 'create' AND ${t.stage} = 'RESERVED') OR
      (${t.pendingWrite} = 'group' AND ${t.stage} = 'ACCOUNT_CREATED') OR
      (${t.pendingWrite} = 'invite' AND ${t.stage} IN ('READY_TO_INVITE', 'INVITATION_ACCEPTED') AND ${t.lastInvitationAttemptAt} IS NOT NULL)`,
    ),
  ],
);

export const professionalVerificationContexts = pgTable(
  "professional_verification_contexts",
  {
    id: uuid("id")
      .primaryKey()
      .references(() => professionalProvisioningOperations.id),
    handleDigest: varchar("handle_digest", { length: 64 }).unique(),
    encryptedTokens: text("encrypted_tokens"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastCodeAttemptAt: timestamp("last_code_attempt_at", {
      withTimezone: true,
    }),
    verifyAttempts: timestamp("last_verify_attempt_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "chk_professional_verification_credentials",
      sql`(${t.handleDigest} IS NULL) = (${t.encryptedTokens} IS NULL)`,
    ),
  ],
);
