# DMS design system

Use a cool slate canvas, white or slate surfaces, and teal for primary actions. Keep borders quiet, shadows restrained, and labels explicit. Use theme tokens through Tailwind utilities so components work in both appearances.

## Colour tokens

| Token | Light | Dark |
| --- | --- | --- |
| `background` / `foreground` | `#F8FAFC` / `#0F172A` | `#0F172A` / `#F8FAFC` |
| `card`, `popover` / their foregrounds | `#FFFFFF` / `#0F172A` | `#1E293B` / `#F8FAFC` |
| `primary` / `primary-foreground` | `#0F766E` / `#FFFFFF` | `#2DD4BF` / `#0F172A` |
| `primary-hover` | `#115E59` | `#5EEAD4` |
| `primary-soft`, `secondary` / their foregrounds | `#F0FDFA` / `#134E4A` | `#134E4A` / `#CCFBF1` |
| `muted` / `muted-foreground` | `#F8FAFC` / `#64748B` | `#28364A` / `#94A3B8` |
| `accent` / `accent-foreground` | `#14B8A6` / `#0F172A` | `#14B8A6` / `#0F172A` |
| `border` | `#E2E8F0` | `#334155` |
| `input` | `#64748B` | `#7F91AA` |
| `ring` | `#0F766E` | `#2DD4BF` |

Use `border-border` for decorative dividers and `border-input` when the outline identifies an interactive control. The sidebar tokens already alias card, primary, primary soft, border, and ring tokens.

### Status

The cells list base, soft background, text, and border in that order. Pair soft backgrounds with the listed text colour. Add an explicit status label or an icon with an accessible name.

| Status | Light | Dark |
| --- | --- | --- |
| Success | `#16A34A`, `#F0FDF4`, `#166534`, `#15803D` | `#4ADE80`, `#143425`, `#BBF7D0`, `#4ADE80` |
| Warning | `#D97706`, `#FFFBEB`, `#92400E`, `#B45309` | `#FBBF24`, `#3D2B13`, `#FDE68A`, `#FBBF24` |
| Destructive | `#DC2626`, `#FEF2F2`, `#B91C1C`, `#DC2626` | `#DC2626`, `#422326`, `#FCA5A5`, `#F87171` |
| Information | `#2563EB`, `#EFF6FF`, `#1E40AF`, `#2563EB` | `#60A5FA`, `#1A3052`, `#BFDBFE`, `#60A5FA` |
| Neutral | `#64748B`, `#F1F5F9`, `#475569`, `#64748B` | `#94A3B8`, `#28364A`, `#CBD5E1`, `#94A3B8` |

For success, warning, information, and neutral, use `bg-{status}-soft`, `text-{status}-foreground`, and `border-{status}-border` with the status name written as a literal in the component so Tailwind detects the classes. Use `bg-destructive-soft text-destructive border-destructive-border` for destructive messages. For solid destructive controls, pair `bg-destructive` with `text-destructive-foreground` (`#FFFFFF` in light and `#450A0A` in dark). The original red is also available as `destructive-base`.

### Charts

| Token | Light | Dark |
| --- | --- | --- |
| `chart-1` (teal) | `#0F766E` | `#2DD4BF` |
| `chart-2` (blue) | `#1D4ED8` | `#93C5FD` |
| `chart-3` (amber) | `#A16207` | `#FBBF24` |
| `chart-4` (violet) | `#7E22CE` | `#C4B5FD` |
| `chart-5` (rose) | `#BE123C` | `#FDA4AF` |

Keep series assignments consistent. Use labels or legends, units, and distinguishable line styles or markers. Where accurate reading matters, provide text values. Series colours carry no clinical meaning.

## Typography and spacing

Geist and Geist Mono use the existing Next.js font setup. Use the type utilities on individual components and preserve semantic heading order. Values below give font size, line height, and weight.

| Use | Tailwind utility | Size / line height / weight |
| --- | --- | --- |
| Display | `text-dms-display` | 36 / 40 px / 700 |
| H1 | `text-dms-h1` | 30 / 36 px / 600 |
| H2 | `text-dms-h2` | 24 / 32 px / 600 |
| H3 | `text-dms-h3` | 20 / 28 px / 600 |
| Card heading | `text-dms-card-heading` | 16 / 24 px / 600 |
| Body | `text-dms-body` | 16 / 24 px / 400 |
| Label | `text-dms-label` | 14 / 20 px / 500 |
| Secondary | `text-dms-secondary` | 14 / 20 px / 400 |
| Caption | `text-dms-caption` | 12 / 16 px / 400 |
| Metric | `text-dms-metric sm:text-dms-metric-lg tabular-nums` | 28 / 36 px or 32 / 40 px / 600 |

