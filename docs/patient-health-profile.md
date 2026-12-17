# Patient onboarding and health profile

Tasks 1.12.6 through 1.12.8 add patient self-service setup and editing to the existing application shell. The dashboard stays available throughout setup.

| Route | Patient experience |
| --- | --- |
| `/patient/dashboard` | Shows a setup reminder when completion is absent. The dashboard and Account link remain available. If readiness cannot be checked, it shows a short status message and preserves the rest of the dashboard. |
| `/patient/onboarding` | Personal information, diabetes and health information, then review and submit. **Complete later** returns to the dashboard. A completed patient is sent to their health profile. |
| `/patient/profile` | Shows the current health information and completion status. Patients finish initial setup before editing. Completed patients can save or reset edits. |
| `/account` | Edits the application name and displays the stored account time zone for all roles. |

**Health profile** appears in the patient desktop sidebar and mobile **More** menu. The existing breadcrumbs identify both profile and onboarding routes. These routes and links are restricted to patients.

## Fields and completion

| Database column | Self-service behavior |
| --- | --- |
| `date_of_birth date` | Required at setup and retained as a required value when editing. Calendar dates use date-only values. |
| `diabetes_type diabetes_type NOT NULL DEFAULT 'UNKNOWN'` | Required explicit selection. Values are `TYPE_1`, `TYPE_2`, `GESTATIONAL`, `PREDIABETES`, `OTHER`, and `UNKNOWN`. **Not sure** deliberately saves `UNKNOWN`. The type is patient-reported. |
| `diagnosis_date date` | Optional, on or after birth and on or before today. |
| `height_cm numeric(5,2)` and `weight_kg numeric(6,2)` | Optional positive measurements in cm and kg with up to two decimal places. A blank clears the value when submitted. |
| `target_glucose_min numeric(7,2)` and `target_glucose_max numeric(7,2)` | Existing paired target fields, preserved outside this self-service workflow. The schema provides no target unit or patient-editing rule. |
| `id uuid`, `user_id uuid`, `created_at timestamptz`, `updated_at timestamptz` | Internal identifiers, unique user relationship, and row timestamps. |
| `onboarding_completed_at timestamptz` | Nullable completion marker set by the server on successful initial submission. |

The patient's application time zone determines the latest allowed calendar date. Older invalid time zone values fall back to UTC. There are no age or clinical thresholds. The existing profile has no gender or sex field.

A patient profile created at sign-in currently gets `UNKNOWN` by default. Existing birth dates and other values can predate the workflow, so a row, a birth date, and `UNKNOWN` together cannot establish explicit submission. Migration 0004 adds the nullable timestamp and requires a birth date whenever populated. The database enum always contains a value. Application validation requires that the patient provide that value explicitly. Existing rows start with a null completion timestamp, including rows with historical health values.

Onboarding reuses the sign-in profile insert with a conflict on the unique user ID. It locks the profile row, validates dates against persisted values, and saves the input and timestamp in the same transaction. A repeat or concurrent submission returns the completed profile without replacing the first successful submission. Ordinary edits lock the same row, apply only submitted fields, and keep the timestamp. Disjoint concurrent edits are preserved. For concurrent changes to the same field, the last successful edit wins. Date checks use the latest stored values for fields omitted from the update. A database failure before commit leaves completion unrecorded.

## Authorization and privacy

The four feature services are `getOwnPatientProfile()`, `getOwnOnboardingState()`, `completeOwnPatientOnboarding(input)`, and `updateOwnPatientHealthProfile(input)`. Each uses the existing server-side permission guard with the current Cognito role and token acceptance checks. Queries bind the verified session's internal PostgreSQL user ID. Reads and writes accept no record ID, identity, role, or completion field from the client. Strict validation rejects extra input properties. Account names and time zones continue to come from PostgreSQL. Identity, roles, account enablement, verified email, and passwords remain with Cognito.

Draft values stay in the form's memory and are submitted only at the final step. Health data is read on the server with no shared caching. Responses expose only the fields the current UI uses. Failure responses contain generic messages. Storage diagnostics name the operation without including the raw database error, identifiers or health values. The dashboard readiness query retrieves only a Boolean. The existing care-assignment policies apply separately.

## Owner migration procedure

1. Use the owner-managed AWS Academy Learner Lab test database with synthetic records. Take the usual backup and inspect the deployed history. Confirm that the main history contains `0002_cognito_user_identity` and that the standalone `0003-public-patient-provisioning.sql` has been applied. For a fresh database, follow the README for those prerequisites.
2. Review [migration 0004](../drizzle/0004_patient_health_onboarding.sql). It adds a nullable column and a check constraint, with no backfill. Verify the intended database connection in the owner-controlled environment and schedule the schema change before releasing the new app code.
3. From the checkout root, run `npm run db:migrate` with the owner-managed database configuration. This applies 0004 through the main Drizzle journal. Standalone 0003 has its own deployment history, so the main journal deliberately skips index 3.
4. In the same database, verify the new column and constraint and check that existing completion values are still null immediately after migration. Compare pre- and post-migration counts and relationship checks with the owner baseline. Deploy the feature only after the schema verification.

