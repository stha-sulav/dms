# Administrator user directory

Phase A provides account browsing at `/admin/users` and account details at `/admin/users/[id]`. The administrator dashboard links to the directory through **Manage users**. Desktop and mobile use the existing workspace navigation. Phase B adds suspension and restoration on account details. Professional creation and invitations remain a later phase.

## Identity and account status

The directory starts with the configured Cognito pool. A validated Cognito subject joins to `users.cognito_sub` through one bounded PostgreSQL query per candidate batch. The stored application display name takes precedence. The Cognito name serves as a fallback when the profile is absent or its information is unavailable. This allows accounts to appear before first sign-in creates their profile. A missing profile and a temporary database failure have separate labels. The account details page verifies the canonical username and subject against a fresh Cognito read.

Enablement, Cognito confirmation status, email verification, current application group, profile presence, and patient onboarding completion are independent. Zero recognized groups and multiple recognized groups are authorization issues. A failed lookup displays **Role unavailable**. Malformed or ambiguous identities in a batch have no details link. **Temporary password change required** reports the Cognito status. Email delivery is outside the directory's scope.

The application queries only the profile subject, display name, and patient profile existence and completion flags. Administrators receive no clinical fields, patient measurements, care assignments, authentication material, or raw provider responses. The feature adds no database schema or application configuration.

The authorization guard still requires the acting administrator's own application profile. If the database cannot resolve that session, access fails closed. The directory's profile-unavailable state applies to a separate enrichment failure after authorization succeeds.

## Search and pagination

- Search matches case-insensitive substrings in the Cognito email or effective display name. Role and enabled-state filters apply on the server. An unavailable profile or role can prevent applying a filter accurately, so the directory offers a retry from the current position.
- Each continuation consumes up to 20 Cognito candidates across up to four provider pages. The directory requests only the remaining candidate capacity and processes the complete responses. It filters by enabled state and text before resolving groups. A maximum of four group reads run concurrently. Group reads include all pages within their deadline. The SDK uses standard retry behavior with at most three attempts. Directory provider and enrichment work shares a six-second response deadline after authorization. PostgreSQL uses the existing shared pool.
- **Continue searching** appears for a sparse or empty batch when Cognito has more pages. An exhausted search displays **No matching accounts** when no rows remain. The row count refers to the current batch. Cognito listing is eventually consistent and has no directory-wide stable ordering or exact total in this feature.
- The filter form posts to a Server Action. Search terms and pagination tokens stay out of URLs. A ten-minute cursor is authenticated and encrypted using a domain-separated key derived from `AUTH_SESSION_SECRET`. It is bound to the current administrator, pool, and normalized filters. Recent token fingerprints detect repeated continuations. Changing filters starts a new search. Retrying a temporary failure uses the same position. A rejected or expired cursor can be replaced by starting a new search.
- Account details links contain an encrypted username and subject reference scoped to the same administrator and pool. Links expire after 30 minutes. Reopen the account from the directory after expiry. Every page read and search submission independently uses `users:manage` and the existing live Cognito token-acceptance and current-group checks. The directory does not use shared response caching. Server logs record only sanitized failure categories and generated correlation references.

## Learner Lab permissions

The runtime principal needs `cognito-idp:ListUsers`, `cognito-idp:AdminGetUser`, and `cognito-idp:AdminListGroupsForUser` scoped to the configured user pool where supported. Phase B also requires `cognito-idp:AdminDisableUser` and `cognito-idp:AdminEnableUser`. The existing login and authorization flow requires a Cognito access token accepted by `GetUser`. `AdminGetUser` is used for individual details, actor enablement, and target validation and confirmation. It can contribute to Cognito monthly active user counts. Verify the deployed principal separately from temporary local credentials. Use the existing permitted LabRole and LabInstanceProfile. If an operation is denied in Learner Lab, record it and the sanitized reference for the owner.

## Owner-operated acceptance

