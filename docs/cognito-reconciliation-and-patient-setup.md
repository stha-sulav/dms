# Cognito account reconciliation and patient setup

The owner approved skipping historical bulk account migration for the current development database. The snapshot instructions below remain available for historical reconciliation. Protected access depends on verified and currently accepted Cognito tokens, matching group membership, and existing PostgreSQL record scopes.

## Owner prerequisites

1. Verify the Learner Lab account ID from the AWS console. Confirm that the credentials authorized for reconciliation belong to that account and that the target is `us-east-1_YqvbMAMv9` in `us-east-1`. Use the AWS SDK credential provider chain with temporary Learner Lab credentials. Supply `DATABASE_URL` securely to the owner-operated shell and use a read-only PostgreSQL principal for both modes. Keep credentials out of commands, reports, and the repository.
2. Check the database schema and migration history. The reconciliation command reads legacy values where `users.role` and `users.status` still exist. The checked-in migration 0002 removes them. Leave 0002 pending for this phase. If it already ran, use a verified pre-cutover snapshot in an owner-controlled, read-only database and reconcile the snapshot mappings against current profile IDs and subjects before any change. The current-schema database alone cannot establish historical roles or restrictions.
3. Rehearse with synthetic users on an owner-controlled test pool and database. The live CLI is pinned to this project's target. To rehearse on a separate pool, use an owner-reviewed copy of the CLI with that test pool ID and region as the expected target. Inspect the actual SDK permissions before approving changes. Pause administrative membership, account and legacy database edits during a live apply. Resolve unlinked, conflicting and access-restricted accounts before reopening access.

## Dry-run and review

Run from the project root in PowerShell. Choose an existing private directory outside the repository for the report. Use the independently verified account ID.

