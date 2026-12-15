# Diabetes Management System

Group project for **CT071-3-3-DDAC (Designing & Developing Cloud Applications)** at Asia Pacific University. The project aims to support diabetes management through health tracking and education. The repository currently contains the Next.js application scaffold and shared UI components.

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

The app uses `next/font/google` for Geist. The first compilation may need access to Google Fonts.

## Patient email verification

After submitting registration, follow the verification link or open `/verify-email` directly. The link prefills the submitted email in the same tab. You can edit the address or enter it manually after a refresh. Confirmation and resend use the existing confidential Cognito app client.

The form expects a six-digit numeric email code. Verify the code format, email delivery, and expiry with the configured user pool before relying on the live flow. Resend starts a 60-second countdown in the browser. Server requests remain subject to Cognito's own limits.

Run the mocked registration and verification tests without contacting Cognito.

```bash
node --import tsx --import ./src/features/auth/server/registration-test-setup.mjs --test src/features/auth/server/registration.test.ts src/features/auth/server/email-verification.test.ts
```

## Sign-in and sessions

Verified users can sign in at `/login` and land on the dashboard for their current PostgreSQL role. The shared `/account` page shows their name, verified email, application role, and account status and links back to their dashboard. Cognito handles the credentials and supplies the verified subject and email. PostgreSQL supplies the application profile, role, and account status. On the first eligible sign-in, the app creates a patient user with the verified name and email. Later sign-ins can update the email for the same subject if it is available. Email ownership alone cannot link accounts.

Login and renewal require the existing server settings `AWS_REGION`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `COGNITO_CLIENT_SECRET`, and `DATABASE_URL`. They also require `AUTH_SESSION_SECRET`, a separate, randomly generated 32-byte key encoded as 64 hexadecimal characters. Set it in the deployment's server-side secret configuration and use the same value across app instances. Changing it invalidates existing local sessions.

| Cookie | Contents | Expiry |
| --- | --- | --- |
| `dms-access` | Verified access JWT | Verified expiry, capped at one hour and the refresh deadline |
| `dms-id` | Verified ID JWT | Verified expiry, capped at one hour and the refresh deadline |
| `dms-refresh` | Opaque Cognito refresh token | Original sign-in deadline, at most seven days |
| `dms-session` | HMAC-signed subject, deadline, and token digests | Same as the refresh cookie |

All four cookies use `HttpOnly`, `SameSite=Lax`, and `Path=/`, with no `Domain`. Production adds `Secure` and the `__Host-` prefix. The app checks size before writing any cookies. A value can use at most 3,800 encoded bytes, with 6,000 bytes for the authentication cookie header entries combined. Confirm the deployed load balancer and proxy can also accommodate the remaining request headers.

On an account or dashboard request, the Server Component reads the cookies and verifies the JWT pair. If either JWT has expired or its cookie is absent, the shared renewal component attempts one POST through a Server Action after hydration. The signed metadata authenticates the original subject and binds it to the refresh token and any remaining JWT. Renewal uses that subject in the Cognito secret hash, checks the new JWT pair against the same subject, and preserves the original refresh deadline. The existing refresh cookie stays in place when Cognito omits a replacement. This prevents a late renewal response from restoring the refresh cookie after logout. A renewal POST with an invalid session clears the cookies and redirects to sign-in. Each protected request and renewal requires a current active PostgreSQL account with a recognized role. After renewal, the same page evaluates the current role again. A database outage blocks access and keeps the existing cookies so the user can retry. Automatic renewal requires JavaScript.

Sign-in, renewal, and sign-out use POST-only Next.js Server Actions with the framework's Origin and host check. The app also requires a browser Origin and HTTPS in production. Sign-out attempts revocation of this session's refresh token, clears all four local cookies even if revocation fails, and returns to `/login`. Previously issued JWTs may continue to pass offline verification until expiry. If remote revocation fails, a copied refresh token may still be usable until Cognito expires or revokes it. Concurrent requests from separate tabs can overlap logout, so a request already in flight may complete with credentials valid when it started.

Cognito enforces provider throttling. This task adds no application-level rate limiter. Accounts requiring an initial password change or an MFA challenge need help from an administrator before they can use this login flow.

Run the complete mocked suite offline.

```bash
node --import tsx --import ./src/features/auth/server/session-test-setup.mjs --test src/features/auth/server/registration.test.ts src/features/auth/server/email-verification.test.ts src/features/auth/server/session.test.ts src/features/users/server/user-synchronization.test.ts src/features/users/server/user-repository.test.ts src/features/authorization/role-policy.test.ts
```

## Password recovery

Open `/forgot-password` from sign-in and enter the account email. Continue to `/reset-password` in the same tab to prefill the editable email and carry over the resend countdown. A reload or a direct visit lets you enter the email manually. Recovery uses the existing confidential Cognito client for every eligible role. The next sign-in still checks the PostgreSQL account's current status and role.