Use spacing steps `1, 2, 3, 4, 5, 6, 8, 10, 12, 16` from Tailwind for 4, 8, 12, 16, 20, 24, 32, 40, 48, and 64 px. Use `rounded-sm` (6 px) for small elements, `rounded-md` or `rounded-lg` (8 px) for standard controls, `rounded-xl` (12 px) for cards, and `rounded-2xl` (16 px) for larger containers. Use small shadows on elevated surfaces. Popovers and dialogs can use the existing component shadows.

## Theme and component usage

- The root layout wraps its content in the shared `ThemeProvider`. `next-themes` applies the stored or resolved theme before hydration. The initial default is Light, and the only value stored under `dms-theme` is the appearance preference. System follows `prefers-color-scheme` as it changes.
- The shared `ThemeSelect` is available on the current home route. It has a visible label, native keyboard interaction, and a 44 px minimum height. It becomes active after hydration. Future screens can reuse it inside the existing provider.
- Reuse shared components for state, keyboard behavior, and semantics. Prefer at least 44 × 44 px for frequent touch controls. Label icon-only buttons. Leave room around focus outlines, especially near overflow boundaries.
- Check text contrast at 4.5:1 for normal text and 3:1 for large text. Check required boundaries and focus indicators at 3:1. Test both themes with keyboard navigation, zoom, and reduced motion. Recheck contrast whenever adding opacity or placing foregrounds on different surfaces.
- Use `motion-safe:` for optional loading or decorative motion. The global reduced-motion rule limits transitions and animations on existing components.

## Authenticated application shell

The server layout at `src/app/(dashboard)/layout.tsx` wraps `/account` and the four role dashboards (`/patient/dashboard`, `/doctor/dashboard`, `/nutritionist/dashboard`, `/admin/dashboard`). The root layout still provides Geist and the shared theme. The homepage and the sign-in, registration, email verification, and password recovery routes render outside the authenticated shell.

`src/shared/components/application-shell.tsx` provides a single `main` landmark, a skip link first in the tab order, and a centered content column. The header fills the space beside the optional desktop sidebar. The layout streams a session-check fallback with the application name before showing protected content.

### Desktop sidebar

The server layout calls `getPermissionAccess("account:view-own")` to obtain the verified PostgreSQL role through the same request-scoped session lookup used by page guards. The layout renders the sidebar after an allowed result. It sends only display data, filtered links, and the initial width preference to `DesktopSidebar`. Pages, actions, APIs, and resource queries still enforce their own permissions. Next.js can reuse the layout during client navigation. After an out-of-band role change, reload to refresh its links. Protected requests continue checking the current role.

`src/features/navigation/sidebar-navigation.ts` defines the groups, stable item IDs, icon IDs, allowed roles, and destinations. It omits planned items and empty groups, reuses the role policy's dashboard paths, and checks enabled links against the existing permission policy.

| Workspace | Available groups and links | Planned groups and links |
| --- | --- | --- |
| Patient | Overview → Dashboard (`/patient/dashboard`). Health tracking → Blood Glucose, Meal Tracking, Exercise. My care → My Care Team, Prescriptions (`/patient/prescriptions`), Diet Plans (`/patient/diet-plans`), Medical Feedback (`/patient/medical-feedback`). Resources → Profile (`/account`), Health profile. | Health tracking → Medication Adherence. Resources → Education, Notifications. |
| Doctor | Overview → Dashboard (`/doctor/dashboard`). Patient care → My Patients, Prescriptions (`/doctor/prescriptions`), Medical Notes (`/doctor/medical-notes`). Account → Profile (`/account`). | Patient care → Health Monitoring, Medication Adherence. Account → Notifications. |
| Nutritionist | Overview → Dashboard (`/nutritionist/dashboard`). Patient care → My Patients, Diet Plans (`/nutritionist/diet-plans`). Account → Profile (`/account`). | Patient care → Meal History, Nutritional Analysis, Dietary Recommendations. Account → Notifications. |
| Administrator | Overview → Dashboard (`/admin/dashboard`). Account → Profile (`/account`). | Management → User Management, Care Assignments, Educational Content, System Statistics. Account → Notifications. |

When a protected feature ships, replace its `null` destination with the existing route, its permission, and `exact` or `nested` matching. Dashboard and Profile use exact matching. Nested matching checks complete path segments after normalizing trailing slashes. The current link uses a leading rail and `aria-current="page"`. A parent section uses `aria-current="location"`.

