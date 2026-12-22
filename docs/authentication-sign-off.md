# Task 1.10-R.8 and R.9 authentication sign-off

Authentication is ready for development sign-off against the post-0002/0003 schema. Task 1.12 can begin as offline development against the existing authorization interfaces. Production sign-off remains pending. Before using a deployed environment for Task 1.12, complete the owner-operated checks below. Task 1.12 was outside this review.

## Authentication and authorization

| Workflow | Reviewed behavior |
| --- | --- |
| Public registration | A server action validates name, email, and password. The confidential Cognito client signs the request with its secret hash and sets the app's public signup marker. Registration accepts no application role. A newly confirmed identity can proceed to patient setup. |
| Email confirmation and recovery | Cognito verifies the confirmation code. The backend binds provisioning to the canonical Cognito username, verified email, and subject. When provisioning is interrupted, the explicit retry verifies the user's password, matching JWTs and email, and access-token acceptance. Retry issues no local session and attempts revocation of its temporary refresh token. |
| Login and protected access | The server verifies both JWTs against the configured pool and app client. It checks signature, issuer, token use, expiry, and matching subject. The ID token supplies verified email and name. The access token must contain one recognized application role. The server requires scoped `GetUser` acceptance, matching username and subject, and exactly one matching current role from all pages of `AdminListGroupsForUser`. |
| Role and enablement changes | Missing, malformed, conflicting, or stale application roles confer no access. Unrelated groups confer no permissions. A stale role can lead to renewal and a fresh authorization decision. Disabled accounts are blocked through Cognito token rejection in the common guard. First-login completion also reads `Enabled` explicitly. IAM failure, inconsistent responses, timeouts, and unavailable verification fail closed. PostgreSQL profiles and client input supply no fallback authority. |
| Sessions and renewal | HttpOnly cookies hold the access, ID, and refresh tokens. Signed metadata binds their digests to the verified subject and original refresh deadline. Cookies use SameSite=Lax and Path=/ without a Domain. Production adds Secure and the `__Host-` prefix. Renewal checks subject binding and fresh authorization and keeps the original local deadline, capped at seven days. |
| Forgot and reset password | Separate confidential-client commands handle delivery and confirmation. Delivery responses are generic and provider throttling applies. Successful reset can clear a provably matching session in the current browser. It grants no session or role and performs no explicit remote revocation. Confirm other-device behavior against the deployed pool. |
| Sign-out | The action attempts Cognito refresh-token revocation and clears local session cookies and pending challenge state. Copied credentials can outlive a failed remote revocation. Requests already in flight may complete after sign-out or a role change. |

Authentication and session mutations use POST Server Actions. The framework applies its Origin and host check. Login, renewal, sign-out, password recovery, patient setup retry and first-login completion also require a browser Origin and HTTPS in production. Registration and email confirmation/resend rely on the framework check. The account page and all four dashboards enforce server-side permissions. Navigation reflects the approved role for presentation. The source contains no application Route Handlers or unprotected clinical endpoints. The runtime has no general application-level authentication rate limiter. Provider limits and the browser resend countdown have different purposes.

## Patient provisioning

The server checks the pool's `custom:dms_public_signup=v1` marker, verified subject and email, canonical username, and enabled and confirmed state. The owner must verify that the configured attribute is immutable and that only the confidential signup client can write it at creation. Professional accounts are created in Cognito through the owner-managed workflow with an approved group and a temporary password.

The repository uses a PostgreSQL transaction and a transaction-scoped advisory lock tied to the pool and subject. It checks the completion record and any existing app profile. The service preserves professional and unrelated memberships, assigns only `PATIENT`, and verifies current membership and identity state before recording completion. A repeated attempt can recognize a Cognito write whose response or PostgreSQL completion write was interrupted. The primary key and conflict-safe insert make the completion record idempotent. A completed identity or an identity with an existing app profile and no recognized role goes to support after revocation.

