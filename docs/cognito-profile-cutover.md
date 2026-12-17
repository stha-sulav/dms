# Cognito profile cutover

The cutover is off unless the deployed server has COGNITO_PROFILE_ENABLED=true. With it enabled, the app uses the subject-checked Cognito GetUser response for name, birthdate, phone number, verification state, picture, and zoneinfo. Signed JWTs still establish identity and the group role. The active Cognito response refreshes these attributes even when the ID token predates a profile edit.

PostgreSQL keeps the internal user ID, verified Cognito subject binding, care assignments and clinical records. In Cognito mode users.full_name is a read-only name projection for staff search, assigned patient lists, the care team, dashboards, prescriber and author labels, and admin assignment pickers. It refreshes when the account next uses the app, with a conditional write to protect concurrent refreshes. Use the owner refresh command below for changes made outside the app. Search passes the name query to PostgreSQL, retains the existing assignment and provider/patient eligibility checks, and distinguishes duplicate names by patient ID. Clinical dates, measurement data, and patient relations remain in PostgreSQL. Account time zone uses the saved IANA zone, with UTC as the calendar fallback when none is saved. Viewer-local timestamps still use the browser, and device time zone is applied to Account only after an explicit save.

## App-client and pool requirements

- Preserve the current email and role configuration. Add **read** access to name, birthdate, phone_number, phone_number_verified, picture, and zoneinfo. Keep existing reads including sub, email, and email_verified. Add **write** access to name, birthdate, phone_number, picture, and zoneinfo. Keep existing required registration and approved permissions. Leave phone_number_verified outside the app-client write list and verify users through Cognito's verification API. Verified access tokens need the existing aws.cognito.signin.user.admin scope for GetUser, UpdateUserAttributes, GetUserAttributeVerificationCode, and VerifyUserAttribute. These self-service calls use the access token. [Cognito attribute permissions](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-attributes.html) · [UpdateUserAttributes](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_UpdateUserAttributes.html)
- Keep COGNITO_PROFILE_PHONE_ENABLED unset while inspecting the actual pool. Before enabling it, confirm phone_number is optional, is auto-verified, and is configured to require verification before an update takes effect. Confirm an active SMS configuration and that email is the only sign-in and verified recovery channel. Review pool aliases, username attributes, MFA methods, first authentication factors, and recovery mechanisms. Stop if the pool uses the number for SMS sign-in, SMS MFA, or password recovery. Per-account SMS MFA also blocks app phone mutations. The app leaves all pool settings unchanged. [VerifyUserAttribute](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_VerifyUserAttribute.html)
- The browser where the request started keeps a subject-bound, expiring pending marker. The marker contains neither the number nor the code. Cognito's confirmed value remains the account phone while verification is pending. In another browser, start a new request to verify a new number while the prior verified number is active.
- Keep AWS_STORAGE_BUCKET, its private access, and existing S3 objects. Picture holds s3://bucket/profile-photos/internal-user-id/object-id.webp. The app validates the bucket and internal ID before signing, and issues a fresh 60-second URL after authorization.

From the project root, run `npm run cognito:inspect` in the owner-managed Learner Lab environment. The command loads `.env` and uses `AWS_REGION`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, and the AWS SDK credential chain. Its AWS permissions are `cognito-idp:DescribeUserPoolClient`, `cognito-idp:DescribeUserPool`, and `cognito-idp:GetUserPoolMfaConfig`. It prints selected settings as JSON and omits credentials, the app-client secret, and user records. A null attribute allowlist can indicate that Cognito is using default app-client permissions.

## Backfill and cutover

1. Use the owner-approved Learner Lab role with cognito-idp:ListUsers, cognito-idp:AdminGetUser, and cognito-idp:AdminUpdateUserAttributes on the intended pool. Use the existing private PostgreSQL connection through DATABASE_URL, AWS_REGION, COGNITO_USER_POOL_ID, and AWS_STORAGE_BUCKET. Run the command from the project root with these settings supplied through the owner environment. Dry-run and verification use SELECT access. The projection refresh additionally needs UPDATE on users.full_name.
2. Take an owner-controlled encrypted PostgreSQL backup and restricted Cognito attribute baseline. Pause and drain app traffic and all other profile writes before apply, including new registrations and profile edits through external clients. Leave both cutover flags off. Run the following commands. Output contains counts and conflict categories only. The tool validates both the discovered account subject and the subject returned by AdminGetUser.

~~~powershell
npm run cognito:migrate-profiles -- --dry-run
npm run cognito:migrate-profiles -- --apply --profile-writes-paused
npm run cognito:migrate-profiles -- --verify
~~~

The dry-run reads the profile fields added by migration 0007. If PostgreSQL reports `42703` or `42P01`, confirm the database targeted by `DATABASE_URL` has the expected schema through 0007. Keep migration 0008 for the later cutover step. Connection, TLS, and access errors produce separate hints without printing database settings.

3. Resolve missing and duplicate Cognito bindings, invalid legacy values, and conflicting pictures before release. Unlinked rows are counted and kept intact. Verify valid migrated photo references against private S3. The tool backfills the PostgreSQL name, saved birthdate and zone where applicable, and retains matching photos at their current object keys. It reads attributes back after each write. If a write or its readback is interrupted, rerun apply with traffic still paused. Matching attributes produce no further writes.
4. Reconcile phone counts individually through the approved verification workflow. The backfill never overwrites any Cognito phone, sets verification status, or dispatches unsolicited SMS. A legacy-only number needs user confirmation. A conflicting verified account phone stays active pending owner/user resolution. Retain the legacy contact values until the owner verifies the decision for each count. Rehearse the phone workflow on isolated synthetic accounts before handling real reconciliation.
5. Once the owner has reconciled counts and verified readback, run npm run db:migrate to apply the journaled 0008 on the intended database. Migration 0008 drops two checks tied to the legacy birthdate column so optional Cognito DOB and clinical onboarding can operate independently. It preserves all legacy columns and values. Deploy with COGNITO_PROFILE_ENABLED=true. Enable the separate phone flag only after the checks above. Confirm name and DOB edits, stale ID-token behavior, phone delivery and recovery, assigned-patient search including duplicates, and private photo fallback in an owner-controlled browser before reopening traffic.

For out-of-band Cognito name changes, run this with the active cutover setting in the owner environment:

~~~powershell
npm run cognito:migrate-profiles -- --refresh-names
~~~

## Rollback and cleanup

Before reopening writes, roll back by setting COGNITO_PROFILE_PHONE_ENABLED=false and COGNITO_PROFILE_ENABLED=false on every app instance, then redeploy or restart the app. The retained PostgreSQL profile values drive the restored app flow. Leave the storage bucket unchanged. Verify rollback with the old flow before restoring traffic. If Cognito profile writes were already accepted, pause both flows and reconcile from fresh Cognito reads and the encrypted baseline before rolling back. A blind attribute overwrite or database restore could lose accepted changes.

For an owner-managed shell process, set the flags before restarting it. For Elastic Beanstalk, set the same two properties in its runtime environment before restarting the deployment.

~~~powershell
$env:COGNITO_PROFILE_PHONE_ENABLED = "false"
$env:COGNITO_PROFILE_ENABLED = "false"
npm run start
~~~

Keep the legacy columns for separate owner-approved cleanup. Once switched, inventory Cognito picture values as well as retained SQL rollback references before removing any S3 objects. No migration or app action deletes data or objects.
