# Diabetes Management System

Group project for **CT071-3-3-DDAC (Designing & Developing Cloud Applications)** at Asia Pacific University. The repository includes Cognito authentication, role dashboards, account settings, and patient health profile setup and editing.

## Local setup

Install Node.js and npm. Node.js 26 is compatible with the versions of Next.js and npm in the lockfile.

```bash
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Rendering the public pages requires no AWS credentials. Submitting the registration and verification forms against Cognito requires the existing server-side Cognito configuration.

If PowerShell blocks `npm.ps1`, use `npm.cmd` in place of `npm`.

## Development commands

| Command | Purpose |
| --- | --- |
| `npm run lint` | Run Biome checks. |
| `npm run typecheck` | Generate Next.js route types and check TypeScript. |
| `npm run build` | Create a production build. |
| `npm run start` | Serve the production build locally. |

The app uses `next/font/google` for Instrument Sans, Plus Jakarta Sans, and Red Hat Mono. The production build includes the fonts in the app's static assets.

Migration 0010 adds the two asynchronous profile photo tables. The owner migration bundle checks the 0009 catalog before an upgrade and the 0010 catalog afterward. Follow the [Task 2 release runbook](docs/deployment/task-2-release.md) before packaging or enabling asynchronous photo writes.

## Elastic Beanstalk source bundle

The optional in-app notification release uses a dedicated SNS topic and an IAM-authorized route on the existing HTTP API. See the [notification flags, packaging, and owner rollout](docs/deployment/in-app-notifications.md).

Run `npm.cmd run build:aws` in Windows PowerShell with Docker Desktop running. The default build produces one application ZIP and a SHA-256 file. Follow the [standard Elastic Beanstalk deployment guide](docs/deployment/eb-standard.md).

For `Dms-app-env`, the [persistent HTTPS runbook](docs/deployment/eb-standard-https.md) covers certificate generation, Secrets Manager, client trust, and renewal.

Build the optional protected application and host archive with `npm.cmd run build:aws -- --protected`. [Protected release and recovery guide](docs/deployment/aws-elastic-beanstalk.md)

## Administrator user directory

Administrators can open **User Management** from the dashboard or workspace navigation. The directory includes Cognito accounts that have yet to create an application profile. Account details let administrators suspend or restore an eligible patient, doctor, or nutritionist. See the [directory and account access workflows, IAM requirements, and owner acceptance procedure](docs/admin-user-directory.md).

Professional provisioning adds Doctor and Nutritionist creation, invitation recovery, and first-login email verification. It is disabled by default. See the [release gate, migration 0005, and owner acceptance procedure](docs/professional-provisioning.md).

## Educational content

Administrators manage all articles at `/admin/education`, including articles created by other administrators. Use **New article** to save a draft or publish immediately. Open an article from the management list to edit, publish, or withdraw it. Withdrawn articles are archived and can be published again. The article link stays the same across title and content edits.

All signed-in roles can use **Education** at `/education`. Only published articles appear in the list or at `/education/[slug]`. Article bodies are plain text and preserve paragraph breaks. Publication and update times display in the viewer’s browser time zone.

## Patient health profile

The patient dashboard shows a setup reminder until the patient completes `/patient/onboarding`. Setup requires a date of birth and an explicit diabetes type, including **Not sure**. Diagnosis date, height in cm, and weight in kg are optional. Patients can finish later and continue using the dashboard or Account.

Patients view and edit their own submitted information at `/patient/profile`, available in the desktop sidebar and mobile **More** menu. Edit your name on `/account`. See the [field definitions, authorization and owner live verification](docs/patient-health-profile.md).

Patients can add or clear a **Contact number** in their health profile. Enter the international country code, such as `+977`. If the patient has no saved date of birth and Cognito supplies a valid one, the onboarding form suggests it for confirmation.

All four roles can upload, replace, or remove a profile picture in **Account**. The picture is optional, and accounts with no picture use a bundled default. See the [profile migration, private S3 setup, and verification steps](docs/profile-pictures.md).

For the gated move of personal attributes to Cognito, see the [Cognito profile backfill and cutover](docs/cognito-profile-cutover.md).

## Patient email verification

After submitting registration, follow the verification link or open `/verify-email` directly. The link prefills the submitted email in the same tab. The Next.js backend assigns `PATIENT` after successful email confirmation for eligible public signups. If setup is interrupted, expand **Retry patient account setup** on the verification page and enter the registration credentials. Once setup is complete, sign in to obtain fresh Cognito claims and open the patient dashboard. See the [owner setup and reconciliation procedure](docs/cognito-reconciliation-and-patient-setup.md).

The form expects a six-digit numeric email code. Verify the code format, email delivery, and expiry with the configured user pool before relying on the live flow. Resend starts a 60-second countdown in the browser. Server requests remain subject to Cognito's own limits.

Run the mocked registration and verification tests without contacting Cognito.

```bash
node --import tsx --import ./src/features/auth/server/registration-test-setup.mjs --test src/features/auth/server/registration.test.ts src/features/auth/server/email-verification.test.ts
```

## Sign-in and sessions

At `/login` the confidential app client authenticates the user with Cognito `InitiateAuth`. The server verifies the access JWT signature, issuer, app client, token type, expiry, subject, and username. The ID JWT supplies verified profile attributes and must identify the same subject. The server grants a role from the access token's verified `cognito:groups` claim only when it contains exactly one recognized application group. DMS recognizes `PATIENT`, `DOCTOR`, `NUTRITIONIST`, and `ADMIN`. Unknown group names confer no permissions. An absent, unknown-only, malformed, or ambiguous claim denies access.

The server sends the verified access token to `GetUser` and requires the returned username and subject to match. This confirms that Cognito still accepts the token. API sign-in through `InitiateAuth` normally issues the `aws.cognito.signin.user.admin` scope. The app requires that scope before calling `GetUser` and blocks access when Cognito rejects the token or when acceptance cannot be established. See [AWS access token scope guidance](https://docs.aws.amazon.com/cognito/latest/developerguide/troubleshooting.html) and the [GetUser API reference](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_GetUser.html).

This flow is designed for AWS Academy Learner Lab. Cognito manages account enablement and application roles. The backend requires the access-token role to match current Cognito membership from `AdminListGroupsForUser`. Public patient setup uses `AdminGetUser` and `AdminAddUserToGroup` through the permitted deployment role. First-login completion also checks the account's enabled state with `AdminGetUser`. See the [runtime and owner IAM requirements](docs/cognito-reconciliation-and-patient-setup.md#iam-and-live-verification).

PostgreSQL resolves the application profile through `users.cognito_sub` and provides the stable user ID used for record ownership and care assignments. On eligible first sign-in, the app creates a missing user with the verified subject and initial display name. Cognito supplies the account email, role and enabled state. Migration 0002 removed `users.role` and `users.status`, along with the old email and phone columns. An existing unlinked user row requires owner review before attaching a verified subject.

A password sign-in with a verified `PATIENT` group also ensures the user has a patient profile in the same database transaction. Existing patient profiles keep their clinical values. New profiles start with the schema's `UNKNOWN` diabetes type and empty optional medical fields. See the [user-management dependency audit and cutover plan](docs/cognito-user-refactor.md).

Account displays the saved name and account time zone for all four roles. Select **Edit profile** to change the name. The application detects the browser's named time zone when it first creates an application profile. Existing account zones are preserved, including `UTC`, because stored rows do not identify whether the zone was defaulted or chosen. The account zone determines stable business dates while timestamps appear in each viewer's browser time zone.

Login and renewal require the existing server settings `AWS_REGION`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `COGNITO_CLIENT_SECRET`, and `DATABASE_URL`. They also require `AUTH_SESSION_SECRET`, a separate, randomly generated 32-byte key encoded as 64 hexadecimal characters. Set it in the deployment's server-side secret configuration and use the same value across app instances. Changing it invalidates existing local sessions. Supply a PostgreSQL URL with an explicit host and database name, percent-encode reserved characters in credentials, and configure private RDS access with verified TLS. Use temporary Learner Lab credentials locally and the attached permitted instance role in deployment.

| Cookie | Contents | Expiry |
| --- | --- | --- |
| `dms-access` | Verified access JWT | Verified expiry, capped at one hour and the refresh deadline |
| `dms-id` | Verified ID JWT | Verified expiry, capped at one hour and the refresh deadline |
| `dms-refresh` | Opaque Cognito refresh token | Original sign-in deadline, at most seven days |
| `dms-session` | HMAC-signed subject, deadline, and token digests | Same as the refresh cookie |

All four cookies use `HttpOnly`, `SameSite=Lax`, and `Path=/`, with no `Domain`. Production adds `Secure` and the `__Host-` prefix. The app checks size before writing any cookies. A value can use at most 3,800 encoded bytes, with 6,000 bytes for the authentication cookie header entries combined. Confirm the deployed load balancer and proxy can also accommodate the remaining request headers.

On an account or dashboard request, the Server Component reads the cookies and verifies the JWT pair. If either JWT has expired or its cookie is absent, the shared renewal component attempts one POST through a Server Action after hydration. The signed metadata authenticates the original subject and binds it to the refresh token and any remaining JWT. Renewal uses that subject in the Cognito secret hash, checks the new JWT pair against the same subject, and preserves the original refresh deadline. The existing refresh cookie stays in place when Cognito omits a replacement. This prevents a late renewal response from restoring the refresh cookie after logout. A renewal POST with an invalid session clears the cookies and redirects to sign-in. Each protected request requires verified claims, token acceptance, and an application profile. Renewal verifies the newly issued tokens, derives the role from the new access token, and checks acceptance before setting cookies. Cognito or database failures block access and preserve cookies for a retry when the session has not been established as invalid. Automatic renewal requires JavaScript.

Sign-in, renewal, and sign-out use POST-only Next.js Server Actions with the framework's Origin and host check. The app also requires a browser Origin and HTTPS in production. Sign-out attempts revocation of this session's refresh token, clears all four local cookies even if revocation fails, and returns to `/login`. Previously issued JWTs may continue to pass offline verification until expiry. Protected requests also check whether Cognito accepts the access token. If remote revocation fails, a copied refresh token may still be usable until Cognito expires or revokes it. Concurrent requests from separate tabs can overlap logout, so a request already in flight may complete with credentials valid when it started.

Cognito enforces provider throttling. Professionals use a Cognito-managed temporary password to complete first-login password setup at `/change-password`. Application-provisioned professionals with unverified email continue to `/verify-professional-email` when the release gate is enabled. Other owner-managed accounts follow the [existing first-login procedure](docs/cognito-first-login.md).

### App client settings and role changes

In the owner-managed pool, configure a **five-minute access-token lifetime** and leave token revocation enabled. Five minutes applies to newly issued access tokens. Existing tokens keep their original expiration. Keep `USER_PASSWORD_AUTH` and `REFRESH_TOKEN_AUTH` available for the existing confidential client and keep refresh-token rotation off while using this refresh flow. The app renews short-lived tokens on demand and keeps the original local session deadline of at most seven days. Confirm the scope is present after both sign-in and renewal in the owner-managed test pool. See [app client token lifetime settings](https://docs.aws.amazon.com/cli/latest/reference/cognito-idp/update-user-pool-client.html) and [refresh-token configuration](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-refresh-token.html).

`GetUser` checks token acceptance. `AdminListGroupsForUser` supplies current membership. The app blocks a stale access token from using its former role and can renew the existing bound session after a change to a single recognized role. Removed or conflicting groups deny application access. Account disablement revokes Cognito tokens and blocks future sign-in. The application rejects tokens Cognito declines. For future privileged role changes, use an authorized administrative workflow that prevents overlapping application roles, verifies the final group membership, and revokes affected sessions, for example with administrative global sign-out where permitted. Require a fresh sign-in or newly issued token and verify that old sessions can no longer use the previous permissions. See [Cognito revocation behavior](https://docs.aws.amazon.com/cognito/latest/developerguide/token-revocation.html).

The owner applied migrations 0002 and 0003 to the development database and approved skipping the historical bulk account migration. The [reconciliation procedure](docs/cognito-reconciliation-and-patient-setup.md#dry-run-and-review) remains available for approved pre-cutover snapshots.

Run the complete mocked suite offline from PowerShell.

```powershell
$suite = rg --files src scripts aws -g '*.test.ts' -g '*.test.tsx' -g '*.test.mjs' -g '!**/node_modules/**' |
  Where-Object { $_ -notmatch 'report-api-client\.test\.ts$' }
