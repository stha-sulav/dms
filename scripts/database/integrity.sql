-- Run only against a clean synthetic verification database after seeding.
BEGIN;
SET LOCAL search_path = public, pg_temp;
SET LOCAL lock_timeout = '3s';
CREATE TEMP TABLE results(test text PRIMARY KEY) ON COMMIT DROP;
DO $$
DECLARE r record; n int; stamp timestamptz;
BEGIN
 IF (SELECT count(*) FROM users WHERE id IN (SELECT md5('dms-demo-v1/u'||i)::uuid FROM generate_series(1,40) i)) <> 40 THEN
 RAISE EXCEPTION 'Expected all 40 demo users. Check database and seed state.'; END IF;
 FOR r IN SELECT * FROM (VALUES
 ('users',40),
 ('patient_profiles',30),
 ('care_assignments',66),
 ('glucose_readings',1800),
 ('meal_logs',2700),
 ('exercise_logs',600),
 ('prescriptions',60),
 ('medication_logs',1800),
 ('diet_plans',30),
 ('diet_plan_items',630),
 ('medical_notes',90),
 ('educational_articles',15),
 ('notifications',300)
) AS expected(tbl, total) LOOP
 EXECUTE format('SELECT count(*) FROM %I',r.tbl) INTO n;
 IF n<>r.total THEN RAISE EXCEPTION '% expected %, found %', r.tbl,r.total,n; END IF;
 INSERT INTO results VALUES ('Rows: '||r.tbl);
 END LOOP;
 FOR r IN SELECT table_name AS tbl FROM information_schema.columns
 WHERE table_schema='public' AND column_name='updated_at'
   AND table_name <> 'professional_provisioning_operations' LOOP
 EXECUTE format('UPDATE %I SET updated_at=timestamp ''2000-01-01'' WHERE id=(SELECT id FROM %I LIMIT 1) RETURNING updated_at',r.tbl,r.tbl) INTO stamp;
 IF stamp IS DISTINCT FROM now() THEN RAISE EXCEPTION 'Timestamp trigger failed on %',r.tbl; END IF;
 INSERT INTO results VALUES ('Trigger: '||r.tbl);
 END LOOP;
 IF (SELECT count(*) FROM results)<>23 THEN RAISE EXCEPTION 'Expected ten trigger checks'; END IF;
END $$;

