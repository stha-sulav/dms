-- Owner only. Run before and after migration 0002 while app writes are paused.
-- Keep the results private. The comparison uses IDs and relationships only.
BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL statement_timeout = '30s';

WITH relations(name) AS (
  VALUES ('users'), ('patient_profiles'), ('care_assignments'),
         ('glucose_readings'), ('meal_logs'), ('exercise_logs'),
         ('prescriptions'), ('medication_logs'), ('diet_plans'),
         ('diet_plan_items'), ('medical_notes'), ('educational_articles'),
         ('notifications')
),
records(relation, id, references_by_id) AS (
  SELECT 'users', id, ARRAY[]::uuid[] FROM users
  UNION ALL SELECT 'patient_profiles', id, ARRAY[user_id] FROM patient_profiles
  UNION ALL SELECT 'care_assignments', id, ARRAY[patient_id, provider_id] FROM care_assignments
  UNION ALL SELECT 'glucose_readings', id, ARRAY[patient_id] FROM glucose_readings
  UNION ALL SELECT 'meal_logs', id, ARRAY[patient_id] FROM meal_logs
  UNION ALL SELECT 'exercise_logs', id, ARRAY[patient_id] FROM exercise_logs
  UNION ALL SELECT 'prescriptions', id, ARRAY[patient_id, doctor_id] FROM prescriptions
  UNION ALL SELECT 'medication_logs', id, ARRAY[prescription_id] FROM medication_logs
  UNION ALL SELECT 'diet_plans', id, ARRAY[patient_id, nutritionist_id] FROM diet_plans
  UNION ALL SELECT 'diet_plan_items', id, ARRAY[diet_plan_id] FROM diet_plan_items
  UNION ALL SELECT 'medical_notes', id, ARRAY[patient_id, provider_id] FROM medical_notes
  UNION ALL SELECT 'educational_articles', id, ARRAY[author_id] FROM educational_articles
  UNION ALL SELECT 'notifications', id, ARRAY[user_id] FROM notifications
)
SELECT relations.name AS relation,
       count(records.id) AS row_count,
       md5(coalesce(string_agg(
         records.id::text || ':' || records.references_by_id::text,
         ',' ORDER BY records.id
       ), '')) AS ids_and_relationships_checksum
FROM relations LEFT JOIN records ON records.relation = relations.name
GROUP BY relations.name
ORDER BY relations.name;

SELECT conrelid::regclass AS relation, conname, convalidated,
       pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE confrelid = 'public.users'::regclass
   OR (conrelid = 'public.users'::regclass AND contype IN ('p', 'u'))
ORDER BY relation, conname;

SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'users'
ORDER BY ordinal_position;

SELECT tgname, tgenabled, pg_get_triggerdef(oid) AS definition
FROM pg_trigger
WHERE tgrelid = 'public.users'::regclass AND NOT tgisinternal
ORDER BY tgname;

ROLLBACK;