The sidebar uses semantic sidebar tokens with Light, Dark, and System appearance. It is 256 px wide when expanded and 72 px when collapsed at the `lg` breakpoint. Its link area can scroll independently while the document retains its normal scrolling. The sidebar uses the shared Button, Separator, and Tooltip components. Visible focus, accessible link text in both modes, and an `aria-expanded` toggle support keyboard use. Collapsed tooltips also open from keyboard focus. Width changes are immediate and existing reduced-motion styles apply.

The `dms-sidebar` cookie stores only `expanded` or `collapsed`. The server reads it before rendering the sidebar to keep the initial width consistent through hydration. The default is expanded. If the browser blocks cookies, toggling works until the next reload.

### Task 1.11.4 verification

Route generation, TypeScript, and changed-file Biome checks passed. The offline suite passed 312 tests with zero failures or skips, including seven focused sidebar tests and additional session and layout coverage. Repository-wide Biome still reports existing findings outside the changed files. A production build passed with dotenv loading disabled, synthetic database settings, and mocked font responses. Prerendered HTML contained no sidebar on the six public routes and no role navigation in the five protected loading shells. Browser checks remain pending in the owner-managed environment, including keyboard and tooltip interaction, persistence after a real reload, narrow viewport layout, 200% zoom, and Light, Dark, and System appearance.

### Application header and profile menu

Task 1.11.5 adds a shared header with a 64 px minimum height and the card, border, foreground, and focus tokens. It stays beside the sidebar at either sidebar width and spans the available space below `lg`. On small screens the application name and avatar remain visible and the menu shows the full profile details. The header has optional slots for mobile navigation, breadcrumbs, and actions such as notifications.

The dashboard layout supplies the authenticated user's full name, verified email, and PostgreSQL role from its existing permission check. While the session check is pending, or if access is unavailable, the header shows only the application identity. `My Profile` links to `/account`. The menu uses the shared Base UI dropdown, shows initials instead of a profile image, and uses the existing theme provider for Light, Dark, and System. `Sign out` submits the existing POST Server Action and disables repeat submission while it is pending. Existing page-level account and sign-out controls remain available.

Route generation, TypeScript, and changed-file Biome passed. The offline suite passed 313 tests with zero failures or skips. The focused assertions cover header identity across the four roles, the account trigger alongside the collapsed sidebar, Unicode initials, and omission of the profile menu on public pages or when session access is unavailable. Browser interaction and integration checks remain pending under Task 1.11.11.

### Responsive navigation and breadcrumbs

The authenticated layout resolves one filtered navigation object on the server. The sidebar, mobile navigation, and header breadcrumbs consume its links and workspace label. The header keeps its existing profile and appearance menu. With a blank database name, it shows “Signed-in user” and uses the verified email for the avatar initial.

At Tailwind’s `lg` breakpoint (64 rem), all roles see the existing sidebar. Below that breakpoint:

| Roles | Navigation |
| --- | --- |
| Patient | Fixed bottom bar with Home and More. More opens a sheet with Profile and any remaining authorized links. The button indicates when it contains the current destination. Home alone uses `aria-current` in the bar. |
| Doctor, Nutritionist, Administrator | The header’s workspace button opens a left drawer with the application name, workspace label, grouped links, and a close button. |

Both mobile overlays use the shared Base UI Sheet for keyboard handling, focus restoration, and modal behavior. Navigation and a transition to the desktop breakpoint dismiss the overlay. Both mobile controls use at least 44 px touch targets. The patient shell reserves bottom space and the document uses scroll padding below `lg` to keep focused controls clear of the fixed bar. The bar uses the device safe-area insets where the browser provides them.

Navigation labels come from `sidebar-navigation.ts`. The Profile item sets `breadcrumbLabel` to “Account”. The Account trail links to the user’s dashboard. The dashboard shows a current-page label. Routes outside the filtered data have no automatic breadcrumb. Future nested routes can supply `detail={{ parentId: "feature-id", label: "Details" }}` to `NavigationBreadcrumbs` when the permitted parent uses `match: "nested"`. Use a deliberately chosen display label and keep identifiers and medical details out of the breadcrumb. For breadcrumbs inside a feature page, `Breadcrumbs` accepts explicit authorized `ancestors` and a `current` label.

When enabling a planned navigation item, verify that the feature route and server permission are both implemented. Assign its destination in the existing navigation config. The patient bar currently promotes Dashboard to Home. Add Track or Medication when there is an approved landing route to promote from the filtered navigation.

