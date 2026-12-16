CREATE TABLE "professional_provisioning_operations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_pool_id" varchar(128) NOT NULL,
	"normalized_email" varchar(255) NOT NULL,
	"requested_role" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_full_name" varchar(150),
	"cognito_username" varchar(128),
	"cognito_sub" uuid,
	"stage" text DEFAULT 'RESERVED' NOT NULL,
	"pending_write" text,
	"last_error_code" varchar(48),
	"review_required_at" timestamp with time zone,
	"claim_id" uuid,
	"claim_expires_at" timestamp with time zone,
	"last_invitation_attempt_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_professional_pool_email" UNIQUE("user_pool_id","normalized_email"),
	CONSTRAINT "uq_professional_pool_subject" UNIQUE("user_pool_id","cognito_sub"),
	CONSTRAINT "uq_professional_pool_username" UNIQUE("user_pool_id","cognito_username"),
	CONSTRAINT "chk_professional_role" CHECK ("professional_provisioning_operations"."requested_role" IN ('DOCTOR', 'NUTRITIONIST')),
	CONSTRAINT "chk_professional_email" CHECK ("professional_provisioning_operations"."normalized_email" = lower(btrim("professional_provisioning_operations"."normalized_email")) AND position('@' in "professional_provisioning_operations"."normalized_email") > 1),
	CONSTRAINT "chk_professional_stage" CHECK ("professional_provisioning_operations"."stage" IN ('RESERVED', 'ACCOUNT_CREATED', 'GROUP_ASSIGNED', 'READY_TO_INVITE', 'INVITATION_ACCEPTED')),
	CONSTRAINT "chk_professional_identity" CHECK ((
      ("professional_provisioning_operations"."stage" = 'RESERVED' AND "professional_provisioning_operations"."cognito_sub" IS NULL AND "professional_provisioning_operations"."cognito_username" IS NULL AND "professional_provisioning_operations"."requested_full_name" IS NOT NULL AND btrim("professional_provisioning_operations"."requested_full_name") <> '') OR
      ("professional_provisioning_operations"."stage" <> 'RESERVED' AND "professional_provisioning_operations"."cognito_sub" IS NOT NULL AND "professional_provisioning_operations"."cognito_username" IS NOT NULL AND "professional_provisioning_operations"."requested_full_name" IS NULL)
    )),
	CONSTRAINT "chk_professional_claim" CHECK (("professional_provisioning_operations"."claim_id" IS NULL) = ("professional_provisioning_operations"."claim_expires_at" IS NULL)),
	CONSTRAINT "chk_professional_completion" CHECK (("professional_provisioning_operations"."stage" = 'INVITATION_ACCEPTED') = ("professional_provisioning_operations"."completed_at" IS NOT NULL) AND ("professional_provisioning_operations"."completed_at" IS NULL OR "professional_provisioning_operations"."last_invitation_attempt_at" IS NOT NULL)),
	CONSTRAINT "chk_professional_pending_write" CHECK ("professional_provisioning_operations"."pending_write" IS NULL OR
      ("professional_provisioning_operations"."pending_write" = 'create' AND "professional_provisioning_operations"."stage" = 'RESERVED') OR
      ("professional_provisioning_operations"."pending_write" = 'group' AND "professional_provisioning_operations"."stage" = 'ACCOUNT_CREATED') OR
      ("professional_provisioning_operations"."pending_write" = 'invite' AND "professional_provisioning_operations"."stage" IN ('READY_TO_INVITE', 'INVITATION_ACCEPTED') AND "professional_provisioning_operations"."last_invitation_attempt_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "professional_verification_contexts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"handle_digest" varchar(64),
	"encrypted_tokens" text,
	"expires_at" timestamp with time zone NOT NULL,
	"last_code_attempt_at" timestamp with time zone,
	"last_verify_attempt_at" timestamp with time zone,
	CONSTRAINT "professional_verification_contexts_handle_digest_unique" UNIQUE("handle_digest"),
	CONSTRAINT "chk_professional_verification_credentials" CHECK (("professional_verification_contexts"."handle_digest" IS NULL) = ("professional_verification_contexts"."encrypted_tokens" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "professional_provisioning_operations" ADD CONSTRAINT "professional_provisioning_operations_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "professional_verification_contexts" ADD CONSTRAINT "professional_verification_contexts_id_professional_provisioning_operations_id_fk" FOREIGN KEY ("id") REFERENCES "public"."professional_provisioning_operations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE FUNCTION prevent_invalid_professional_transition()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.stage <> 'RESERVED' THEN
      RAISE check_violation USING CONSTRAINT = 'chk_professional_transition';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.user_pool_id, NEW.normalized_email, NEW.requested_role, NEW.requested_by)
    IS DISTINCT FROM (OLD.id, OLD.user_pool_id, OLD.normalized_email, OLD.requested_role, OLD.requested_by)
    OR (OLD.cognito_sub IS NOT NULL AND (NEW.cognito_sub, NEW.cognito_username)
      IS DISTINCT FROM (OLD.cognito_sub, OLD.cognito_username))
    OR (OLD.completed_at IS NOT NULL AND NEW.completed_at IS DISTINCT FROM OLD.completed_at)
    OR (OLD.review_required_at IS NOT NULL AND NEW.review_required_at IS DISTINCT FROM OLD.review_required_at)
    OR (OLD.last_invitation_attempt_at IS NOT NULL AND
      (NEW.last_invitation_attempt_at IS NULL OR NEW.last_invitation_attempt_at < OLD.last_invitation_attempt_at))
    OR (NEW.stage = 'RESERVED' AND NEW.requested_full_name IS DISTINCT FROM OLD.requested_full_name)
    OR (NEW.stage <> OLD.stage AND (OLD.review_required_at IS NOT NULL OR (
      (OLD.stage = 'RESERVED' AND NEW.stage = 'ACCOUNT_CREATED' AND OLD.pending_write = 'create') OR
      (OLD.stage = 'ACCOUNT_CREATED' AND NEW.stage = 'GROUP_ASSIGNED') OR
      (OLD.stage = 'GROUP_ASSIGNED' AND NEW.stage = 'READY_TO_INVITE') OR
      (OLD.stage = 'READY_TO_INVITE' AND NEW.stage = 'INVITATION_ACCEPTED' AND OLD.pending_write = 'invite')
    ) IS NOT TRUE))
  THEN
    RAISE check_violation USING CONSTRAINT = 'chk_professional_transition';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_professional_transition
BEFORE INSERT OR UPDATE ON professional_provisioning_operations
FOR EACH ROW EXECUTE FUNCTION prevent_invalid_professional_transition();
--> statement-breakpoint
CREATE TRIGGER trg_updated_at
BEFORE UPDATE ON professional_provisioning_operations
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
