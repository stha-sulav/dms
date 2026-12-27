BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $$
BEGIN
  IF NOT pg_try_advisory_xact_lock(1112558925, 1) THEN
    RAISE EXCEPTION 'Another DMS migration is already running';
  END IF;
  IF (SELECT count(*) FROM drizzle.__drizzle_migrations) <> 9
     OR (SELECT max(created_at) FROM drizzle.__drizzle_migrations)
        IS DISTINCT FROM 1797927907766::bigint
     OR to_regclass('public.profile_photo_state') IS NOT NULL
     OR to_regclass('public.profile_photo_uploads') IS NOT NULL THEN
    RAISE EXCEPTION 'Expected the 0009 schema with profile photo migration deferred';
  END IF;
END;
$$;

ALTER TABLE public.notifications ADD COLUMN dismissed_at TIMESTAMPTZ;

COMMIT;