### Page headings and feedback

Use one `PageHeader` per page. Supply a title and the description, metadata, or actions that readers need. Use shared buttons with action sizing for page actions, including buttons that open another app page. Action buttons have a 44 px minimum height, 16 px horizontal padding, and 8 px vertical padding. Groups use a 12 px gap and wrap on narrow screens. Workspace navigation and breadcrumbs use route links with current-page labels.

```tsx
<PageHeader
  title="Account"
  description="View your verified account details."
  primaryAction={<Link href={dashboardPath}>Go to your dashboard</Link>}
/>
```

- Use `PageLoading` for a page fallback, `DashboardLoading` for a workspace, and `CardLoading` or `ChartLoading` inside a labelled `LoadingState`. `FormLoading` and `TableLoading` already announce their loading state. Use a single announcement per fallback.
- Use `ErrorState` with safe copy and a retry callback or an authorized navigation link. The dashboard route boundary uses Next.js’s `retry` callback. Keep expected access failures and renewal in the existing authorization flow. Keep account data and diagnostic details out of feedback.
- Use `EmptyState` with `kind="records"` for a completed empty query, `"search"` for no matches, `"access"` for a generic no-access state, or `"unavailable"` when a module or data source is unavailable. Set the heading level for the surrounding page. Use only working actions.
- The root `not-found.tsx` gives unmatched URLs a home link. Use Next.js `notFound()` and check the feature’s authorization rules before adding a protected resource fallback.

### Forms and tables

Use `FormSection` for a fieldset with a legend. `FormField` provides a label ID, control ID, helper text, and validation message association. Apply the returned accessibility props to the focusable control. Apply native `required` or the Base UI control’s required setting when the visible label flags a field as required.

```tsx
<FormField label="Display name" description="Shown in the account menu." error={nameError} required>
  {({ labelId: _labelId, ...control }) => (
    <Input {...control} autoComplete="name" name="displayName" required />
  )}
</FormField>
```

Use the same pattern with `Input type="number"`, `Input type="date"`, and `Textarea`. For Select, pass the association to `SelectTrigger` and apply the required setting to `Select`. Use the shared Checkbox and, for a radio group, pass `group` to `FormField` and bind `labelId` using `aria-labelledby` on `RadioGroup`. Give each radio option its own label. Use React Hook Form when a feature needs a client form controller and validate submitted data on the server. Keep `FormActions` inside the form. It disables submit from React’s form status or the `isPending` prop. Pass a working cancel action and use the shared AlertDialog when a destructive operation requires confirmation.

`DataTable` takes a meaningful caption, column definitions, a stable row key, and a `state` for ready rows, loading, or error. The ready state carries an empty presentation. Define columns with `id`, `heading`, and `cell`. Use a working sort control in `heading` and set `sort` on the active column. Add functional search and filters through `toolbar`, pagination through `pagination`, and row actions through `cell`. A caller can use a GET form or route links to send those controls to an authorized server query. The caption names the table and its keyboard-scrollable region. Label controls and statuses in text.

```tsx
<DataTable
  caption="Authorized results"
  columns={[{ id: "name", heading: "Name", cell: (row) => row.name }]}
  rowKey={(row) => row.id}
  state={{
    status: "ready",
    rows,
    empty: <EmptyState kind="search" title="No matches" description="Try a different search." />,
  }}
/>
```

### Role dashboard presentation

The existing route guards call `DashboardEntry` with the current authorization result. The entry renders the corresponding overview only on the allowed branch. Each overview lives in `src/features/dashboards/`. `DashboardSection` adds a named section, `StatisticCard` accepts a real value when available, `QuickActions` groups working links and controls, and `ChartContainer` supports loading and unavailable states before a chart is connected.

| Dashboard | Overview sections |
| --- | --- |
| Patient | Health overview, glucose, exercise, adherence, trends, meals, prescriptions, diet plans, feedback, and education |
| Doctor | Assigned patients, health and glucose monitoring, adherence, prescriptions, notes, and recent activity |
| Nutritionist | Assigned patients, meals, diet plans, nutritional analysis, recommendations, and progress |
| Administrator | Role account summaries, account status, care assignments, education, and reporting |

Run future data queries behind the existing page and record permissions. Pass only what a client component needs to render or respond to interaction. Keep profile and role resolution on the server, use chart series tokens for real chart data, and configure units explicitly. The current overview cards use semantic tokens in Light, Dark, and System appearance. Manual keyboard, contrast, responsive, and zoom acceptance are recorded in the [Task 1.11 verification record](task-1.11-verification.md).
