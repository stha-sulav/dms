ALTER TABLE "patient_profiles" ADD COLUMN "onboarding_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "patient_profiles" ADD CONSTRAINT "chk_patient_profiles_onboarding_birth_date" CHECK (("patient_profiles"."onboarding_completed_at" IS NULL OR "patient_profiles"."date_of_birth" IS NOT NULL));