Recovery requests use `ForgotPasswordCommand` for both initial delivery and resend. Delivery and provider outcomes share a generic response because failures during delivery may depend on account eligibility. Cognito enforces its own throttling. The 60-second countdown is browser-only and can be bypassed by reloading or sending requests directly. There is no application-level rate limiter, and provider response times may vary. Use the user pool's account-existence protection settings and verify behavior in the deployed environment.

After Cognito accepts `ConfirmForgotPasswordCommand`, the app clears this browser's four session cookies if the existing signed session and a Cognito `GetUser` lookup identify the same current verified email and subject. If the access token is absent, expired, or rejected, or Cognito cannot confirm the match, the app preserves the cookies. Recovery issues no session and performs no explicit remote revocation. Previously issued JWTs may continue to pass offline verification until expiry. Confirm refresh-token behavior and the effect of recovery on other devices in the configured pool.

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
| Patient | `/patient/dashboard` | Manage own glucose, meals, and exercise. Record own medication adherence. View own applicable prescriptions and diet plans and feedback marked visible to the patient. |
| Doctor | `/doctor/dashboard` | View permitted information and monitor health records for assigned patients. Manage assigned patients' prescriptions and provide medical feedback. |
| Nutritionist | `/nutritionist/dashboard` | View permitted assigned-patient information, review nutrition data, perform nutritional analysis, manage diet plans, and provide dietary recommendations for assigned patients. |
| Administrator | `/admin/dashboard` | Manage users, care assignments, and educational content. |

Every role can view its own account, manage its own profile, view published education, and access its own notifications. Each role can open only its listed dashboard. Administrative permissions confer no clinical record access.

### Applying the guards

Use `requirePermission` with an operation selected by server code in a Server Action, Route Handler, or feature service. It throws `AuthorizationError` with status `401` for missing or renewable sessions, `403` for denied access, and `503` when authorization is temporarily unavailable. Map these to a generic client response. In rendered pages, `getPermissionAccess` also supports the renewal view and safe navigation to the user's own dashboard.

For patient data reads, pass the target patient profile UUID, operation, and resource table's patient profile foreign-key column to `patientOwnershipScope` or `activeCareAssignmentScope`. Combine the returned predicate with the record ID and the feature's own visibility or applicability filters in the same SQL statement. The scopes bind the application user ID from the verified session, the current role and account status, and the patient profile UUID. Provider scope also requires an `ACTIVE` assignment with `revoked_at IS NULL`. Treat zero matching rows as denied and use the same response for an absent record and an inaccessible record. The `requirePatientOwnership` and `requireActiveCareAssignment` helpers run stand-alone checks for a patient profile. Use the query predicates when fetching protected data so the check and fetch share the same database statement.

When implementing future mutations, acquire row locks in the same transaction as the write. Use `SELECT … FOR UPDATE` on the acting user and relevant patient profile and, for a provider, on the matching assignment. Check the locked rows for the current role, active status, ownership or live assignment, and null revocation time. Apply the same scope and record-specific conditions in the write and verify that an eligible row was affected. Coordinate role, ownership, and assignment updates using a consistent lock order. If revocation commits first, the write must deny access when it acquires the lock. If the write acquires the lock first, revocation waits and takes effect after the write commits. This task adds read-only scopes and checks. Feature-specific visibility rules and transactional write enforcement belong to the features that use them.

### Owner browser verification

In an owner-managed test deployment, use synthetic accounts for each role. Sign in and verify the destination, role label, display name, account link, return link, and sign-out. Visit all four dashboard URLs directly while signed in as each role. Expect one allowed page per account and three access-denied pages that link to the account's dashboard. Repeat a direct visit signed out and expect `/login`. Use a narrow viewport and keyboard navigation to check the layout and controls.

With a valid refresh session, remove only the access or ID cookie in browser devtools and reload each dashboard. Verify that the loading state shows no profile data, there is one renewal POST, and the dashboard rechecks authorization. Change a test account's role or suspend it using owner-managed fixtures, then reload the previous dashboard. For a role change, check the access-denied link goes to the new dashboard. For a suspension, check there is no dashboard access. Test a database outage in the test environment and confirm that reload or retry recovers the session once service is restored. Check the public registration and verification pages still open.

### Owner PostgreSQL verification

Use synthetic data in an owner-managed test database. Exercise both record scopes with matching accounts, two patient profiles, and assigned and unassigned providers. Check that an eligible patient sees only their own records and that a missing profile, mismatched UUID, inactive account, and unknown operation all fail closed. Test `ACTIVE`, `PENDING`, and `REVOKED` assignments, including an assignment for another provider or another patient. Confirm that an assigned doctor can use prescription permissions, an assigned nutritionist can use diet plan permissions, and cross-role writes and administrator clinical access are denied. Verify wrong account, assignment, and patient IDs all produce the same denied response. When a feature adds a write, use two transactions to reproduce both lock orders for assignment revocation before releasing that write.

## Project layout

- `src/app/` contains App Router pages, layouts, and global styles.
- `src/shared/components/ui/` contains shared shadcn/ui primitives.
- `public/` contains static assets.

See [AGENTS.md](AGENTS.md) for project rules, assignment requirements, and the planned feature structure.