Cognito and PostgreSQL cannot commit atomically. A Cognito group write survives a database rollback, an external administrator can act between group reads and writes, and a revocation before a completion record or profile exists can look like interrupted initial setup. Coordinate changes for the same identity. In the Next.js implementation, normal login, renewal and password recovery perform no group assignment. The retained Task 2 candidate `aws/patient-provisioning/index.mjs` can assign `PATIENT` on a pre-authentication event and lacks the PostgreSQL completion guard. The owner must confirm that this handler is detached from both the Pre Authentication and Post Confirmation trigger slots for Task 1.

## First-login password challenge

`NEW_PASSWORD_REQUIRED` stores the Cognito session and canonical username only in server process memory, for at most three minutes. The browser receives an opaque random HttpOnly cookie and a separate form key bound to the encrypted Server Action. A mismatched form or cookie cannot act on another pending login. The server validates the new password and confirmation before it consumes the handle. It submits the challenge once and calculates `SECRET_HASH` with the Cognito-supplied username. It supports a missing required name. Other missing required attributes and additional challenges, including MFA, stop the flow.

Challenge completion binds the returned identity to the canonical username, confirms current enablement, and uses the same authentication and profile completion path as normal sign-in. It writes authenticated cookies only after authorization succeeds. Consumption, cancellation, a new sign-in, sign-out, and expiry invalidate the handle. The store is capped at 1,024 entries per process. Restart or cross-process routing loses the pending challenge and requires a new sign-in. Verify one process or routing affinity and a consistent Next.js Server Action encryption key across serving instances before rollout.

Application responses and diagnostics reviewed here contain no passwords, OTPs, token values, or AWS credentials. Sensitive tokens travel in protected session cookies or between the server and Cognito. Confirm deployed logging redacts request bodies, cookies and authorization headers.

## PostgreSQL dependency audit

| Expected `users` column | Definition and use |
| --- | --- |
| `id` | Generated UUID primary key. It remains stable across Cognito email and role changes. |
| `cognito_sub` | Unique nullable UUID. A verified subject links to the profile. NULL permits historical unlinked rows. The app is configured for one user pool and never links a historical row by email. Changing pools requires explicit identity reconciliation. |
| `full_name` | Required, nonblank display name up to 150 characters. Initialized from verified Cognito data. |
| `timezone` | Required, nonblank application preference defaulting to `UTC`. |
| `created_at`, `updated_at` | Required timestamptz values with current-time defaults. Migration 0001's trigger maintains `updated_at`. |

The six checked-in columns match the owner-reported live column list. Profile lookup uses a parameterized Cognito subject. First sign-in uses row locking, subject uniqueness and conflict handling. A verified patient gets a patient profile in the same transaction if one is missing. Existing names, timezones, profile fields, IDs and record relationships are preserved. The account page displays the profile. A profile-edit action is still future work. Across the schema, the reviewed primary keys, foreign keys, unique constraints, checks, and indexes retain their business meanings. Migration 0001 maintains timestamps on ten tables. The checked-in Drizzle definitions and SQL contain no database views. Externally defined views, policies, and dependencies require owner catalog verification.

### Remaining legacy references

