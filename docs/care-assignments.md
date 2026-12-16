# Care assignments · Task 1.14 runbook

See the [development sign-off and decision traceability](care-assignments-sign-off.md) and the [owner database verification procedures](care-assignments-db-verification.md).

## Routes and ownership

| Workspace | Routes | Access |
| --- | --- | --- |
| Administrator | `/admin/assignments`, `/admin/assignments/new`, `/admin/assignments/[id]` | Current ADMIN and `care-assignments:manage`. Directory filters by name, status and scope. Creation uses short-lived protected patient and provider selectors. |
| Doctor | `/doctor/patients`, `/doctor/patients/[id]` | Current DOCTOR and `patients:view-assigned`. Only eligible patients linked by active MEDICAL assignments. |
| Nutritionist | `/nutritionist/patients`, `/nutritionist/patients/[id]` | Current NUTRITIONIST and `patients:view-assigned`. Only eligible patients linked by active NUTRITION assignments. |
| Patient | `/patient/care-team` | Current PATIENT and `care-team:view-own`. The session resolves the local patient profile. Only eligible professionals linked by active assignments appear. |

Each workspace uses the existing dashboard shell, role-specific dashboard shortcut, desktop sidebar, mobile navigation and generic breadcrumbs. Patient navigation uses the existing More menu. Professional overviews and care teams are read-only. Names, approved scope, and assignment creation dates are visible as appropriate.

## Business rules and database evidence

Relationships are many-to-many. The partial index `uq_care_current_assignment` allows one PENDING or ACTIVE relationship per patient-provider pair. The patient reference is a patient profile UUID. The provider reference is an application user UUID. The service compares the provider UUID to the patient's owner UUID to prohibit self-assignment.

An administrator creates a PENDING relationship after both targets pass fresh eligibility. Activation performs a separate check. Cancelling PENDING or revoking ACTIVE writes terminal REVOKED. A stale cancellation requires review of the new state before an active revocation. A repeated revocation returns the original row and revocation time. A new term of care uses a new row. Preserve the original endpoints and creation date. The application collects no free-text reason or activation date. Obtain patient authorization externally before activation. The app records the assignment lifecycle.

[Migration 0006](../drizzle/0006_care_assignment_scope.sql) adds nullable MEDICAL/NUTRITION scope and an INSERT trigger rejecting null scope on new rows. PostgreSQL enforces the primary and foreign keys, enum labels, current-pair uniqueness, default PENDING, and revocation consistency and time checks. Initial PENDING for ordinary creates, affirmed role-to-scope mapping, self-assignment prohibition, terminal state transitions, and immutability of endpoints, scope, and original timestamps depend on the application lifecycle. The INSERT-only trigger does not apply its check to UPDATE. Privileged SQL can bypass the application restrictions. Any database transition or immutability trigger requires a separate owner-approved migration.

**Owner evidence at migration time:** PostgreSQL 17.12, 3 pending, 60 active, 3 revoked, 66 total. All 66 original rows initially remained unclassified. The pre- and post-migration fingerprint was `212f73f10d64d59558756829a4aac6df`. The owner verified the enum, nullable column, primary and foreign keys, indexes, current-pair uniqueness, revocation constraints, and new scope trigger. The owner observed `NOTICE: PASS: New assignment with NULL scope rejected` and rolled back that verification transaction. The backup archive was readable. Full restore and current live inventory are outstanding. These figures describe migration time only.

Unclassified rows appear in the administrator directory and grant no professional or patient visibility. For a new operational relationship, select another pair or deliberately revoke the legacy assignment and create a classified replacement. The seed classifies its known synthetic fixtures from original intent. Current Cognito groups do not establish historical intent.

## Authentication, privacy and recovery

Assignment requests require verified tokens, accepted sessions, a subject-bound current Cognito role, explicit enablement, and current email verification for the acting administrator, professional or patient. Assignment targets also require a linked application user, canonical subject and username confirmation, verified email, explicit enablement, confirmed status, and exactly one recognized current role. A patient needs a patient profile row and may have incomplete onboarding. Assignment eligibility derives the approved care scope from the professional role at creation. Subsequent reads require the persisted scope to match the verified current role.

The professional directories and patient care team first retrieve scoped candidate identifiers, check fresh eligibility, then recheck the exact relationship and current local bindings in the final protected query. The final projection contains display information and the minimum IDs for routes or list keys. Professional overviews use the same unavailable state for an inaccessible or missing profile. Private Cognito response fields, personal contact information, clinical content and audit metadata are excluded from the projections. Unavailable dependencies produce safe retry feedback. A disabled or unavailable target can still be revoked by an eligible administrator.

Search and paging use request-time protected reads. The routes place private data behind Suspense, use no shared personalized cache, and disable protected link prefetch. Server actions validate origin, input, and permissions. Revalidation refreshes administrator views after confirmed writes. A connection loss or uncertain commit calls for reconciliation before another submission.

Administrator and clinical workspace pagination use encrypted, expiring keyset or discovery cursors bound to the actor, pool, purpose and applicable filters. The professional and care-team cursors also bind role, and professional cursors bind scope. The care-team cursor binds local owner and patient profile. Assignment keysets use creation timestamp with PostgreSQL microseconds plus UUID. The clinical workspaces inspect up to 20 candidates plus one database-only lookahead, check eligibility with up to four simultaneous requests and a shared six-second budget after session authorization, and advance past the last inspected row even on a sparse page. Administrator selectors use bounded Cognito discovery and protected identity references bound to actor, role, pool and purpose. Lifecycle actions independently repeat eligibility.

