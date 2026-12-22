# Professional account provisioning

## Release gate

Set the server environment variable `PROFESSIONAL_PROVISIONING_ENABLED=false` or leave it unset for normal deployments. Only the literal value `true` enables creation, invitation, recovery, resend, and restricted professional email verification. Use `true` in an owner-controlled acceptance deployment after applying 0005. Keep production disabled until the acceptance checks below pass. Restart all app instances after changing the setting and configure the same `AUTH_SESSION_SECRET` on each instance. Disabling the gate pauses verification for professionals in the middle of onboarding. Existing verified sessions and patient registration continue through their existing flows.

The administrator dashboard and directory link to `/admin/users/new` when enabled. `/admin/users/provisioning` lists unresolved operations and `/admin/users/provisioning/[operationId]` shows the last confirmed stage, current invitation eligibility, and explicit recovery options. The directory includes status for accounts whose Cognito subject and username match a provisioning record. The verification route is `/verify-professional-email`.

## Migration 0005

| Table | Contents and constraints |
| --- | --- |
| `professional_provisioning_operations` | UUID operation, configured pool, normalized email reservation unique within the pool, professional role intent, acting application user FK, requested name until identity binding, immutable bound Cognito username and subject, last confirmed stage, review and failure classification, durable claim and pending-write marker, invitation attempt, completion and audit timestamps. Username and subject are independently unique within the pool. |
| `professional_verification_contexts` | One replaceable restricted context per provisioning operation, linked by FK. Stores a random-handle digest, AES-GCM ciphertext, expiry, and send and verify attempt timestamps. A finalized or cancelled context clears the digest and ciphertext. |

The schema leaves existing account and medical rows intact. The transition trigger rejects skipped or reversed stages, identity and intent replacement, and changes to recorded completion and owner-review timestamps. `requested_role` records intent. The application derives authorization through verified Cognito claims and current group membership.

### Owner migration and verification

Use a backup and an owner-controlled database connection with `DATABASE_URL` configured. Review [migration 0005](../drizzle/0005_professional_provisioning.sql) and the [patient provisioning correction](../drizzle/0009_public_patient_provisioning.sql) before running these commands from the repository root. Migration 0009 handles fresh databases and databases with a compatible standalone 0003 table.

```powershell
npm run db:migrate
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -c "SELECT to_regclass('public.professional_provisioning_operations'), to_regclass('public.professional_verification_contexts'), to_regclass('public.public_patient_provisioning');"
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -c "SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.professional_provisioning_operations'::regclass AND NOT tgisinternal ORDER BY tgname;"
```

Confirm all three tables and the `trg_professional_transition` and `trg_updated_at` triggers. On an upgrade, compare account, clinical, and provisioning records with the pre-migration inventory before reopening traffic.

If Drizzle Kit exits during 0009 without displaying the PostgreSQL error, run this diagnostic on the intended database during the migration window. It displays the PostgreSQL error and rolls back the transaction. Compare any reported mismatch with the historical SQL before retrying the journaled migration.

```powershell
psql -X "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -c BEGIN -f drizzle/0009_public_patient_provisioning.sql -c ROLLBACK
```

On a separate disposable database, apply the main journal with `npm run db:migrate` before running the synthetic fixture and integrity checks. The integrity script checks exact demo fixture counts and rolls back its writes.

```powershell
npm run db:seed
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/database/integrity.sql
```

## Workflow and recovery

Each mutation checks the request origin, session, live Cognito token acceptance, current ADMIN membership, and the subject-bound enabled administrator. The server limits creation to Doctor and Nutritionist. It reserves the normalized email before touching Cognito and uses the pool's email uniqueness enforcement as the final collision guard. An exact email lookup alone cannot establish ownership of a Cognito identity.

| Last confirmed stage | Meaning |
| --- | --- |
| `RESERVED` | Email and role intent are reserved. |
| `ACCOUNT_CREATED` | Fresh Cognito reads matched the normalized email, subject, canonical username, immutable operation marker, and eligible account state. |
| `GROUP_ASSIGNED` | Cognito shows only the requested professional group. |
| `READY_TO_INVITE` | Identity and role are established. The app checks invitation eligibility again immediately before a write. |
| `INVITATION_ACCEPTED` | Cognito accepted an invitation request and its identity was confirmed. Mailbox delivery remains unconfirmed. |

The workflow uses `AdminCreateUser` with `SUPPRESS` and only `email`, `name`, and `custom:dms_provisioning_ref`. Cognito generates the temporary password. The app checks for the absence of `custom:dms_public_signup` and reads all group pages. Group writes use the canonical username. Invitation writes use `RESEND` with the normalized email and `EMAIL`. Immediately before dispatch, the app resolves that email to the same subject, canonical username, and operation marker. The pool rejected a canonical UUID username for RESEND during owner rehearsal.

A short database claim coordinates competing app instances. A committed pending-write marker precedes every consequential provider call. A database row lock checks that the dispatching worker still owns the claim. SDK writes use one attempt. A crash or timeout can leave the provider outcome unknown. Explicit recovery reconciles live state with the marker before continuing. If a creation write might have succeeded and fresh reads cannot prove provenance, or a group write might have succeeded and the expected group is absent, the operation requires owner review. Observed role divergence also requires owner review. Recovery cannot bind the owner’s manually created rehearsal account.

