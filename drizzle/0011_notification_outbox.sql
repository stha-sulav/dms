SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
SET LOCAL statement_timeout = '30s';
--> statement-breakpoint
DO $$
BEGIN
  IF NOT pg_try_advisory_xact_lock(1112558925, 1) THEN
    RAISE EXCEPTION 'Another DMS migration is already running';
  END IF;
  IF (SELECT count(*) FROM drizzle.__drizzle_migrations) <> 10
    OR NOT EXISTS (
      SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at = 1798105607138
    )
    OR to_regclass('public.profile_photo_state') IS NULL
    OR to_regclass('public.profile_photo_uploads') IS NULL
    OR to_regclass('public.notification_outbox') IS NOT NULL
    OR NOT EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.notifications'::regclass AND attname = 'dismissed_at'
        AND atttypid = 'timestamptz'::regtype AND NOT attisdropped AND NOT attnotnull
    )
  THEN
    RAISE EXCEPTION 'Expected the verified 0010 schema with notification dismissal';
  END IF;
END;
$$;
--> statement-breakpoint
ALTER TABLE public.users ADD COLUMN notification_onboarding_cutover timestamptz;
--> statement-breakpoint
CREATE TABLE public.notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL,
  user_id uuid CONSTRAINT notification_outbox_user_fk REFERENCES public.users(id),
  assignment_id uuid CONSTRAINT notification_outbox_assignment_fk REFERENCES public.care_assignments(id),
  onboarding_role text,
  onboarding_name varchar(150),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempt_id uuid,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  delivered_at timestamptz,
  exhausted_at timestamptz,
  last_failure text,
  CONSTRAINT chk_notification_event_source CHECK (
    (event_type = 'USER_FIRST_LOGIN' AND user_id IS NOT NULL AND assignment_id IS NULL
      AND onboarding_role IS NOT NULL AND onboarding_role IN ('PATIENT','DOCTOR','NUTRITIONIST')
      AND onboarding_name IS NOT NULL AND onboarding_name ~ '[^[:space:]]')
    OR
    (event_type IN ('PATIENT_DOCTOR_ASSIGNED','PATIENT_NUTRITIONIST_ASSIGNED',
      'PATIENT_DOCTOR_ASSIGNMENT_REVOKED','PATIENT_NUTRITIONIST_ASSIGNMENT_REVOKED')
      AND assignment_id IS NOT NULL AND user_id IS NULL
      AND onboarding_role IS NULL AND onboarding_name IS NULL)
  ),
  CONSTRAINT chk_notification_event_dispatch CHECK (
    attempts BETWEEN 0 AND 8 AND ((attempts = 0) = (attempt_id IS NULL))
    AND (published_at IS NULL OR attempt_id IS NOT NULL)
    AND (delivered_at IS NULL OR (published_at IS NOT NULL AND exhausted_at IS NULL))
    AND (exhausted_at IS NULL OR attempts = 8)
    AND (last_failure IS NULL OR last_failure IN ('publish-unconfirmed','delivery-unconfirmed'))
  ),
  CONSTRAINT notification_outbox_once_per_user UNIQUE (event_type, user_id),
  CONSTRAINT notification_outbox_once_per_assignment UNIQUE (event_type, assignment_id)
);
--> statement-breakpoint
CREATE INDEX idx_notification_outbox_due ON public.notification_outbox (next_attempt_at, id)
  WHERE delivered_at IS NULL AND exhausted_at IS NULL;