1. Use the owner-managed Learner Lab environment and only synthetic accounts. Include an administrator, one account for each other role, an account with no application profile, an established profile with a different application display name, and owner-prepared missing-group, conflicting-group, and suspended fixtures. Verify that the deployed principal can list, read details, and read group membership.
2. As ADMIN, open **Manage users** and the desktop and mobile **User Management** links. Check breadcrumbs on an individual account. Search by a differently cased email or display name, use the role and enabled filters, and continue past a sparse batch. Refresh the search and reopen a details link after expiry. Confirm the displayed fields agree with the fixtures and that a newly created owner fixture may take time to appear in the listing.
3. Try the list and an account details URL signed out, with each non-admin role, and with owner-prepared stale-role, disabled, and revoked admin sessions. Test a changed or expired details reference. In each case verify that no directory account data is shown.
4. Use a phone and desktop viewport, light and dark themes, and keyboard navigation. Check focus, readable horizontal table scrolling, labels, loading feedback, and visible retry actions. In an owner-controlled outage rehearsal, check that provider and PostgreSQL errors produce safe feedback and that refresh or retry works after recovery.
5. Confirm that the directory has no account mutation controls and that neither route shows clinical information. Review deployed logging and access-log settings for search text, request bodies, authentication data, and raw provider errors.

Run the mocked regression suite using the repository README. Production deployment, real AWS permissions, database connectivity, and browser acceptance require owner verification.

## Account suspension and restoration

An administrator opens account details, chooses **Suspend account** or **Restore account**, reviews the confirmation dialog, and confirms. The actions check request origin and use the existing `users:manage` permission. The guard verifies the acting subject, Cognito token acceptance, current recognized role membership, and explicit account enablement before a write.

The target must have exactly one recognized role, from Patient, Doctor, or Nutritionist. Self-actions, ADMIN membership, missing and conflicting roles, and unavailable group or enablement information block changes. The target reference is encrypted and bound to the acting administrator and pool. The action checks the expiry and verifies the canonical Cognito username and subject against a fresh provider response. It reads all target group pages.

The confirmation uses an encrypted snapshot of the displayed enablement, role, and Cognito last-modified timestamp when provided. Inside the lock, the service rereads the target and checks eligibility. An already-requested state returns a verified no-op for an eligible account. A different snapshot requires review of refreshed details. Only the selected enablement command runs. Roles, email verification, confirmation, passwords, and PostgreSQL records are preserved.

The action uses a transaction-scoped PostgreSQL advisory lock keyed by pool and subject. An overlapping DMS action on the same target receives a busy result. This coordination requires app instances to use the same primary PostgreSQL database. The database transaction holds the lock and writes no application data. Cognito reads and writes are separate operations and console changes can occur between them. Releasing the database lock cannot cancel a Cognito request or reverse a provider write.

The SDK sends the write once with a three-second deadline. The service checks the resulting enablement with a fresh, subject-bound `AdminGetUser` read. A timeout or other uncertain response also triggers a fresh read. If the read cannot confirm the requested state, the result is **unconfirmed**. Review refreshed details before retrying. Restoration enables sign-in subject to normal authentication and creates no session. Existing online Cognito token acceptance continues to guard protected routes.

### Administrative events

Each attempt emits a structured server event with the action, trusted actor and verified target subjects when available, UTC timestamp, generated operation ID, outcome, and allowlisted failure classification. Client feedback can include the operation ID for support. Audit payloads omit names, email, credentials, passwords, tokens, health data, and raw AWS errors. Restrict log access to authorized deployment operators, agree a retention period, and verify collection, delivery, redaction, and expiry in the deployed sink. Local console events alone provide no durable retention guarantee.

### Owner two-session rehearsal

1. Verify `AdminGetUser`, `AdminListGroupsForUser`, `AdminDisableUser`, and `AdminEnableUser` from the intended runtime using disposable synthetic accounts in the owner-managed Learner Lab pool.
2. Sign in as one eligible synthetic account in two separate browser sessions. As an administrator in a third session, open the target details and cancel a suspension first. Verify both sessions remain usable. Reopen and confirm suspension, then verify that both existing sessions lose protected access.
3. Restore the account and confirm both old sessions, including renewal attempts, remain unusable. Sign in fresh and verify the same role, confirmation and verification requirements, and preserved profile and business records. If old sessions still work, report the blocker and evaluate explicit global sign-out separately.
4. Repeat with protected ADMIN, conflicting-group, and missing-group fixtures. Verify desktop and mobile dialogs in both themes, pending feedback, keyboard cancellation, and two administrators attempting an overlapping change. Confirm sanitized events and correlation references appear in the intended log sink.
