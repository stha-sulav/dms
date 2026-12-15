CREATE TYPE "public"."account_status" AS ENUM('ACTIVE', 'INACTIVE', 'SUSPENDED');--> statement-breakpoint
CREATE TYPE "public"."article_status" AS ENUM('DRAFT', 'PUBLISHED', 'ARCHIVED');--> statement-breakpoint
CREATE TYPE "public"."assignment_status" AS ENUM('PENDING', 'ACTIVE', 'REVOKED');--> statement-breakpoint
CREATE TYPE "public"."diabetes_type" AS ENUM('TYPE_1', 'TYPE_2', 'GESTATIONAL', 'PREDIABETES', 'OTHER', 'UNKNOWN');--> statement-breakpoint
CREATE TYPE "public"."diet_plan_status" AS ENUM('DRAFT', 'ACTIVE', 'COMPLETED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."exercise_intensity" AS ENUM('LOW', 'MODERATE', 'HIGH');--> statement-breakpoint
CREATE TYPE "public"."glucose_context" AS ENUM('FASTING', 'BEFORE_MEAL', 'AFTER_MEAL', 'BEDTIME', 'RANDOM');--> statement-breakpoint
CREATE TYPE "public"."meal_type" AS ENUM('BREAKFAST', 'LUNCH', 'DINNER', 'SNACK');--> statement-breakpoint
CREATE TYPE "public"."medication_status" AS ENUM('TAKEN', 'MISSED', 'SKIPPED');--> statement-breakpoint
CREATE TYPE "public"."notification_status" AS ENUM('PENDING', 'SENT', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."notification_type" AS ENUM('GLUCOSE_ALERT', 'MEDICATION_REMINDER', 'DIET_PLAN_UPDATE', 'MEDICAL_FEEDBACK', 'SYSTEM');--> statement-breakpoint
CREATE TYPE "public"."prescription_status" AS ENUM('ACTIVE', 'COMPLETED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('PATIENT', 'DOCTOR', 'NUTRITIONIST', 'ADMIN');--> statement-breakpoint
CREATE TABLE "care_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"provider_id" uuid NOT NULL,
	"status" "assignment_status" DEFAULT 'PENDING' NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "chk_care_assignments_revocation_status" CHECK (( ("care_assignments"."status" = 'REVOKED' AND "care_assignments"."revoked_at" IS NOT NULL) OR ("care_assignments"."status" <> 'REVOKED' AND "care_assignments"."revoked_at" IS NULL) )),
	CONSTRAINT "chk_care_assignments_revocation_date" CHECK ("care_assignments"."revoked_at" IS NULL OR "care_assignments"."revoked_at" >= "care_assignments"."assigned_at")
);
--> statement-breakpoint
CREATE TABLE "diet_plan_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"diet_plan_id" uuid NOT NULL,
	"day_number" integer NOT NULL,
	"meal_type" "meal_type" NOT NULL,
	"food_name" varchar(255) NOT NULL,
	"portion" varchar(100),
	"calories" numeric(8, 2),
	"carbohydrates_g" numeric(8, 2),
	"protein_g" numeric(8, 2),
	"fat_g" numeric(8, 2),
	"instructions" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_diet_plan_items_food_not_blank" CHECK ("diet_plan_items"."food_name" ~ '[^[:space:]]'),
	CONSTRAINT "chk_diet_plan_items_day" CHECK (("diet_plan_items"."day_number" > 0)),
	CONSTRAINT "chk_diet_plan_items_calories" CHECK (("diet_plan_items"."calories" >= 0)),
	CONSTRAINT "chk_diet_plan_items_carbs" CHECK (("diet_plan_items"."carbohydrates_g" >= 0)),
	CONSTRAINT "chk_diet_plan_items_protein" CHECK (("diet_plan_items"."protein_g" >= 0)),
	CONSTRAINT "chk_diet_plan_items_fat" CHECK (("diet_plan_items"."fat_g" >= 0))
);
--> statement-breakpoint
CREATE TABLE "diet_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"nutritionist_id" uuid NOT NULL,
	"title" varchar(200) NOT NULL,
	"description" text,
	"daily_calorie_target" numeric(8, 2),
	"daily_carb_target_g" numeric(8, 2),
	"start_date" date NOT NULL,
	"end_date" date,
	"status" "diet_plan_status" DEFAULT 'DRAFT' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_diet_plans_title_not_blank" CHECK ("diet_plans"."title" ~ '[^[:space:]]'),
	CONSTRAINT "chk_diet_plans_calories" CHECK (("diet_plans"."daily_calorie_target" > 0)),
	CONSTRAINT "chk_diet_plans_carbs" CHECK (("diet_plans"."daily_carb_target_g" >= 0)),
	CONSTRAINT "chk_diet_plans_dates" CHECK (("diet_plans"."end_date" IS NULL OR "diet_plans"."end_date" >= "diet_plans"."start_date"))
);
--> statement-breakpoint
CREATE TABLE "educational_articles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"author_id" uuid NOT NULL,
	"title" varchar(255) NOT NULL,
	"slug" varchar(255) NOT NULL,
	"category" varchar(100) NOT NULL,
	"summary" text,
	"content" text NOT NULL,
	"cover_image_key" text,
	"status" "article_status" DEFAULT 'DRAFT' NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "educational_articles_slug_unique" UNIQUE("slug"),
	CONSTRAINT "chk_educational_articles_title_not_blank" CHECK ("educational_articles"."title" ~ '[^[:space:]]'),
	CONSTRAINT "chk_educational_articles_slug_not_blank" CHECK ("educational_articles"."slug" ~ '[^[:space:]]'),
	CONSTRAINT "chk_educational_articles_category_not_blank" CHECK ("educational_articles"."category" ~ '[^[:space:]]'),
	CONSTRAINT "chk_educational_articles_content_not_blank" CHECK ("educational_articles"."content" ~ '[^[:space:]]'),
	CONSTRAINT "chk_educational_articles_published_at" CHECK (("educational_articles"."status" <> 'PUBLISHED' OR "educational_articles"."published_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "exercise_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"activity_name" varchar(150) NOT NULL,
	"duration_minutes" integer NOT NULL,
	"intensity" "exercise_intensity" NOT NULL,
	"calories_burned" numeric(8, 2),
	"performed_at" timestamp with time zone NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_exercise_logs_activity_not_blank" CHECK ("exercise_logs"."activity_name" ~ '[^[:space:]]'),
	CONSTRAINT "chk_exercise_logs_duration" CHECK (("exercise_logs"."duration_minutes" > 0)),
	CONSTRAINT "chk_exercise_logs_calories" CHECK (("exercise_logs"."calories_burned" >= 0))
);
--> statement-breakpoint
CREATE TABLE "glucose_readings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"glucose_mg_dl" numeric(7, 2) NOT NULL,
	"context" "glucose_context" NOT NULL,
	"measured_at" timestamp with time zone NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_glucose_readings_positive" CHECK (("glucose_readings"."glucose_mg_dl" > 0))
);
--> statement-breakpoint
CREATE TABLE "meal_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"meal_type" "meal_type" NOT NULL,
	"food_name" varchar(255) NOT NULL,
	"calories" numeric(8, 2),
	"carbohydrates_g" numeric(8, 2),
	"protein_g" numeric(8, 2),
	"fat_g" numeric(8, 2),
	"consumed_at" timestamp with time zone NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_meal_logs_food_not_blank" CHECK ("meal_logs"."food_name" ~ '[^[:space:]]'),
	CONSTRAINT "chk_meal_logs_calories" CHECK (("meal_logs"."calories" >= 0)),
	CONSTRAINT "chk_meal_logs_carbs" CHECK (("meal_logs"."carbohydrates_g" >= 0)),
	CONSTRAINT "chk_meal_logs_protein" CHECK (("meal_logs"."protein_g" >= 0)),
	CONSTRAINT "chk_meal_logs_fat" CHECK (("meal_logs"."fat_g" >= 0))
);
--> statement-breakpoint
CREATE TABLE "medical_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"provider_id" uuid NOT NULL,
	"title" varchar(200) NOT NULL,
	"content" text NOT NULL,
	"visible_to_patient" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_medical_notes_title_not_blank" CHECK ("medical_notes"."title" ~ '[^[:space:]]'),
	CONSTRAINT "chk_medical_notes_content_not_blank" CHECK ("medical_notes"."content" ~ '[^[:space:]]')
);
--> statement-breakpoint
CREATE TABLE "medication_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prescription_id" uuid NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"taken_at" timestamp with time zone,
	"status" "medication_status" NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "medication_logs_prescription_id_scheduled_at_key" UNIQUE("prescription_id","scheduled_at"),
	CONSTRAINT "chk_medication_logs_taken_at" CHECK (( ("medication_logs"."status" = 'TAKEN' AND "medication_logs"."taken_at" IS NOT NULL) OR ("medication_logs"."status" <> 'TAKEN' AND "medication_logs"."taken_at" IS NULL) ))
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"type" "notification_type" NOT NULL,
	"title" varchar(200) NOT NULL,
	"message" text NOT NULL,
	"status" "notification_status" DEFAULT 'PENDING' NOT NULL,
	"deduplication_key" varchar(255),
	"scheduled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_deduplication_key_unique" UNIQUE("deduplication_key"),
	CONSTRAINT "chk_notifications_title_not_blank" CHECK ("notifications"."title" ~ '[^[:space:]]'),
	CONSTRAINT "chk_notifications_message_not_blank" CHECK ("notifications"."message" ~ '[^[:space:]]'),
	CONSTRAINT "chk_notifications_sent_at" CHECK (("notifications"."status" <> 'SENT' OR "notifications"."sent_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "patient_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"date_of_birth" date,
	"diabetes_type" "diabetes_type" DEFAULT 'UNKNOWN' NOT NULL,
	"diagnosis_date" date,
	"height_cm" numeric(5, 2),
	"weight_kg" numeric(6, 2),
	"target_glucose_min" numeric(7, 2),
	"target_glucose_max" numeric(7, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_profiles_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "chk_patient_profiles_height_positive" CHECK (("patient_profiles"."height_cm" > 0)),
	CONSTRAINT "chk_patient_profiles_weight_positive" CHECK (("patient_profiles"."weight_kg" > 0)),
	CONSTRAINT "chk_patient_profiles_glucose_targets" CHECK (( ("patient_profiles"."target_glucose_min" IS NULL AND "patient_profiles"."target_glucose_max" IS NULL) OR ("patient_profiles"."target_glucose_min" IS NOT NULL AND "patient_profiles"."target_glucose_max" IS NOT NULL AND "patient_profiles"."target_glucose_min" > 0 AND "patient_profiles"."target_glucose_max" > "patient_profiles"."target_glucose_min") )),
	CONSTRAINT "chk_patient_profiles_diagnosis_date" CHECK (("patient_profiles"."diagnosis_date" IS NULL OR "patient_profiles"."date_of_birth" IS NULL OR "patient_profiles"."diagnosis_date" >= "patient_profiles"."date_of_birth"))
);
--> statement-breakpoint
CREATE TABLE "prescriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"doctor_id" uuid NOT NULL,
	"medication_name" varchar(255) NOT NULL,
	"dosage" varchar(100) NOT NULL,
	"frequency" varchar(150) NOT NULL,
	"instructions" text,
	"reminder_times" time[] DEFAULT '{}'::time[] NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"status" "prescription_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_prescriptions_medication_not_blank" CHECK ("prescriptions"."medication_name" ~ '[^[:space:]]'),
	CONSTRAINT "chk_prescriptions_dosage_not_blank" CHECK ("prescriptions"."dosage" ~ '[^[:space:]]'),
	CONSTRAINT "chk_prescriptions_frequency_not_blank" CHECK ("prescriptions"."frequency" ~ '[^[:space:]]'),
	CONSTRAINT "chk_prescriptions_dates" CHECK (("prescriptions"."end_date" IS NULL OR "prescriptions"."end_date" >= "prescriptions"."start_date")),
	CONSTRAINT "chk_prescriptions_reminder_times" CHECK ((array_position("prescriptions"."reminder_times", NULL) IS NULL))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cognito_sub" uuid NOT NULL,
	"full_name" varchar(150) NOT NULL,
	"email" varchar(255) NOT NULL,
	"phone_number" varchar(25),
	"role" "user_role" NOT NULL,
	"status" "account_status" DEFAULT 'ACTIVE' NOT NULL,
	"timezone" varchar(100) DEFAULT 'UTC' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_cognito_sub_unique" UNIQUE("cognito_sub"),
	CONSTRAINT "chk_users_full_name_not_blank" CHECK ("users"."full_name" ~ '[^[:space:]]'),
	CONSTRAINT "chk_users_email_not_blank" CHECK ("users"."email" ~ '[^[:space:]]'),
	CONSTRAINT "chk_users_email_trimmed" CHECK ("users"."email" = BTRIM("users"."email")),
	CONSTRAINT "chk_users_phone_not_blank" CHECK ("users"."phone_number" IS NULL OR "users"."phone_number" ~ '[^[:space:]]'),
	CONSTRAINT "chk_users_timezone_not_blank" CHECK ("users"."timezone" ~ '[^[:space:]]')
);
--> statement-breakpoint
ALTER TABLE "care_assignments" ADD CONSTRAINT "care_assignments_patient_id_patient_profiles_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care_assignments" ADD CONSTRAINT "care_assignments_provider_id_users_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diet_plan_items" ADD CONSTRAINT "diet_plan_items_diet_plan_id_diet_plans_id_fk" FOREIGN KEY ("diet_plan_id") REFERENCES "public"."diet_plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diet_plans" ADD CONSTRAINT "diet_plans_patient_id_patient_profiles_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diet_plans" ADD CONSTRAINT "diet_plans_nutritionist_id_users_id_fk" FOREIGN KEY ("nutritionist_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "educational_articles" ADD CONSTRAINT "educational_articles_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exercise_logs" ADD CONSTRAINT "exercise_logs_patient_id_patient_profiles_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "glucose_readings" ADD CONSTRAINT "glucose_readings_patient_id_patient_profiles_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meal_logs" ADD CONSTRAINT "meal_logs_patient_id_patient_profiles_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_notes" ADD CONSTRAINT "medical_notes_patient_id_patient_profiles_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_notes" ADD CONSTRAINT "medical_notes_provider_id_users_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medication_logs" ADD CONSTRAINT "medication_logs_prescription_id_prescriptions_id_fk" FOREIGN KEY ("prescription_id") REFERENCES "public"."prescriptions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_profiles" ADD CONSTRAINT "patient_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_patient_id_patient_profiles_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_doctor_id_users_id_fk" FOREIGN KEY ("doctor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_care_current_assignment" ON "care_assignments" USING btree ("patient_id","provider_id") WHERE "care_assignments"."status" IN ('PENDING', 'ACTIVE');--> statement-breakpoint
CREATE INDEX "idx_care_provider_status" ON "care_assignments" USING btree ("provider_id","status");--> statement-breakpoint
CREATE INDEX "idx_care_patient_status" ON "care_assignments" USING btree ("patient_id","status");--> statement-breakpoint
CREATE INDEX "idx_diet_items_plan_day" ON "diet_plan_items" USING btree ("diet_plan_id","day_number");--> statement-breakpoint
CREATE INDEX "idx_diet_patient_status" ON "diet_plans" USING btree ("patient_id","status");--> statement-breakpoint
CREATE INDEX "idx_diet_nutritionist" ON "diet_plans" USING btree ("nutritionist_id");--> statement-breakpoint
CREATE INDEX "idx_articles_author" ON "educational_articles" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "idx_articles_published" ON "educational_articles" USING btree ("published_at" DESC NULLS LAST) WHERE "educational_articles"."status" = 'PUBLISHED';--> statement-breakpoint
CREATE INDEX "idx_exercise_patient_time" ON "exercise_logs" USING btree ("patient_id","performed_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_glucose_patient_time" ON "glucose_readings" USING btree ("patient_id","measured_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_meals_patient_time" ON "meal_logs" USING btree ("patient_id","consumed_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_notes_patient_time" ON "medical_notes" USING btree ("patient_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_notes_provider" ON "medical_notes" USING btree ("provider_id");--> statement-breakpoint
CREATE INDEX "idx_medication_scheduled_status" ON "medication_logs" USING btree ("scheduled_at","status");--> statement-breakpoint
CREATE INDEX "idx_notifications_user_time" ON "notifications" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_notifications_unread" ON "notifications" USING btree ("user_id","created_at" DESC NULLS LAST) WHERE "notifications"."read_at" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_notifications_pending" ON "notifications" USING btree ("scheduled_at") WHERE "notifications"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "idx_prescriptions_patient_status" ON "prescriptions" USING btree ("patient_id","status");--> statement-breakpoint
CREATE INDEX "idx_prescriptions_doctor" ON "prescriptions" USING btree ("doctor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_users_email" ON "users" USING btree (LOWER("email"));--> statement-breakpoint
CREATE INDEX "idx_users_role_status" ON "users" USING btree ("role","status");