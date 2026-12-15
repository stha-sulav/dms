-- Owner only. Run against the intended database using a read-only connection.
-- This script returns totals and catalog metadata, with no account identifiers.
BEGIN READ ONLY;
SET LOCAL search_path = public, pg_catalog;

WITH demos AS (
  SELECT md5('dms-demo-v1/u' || n)::uuid AS id,
         md5('dms-demo-v1/sub' || n)::uuid AS expected_subject
  FROM generate_series(1, 40) AS n
)
SELECT count(*) AS total_users,
       count(*) FILTER (WHERE u.cognito_sub IS NULL) AS unlinked,
       count(*) FILTER (WHERE d.id IS NOT NULL) AS demo_rows,
       count(*) FILTER (WHERE u.cognito_sub = d.expected_subject) AS known_placeholders,
       count(*) FILTER (
         WHERE u.cognito_sub IS NOT NULL
           AND u.cognito_sub IS DISTINCT FROM d.expected_subject
       ) AS subjects_to_verify_against_cognito,
       count(*) FILTER (WHERE u.phone_number IS NOT NULL) AS rows_with_phone
FROM users AS u
LEFT JOIN demos AS d ON d.id = u.id;

SELECT role, status, count(*) AS users FROM users GROUP BY role, status ORDER BY role, status;

SELECT count(*) AS duplicate_subject_groups
FROM (
  SELECT cognito_sub FROM users WHERE cognito_sub IS NOT NULL
  GROUP BY cognito_sub HAVING count(*) > 1
) AS duplicates;

SELECT count(*) FILTER (WHERE u.id IS NULL) AS orphan_patient_profiles,
       count(*) FILTER (WHERE u.role <> 'PATIENT') AS profiles_with_other_legacy_role
FROM patient_profiles AS p LEFT JOIN users AS u ON u.id = p.user_id;

SELECT conrelid::regclass AS relation, conname, convalidated,
       pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.users'::regclass OR confrelid = 'public.users'::regclass
ORDER BY relation, conname;

SELECT indexname, indexdef FROM pg_indexes
WHERE schemaname = 'public' AND tablename = 'users' ORDER BY indexname;

SELECT tgname, tgenabled, pg_get_triggerdef(oid) AS definition
FROM pg_trigger WHERE tgrelid = 'public.users'::regclass AND NOT tgisinternal;

ROLLBACK;