Invitation attempts have a five-minute database-enforced cooldown. The app records the attempt before dispatch. After an ambiguous RESEND, ordinary recovery checks state and preserves the unknown outcome. A separate authorized resend is available after the cooldown for an eligible account. It can reset the prior temporary password. A professional who completed password setup is ineligible for subsequent invitation writes.

Cognito reads and writes cannot share a transaction with PostgreSQL. An owner-side Cognito change can overlap a provisioning request. The app rereads the identity and group after consequential writes and holds unexpected state for owner review.

## Restricted email verification

After `NEW_PASSWORD_REQUIRED` or subsequent password sign-in, a valid access and ID token pair with matching subject and username can enter this workflow only if the access token has `aws.cognito.signin.user.admin`. Cognito must still accept that token, the current role must be professional and match signed claims, and an enabled account must match the bound provisioning operation and email. The app writes no normal session and defers profile synchronization. Public patient email confirmation continues through `/verify-email`.

The browser receives only an opaque `HttpOnly`, `SameSite=Lax` cookie, with `Secure` and a `__Host-` prefix in production. The token bundle is encrypted in PostgreSQL using a key derived from `AUTH_SESSION_SECRET` and the opaque handle. PostgreSQL stores the handle digest. Authenticated encryption binds the ciphertext to its operation. The context lasts at most five minutes and expires earlier if the token pair expires. A new sign-in replaces the previous context for that operation. State and throttling are shared across instances.

Each code action rechecks the context, token acceptance, group, bound identity, and email. The app calls `GetUserAttributeVerificationCode` and `VerifyUserAttribute` with the authenticated user's access token and a fixed `email` attribute. Send and resend share a 60-second cooldown. Verification submissions are paced five seconds apart. The app checks Cognito for the verified email, invalidates the context, attempts refresh-token revocation, and returns the user to fresh normal sign-in. Expired ciphertext is unusable through the app and is replaced on the next eligible sign-in. The app stores neither verification codes nor passwords.

## IAM and deployment

The deployment role needs `cognito-idp:AdminGetUser`, `cognito-idp:AdminListGroupsForUser`, `cognito-idp:AdminAddUserToGroup`, and `cognito-idp:AdminCreateUser` on the configured pool. The existing directory and account access operations keep their `ListUsers`, `AdminEnableUser`, and `AdminDisableUser` permissions. `GetUser`, `GetUserAttributeVerificationCode`, and `VerifyUserAttribute` use the Cognito user access token. Keep the professional marker absent from app-client read and write attributes. Verify the permissions actually available to the deployment's Learner Lab role and instance profile. The application adds no Lambda trigger or IAM resources.

Use a shared private PostgreSQL database over verified TLS. Confirm load balancer origin handling and protected cookie behavior, the rollback procedure, role restrictions, and durable application log retention. Provisioning events include operation ID, actor subject, verified target subject when available, action, timestamp, and sanitized outcome. They omit names, email addresses, codes, passwords, tokens, and raw provider errors.

Proposed retention for owner approval. Keep unresolved operations until the owner resolves them and keep completed operation ID, normalized email and pool reservation, actor, subject, canonical username, role intent, and timestamps while the identity remains managed. The requested full name is cleared once Cognito identity is bound. Agree on a separate owner-operated policy for removing expired encrypted verification material and on log retention. Automatic destructive cleanup is outside this migration.

## Owner acceptance procedure

1. Apply 0005 and verify the seeded synthetic database as above. Check that a disabled release gate rejects direct create and resend submissions.
2. Confirm Learner Lab permissions for the allowed deployment role. Use real mailboxes controlled by the owner for one Doctor and one Nutritionist. Keep production disabled. The owner previously confirmed `SUPPRESS` and `RESEND` acceptance with a fictional address. Actual mailbox delivery and live professional email verification are still pending. Send no further mail to that fictional address.
3. Create both professional accounts from the administrator UI. Check the immutable marker and exclusive group through administrative reads, confirm there was no email from `SUPPRESS`, and verify the actual invitation arrived after group assignment. Repeat with a controlled resend after five minutes and verify temporary-password behavior.
4. Test duplicate administrative creation and public SignUp collisions in both orders, including mixed case and unverified existing accounts. Confirm the original subject, group, marker, and email remain bound. Confirm an unrelated patient and the previous rehearsal account cannot be recovered through the app.
5. Complete password setup from an invitation and confirm restricted verification opens without a normal session or new application profile. Request a code, verify actual delivery, check expiry and throttling, submit the received code, then sign in fresh. Verify the dashboard, profile creation, and Cognito verified email. If the pool blocks authentication for an unverified professional, keep the release disabled and record the blocker.
6. In the owner test deployment, repeat with two app instances and two administrator sessions. Check concurrent reservation and resend, cooldown, stale administrator authorization, mid-operation restart, explicit recovery, and disabled accounts. Check browser rendering in both themes and at narrow widths. Preserve only sanitized acceptance evidence.
7. Enable production only after accepting delivery, collision, email verification, IAM, PostgreSQL concurrency, and deployment checks.

## Offline verification

The full mocked suite passed 578 tests, including the 531 original tests, with zero failures, skips, or cancellations. Next.js route generation, TypeScript, targeted Biome on 36 files, and the local Drizzle metadata check passed. Route generation bypassed project environment-file loading. PostgreSQL migration execution, database concurrency, live Cognito behavior, mailbox delivery, browser checks, and the production build remain unverified.
