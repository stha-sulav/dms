CREATE TYPE "public"."care_scope" AS ENUM ('MEDICAL', 'NUTRITION');
--> statement-breakpoint
ALTER TABLE "public"."care_assignments" ADD COLUMN "care_scope" "public"."care_scope";
--> statement-breakpoint
CREATE FUNCTION "public"."require_new_care_assignment_scope"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.care_scope IS NULL THEN
        RAISE EXCEPTION 'New care assignments require a care scope'
            USING ERRCODE = '23514', CONSTRAINT = 'chk_care_assignments_new_scope';
    END IF;
    RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "trg_care_assignments_new_scope"
BEFORE INSERT ON "public"."care_assignments"
FOR EACH ROW EXECUTE FUNCTION "public"."require_new_care_assignment_scope"();
