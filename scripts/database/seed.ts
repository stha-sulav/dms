import "dotenv/config";
import { Client } from "pg";

// Synthetic development data only. Stable identifiers make reruns safe.
const counts = {
  users: 40,
  patient_profiles: 30,
  care_assignments: 66,
  glucose_readings: 1800,
  meal_logs: 2700,
  exercise_logs: 600,
  prescriptions: 60,
  medication_logs: 1800,
  diet_plans: 30,
  diet_plan_items: 630,
  medical_notes: 90,
  educational_articles: 15,
  notifications: 300,
};

const fixtures = `
SET LOCAL TIME ZONE 'Asia/Kathmandu';
SET LOCAL search_path = public, pg_temp;

-- One namespace per table. Never match existing people by email.
CREATE FUNCTION pg_temp.demo(k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
 SELECT md5('dms-demo-v1/' || k)::uuid
$$;
CREATE TEMP TABLE people ON COMMIT DROP AS
SELECT n, pg_temp.demo('u'||n) uid, pg_temp.demo('p'||n) pid,
 pg_temp.demo('u'||(31+(n-1)%5)) doctor,
 pg_temp.demo('u'||(36+(n-1)%3)) nutritionist
FROM generate_series(1,30) n;

INSERT INTO users(id,cognito_sub,full_name,email,role,timezone,created_at)
SELECT pg_temp.demo('u'||i),pg_temp.demo('sub'||i),
 (ARRAY['Asha','Samir','Nisha','Kiran','Riya','Milan','Sita','Arun'])[(i-1)%8+1] ||
 ' ' || (ARRAY['Thapa','Gurung','Rai','Shah','Karki'])[(i-1)/8+1] || ' (Demo)',
 'dms.demo.'||i||'@example.test',
 (CASE WHEN i<=30 THEN 'PATIENT' WHEN i<=35 THEN 'DOCTOR'
 WHEN i<=38 THEN 'NUTRITIONIST' ELSE 'ADMIN' END)::user_role,
 'Asia/Kathmandu',current_date-80
FROM generate_series(1,40) i;

INSERT INTO patient_profiles(id,user_id,date_of_birth,diabetes_type,created_at)
SELECT pid,uid, date '1970-01-01'+n*353,
 (CASE WHEN n%3=0 THEN 'TYPE_1' ELSE 'TYPE_2' END)::diabetes_type,current_date-75 FROM people;

INSERT INTO care_assignments(id,patient_id,provider_id,status,assigned_at,revoked_at)
SELECT pg_temp.demo('a'||n||'-'||k),pid,
 CASE WHEN k=1 THEN doctor WHEN k=2 THEN nutritionist WHEN k=3 THEN doctor
 ELSE pg_temp.demo('u'||(31+n%5)) END,
 (CASE WHEN k=3 THEN 'REVOKED' WHEN k=4 THEN 'PENDING' ELSE 'ACTIVE' END)::assignment_status,
 CASE WHEN k=3 THEN current_date-70 WHEN k=4 THEN current_date-1 ELSE current_date-50 END,
 CASE WHEN k=3 THEN current_date-60 END
FROM people CROSS JOIN generate_series(1,4) k WHERE k<=2 OR n<=3;

INSERT INTO glucose_readings(id,patient_id,glucose_mg_dl,context,measured_at,created_at)
SELECT pg_temp.demo('g'||n||'-'||d||'-'||k),pid,75+(n*7+d*13+k*31)%105,
 (CASE WHEN k=0 THEN 'FASTING' ELSE 'AFTER_MEAL' END)::glucose_context,
 ts,ts FROM people CROSS JOIN generate_series(1,30) d CROSS JOIN generate_series(0,1) k
 CROSS JOIN LATERAL (SELECT (current_date-d)+make_time(7+8*k,0,0) ts) t;

CREATE TEMP TABLE menu ON COMMIT DROP AS
SELECT * FROM (VALUES
 (1,'BREAKFAST'::meal_type,'Oats with fruit',8,350,50,15,10),
 (2,'LUNCH'::meal_type,'Rice and lentils',13,510,75,21,14),
 (3,'DINNER'::meal_type,'Vegetable wrap',19,400,56,17,12)
) m(k,meal,food,hour_num,energy,carbs,protein,fat);

INSERT INTO meal_logs(id,patient_id,meal_type,food_name,calories,carbohydrates_g,protein_g,fat_g,consumed_at,created_at)
SELECT pg_temp.demo('m'||n||'-'||d||'-'||k),pid,meal,food,energy,carbs,protein,fat,ts,ts
FROM people CROSS JOIN generate_series(1,30) d CROSS JOIN menu
 CROSS JOIN LATERAL (SELECT (current_date-d)+make_time(hour_num,0,0) ts) t;

INSERT INTO exercise_logs(id,patient_id,activity_name,duration_minutes,intensity,performed_at,created_at)
SELECT pg_temp.demo('e'||n||'-'||d),pid,(ARRAY['Walk','Cycling','Yoga'])[1+(d+n)%3],
 15+5*((d+n)%6),(CASE WHEN d%2=0 THEN 'LOW' ELSE 'MODERATE' END)::exercise_intensity,
 current_date-d+time '17:00',current_date-d+time '18:00'
FROM people CROSS JOIN generate_series(1,30) d WHERE d%3<>0;

CREATE TEMP TABLE doses ON COMMIT DROP AS
SELECT n,pid,doctor,k,pg_temp.demo('rx'||n||'-'||k) rx,make_time(8+12*k,0,0) dose_time
FROM people CROSS JOIN generate_series(0,1) k;

INSERT INTO prescriptions(id,patient_id,doctor_id,medication_name,dosage,frequency,reminder_times,start_date,created_at)
SELECT rx,pid,doctor,'Demo medication '||(k+1),'Simulation only','Daily',ARRAY[dose_time],current_date-30,current_date-31 FROM doses;

INSERT INTO medication_logs(id,prescription_id,scheduled_at,taken_at,status,created_at)
SELECT pg_temp.demo('log'||rx||'-'||d),rx,ts,
 CASE WHEN outcome='TAKEN' THEN ts+interval '5 minutes' END,outcome,ts+interval '10 minutes'
FROM doses CROSS JOIN generate_series(1,30) d CROSS JOIN LATERAL
 (SELECT current_date-d+dose_time ts,(CASE (d+n+k)%12 WHEN 0 THEN 'MISSED'
 WHEN 1 THEN 'SKIPPED' ELSE 'TAKEN' END)::medication_status outcome) t;

INSERT INTO diet_plans(id,patient_id,nutritionist_id,title,start_date,end_date,status,created_at)
SELECT pg_temp.demo('diet'||n),pid,nutritionist,'Demo weekly plan '||n,current_date-1,current_date+5,'ACTIVE',current_date-2 FROM people;
INSERT INTO diet_plan_items(id,diet_plan_id,day_number,meal_type,food_name,calories,carbohydrates_g,protein_g,fat_g,created_at)
SELECT pg_temp.demo('item'||n||'-'||d||'-'||k),pg_temp.demo('diet'||n),d,meal,food,energy,carbs,protein,fat,current_date-2
FROM people CROSS JOIN generate_series(1,7) d CROSS JOIN menu;

INSERT INTO medical_notes(id,patient_id,provider_id,title,content,visible_to_patient,created_at)
SELECT pg_temp.demo('note'||n||'-'||d),pid,CASE WHEN d=2 THEN nutritionist ELSE doctor END,
 'Demo review '||d,'Sample review of the activity and meal logs for this week.',d<>3,current_date-7*d
FROM people CROSS JOIN generate_series(1,3) d;

INSERT INTO educational_articles(id,author_id,title,slug,category,content,status,published_at)
SELECT pg_temp.demo('article'||i),pg_temp.demo('u'||(39+i%2)),
 topic||' | Demo '||i,'dms-demo-guide-'||i,'App guide',
 'Open your dashboard and select '||topic||'. Choose a date range to review your entries.',
 (CASE WHEN i<=12 THEN 'PUBLISHED' WHEN i=13 THEN 'ARCHIVED' ELSE 'DRAFT' END)::article_status,
 CASE WHEN i<=13 THEN current_date-i END
FROM generate_series(1,15) i CROSS JOIN LATERAL
 (SELECT (ARRAY['Meals','Exercise','Glucose readings','Medication logs','Diet plans'])[1+i%5] topic) t;

INSERT INTO notifications(id,user_id,type,title,message,scheduled_at,read_at,created_at)
SELECT pg_temp.demo('notice'||n||'-'||d),uid,'SYSTEM','Daily summary',
 'Your demo activity summary is available for '||(current_date-d)::text,
 current_date-d+time '21:00',CASE WHEN d>3 THEN current_date-d+time '21:30' END,current_date-d+time '21:00'
FROM people CROSS JOIN generate_series(1,10) d;
`;

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    process.env.NODE_ENV === "production" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.pathname !== "/diabetes_management" ||
    url.search ||
    !["postgres:", "postgresql:"].includes(url.protocol)
  )
    throw new Error(
      "Use the local diabetes_management development database without URL parameters.",
    );
  const client = new Client({ connectionString: url.href });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(710131)");
    const inspect = async () => {
      const totals: Record<string, number> = {};
      for (const table of Object.keys(counts)) {
        const result = await client.query(
          `SELECT count(*)::int AS total FROM public."${table}"`,
        );
        totals[table] = result.rows[0].total;
      }
      return totals;
    };
    const before = await inspect();
    const empty = Object.values(before).every((v) => v === 0);
    if (empty) await client.query(fixtures);
    const totals = empty ? await inspect() : before;
    const { rows } = await client.query(
      "SELECT count(*)::int AS demos FROM public.users WHERE id IN (SELECT md5('dms-demo-v1/u'||i)::uuid FROM generate_series(1,40) i)",
    );
    if (
      rows[0].demos !== 40 ||
      Object.entries(counts).some(([t, n]) => totals[t] !== n)
    )
      throw new Error(
        "Unexpected or partial data. No changes saved. Inspect the database before seeding.",
      );
    await client.query("COMMIT");
    console.table(totals);
    console.log(
      empty
        ? "Demo data committed."
        : "Demo users and counts already present. No changes made.",
    );
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Seed failed");
  process.exitCode = 1;
});
