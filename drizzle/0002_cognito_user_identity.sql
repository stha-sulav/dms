-- Owner cutover only. Reconcile live identities and take a tested backup first.
ALTER TABLE "users" ALTER COLUMN "cognito_sub" DROP NOT NULL;--> statement-breakpoint
-- Preserve the demo UUIDs referenced by clinical and assignment records.
UPDATE "users" AS u
SET "cognito_sub" = NULL
FROM generate_series(1, 40) AS demo(n)
WHERE u."id" = md5('dms-demo-v1/u' || demo.n)::uuid
  AND u."cognito_sub" = md5('dms-demo-v1/sub' || demo.n)::uuid;--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "chk_users_email_not_blank";--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "chk_users_email_trimmed";--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "chk_users_phone_not_blank";--> statement-breakpoint
DROP INDEX "uq_users_email";--> statement-breakpoint
DROP INDEX "idx_users_role_status";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "email";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "phone_number";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "role";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "status";--> statement-breakpoint
DROP TYPE "public"."account_status";--> statement-breakpoint
DROP TYPE "public"."user_role";