| Class | Locations and disposition |
| --- | --- |
| A. Historical migration | `drizzle/0000_initial_schema.sql` defines the old columns, enums and index. `drizzle/meta/0000_snapshot.json` and `0001_snapshot.json` preserve them. `drizzle/0002_cognito_user_identity.sql` drops them. The header of `scripts/database/0003-public-patient-provisioning.sql` describes its compatibility with the pre-cutover schema. |
| B. Historical documentation | `docs/cognito-user-refactor.md` records the original dependencies and cutover procedure. `docs/cognito-reconciliation-and-patient-setup.md` records legacy reconciliation decisions. The historical ERD and scope milestones remain in `AGENTS.md`. Current documentation references to the column names explain their removal. |
| C. Reconciliation tooling | `scripts/database/audit-user-identities.sql` queries historical role, status and phone fields and requires a pre-cutover database. `scripts/cognito/reconciliation-source.ts` projects legacy role/status through `to_jsonb`. `scripts/cognito/reconciliation.ts` interprets historical values, and `scripts/cognito/reconcile-users.ts` runs the owner procedure. The AWS boundary and approved Cognito writes remain owner tooling. `scripts/database/verify-user-cutover.sql` can compare before/after identity relationships using stable IDs. |
| D. Legitimate domain status | `care_assignments`, `prescriptions`, `medication_logs`, `diet_plans`, `educational_articles`, and `notifications` retain domain statuses in schema, indexes, seed rows, fixtures and guards as applicable. Cognito enabled-state feedback and action outcome statuses also remain valid. |
| E. Test fixture | `scripts/cognito/reconciliation.test.ts` retains pre-cutover role and status cases. Auth session/group fixtures model Cognito claims. Database integrity fixtures test nullable and unique subjects and domain constraints. |
| F. Active runtime dependency | No remaining runtime query or ORM definition references a removed column. The prior catalog probe and compatibility insert in `src/features/users/server/user-repository.ts` were removed. Verified roles still control authorization and patient profile creation. |
| G. Obsolete or incorrect | The pre-edit README still directed readers to keep the old columns, the provisioning guide described a legacy insert path, and the database check expected exactly 13 public tables. These were corrected. The older technology table and identity-link instructions in `AGENTS.md` still describe PostgreSQL roles and writing email. Its Learner Lab section and this sign-off describe the current model. |

### Migration history and installation

