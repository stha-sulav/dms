CREATE TABLE "profile_photo_state" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"generation" bigint NOT NULL,
	"mode" varchar(8) NOT NULL,
	"active_upload_id" uuid,
	CONSTRAINT "chk_photo_state_generation" CHECK ("profile_photo_state"."generation" > 0),
	CONSTRAINT "chk_photo_state_mode" CHECK ("profile_photo_state"."mode" IN ('LEGACY','RESIZED','CLEARED') AND (("profile_photo_state"."mode" = 'RESIZED') = ("profile_photo_state"."active_upload_id" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "profile_photo_uploads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"generation" bigint NOT NULL,
	"format" varchar(4) NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"source_etag" varchar(64),
	"source_version" varchar(1024),
	"status" varchar(12) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profile_photo_upload_owner_id_unique" UNIQUE("user_id","id"),
	CONSTRAINT "profile_photo_upload_generation_unique" UNIQUE("user_id","generation"),
	CONSTRAINT "chk_photo_upload_generation" CHECK ("profile_photo_uploads"."generation" > 0),
	CONSTRAINT "chk_photo_upload_format" CHECK ("profile_photo_uploads"."format" IN ('jpg','png','webp')),
	CONSTRAINT "chk_photo_upload_sha256" CHECK ("profile_photo_uploads"."sha256" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "chk_photo_upload_status" CHECK ("profile_photo_uploads"."status" IN ('STAGING','PROCESSING','PROMOTED','SUPERSEDED','CANCELLED','FAILED','EXPIRED')),
	CONSTRAINT "chk_photo_upload_source" CHECK ("profile_photo_uploads"."status" NOT IN ('PROCESSING','PROMOTED') OR "profile_photo_uploads"."source_etag" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "profile_photo_state" ADD CONSTRAINT "profile_photo_state_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_photo_state" ADD CONSTRAINT "profile_photo_state_active_owner_fk" FOREIGN KEY ("user_id","active_upload_id") REFERENCES "public"."profile_photo_uploads"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_photo_uploads" ADD CONSTRAINT "profile_photo_uploads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_profile_photo_upload_expiry" ON "profile_photo_uploads" USING btree ("status","expires_at");