-- Each expected rejection must match the SQLSTATE and constraint name.
CREATE FUNCTION pg_temp.reject_write(stmt text, expected text, rule_name text, case_label text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text;
BEGIN
 BEGIN
  EXECUTE stmt;
  RAISE EXCEPTION 'Expected rejection by %',rule_name;
 EXCEPTION WHEN integrity_constraint_violation THEN
  GET STACKED DIAGNOSTICS actual=CONSTRAINT_NAME;
  IF SQLSTATE<>expected OR actual IS DISTINCT FROM rule_name THEN RAISE; END IF;
 END;
 INSERT INTO results VALUES ('Rejected: '||coalesce(case_label, rule_name));
END $$;
DO $provisioning$
DECLARE
 actor uuid := md5('dms-demo-v1/u1')::uuid;
 op uuid := gen_random_uuid();
 subject uuid := gen_random_uuid();
 stamp timestamptz;
BEGIN
 INSERT INTO professional_provisioning_operations
   (id,user_pool_id,normalized_email,requested_role,requested_by,requested_full_name)
   VALUES (op,'integrity-fixture-pool','doctor@example.test','DOCTOR',actor,'Synthetic Doctor');
 PERFORM pg_temp.reject_write(format(
   'INSERT INTO professional_provisioning_operations (id,user_pool_id,normalized_email,requested_role,requested_by,requested_full_name)
     VALUES (gen_random_uuid(),''integrity-fixture-pool'',''doctor@example.test'',''DOCTOR'',%L,''Synthetic Doctor'')',actor),
   '23505','uq_professional_pool_email');
 PERFORM pg_temp.reject_write(format(
   'UPDATE professional_provisioning_operations SET requested_role=''ADMIN'' WHERE id=%L',op),
   '23514','chk_professional_transition','change reserved professional role');
 PERFORM pg_temp.reject_write(format(
   'INSERT INTO professional_provisioning_operations (id,user_pool_id,normalized_email,requested_role,requested_by,requested_full_name)
     VALUES (gen_random_uuid(),''integrity-fixture-pool'',''another@example.test'',''PATIENT'',%L,''Synthetic Patient'')',actor),
   '23514','chk_professional_role');
 PERFORM pg_temp.reject_write(format(
   'INSERT INTO professional_provisioning_operations (id,user_pool_id,normalized_email,requested_role,requested_by,requested_full_name)
     VALUES (gen_random_uuid(),''integrity-fixture-pool'',''DOCTOR@example.test'',''DOCTOR'',%L,''Synthetic Doctor'')',actor),
   '23514','chk_professional_email');
 PERFORM pg_temp.reject_write(format(
   'UPDATE professional_provisioning_operations SET stage=''READY_TO_INVITE'' WHERE id=%L',op),
   '23514','chk_professional_transition','skip professional provisioning stages');
 UPDATE professional_provisioning_operations SET pending_write='create' WHERE id=op;
 UPDATE professional_provisioning_operations SET stage='ACCOUNT_CREATED',
   pending_write=NULL,cognito_sub=subject,cognito_username='fixture-username',
   requested_full_name=NULL,updated_at='2000-01-01' WHERE id=op RETURNING updated_at INTO stamp;
 IF stamp IS DISTINCT FROM now() THEN RAISE EXCEPTION 'Provisioning timestamp trigger failed'; END IF;
 PERFORM pg_temp.reject_write(format(
   'UPDATE professional_provisioning_operations SET cognito_sub=gen_random_uuid() WHERE id=%L',op),
   '23514','chk_professional_transition','replace bound Cognito subject');
 UPDATE professional_provisioning_operations SET stage='GROUP_ASSIGNED' WHERE id=op;
 UPDATE professional_provisioning_operations SET stage='READY_TO_INVITE' WHERE id=op;
 PERFORM pg_temp.reject_write(format(
   'UPDATE professional_provisioning_operations SET pending_write=''invite'' WHERE id=%L',op),
   '23514','chk_professional_pending_write');
 UPDATE professional_provisioning_operations SET pending_write='invite',last_invitation_attempt_at=now() WHERE id=op;
 UPDATE professional_provisioning_operations SET stage='INVITATION_ACCEPTED',pending_write=NULL,completed_at=now() WHERE id=op;
 IF NOT EXISTS (SELECT FROM professional_provisioning_operations WHERE id=op
   AND requested_full_name IS NULL AND cognito_sub=subject AND completed_at=now() AND last_invitation_attempt_at=now())
 THEN RAISE EXCEPTION 'Provisioning completion integrity check failed'; END IF;
 INSERT INTO results VALUES ('Provisioning: confirmed state and timestamps');
END;
$provisioning$;
DO $tests$
BEGIN
 PERFORM pg_temp.reject_write($q$UPDATE care_assignments SET status='REVOKED', revoked_at=NULL WHERE id=(SELECT id FROM care_assignments LIMIT 1)$q$, '23514', 'chk_care_assignments_revocation_status');
 PERFORM pg_temp.reject_write($q$UPDATE care_assignments SET status='REVOKED', revoked_at=assigned_at-interval '1 hour' WHERE id=(SELECT id FROM care_assignments LIMIT 1)$q$, '23514', 'chk_care_assignments_revocation_date');
 PERFORM pg_temp.reject_write($q$UPDATE diet_plan_items SET food_name='   ' WHERE id=(SELECT id FROM diet_plan_items LIMIT 1)$q$, '23514', 'chk_diet_plan_items_food_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE diet_plan_items SET day_number=0 WHERE id=(SELECT id FROM diet_plan_items LIMIT 1)$q$, '23514', 'chk_diet_plan_items_day');
 PERFORM pg_temp.reject_write($q$UPDATE diet_plan_items SET calories=-1 WHERE id=(SELECT id FROM diet_plan_items LIMIT 1)$q$, '23514', 'chk_diet_plan_items_calories');
 PERFORM pg_temp.reject_write($q$UPDATE diet_plan_items SET carbohydrates_g=-1 WHERE id=(SELECT id FROM diet_plan_items LIMIT 1)$q$, '23514', 'chk_diet_plan_items_carbs');
 PERFORM pg_temp.reject_write($q$UPDATE diet_plan_items SET protein_g=-1 WHERE id=(SELECT id FROM diet_plan_items LIMIT 1)$q$, '23514', 'chk_diet_plan_items_protein');
 PERFORM pg_temp.reject_write($q$UPDATE diet_plan_items SET fat_g=-1 WHERE id=(SELECT id FROM diet_plan_items LIMIT 1)$q$, '23514', 'chk_diet_plan_items_fat');
 PERFORM pg_temp.reject_write($q$UPDATE diet_plans SET title='   ' WHERE id=(SELECT id FROM diet_plans LIMIT 1)$q$, '23514', 'chk_diet_plans_title_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE diet_plans SET daily_calorie_target=-1 WHERE id=(SELECT id FROM diet_plans LIMIT 1)$q$, '23514', 'chk_diet_plans_calories');
 PERFORM pg_temp.reject_write($q$UPDATE diet_plans SET daily_carb_target_g=-1 WHERE id=(SELECT id FROM diet_plans LIMIT 1)$q$, '23514', 'chk_diet_plans_carbs');
 PERFORM pg_temp.reject_write($q$UPDATE diet_plans SET end_date=start_date-1 WHERE id=(SELECT id FROM diet_plans LIMIT 1)$q$, '23514', 'chk_diet_plans_dates');
 PERFORM pg_temp.reject_write($q$UPDATE educational_articles SET title='   ' WHERE id=(SELECT id FROM educational_articles LIMIT 1)$q$, '23514', 'chk_educational_articles_title_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE educational_articles SET slug='   ' WHERE id=(SELECT id FROM educational_articles LIMIT 1)$q$, '23514', 'chk_educational_articles_slug_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE educational_articles SET category='   ' WHERE id=(SELECT id FROM educational_articles LIMIT 1)$q$, '23514', 'chk_educational_articles_category_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE educational_articles SET content='   ' WHERE id=(SELECT id FROM educational_articles LIMIT 1)$q$, '23514', 'chk_educational_articles_content_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE educational_articles SET status='PUBLISHED',published_at=NULL WHERE id=(SELECT id FROM educational_articles LIMIT 1)$q$, '23514', 'chk_educational_articles_published_at');
 PERFORM pg_temp.reject_write($q$UPDATE exercise_logs SET activity_name='   ' WHERE id=(SELECT id FROM exercise_logs LIMIT 1)$q$, '23514', 'chk_exercise_logs_activity_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE exercise_logs SET duration_minutes=0 WHERE id=(SELECT id FROM exercise_logs LIMIT 1)$q$, '23514', 'chk_exercise_logs_duration');
 PERFORM pg_temp.reject_write($q$UPDATE exercise_logs SET calories_burned=-1 WHERE id=(SELECT id FROM exercise_logs LIMIT 1)$q$, '23514', 'chk_exercise_logs_calories');
 PERFORM pg_temp.reject_write($q$UPDATE glucose_readings SET glucose_mg_dl=0 WHERE id=(SELECT id FROM glucose_readings LIMIT 1)$q$, '23514', 'chk_glucose_readings_positive');
 PERFORM pg_temp.reject_write($q$UPDATE meal_logs SET food_name='   ' WHERE id=(SELECT id FROM meal_logs LIMIT 1)$q$, '23514', 'chk_meal_logs_food_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE meal_logs SET calories=-1 WHERE id=(SELECT id FROM meal_logs LIMIT 1)$q$, '23514', 'chk_meal_logs_calories');
 PERFORM pg_temp.reject_write($q$UPDATE meal_logs SET carbohydrates_g=-1 WHERE id=(SELECT id FROM meal_logs LIMIT 1)$q$, '23514', 'chk_meal_logs_carbs');
 PERFORM pg_temp.reject_write($q$UPDATE meal_logs SET protein_g=-1 WHERE id=(SELECT id FROM meal_logs LIMIT 1)$q$, '23514', 'chk_meal_logs_protein');
 PERFORM pg_temp.reject_write($q$UPDATE meal_logs SET fat_g=-1 WHERE id=(SELECT id FROM meal_logs LIMIT 1)$q$, '23514', 'chk_meal_logs_fat');
 PERFORM pg_temp.reject_write($q$UPDATE medical_notes SET title='   ' WHERE id=(SELECT id FROM medical_notes LIMIT 1)$q$, '23514', 'chk_medical_notes_title_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE medical_notes SET content='   ' WHERE id=(SELECT id FROM medical_notes LIMIT 1)$q$, '23514', 'chk_medical_notes_content_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE medication_logs SET status='TAKEN',taken_at=NULL WHERE id=(SELECT id FROM medication_logs LIMIT 1)$q$, '23514', 'chk_medication_logs_taken_at');
 PERFORM pg_temp.reject_write($q$UPDATE notifications SET title='   ' WHERE id=(SELECT id FROM notifications LIMIT 1)$q$, '23514', 'chk_notifications_title_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE notifications SET message='   ' WHERE id=(SELECT id FROM notifications LIMIT 1)$q$, '23514', 'chk_notifications_message_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE notifications SET status='SENT',sent_at=NULL WHERE id=(SELECT id FROM notifications LIMIT 1)$q$, '23514', 'chk_notifications_sent_at');
 PERFORM pg_temp.reject_write($q$UPDATE patient_profiles SET height_cm=0 WHERE id=(SELECT id FROM patient_profiles LIMIT 1)$q$, '23514', 'chk_patient_profiles_height_positive');
 PERFORM pg_temp.reject_write($q$UPDATE patient_profiles SET weight_kg=0 WHERE id=(SELECT id FROM patient_profiles LIMIT 1)$q$, '23514', 'chk_patient_profiles_weight_positive');
 PERFORM pg_temp.reject_write($q$UPDATE patient_profiles SET target_glucose_min=90,target_glucose_max=NULL WHERE id=(SELECT id FROM patient_profiles LIMIT 1)$q$, '23514', 'chk_patient_profiles_glucose_targets');
 IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'patient_profiles'::regclass AND conname = 'chk_patient_profiles_diagnosis_date') THEN
  PERFORM pg_temp.reject_write($q$UPDATE patient_profiles SET diagnosis_date=date_of_birth-1 WHERE id=(SELECT id FROM patient_profiles LIMIT 1)$q$, '23514', 'chk_patient_profiles_diagnosis_date');
 END IF;
 PERFORM pg_temp.reject_write($q$UPDATE prescriptions SET medication_name='   ' WHERE id=(SELECT id FROM prescriptions LIMIT 1)$q$, '23514', 'chk_prescriptions_medication_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE prescriptions SET dosage='   ' WHERE id=(SELECT id FROM prescriptions LIMIT 1)$q$, '23514', 'chk_prescriptions_dosage_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE prescriptions SET frequency='   ' WHERE id=(SELECT id FROM prescriptions LIMIT 1)$q$, '23514', 'chk_prescriptions_frequency_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE prescriptions SET end_date=start_date-1 WHERE id=(SELECT id FROM prescriptions LIMIT 1)$q$, '23514', 'chk_prescriptions_dates');
 PERFORM pg_temp.reject_write($q$UPDATE prescriptions SET reminder_times=ARRAY[NULL::time] WHERE id=(SELECT id FROM prescriptions LIMIT 1)$q$, '23514', 'chk_prescriptions_reminder_times');
 PERFORM pg_temp.reject_write($q$UPDATE users SET full_name='   ' WHERE id=(SELECT id FROM users LIMIT 1)$q$, '23514', 'chk_users_full_name_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE users SET timezone='   ' WHERE id=(SELECT id FROM users LIMIT 1)$q$, '23514', 'chk_users_timezone_not_blank');
 PERFORM pg_temp.reject_write($q$UPDATE care_assignments SET patient_id=gen_random_uuid() WHERE id=(SELECT id FROM care_assignments LIMIT 1)$q$, '23503', 'care_assignments_patient_id_patient_profiles_id_fk');
 PERFORM pg_temp.reject_write($q$UPDATE care_assignments SET provider_id=gen_random_uuid() WHERE id=(SELECT id FROM care_assignments LIMIT 1)$q$, '23503', 'care_assignments_provider_id_users_id_fk');
 PERFORM pg_temp.reject_write($q$UPDATE diet_plan_items SET diet_plan_id=gen_random_uuid() WHERE id=(SELECT id FROM diet_plan_items LIMIT 1)$q$, '23503', 'diet_plan_items_diet_plan_id_diet_plans_id_fk');
 PERFORM pg_temp.reject_write($q$UPDATE diet_plans SET patient_id=gen_random_uuid() WHERE id=(SELECT id FROM diet_plans LIMIT 1)$q$, '23503', 'diet_plans_patient_id_patient_profiles_id_fk');
 PERFORM pg_temp.reject_write($q$UPDATE diet_plans SET nutritionist_id=gen_random_uuid() WHERE id=(SELECT id FROM diet_plans LIMIT 1)$q$, '23503', 'diet_plans_nutritionist_id_users_id_fk');
 PERFORM pg_temp.reject_write($q$UPDATE educational_articles SET author_id=gen_random_uuid() WHERE id=(SELECT id FROM educational_articles LIMIT 1)$q$, '23503', 'educational_articles_author_id_users_id_fk');
 PERFORM pg_temp.reject_write($q$UPDATE exercise_logs SET patient_id=gen_random_uuid() WHERE id=(SELECT id FROM exercise_logs LIMIT 1)$q$, '23503', 'exercise_logs_patient_id_patient_profiles_id_fk');
 PERFORM pg_temp.reject_write($q$UPDATE glucose_readings SET patient_id=gen_random_uuid() WHERE id=(SELECT id FROM glucose_readings LIMIT 1)$q$, '23503', 'glucose_readings_patient_id_patient_profiles_id_fk');
 PERFORM pg_temp.reject_write($q$UPDATE meal_logs SET patient_id=gen_random_uuid() WHERE id=(SELECT id FROM meal_logs LIMIT 1)$q$, '23503', 'meal_logs_patient_id_patient_profiles_id_fk');
 PERFORM pg_temp.reject_write($q$UPDATE medical_notes SET patient_id=gen_random_uuid() WHERE id=(SELECT id FROM medical_notes LIMIT 1)$q$, '23503', 'medical_notes_patient_id_patient_profiles_id_fk');
 PERFORM pg_temp.reject_write($q$UPDATE medical_notes SET provider_id=gen_random_uuid() WHERE id=(SELECT id FROM medical_notes LIMIT 1)$q$, '23503', 'medical_notes_provider_id_users_id_fk');
 PERFORM pg_temp.reject_write($q$UPDATE medication_logs SET prescription_id=gen_random_uuid() WHERE id=(SELECT id FROM medication_logs LIMIT 1)$q$, '23503', 'medication_logs_prescription_id_prescriptions_id_fk');
 PERFORM pg_temp.reject_write($q$UPDATE notifications SET user_id=gen_random_uuid() WHERE id=(SELECT id FROM notifications LIMIT 1)$q$, '23503', 'notifications_user_id_users_id_fk');
 PERFORM pg_temp.reject_write($q$UPDATE patient_profiles SET user_id=gen_random_uuid() WHERE id=(SELECT id FROM patient_profiles LIMIT 1)$q$, '23503', 'patient_profiles_user_id_users_id_fk');
 PERFORM pg_temp.reject_write($q$UPDATE prescriptions SET patient_id=gen_random_uuid() WHERE id=(SELECT id FROM prescriptions LIMIT 1)$q$, '23503', 'prescriptions_patient_id_patient_profiles_id_fk');
 PERFORM pg_temp.reject_write($q$UPDATE prescriptions SET doctor_id=gen_random_uuid() WHERE id=(SELECT id FROM prescriptions LIMIT 1)$q$, '23503', 'prescriptions_doctor_id_users_id_fk');
 PERFORM pg_temp.reject_write($q$INSERT INTO care_assignments(patient_id,provider_id,care_scope) SELECT patient_id,provider_id,care_scope FROM care_assignments WHERE status='ACTIVE' LIMIT 1$q$, '23505', 'uq_care_current_assignment');
 PERFORM pg_temp.reject_write($q$INSERT INTO medication_logs(prescription_id,scheduled_at,status) SELECT prescription_id,scheduled_at,'MISSED' FROM medication_logs LIMIT 1$q$, '23505', 'medication_logs_prescription_id_scheduled_at_key');
 DECLARE synthetic_sub uuid := gen_random_uuid();
 BEGIN
   INSERT INTO users(full_name) VALUES ('Unlinked integrity fixture'), ('Second unlinked integrity fixture');
   INSERT INTO users(cognito_sub,full_name) VALUES (synthetic_sub, 'Linked integrity fixture');
   PERFORM pg_temp.reject_write(format('INSERT INTO users(cognito_sub,full_name) VALUES (%L,''Duplicate subject'')', synthetic_sub), '23505', 'users_cognito_sub_unique');
 END;
 PERFORM pg_temp.reject_write($q$INSERT INTO patient_profiles(user_id) SELECT user_id FROM patient_profiles LIMIT 1$q$, '23505', 'patient_profiles_user_id_unique');
 PERFORM pg_temp.reject_write($q$INSERT INTO educational_articles(author_id,title,slug,category,content) SELECT author_id,title,slug,category,content FROM educational_articles LIMIT 1$q$, '23505', 'educational_articles_slug_unique');
 UPDATE notifications SET deduplication_key='demo-integrity-test' WHERE id=(SELECT id FROM notifications LIMIT 1);
 PERFORM pg_temp.reject_write($q$INSERT INTO notifications(user_id,type,title,message,deduplication_key) SELECT user_id,type,title,message,'demo-integrity-test' FROM notifications LIMIT 1$q$, '23505', 'notifications_deduplication_key_unique');
END $tests$;
DO $assignment_scope$
DECLARE
 patient uuid := md5('dms-demo-v1/p1')::uuid;
 provider uuid := md5('dms-demo-v1/u33')::uuid;
 first_id uuid;
 replacement_id uuid;
 original_date timestamptz;
BEGIN
 IF (SELECT count(*) FROM care_assignments WHERE status='ACTIVE' AND care_scope='MEDICAL') <> 30 OR
    (SELECT count(*) FROM care_assignments WHERE status='ACTIVE' AND care_scope='NUTRITION') <> 30 OR
    (SELECT count(*) FROM care_assignments WHERE status='PENDING' AND care_scope='MEDICAL') <> 3 OR
    (SELECT count(*) FROM care_assignments WHERE status='REVOKED' AND care_scope='MEDICAL') <> 3 THEN
   RAISE EXCEPTION 'Synthetic scopes do not match fixture intent';
 END IF;
 INSERT INTO results VALUES ('Assignment scope: explicit fixture classification');
 PERFORM pg_temp.reject_write(format(
   'INSERT INTO care_assignments(patient_id,provider_id) VALUES (%L,%L)',patient,provider),
   '23514','chk_care_assignments_new_scope');
 BEGIN
   INSERT INTO care_assignments(patient_id,provider_id,care_scope)
   VALUES (patient,provider,'UNSUPPORTED');
   RAISE EXCEPTION 'Unexpected care scope accepted';
 EXCEPTION WHEN invalid_text_representation THEN NULL;
 END;
 INSERT INTO results VALUES ('Assignment scope: unsupported enum value');

 INSERT INTO care_assignments(patient_id,provider_id,care_scope)
 VALUES (patient,provider,'MEDICAL') RETURNING id, assigned_at INTO first_id, original_date;
 IF (SELECT status <> 'PENDING' OR revoked_at IS NOT NULL FROM care_assignments WHERE id=first_id)
 THEN RAISE EXCEPTION 'Unexpected initial assignment state'; END IF;
 PERFORM pg_temp.reject_write(format(
   'INSERT INTO care_assignments(patient_id,provider_id,care_scope) VALUES (%L,%L,''MEDICAL'')',patient,provider),
   '23505','uq_care_current_assignment','duplicate pending care assignment');
 UPDATE care_assignments SET status='ACTIVE' WHERE id=first_id;
 PERFORM pg_temp.reject_write(format(
   'INSERT INTO care_assignments(patient_id,provider_id,care_scope,status) VALUES (%L,%L,''MEDICAL'',''ACTIVE'')',
   patient,provider),'23505','uq_care_current_assignment','duplicate active care assignment');
 UPDATE care_assignments SET status='REVOKED', revoked_at=clock_timestamp() WHERE id=first_id;
 INSERT INTO care_assignments(patient_id,provider_id,care_scope)
 VALUES (patient,provider,'MEDICAL') RETURNING id INTO replacement_id;
 IF replacement_id=first_id OR NOT EXISTS (
   SELECT FROM care_assignments WHERE id=first_id AND status='REVOKED'
     AND assigned_at=original_date AND revoked_at IS NOT NULL
 ) THEN RAISE EXCEPTION 'Historical assignment was not preserved'; END IF;
 INSERT INTO results VALUES ('Assignment scope: multiple relationships and replacement history');

 -- Model a pre-0006 row without disabling the migration trigger.
 UPDATE care_assignments SET care_scope=NULL WHERE id=replacement_id;
 UPDATE care_assignments SET status='REVOKED', revoked_at=clock_timestamp()
 WHERE id=replacement_id;
 IF NOT EXISTS (SELECT FROM care_assignments
   WHERE id=replacement_id AND care_scope IS NULL AND status='REVOKED' AND revoked_at IS NOT NULL
 ) THEN RAISE EXCEPTION 'Unclassified legacy relationship cannot be retained and revoked'; END IF;
 INSERT INTO results VALUES ('Assignment scope: legacy row remains revocable');
END $assignment_scope$;
SELECT split_part(test,':',1) AS category,count(*) AS passed FROM results GROUP BY 1 ORDER BY 1;
SELECT count(*) AS total_passed FROM results;
ROLLBACK;