node --import tsx --import ./src/features/auth/server/session-test-setup.mjs --test $suite
node --import tsx --import ./src/server/aws/report-api-client-test-setup.mjs --test src/server/aws/report-api-client.test.ts
```

The R.8 and R.9 review ran 427 offline tests with zero failures or skips. The owner separately reported 44 passing live tests. Deployment checks are recorded in the [authentication sign-off](docs/authentication-sign-off.md).

## Password recovery

Open `/forgot-password` from sign-in and enter the account email. Continue to `/reset-password` in the same tab to prefill the editable email and carry over the resend countdown. A reload or a direct visit lets you enter the email manually. Recovery uses the existing confidential Cognito client for every eligible role. The next sign-in verifies the access token's group claim and checks token acceptance before resolving the application profile.

Recovery requests use `ForgotPasswordCommand` for both initial delivery and resend. Delivery and provider outcomes share a generic response because failures during delivery may depend on account eligibility. Cognito enforces its own throttling. The 60-second countdown is browser-only and can be bypassed by reloading or sending requests directly. There is no application-level rate limiter, and provider response times may vary. Use the user pool's account-existence protection settings and verify behavior in the deployed environment.

After Cognito accepts `ConfirmForgotPasswordCommand`, the app clears this browser's four session cookies if the existing signed session and a Cognito `GetUser` lookup identify the same current verified email and subject. If the access token is absent, expired, or rejected, or Cognito cannot confirm the match, the app preserves the cookies. Recovery issues no session and performs no explicit remote revocation. Previously issued JWTs may continue to pass offline verification until expiry. Protected access checks their current acceptance by Cognito. Confirm refresh-token behavior and the effect of recovery on other devices in the configured pool.

### Owner password recovery verification

In the owner-managed test deployment, use synthetic patient, doctor, nutritionist, and administrator accounts. Verify that the confidential client can send and confirm an email recovery code, the code format and expiry match the form, and a verified email is configured as the recovery destination. Compare the feedback and cooldown for a known, unknown, and throttled address. Open the reset page directly and after a refresh. Check editable email handoff, pasting a code with a leading zero, password visibility, keyboard behavior, resend after 60 seconds, and the sign-in link after success.

Verify that the old password fails and that the new password still requires sign-in and an active application account. In the same browser, check that a matching valid session is cleared and that a different signed-in account remains signed in. Test a synthetic suspended or inactive account and verify that recovery leaves its access blocked. Check other devices separately.

Run the mocked recovery tests offline.

```bash
node --import tsx --import ./src/features/auth/server/session-test-setup.mjs --test src/features/auth/server/password-recovery.test.ts
```


## Role and record authorization

| Role | Dashboard | Additional permissions |
| --- | --- | --- |
| Patient | `/patient/dashboard` | Manage own glucose, meals, and exercise. Record own medication adherence. View own care team, applicable prescriptions and diet plans, and feedback marked visible to the patient. |
| Doctor | `/doctor/dashboard` | View permitted information and monitor health records for assigned patients. Manage assigned patients' prescriptions and provide medical feedback. |
| Nutritionist | `/nutritionist/dashboard` | View permitted assigned-patient information, review nutrition data, perform nutritional analysis, manage diet plans, and provide dietary recommendations for assigned patients. |
| Administrator | `/admin/dashboard` | Manage users, care assignments, and educational content. |

Every role can view its own account, manage its own profile, view published education, and access its own notifications. Each role can open only its listed dashboard. Administrative permissions confer no clinical record access.

### Prescriptions

Doctors open `/doctor/prescriptions` and select a patient from their active medical assignments. At `/doctor/prescriptions/[patientId]`, they can create prescriptions and review the ones they issued. An active prescription can be edited, completed, or cancelled while the assignment remains active. Completed and cancelled prescriptions stay in history. Each prescription stores one medication and its directions.

Patients open `/patient/prescriptions` to review their own prescriptions. An active prescription is current between its start and end dates, inclusive, in the patient's saved time zone. A future start date shows under upcoming prescriptions. An elapsed end date or a completed or cancelled status puts the prescription in history.

Patients can use **Log a dose** on a current prescription. Enter the scheduled dose time and choose Taken, Missed, or Skipped. Taken also requires the actual time taken. Enter and review times in the browser's local time zone. The server checks that the instants fall within the prescription dates in the account's time zone and are at or before the current time. Each prescription and scheduled time can have one entry, so doses at different times on the same day can be recorded separately. Frequency remains the directions as written by the prescriber.

Adherence history shows saved entries, including entries linked to prescriptions that have ended. It lists the scheduled dose, time taken where applicable, and when the entry was recorded. Task 1.19 uses the existing patient-only adherence permission. The local requirements leave medication-log correction and a clinician adherence screen for separate work.

### Diet plans (Task 1.20)

Nutritionists select a patient from their active nutrition assignments at `/nutritionist/diet-plans`. The workspace at `/nutritionist/diet-plans/[patientId]` shows plans the signed-in nutritionist authored. Save a draft or mark a plan active to share it. The author can edit a draft or active plan while the assignment remains active. An elapsed end date changes patient applicability while the stored status stays active. The local requirements leave cross-author edits unspecified, so edit access stays with the author. Completed and cancelled plans are read-only. The local requirements specify no diet plan completion, cancellation, replacement, or deletion procedure.

Patients use `/patient/diet-plans` to see their published plans. An active plan applies from its start date through its end date, inclusive, in the patient's saved time zone. A plan with no end date stays applicable after it starts while active. Future active plans appear under Upcoming. Expired active plans and completed or cancelled plans appear in history. Drafts are private to their author. If published plans overlap, each applicable plan is shown as current. The schema defines no priority or automatic replacement rule.

Plans can include guidance, optional daily calorie and carbohydrate targets, and meal items ordered by plan day and meal type. Items support a free-text portion, optional nutrition values and instructions. Calendar dates stay as entered, and the last-updated timestamp uses the viewer's browser time zone. Planned meals and meal logs are independent.

### Medical notes and patient feedback (Task 1.21)

Doctors select a patient from their active medical assignments at `/doctor/medical-notes` or open Medical Notes from the patient's My Patients overview. At `/doctor/medical-notes/[patientId]`, the form identifies the patient and defaults to a private clinical note. Choose patient-visible feedback to share guidance. The saved history shows the signed-in doctor's entries for that patient, with author, audience and creation time. Saving requires the verified author and an active medical assignment.

Patients use `/patient/medical-feedback` to read entries explicitly shared with them, including existing shared entries from seed-era nutritionist authors. Both audiences use the existing `medical_notes` table. Each row is a standalone record with its own visibility, author and patient. Feedback runs from clinician to patient. The existing permission policy grants this write workflow to doctors, and patients have read-only access. Nutritionists and administrators have no Task 1.21 workspace.

The local requirements do not specify cross-author access, edits, signing or a correction workflow. The doctor history is therefore author-scoped, private notes stay private, and saved entries are read-only. The title is limited to 200 characters and the message uses the database text field within the existing Server Action request limit. The database supplies timestamps and the history displays creation time in the viewer's browser time zone.

### Task 1.23 in-app notifications

The Notifications entry opens `/notifications` for patients, doctors, nutritionists, and administrators. The inbox shows delivered rows for the signed-in account, newest first. It displays browser-local timestamps, labels unread items, and saves the first read time in PostgreSQL. Existing synthetic seed rows have `PENDING` status and stay outside the inbox.

The local requirements leave event triggers open. Task 1.23 uses one event: a nutritionist publishing an existing diet plan draft by changing it from `DRAFT` to `ACTIVE` in `/nutritionist/diet-plans/[patientId]`. The recipient is the user who owns the plan's verified patient profile. The plan, meal items, and `DIET_PLAN_UPDATE` notification commit in the same transaction. The locked status check and unique per-plan publication key prevent duplicate delivery. Other saves, including plans created directly as active, do not generate notifications in this task.

The inbox displays fixed event text and carries no links to clinical records. Delivery is entirely in-app.

### Date and time conventions

On the patient glucose, meal, exercise and medication adherence histories, select **Today** to filter by the browser's automatically detected time zone. The server compares stored timestamps with the start of that local day and the start of the next day. Glucose, meal and exercise lists show up to their usual 20 entries. Adherence history filters by scheduled dose time and keeps its pagination. Prescription and diet-plan applicability uses the saved patient time zone.

| Value | Screens | Handling |
| --- | --- | --- |
| Timestamp | Patient glucose, meal and exercise histories, edit forms and delete confirmations. Prescription dose logging and adherence history. Patient Care Team, doctor and nutritionist assigned-patient lists and details, admin assignment and user tables and details, and invitation retry times. | Show in the viewer's browser zone after hydration. Convert manually entered dose times to an instant on the device. Reject times that repeat or do not exist when clocks change. The database supplies Log now and record creation times. |
| Calendar date | Patient birth and diagnosis dates, and prescription start and end dates in patient and doctor views. | Keep the date as a calendar value. Validate date boundaries using the stored account zone. |
| Recurring time of day | Prescription reminder times in the database. The application currently has no reminder time editor or display. | Retain the time of day. Written prescription frequencies remain free text. |

Current dashboards contain no dated records to convert. Glucose, meal, and exercise corrections retain their original recorded times. Security audit timestamps use UTC for log correlation.

In the owner-managed test environment, sign in with a synthetic doctor and two synthetic patients. Verify prescription creation, prefilled edits, status changes, and patient visibility through the two workspaces. Before release, also verify both assignment-revocation lock orders and agree on the handling of in-flight identity revocation as described below.

### Applying the guards

Use `requirePermission` with an operation selected by server code in a Server Action, Route Handler, or feature service. It throws `AuthorizationError` with status `401` for missing or renewable sessions, `403` for denied access, and `503` when authorization is temporarily unavailable. Map these to a generic client response. In rendered pages, `getPermissionAccess` also supports the renewal view and safe navigation to the user's own dashboard.

For patient data reads, pass the target patient profile UUID, operation, and resource table's patient profile foreign-key column to `patientOwnershipScope` or `activeCareAssignmentScope`. Combine the predicate with the record ID and feature-specific visibility or applicability filters in the same SQL statement. Both guards verify the session and bind the application user UUID. Provider scope also checks explicit actor enablement and current target patient eligibility. It requires an `ACTIVE` assignment with `revoked_at IS NULL` and approved scope matching the current Cognito role. Treat zero matching rows as denied and use the same response for an absent or inaccessible record. The `requirePatientOwnership` and `requireActiveCareAssignment` helpers run stand-alone checks. See [Phase A care assignments](docs/care-assignments.md) for the lifecycle and migration verification.

For protected clinical mutations, authorize the acting principal with verified Cognito claims and token acceptance and enforce record scope in the same transaction as the write. Lock the patient profile and relevant assignment in that order so assignment revocation and a write conflict on the assignment row. Apply the same scope and feature-specific conditions in the write and verify that an eligible row was affected. Cognito and PostgreSQL cannot share a transaction. Agree on how to handle in-flight writes during identity revocation before releasing clinical mutations.

### Owner browser verification

In an owner-managed test deployment, use synthetic accounts for each role. Sign in and verify the destination, role label, display name, account link, return link, and sign-out. Visit all four dashboard URLs directly while signed in as each role. Expect one allowed page per account and three access-denied pages that link to the account's dashboard. Repeat a direct visit signed out and expect `/login`. Use a narrow viewport and keyboard navigation to check the layout and controls.

With a valid refresh session, remove only the access or ID cookie in browser devtools and reload each dashboard. Verify that the loading state shows no profile data, there is one renewal POST, and the dashboard rechecks authorization. Change a test account's Cognito group or disable it using owner-managed fixtures, then reload the previous dashboard. For a role change, verify that the old token cannot use its former role and that a freshly issued token leads to the new dashboard. For a disablement, check that dashboard access is blocked. Test a database outage in the test environment and confirm that reload or retry recovers the session once service is restored. Check the public registration and verification pages still open.

### Owner PostgreSQL verification

Use synthetic data in an owner-managed test database. Exercise both record scopes with matching accounts, two patient profiles, and assigned and unassigned providers. Check that an eligible patient sees only their own records and that a missing profile, mismatched UUID, disabled Cognito account, and unknown operation all fail closed. Test `ACTIVE`, `PENDING`, and `REVOKED` assignments, including an assignment for another provider or another patient. Confirm that an assigned doctor can use prescription permissions, an assigned nutritionist can use diet plan permissions, and cross-role writes and administrator clinical access are denied. Verify wrong account, assignment, and patient IDs all produce the same denied response. When a feature adds a write, use two transactions to reproduce both lock orders for assignment revocation before releasing that write.

## Project layout

- `src/app/` contains App Router pages, layouts, and global styles.
- `src/shared/components/ui/` contains shared shadcn/ui primitives.
- `public/` contains static assets.

See [AGENTS.md](AGENTS.md) for project rules, assignment requirements, and the planned feature structure.