This section records the original cutover. For current installations, use the [owner migration procedure](professional-provisioning.md#owner-migration-and-verification), which includes the journaled 0009 correction.

0002 is the last entry in `drizzle/meta/_journal.json`. It drops the user email and phone columns, legacy role/status columns, associated constraints and indexes, and the two enum types. It allows NULL subjects and clears only deterministic demo placeholders matched by both the known demo ID and expected placeholder. The user UUIDs and all foreign keys are preserved. The owner reports preservation of the development application records. This audit did not compare live rows or snapshots.

0003 creates `public.public_patient_provisioning` with `user_pool_id text NOT NULL`, `cognito_sub uuid NOT NULL`, and `completed_at timestamptz NOT NULL DEFAULT now()`. Its composite primary key is `(user_pool_id, cognito_sub)`. No foreign key is needed because the completion can be recorded before an application profile exists. The SQL is additive and can run in an owner-managed transaction. The migration statement itself is intended to run once. Runtime completion inserts are retry-safe.

`npm run db:migrate` tracks and applies only 0000 through 0002. The separate `drizzle.provisioning.config.ts` points at `drizzle-provisioning/` and `drizzle.__drizzle_provisioning_migrations`. The source copy has no migrations or journal in that directory. It does not track the standalone SQL under `scripts/database/`. For fresh installations, the owner applies the journaled set with `npm run db:migrate`, then applies 0003 once using:

```powershell
psql -X --single-transaction -v ON_ERROR_STOP=1 -f scripts/database/0003-public-patient-provisioning.sql
```

For an existing database, the owner checks the main journal, verifies the installed 0003 table, columns, defaults and primary key, and records the verified standalone application in the deployment's migration history. Apply a missing migration only after verifying schema and history on the intended database. Use the historical backup and reconciliation procedure when upgrading a database still on 0001. Leave already-applied SQL and migration journal entries intact. A future move to integrated history requires an owner-approved forward baseline that distinguishes present, absent, and mismatched table definitions.

## Resource-level authorization and future modules

The implemented permission guard validates the server-selected operation and the Cognito-authorized session. `patientOwnershipScope` binds the target patient profile to the signed-in user's internal UUID. `activeCareAssignmentScope` additionally requires a verified doctor or nutritionist, the role's operation permission, and a matching assignment with `ACTIVE` and `revoked_at IS NULL`. Admin privileges confer no clinical scope.

| Relationships | Future server-side checks |
| --- | --- |
| `patient_profiles.user_id → users.id`, `care_assignments.patient_id → patient_profiles.id`, `care_assignments.provider_id → users.id` | Verify patient/provider eligibility when creating assignments, and verify the acting provider's current role and active relationship at record access. Assignment uniqueness and revocation checks constrain relationship state. |
| `glucose_readings`, `meal_logs`, `exercise_logs` each link to `patient_profiles` | Bind patient reads and writes to ownership. Apply the operation-specific doctor or nutritionist read scope where approved. |
| `prescriptions` links to a patient profile and doctor user. `medication_logs` links to `prescriptions`. | Require an assigned doctor for prescription writes. Scope patient adherence through the parent prescription and its applicable status. |
| `diet_plans` links to a patient profile and nutritionist user. `diet_plan_items` links to `diet_plans`. `medical_notes` links to a patient profile and provider user. | Require an assigned nutritionist for diet writes. Enforce assigned-provider permissions for clinical feedback and patient-visible filters for reads. Scope plan items through the parent plan. |
| `educational_articles.author_id` and `notifications.user_id` link to `users.id`. | Enforce verified administrator permissions for publishing, published visibility for readers, and ownership for notification access. |

The seven direct user foreign keys validate row existence and preserve identity relationships. PostgreSQL cannot determine the current Cognito role for an existing user or invalidate assignments after a role change. Future features must apply the scope and feature-specific filters in the same read query. Clinical writes need same-transaction authorization predicates and row locks shared with the assignment revocation path. Final rule enforcement must be verified against each actual action and API as the modules are implemented.

## Environment and Learner Lab

The runtime reads server-only Cognito configuration and the session key. It rejects missing or malformed required authentication settings with unavailable outcomes. The PostgreSQL connection validates a missing or malformed URL before creating the pool and reports a fixed error without echoing credentials. This validates URL syntax and required components. Connectivity, certificate trust and credentials are deployment checks. PostgreSQL credentials and Cognito secrets have no `NEXT_PUBLIC_` usage. The AWS clients use the standard SDK credential chain. Use temporary Learner Lab credentials locally and the existing permitted role through `LabInstanceProfile` on Elastic Beanstalk. Production requires no static AWS keys. The ignore file excludes `.env*` except the placeholder example and excludes `*.pem`. Keep AWS credential files outside the project. Source-control history and credential files were outside the review.

| Deployed runtime permission | Purpose |
| --- | --- |
| `cognito-idp:AdminGetUser` | Resolve public signup identity and eligibility and verify first-login account enablement. |
| `cognito-idp:AdminListGroupsForUser` | Read current groups during protected access and before and after provisioning. |
| `cognito-idp:AdminAddUserToGroup` | Add the fixed `PATIENT` group during eligible public signup/retry. |

Scope runtime permissions to the configured pool where supported. Cognito client-authenticated APIs and access-token-authorized `GetUser` have separate requirements. Future in-app administrator provisioning would need separate approval and permission verification for `AdminCreateUser`, group changes, enablement or disablement, and administrative sign-out if included. The current Next.js app does not implement those administrator actions. Successful owner CLI calls do not verify the deployed principal. Deployed `LabRole` verification is pending.

## Changes and verification

| Modified files | Reason |
| --- | --- |
| `src/features/users/server/user-repository.ts`, `user-synchronization.ts` | Remove the post-cutover runtime catalog probe and legacy insert. Keep role decisions outside the profile insert. |
| `src/features/users/server/user-repository.test.ts`, `user-synchronization.test.ts` | Verify post-cutover SQL, subject conflicts, rollback and profile synchronization without legacy fields. The obsolete pre-cutover branch test was replaced with a post-cutover insert conflict check. |
| `src/db/index.ts`, `src/db/database-url.ts`, `src/db/database-url.test.ts` | Reject missing or malformed connection URLs using fixed error messages. Three synthetic tests cover valid, missing and malformed values. |
| `scripts/database/check-connection.ts` | Check the required Drizzle tables and the standalone provisioning table by name and avoid dumping raw connection errors. |
| `README.md`, `docs/cognito-user-refactor.md`, `docs/cognito-reconciliation-and-patient-setup.md`, this report | Document the current model, preserve historical instructions, and record migration, access and deployment evidence. |

The starting suite passed **424** tests, a net increase of 42 from the reported 382. The final suite passed **427 of 427**, with zero failed, skipped, or cancelled. The total increased by 45 from the reported baseline, including the three new URL tests. The run covered registration, confirmation, provisioning and retry, reconciliation, normal and first-login authentication, recovery, session integrity, disablement, renewal, RBAC, mocked PostgreSQL scopes and repositories, navigation, dashboards, and the retained Lambda suite. Without the original baseline manifest, the differences describe net counts.

```powershell
$suite = rg --files src scripts -g '*.test.ts' -g '*.test.tsx'
node --import tsx --import ./src/features/auth/server/session-test-setup.mjs --test --test-reporter=tap $suite aws/patient-provisioning/index.test.mjs
npm.cmd run typecheck
npm.cmd run lint -- scripts/database/check-connection.ts src/db/index.ts src/db/database-url.ts src/db/database-url.test.ts src/features/users/server/user-repository.ts src/features/users/server/user-repository.test.ts src/features/users/server/user-synchronization.ts src/features/users/server/user-synchronization.test.ts
npm.cmd run lint -- --max-diagnostics=200
```

- **TypeScript passed.** The project script ran `next typegen && tsc --noEmit` in a source-only staging directory with the installed dependencies and no dotenv files. Next.js generated route and layout types, and TypeScript checked the source, action and database types. Production bundling remains pending.
- **Targeted Biome passed for eight code files.** Repository-wide Biome returned exit code 1 with 67 errors and 15 warnings, down from 70 errors and 15 warnings before edits. Remaining findings include 39 formatting errors, 18 import-organization errors, five accessibility errors, two chart key errors, two hook dependency errors and one chart `dangerouslySetInnerHTML` error. Warnings include 13 type-only import findings, one unused import and one sidebar preference cookie warning. No auth or database issues were introduced by these findings.
- **Production build was not run.** The project command is `npm.cmd run build` in PowerShell. It loads project dotenv files, and the installed Next.js font integration can download Geist and Geist Mono from Google Fonts during compilation. The owner should run the real build with approved server settings and build-time font access. If downloads are prohibited in the build environment, use approved local copies of the same Geist font files with `next/font/local` and preserve the existing font variables. No mocked build was counted.
- **Owner-reported live verification** passed 13/13 first-login, 16/16 cross-role authorization and 15/15 security acceptance tests, for 44/44. These results predate this independent offline check and were supplied by the owner. No AWS or PostgreSQL service was contacted during the audit. The database connection and integrity scripts, SQL migrations and actual deployment remain outside the offline results.

## Owner-operated checks before deployment

1. Verify the live Drizzle journal and standalone 0003 definition and record. Compare the preserved IDs, validated foreign keys, unique subject constraint and timestamp trigger against the approved baseline. Run the connection and integrity checks on a synthetic owner-managed database.
2. Verify the deployed `LabRole` and `LabInstanceProfile`, private RDS connectivity and TLS, server secret configuration, HTTPS cookie behavior, and header limits. Verify the marker's immutable and exclusive creation settings and confirm the Task 2 trigger is detached.
3. Run `npm.cmd run build` in the configured build environment. Repeat the synthetic authentication smoke checks from the deployed app, including confirmation/retry, professional first login, role revocation, disablement, renewal, sign-out, and cross-device reset behavior. Check process routing for the challenge and confirm deployed logs exclude credentials and authentication payloads.
