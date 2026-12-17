ALTER TABLE "patient_profiles" ADD COLUMN "contact_number" varchar(16);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "photo_object_key" varchar(128);--> statement-breakpoint
ALTER TABLE "patient_profiles" ADD CONSTRAINT "chk_patient_profiles_contact_number" CHECK ("patient_profiles"."contact_number" ~ '^[+][1-9][0-9]{6,14}$');