The runtime uses the existing permitted Learner Lab role and instance profile. Confirm deployed authorization for `ListUsers`, `AdminGetUser` and `AdminListGroupsForUser` on the approved pool where supported, plus access-token-authorized `GetUser`. Verify latency and throttling on the actual deployment.

## Lifecycle races and audit

PostgreSQL decides simultaneous creates through the current-pair unique index. The app translates the named violation into a conflict. Activation and revocation update only their intended columns and use expected-state predicates. The final protected SQL statement with a fresh snapshot excludes assignments revoked before that statement. A statement already running on an older snapshot can finish. Browser history can show data already delivered. A fresh page or protected action reauthorizes the request.

Suspension preserves relationships while withholding visibility and access. Same-role restoration re-evaluates eligibility for otherwise active relationships. Revoked relations stay revoked. A cross-role change requires a new approved relationship to gain the other scope. Current Cognito groups cannot reconstruct an unobserved role removal and restoration. PostgreSQL and Cognito do not commit together. Assignment activation does not acquire the account-suspension advisory lock, so account state can change between eligibility and assignment commit. Recheck eligibility on future access and rehearse the in-flight race before release. If release policy demands stricter ordering, obtain approval for a shared locking protocol for application-operated changes, with a consistent subject lock order. Out-of-band Cognito changes would still be separate operations.

Structured mutation and denial events use action, sanitized outcome, operation ID, UTC time, and available internal actor, assignment and party identifiers. They exclude credentials, tokens, verification codes, raw AWS responses and profile display information. An application log event and database commit are independent, so log delivery for every commit is unverified. The proposed 90-day retention needs owner approval for institutional and privacy requirements, and evidence from the deployed log sink.

Future protected clinical writes must verify fresh actor and target eligibility and the operation-specific permission. Identify the exact approved active relationship. Acquire locks in a consistent order, starting with the patient and then the matching assignment before touching the clinical resource. In the same transaction recheck the assignment state and scope, both identity bindings, and patient and resource ownership, then perform the write. Revocation's update must conflict on the same assignment row. Verify both lock orders and the resulting access behavior before releasing clinical writes.

## Owner browser acceptance

Use separate synthetic browser sessions for ADMIN, Doctor, Nutritionist, the target patient, and an unrelated patient or professional. Confirm both sides are eligible and linked. For a current legacy pair, select a new pair or deliberately revoke and replace the legacy row. Run each workspace on desktop, tablet and phone in light and dark themes. Check keyboard focus, loading, empty and retry states, dashboard shortcuts, sidebar or More menu, active routes, generic breadcrumbs, and back navigation. Exercise direct URLs while signed out and from other roles.

| Workspace | Acceptance |
| --- | --- |
| Administrator | Open all three routes. Search patient and professional names, use status and scope filters including Unclassified, and page forward and back. Search each selector, change provider type, and verify the ineligible and wrong-role options stay out. Create pending, activate, cancel pending, revoke active, revisit history, and verify that unclassified rows show blocked access. In two administrator sessions, activate a pending row then attempt cancellation from its stale page. Confirm refreshed ACTIVE state requires separate confirmation. Reconcile an interrupted write from the directory. |
| Doctor | Open directory and overview. Check pending, unclassified, revoked and NUTRITION references stay inaccessible. Try another doctor's patient and an unknown profile UUID and compare the safe outcome. |
| Nutritionist | Repeat with NUTRITION eligibility and verify MEDICAL references stay inaccessible. Try the doctor's directory and overview URL directly. |
| Patient | View own care team. Verify Doctors and Nutritionists grouping, multiple eligible providers, pending and revoked exclusion, and suspended provider exclusion. Try an unrelated patient session, then a patient with incomplete onboarding. No account selector or mutation is available in this workspace. |

For the end-to-end account and lifecycle rehearsal:

1. ADMIN creates a PENDING MEDICAL assignment. The Doctor and target patient refresh their respective pages and confirm the relationship is hidden.
2. ADMIN confirms activation after external authorization. The Doctor sees the patient and can open the overview. The patient sees the Doctor. Unrelated sessions remain denied.
3. ADMIN suspends the Doctor. The next Doctor request is denied and the patient care team hides the professional. Restore the Doctor to the same role and verify that an eligible ACTIVE relationship reappears.
4. ADMIN revokes the relationship. The next professional request is denied and the patient care team hides the Doctor. Suspend and restore again and confirm the revoked row stays hidden. Repeat the complete flow with a NUTRITION assignment.
5. Suspend the target patient in the owner environment and verify that the patient and professional record views withhold access while the relationship row remains. Restore and recheck eligibility. When the owner controls a synthetic cross-role fixture, verify the old scope gives no visibility after a role change.
6. Verify a sparse page, cursor reuse from a different account or filter, and a controlled dependency outage with successful retry. Run the [database rehearsal](care-assignments-db-verification.md) independently. Use owner logs and actual database output as acceptance evidence.

The [sign-off](care-assignments-sign-off.md) tracks remaining browser, database, infrastructure and provisioning acceptance. Professional provisioning remains disabled.
