# Task 1.11 shared UI verification

Tasks 1.11.5 through 1.11.10 are implemented. Task 1.11.11 has passed the isolated checks below. Owner-managed build and browser acceptance are pending.

## Checks executed

| Check | Result |
| --- | --- |
| Previous offline baseline | 313 passed, 0 failed, 0 skipped |
| Offline regression and focused tests | 329 passed, 0 failed, 0 skipped. This includes 16 added tests and expanded coverage in the existing shell and role authorization tests. |
| `npm.cmd run typecheck` | Passed. Next.js 16.5.1 generated route types and TypeScript completed without errors. |
| Targeted Biome | Passed for all changed code and the checked navigation and dashboard code, 41 files in total. |
| `npm.cmd run lint` | 70 errors and 15 warnings remain outside the changed files. See the breakdown below. |
| Isolated `npm.cmd run build` | Passed using a source snapshot with installed dependencies, no dotenv files, a synthetic database URL, and mocked Google font responses. Next.js generated all existing public and protected routes and the root not-found page. Turbopack warned about two lockfiles because the snapshot is nested inside the workspace. |
| Build artifact checks | Passed for six public pages, five protected prerender shells, the root not-found output, and the patient safe-area CSS. Public and protected prerendered output showed one main landmark per page and no authenticated navigation. The protected shells included the skip link and session-check message. |
| Owner-managed production build | Pending. Run `npm.cmd run typecheck` and `npm.cmd run build` using the configured test environment. Use `npm.cmd run start` to exercise the build. |
| Interactive browser checks | Pending. The isolated copy had no authenticated browser environment. Static markup and mocked tests do not cover browser focus, layout, cookie persistence, or live integration. |

Run the offline suite in PowerShell from the isolated copy.

```powershell
$suite = rg --files src -g '*.test.ts' -g '*.test.tsx'
node --import tsx --import ./src/features/auth/server/session-test-setup.mjs --test --test-reporter=spec $suite
```

The suite covers permitted and denied requests for all four roles, public route isolation, profile identity and fallback initials, mobile navigation trigger and destination rendering, breadcrumb mappings, page headings, loading and error rendering, retry callback invocation, form and table semantics, theme initialization, sidebar preference handling, and the protected shell. The security regression tests cover anonymous, invalid, expired, inactive and suspended sessions, renewal, sign-out, cross-role access, and record scopes. Dashboard markup assertions check for the absence of session tokens and identifiers and ensure denied requests do not render role content. A cached client layout can show its previous role navigation after an out-of-band role change. Reload it to refresh the shell. Protected requests continue to check the current role.

## Repository-wide Biome

The previous report listed 80 errors and 23 warnings. The current repository-wide run reports 70 errors and 15 warnings. The earlier report and current run are separate snapshots. The fixes made here cover formatting, imports, the breadcrumb current-page element, and explicit label association on the reused label primitive. The targeted check reports zero introduced findings.

| Category | Remaining findings |
| --- | --- |
| Formatting | 41 errors |
| Import organization | 19 errors |
| Accessibility | 5 errors in existing input-group and pagination primitives that the assigned UI does not render |
| Functional or correctness review | 2 hook dependency errors and 1 unused import warning in existing shared primitives |
| Security review | 1 raw-style markup error in the unused chart primitive and 1 cookie assignment warning in the unused generic sidebar primitive |
| Other existing findings | 2 array-index key errors in the chart primitive and 13 type-only import warnings |

The new dashboard chart container renders a feedback state and does not use the existing chart primitive. The authenticated shell continues to use the dedicated DMS desktop sidebar and its existing preference helper.

## Current authorization checks

The Task 1.11 results above describe the historical build. For current Learner Lab acceptance, follow the [README session and role-change checks](../README.md#app-client-settings-and-role-changes). Verify role changes with newly issued access tokens, verify old sessions after revocation, and verify a disabled Cognito account cannot open a protected route.

## Owner acceptance checklist

Run the test deployment with synthetic Patient, Doctor, Nutritionist, and Administrator accounts and synthetic data. Check the build output, browser console, and network behavior in that environment.

- **Public routes and 404.** Open the homepage, sign-in, registration, verification, password recovery, and reset password pages. Confirm the authenticated UI is absent. Visit an unknown URL, check the home link and HTTP status, and check that the response contains no protected information.
- **Sign-in and authorization.** Sign in as each role, verify its landing dashboard and Account page, or open Account directly. Try all other role dashboard URLs and verify the denial displays a working link back to the correct dashboard. Repeat a protected visit signed out. Test an invalid or expired session, a renewable session, and a Cognito-disabled account. Verify role changes after renewal or fresh sign-in and confirm affected sessions are blocked after revocation. Recheck record authorization with owner-managed fixtures where supported. Follow the existing owner security checks in the [README](../README.md).
- **Header and desktop navigation.** At `lg` and above, expand and collapse the sidebar by pointer and keyboard. Check labels, tooltips, current-page markers, and persistence after reload. Open the profile menu in both sidebar widths. Verify the display name, verified email, role, initials, `/account` link, appearance settings, and sign-out. Check long names and emails, narrow menu positioning, dismissal, focus restoration, cookie cleanup, and the redirect to sign-in.
- **Mobile navigation.** Below `lg`, check Patient Home and More, Profile in More, and the More indication on Account. For each professional role, open the drawer and verify app branding, the permitted groups and destinations, and current-page indication. Test pointer, touch, Tab and Shift+Tab, Escape, the close button, outside dismissal, focus return, scrolling, blocked background input, closing after navigation, and resizing while the overlay is open.
- **Responsive layout.** Test 320, 375, 390, 768, 1024, 1280, 1440, and 1920 px, as well as 200% browser zoom. Check that long page headings and breadcrumbs remain usable, content does not overflow horizontally, and desktop and mobile navigation switch together. On a mobile device, test safe-area spacing, the on-screen keyboard, focus near the bottom of a long page, and access to submit buttons above the fixed bar.
- **Appearance.** Test Light, Dark, and System before and after reload. Change the device appearance while System is active and confirm the page follows it. On a fresh browser profile, confirm the default is Light. Check for flashes, hydration warnings, and visible contrast on cards, menus, links, feedback, and focus indicators.
- **Feedback and dashboards.** Check all four role layouts and their headings, check navigation back to Account, and confirm unavailable cards and trends show no counts, clinical values, or inactive links. Use network throttling to observe loading. In an owner-controlled test environment, exercise a recoverable render error and its retry, plus the separate authorization and session recovery messages. Confirm safe copy and no private data in either fallback.
- **Forms, tables and accessibility.** Use synthetic fixtures when exercising the reusable components. Check associated labels, group labels, required indicators, error announcements, pending submission, and keyboard-operable controls. Check table headings, sort direction, search and filter behavior, paging, row action menus, named overflow and no page-level horizontal scrolling wherever a feature supplies those controls. Check the skip link, one main landmark, meaningful headings, focus order and visibility, reduced motion, touch targets, and contrast in both themes. The isolated checks do not establish WCAG 2.2 AA conformance.

Proceed to Task 1.12 only after closing Task 1.11 acceptance.