```sql
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'patient_profiles'
  AND column_name = 'onboarding_completed_at';

SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid = 'public.patient_profiles'::regclass
  AND conname = 'chk_patient_profiles_onboarding_birth_date';

SELECT count(*) AS profile_count,
       count(onboarding_completed_at) AS completed_count
FROM public.patient_profiles;
```

## Owner live verification

1. Use two synthetic patient accounts and one synthetic account for each professional role in the owner-managed test deployment. Sign in as a new patient and verify the dashboard reminder, dashboard access, Account access, and sign-out. Open the health profile before setup and confirm the initial type is displayed as **Not provided**.
2. Start onboarding from the dashboard. Check that the name matches Account and that diabetes type starts unselected. Try leaving birth or type blank, a future date, a diagnosis before birth, and out-of-range measurement precision. Confirm that the appropriate field describes the problem. Enter valid values, move between steps with Continue and Back, then choose **Complete later**. Confirm that the reminder remains and that the unsubmitted values were not saved.
3. Repeat with synthetic date of birth `2000-02-29`, choose **Not sure**, and leave the optional fields blank. Review and submit using the keyboard, verify the pending and completion feedback, and confirm that the profile shows **Not sure** and the dashboard reminder disappears. Reopen the onboarding URL, sign out, and sign back in. Verify that completion persists and the route returns to the profile.
4. Edit height, weight and diagnosis date. Clear each optional field and save. Reset a draft edit and confirm it is discarded. In an owner database read, compare the same synthetic patient's profile ID, user ID, glucose targets and completion timestamp before and after the edits.
5. In two tabs for the second patient, reach the review step with different valid data and submit both. Confirm that one completion timestamp and one set of submitted values persist. After completion, edit different optional fields from two tabs and verify both changes survive. Compare the two patients' profiles and verify that signing in as either account only shows its own information.
6. Open both routes signed out and from each professional account. Verify the sign-in or access-denied view and the absence of patient health links in professional navigation. Repeat with an owner-prepared disabled fixture and, where permitted, an owner-prepared stale-role session. After restoring any test access, verify the Account flow and logout continue to work.
7. At phone and desktop widths, use light and dark themes. Check **More**, the expanded and collapsed desktop sidebar, breadcrumbs, form labels, keyboard focus, and readable errors and pending feedback. During an approved test-only database interruption, verify that the operation fails safely and that retry or reload reflects the committed profile after recovery.

## Offline verification

Run the full mocked suite with the PowerShell command in the README. The tests cover input validation, Cognito session and role enforcement, parameterized ownership, the transaction sequence, rollback, duplicate submission, completion feedback, and rendered dashboard and navigation states. PostgreSQL locking and concurrent transactions are simulated by the offline driver. Browser interaction, production build, and live Cognito and database verification require the owner environment described above.

This change passed 466 offline tests with zero failures or skips. The unchanged checkout passed 435 tests. Installed Next.js route generation and TypeScript passed with project environment-file loading excluded. Targeted Biome passed on 32 files, and the migration journal, additive SQL and snapshot chain were checked offline.

## Implementation files

New files

- `src/app/(dashboard)/patient/onboarding/page.tsx` and `src/app/(dashboard)/patient/profile/page.tsx`
- `src/features/patients/components/` contains `health-profile-details.tsx`, `health-profile-fields.tsx`, `patient-health-page.tsx`, `patient-profile-form.tsx`, `patient-profile-form.test.tsx`, and `patient-profile-reminder.tsx`
- `src/features/patients/schemas/patient-profile-schema.ts` and `patient-profile-schema.test.ts`
- `src/features/patients/server/` contains `patient-profile-actions.ts`, `patient-profile-service.ts`, `patient-profile-repository.ts`, and `patient-profile-repository.test.ts`
- `src/shared/constants/diabetes-types.ts`
- `drizzle/0004_patient_health_onboarding.sql` and `drizzle/meta/0004_snapshot.json`
- `docs/patient-health-profile.md`

Modified files

- `README.md` and `drizzle/meta/_journal.json`
- `src/app/(dashboard)/patient/dashboard/page.tsx`
- `src/db/schema/enums.ts` and `src/db/schema/patient-profiles.ts`
- `src/features/auth/components/account-details.tsx`, `src/features/auth/server/session.test.ts`, and `src/features/auth/server/session-test-setup.mjs`
- `src/features/authorization/role-policy.ts` and `role-policy.test.ts`
- `src/features/navigation/` updates `sidebar-navigation.ts`, `sidebar-route.ts`, `navigation-breadcrumbs.tsx`, `desktop-sidebar.test.tsx`, and `mobile-navigation.test.tsx`
- `src/features/users/server/user-repository.ts` and `user-repository.test.ts`