```powershell
$account = Read-Host 'Verified Learner Lab AWS account ID'
$reportDirectory = Read-Host 'Private report directory outside the repository'
$planPath = Join-Path $reportDirectory 'cognito-reconciliation-plan.json'
$planOutput = node --import tsx scripts/cognito/reconcile-users.ts --region us-east-1 --pool us-east-1_YqvbMAMv9 --account $account
$dryRunExit = $LASTEXITCODE
if ($planOutput) {
  [System.IO.File]::WriteAllText($planPath, ($planOutput -join "`n"), [System.Text.UTF8Encoding]::new($false))
}
if ($dryRunExit -ne 0) { throw 'Dry-run stopped or reported AWS failures. Hold apply.' }
Get-Content -LiteralPath $planPath
```

The JSON report has a summary, per-reference findings, and executable proposed changes with previous state. Counts can overlap. For example, an account may be both a role conflict and a pending disablement. `totalProposedChanges` counts executable operations. `adminReview` is manual and excluded from that count. Console output omits names, email addresses, subjects, canonical usernames, exact unrelated group names, tokens and credentials. References are stable per pool and linked row, so keep the report private. To locate a PostgreSQL row privately, compute SHA-256 of UTF-8 `JSON.stringify([poolId, users.id, users.cognito_sub])` over the verified row. A Cognito-only finding uses `JSON.stringify([poolId, sub])`. Malformed directory entries have per-inventory references. Compare the Cognito subject and canonical username against the pool before making manual changes.

| Observed state | Proposed result |
| --- | --- |
| Enabled, confirmed, legacy `ACTIVE`, zero recognized groups | Add the legacy `PATIENT` group. `DOCTOR` and `NUTRITIONIST` require individual approval flags. A legacy `ADMIN` goes to individual owner review and can be handled only outside this utility. |
| One recognized group that agrees with the legacy role | Keep the membership. |
| One different recognized group or multiple recognized groups | Report the conflict and preserve the existing groups. If the legacy status independently calls for disablement, report that operation separately. |
| Missing, unlinked, duplicate, substituted or malformed identity | Report it for manual review. Match only by a unique Cognito `sub`, verified again through the canonical Cognito username. |
| Cognito identity without a PostgreSQL profile | Report it as Cognito-only. |
| Unsupported or unavailable legacy role or status | Report unresolved. A known restrictive status can still justify disablement for a verified identity. |
| `INACTIVE` or `SUSPENDED` with enabled Cognito identity | Propose disablement. These statuses historically restricted access. Apply disablements before all grants. |
| Any disabled Cognito identity | Preserve disablement. Report `ACTIVE` with a disabled identity for manual review. |
| Identity that is not `CONFIRMED` | Report confirmation status and withhold group grants. |

Have the owner review every proposed operation and record approval outside the repository against the plan SHA-256 and exact account, region and pool. Review and record each proposed professional assignment separately. If only part of the report is approved, save a separate private copy with only approved entries in `changes` and set `summary.totalProposedChanges` to the new array length. Preserve the original report and previous states. Approve the digest of the exact copy used for application. A plan is valid for 24 hours. Obtain fresh approval after regenerating the plan.

## Apply the reviewed plan

Run this only after the owner approves the exact digest and records any individual professional approvals. Supply one `--approve-professional` flag for each approved professional assignment. Leave the array empty when the approved plan has no professional grants.

```powershell
$approvedDigest = (Read-Host 'Owner-approved SHA-256 of the exact private plan').ToLowerInvariant()
if ((Get-FileHash -LiteralPath $planPath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $approvedDigest) {
  throw 'The plan differs from the owner-approved copy.'
}
$professionalApprovals = @()
while ($reference = Read-Host 'Approved DOCTOR or NUTRITIONIST reference, or Enter when done') {
  $professionalApprovals += @('--approve-professional', $reference)
}
node --import tsx scripts/cognito/reconcile-users.ts --region us-east-1 --pool us-east-1_YqvbMAMv9 --account $account --apply --plan $planPath --owner-approve $approvedDigest @professionalApprovals
```

Apply verifies the STS caller account and the exact user pool ARN with the same SDK credentials. It inventories the directory again and rereads the PostgreSQL row, canonical Cognito identity, account state, and all group pages immediately before each write. It processes one identity at a time. The AWS SDK uses standard throttling backoff with at most three attempts and bounded request timeouts. Already completed actions succeed idempotently when the rest of the approved state still matches. A stale or ambiguous result stops further writes. The result reports attempted, skipped and blocked actions by reference.

Keep the approved plan and result together. For `write-unverified`, `applied-after-interruption` or an interrupted process, inspect the actual Cognito state and confirm whether previous restrictions still hold. Run a fresh dry-run and get a new approval for any remaining differences. Never automatically roll back a group or re-enable an account. PostgreSQL and Cognito are separate systems. PostgreSQL transactions cannot reverse a Cognito operation. The utility relies on Cognito disablement to revoke access and never changes an existing role. Administrative global sign-out is a separate owner action if verification shows it is needed. Verify blocked sign-in and old-token rejection for disabled synthetic accounts.

## Public registration and retry

The confidential app client sets the pool's immutable `custom:dms_public_signup=v1` attribute when Cognito creates a public-signup identity. The marker lives on the Cognito identity itself and survives an interrupted signup response. The app verifies the marker on the canonical identity bound to the Cognito `sub`. The pool must restrict marker writes to the confidential signup client at creation, disallow writes from other clients and federated mappings, and reserve the marker for app-managed public signup. Never mark staff or manually linked accounts. An account created without trusted provenance requires manual review.

Successful code confirmation proves ownership of the canonical registration. The backend verifies the marker, subject, email, confirmation and enabled state, then reads every group page. It assigns only `PATIENT`, preserves unrelated groups, and verifies the resulting membership and identity state. The same setup runs if Cognito returns a newly created, already-confirmed identity with verified email. A user with a professional application group or multiple application groups receives support feedback. A completed account with a revoked group, or an existing application profile with no recognized group, also goes to support.

The separately reviewed additive SQL in [0003-public-patient-provisioning.sql](../scripts/database/0003-public-patient-provisioning.sql) creates a completion table keyed by pool ID and subject. It is standalone and has no Drizzle journal entry. For a fresh installation, apply the main Drizzle migrations through 0002, then apply 0003 once and record it separately. The owner reports 0003 already applied in development. Verify the installed definition before any migration action against an existing database. Within one PostgreSQL transaction, a subject-scoped advisory lock serializes provisioning across application instances. The app records completion only after Cognito verification. The table stores pool ID, subject, and completion time.

After review, the owner can apply only this additive SQL using an owner-configured PostgreSQL connection. Run it as a single transaction.

```powershell
psql -X --single-transaction -v ON_ERROR_STOP=1 -f scripts/database/0003-public-patient-provisioning.sql
```

If Cognito confirms the email before setup succeeds, open **Verify email**, expand **Retry patient account setup**, and enter the original registration credentials. This flow proves ownership again with verified Cognito tokens and live token acceptance. It creates no app session. A retry recognizes a previously committed PATIENT membership if the prior AWS response or completion write was interrupted. After the setup message, use normal sign-in to obtain fresh tokens and resolve or create the profile. Sign-in, token renewal and password recovery never assign a group.

Cognito provides separate administrative reads and writes. An owner edit can still occur between them, and a successful Cognito write can survive a PostgreSQL rollback. A revocation before completion is recorded and before an application profile exists can be indistinguishable from an interrupted signup. Coordinate administrative revocations with provisioning and disable an account in Cognito when immediate denial is required. The normal guard checks current membership and token acceptance on protected requests. The app expects the post-0002 schema and preserves existing profile fields and relationships.

## IAM and live verification

| Workflow | Required operations |
| --- | --- |
| Owner dry-run and apply reads | STS `GetCallerIdentity` and pool-scoped `cognito-idp:DescribeUserPool`, `cognito-idp:ListUsers`, `cognito-idp:AdminGetUser`, `cognito-idp:AdminListGroupsForUser` |
| Owner apply writes | Pool-scoped `cognito-idp:AdminAddUserToGroup` and `cognito-idp:AdminDisableUser` |
| Deployed application | Pool-scoped `cognito-idp:AdminGetUser`, `cognito-idp:AdminListGroupsForUser`, and `cognito-idp:AdminAddUserToGroup`, plus existing confidential client and token-authorized operations |
| Optional owner verification | `cognito-idp:ListGroups` to confirm group names and `cognito-idp:AdminUserGlobalSignOut` only if required and separately approved |

Use the permitted `LabRole` and `LabInstanceProfile` for the deployment where supported. Verify the role used by the actual Next.js deployment. A successful check under an interactive AWS CLI principal does not establish permissions for that deployment role. Start with read checks in the test pool, then verify writes on throwaway synthetic identities with separate owner authorization. Confirm canonical lookup during signup and before confirmation, the marker's immutable and exclusive write configuration, verified email, and retry after a simulated temporary permissions failure. Check the fresh token's PATIENT role, patient profile creation, dashboard routing, and record-scope denial for another patient's records. Rehearse disabled, conflicting, already-reconciled and partially applied plans before approving live changes.

## Historical offline verification

The full offline suite passed 380 tests with zero failures or skips. Targeted Biome checks passed for 27 files. `npm run typecheck` generated route types and passed in an isolated staging directory without environment files. A direct TypeScript check of the working copy also passed. The production build was skipped because the current font setup can require access to Google Fonts. Live AWS and PostgreSQL checks remain owner-operated.
