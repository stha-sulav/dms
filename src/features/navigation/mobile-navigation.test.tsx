import assert from "node:assert/strict";
import { test } from "node:test";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { ApplicationHeader } from "./application-header";
import {
  getPatientMobileLinks,
  PatientBottomNavigation,
  WorkspaceMobileNavigation,
} from "./mobile-navigation";
import { NavigationBreadcrumbs } from "./navigation-breadcrumbs";
import { getSidebarNavigation } from "./sidebar-navigation";

test("patient Home is current on the dashboard and More contains only available destinations", () => {
  const navigation = getSidebarNavigation("PATIENT");
  const { home, moreGroups } = getPatientMobileLinks(navigation);
  assert.equal(home?.href, "/patient/dashboard");
  assert.deepEqual(
    moreGroups.flatMap(({ items }) =>
      items.map(({ label, href }) => [label, href]),
    ),
    [
      ["Blood Glucose", "/patient/glucose"],
      ["Meal Tracking", "/patient/meals"],
      ["Exercise", "/patient/exercise"],
      ["My Care Team", "/patient/care-team"],
      ["Prescriptions", "/patient/prescriptions"],
      ["Diet Plans", "/patient/diet-plans"],
      ["Medical Feedback", "/patient/medical-feedback"],
      ["Education", "/education"],
      ["Notifications", "/notifications"],
      ["Profile", "/account"],
      ["Health profile", "/patient/profile"],
    ],
  );

  const markup = renderToStaticMarkup(
    <PathnameContext.Provider value="/patient/dashboard/">
      <PatientBottomNavigation navigation={navigation} />
    </PathnameContext.Provider>,
  );
  assert.match(markup, /<nav aria-label="Patient bottom navigation"/);
  assert.match(
    markup,
    /aria-current="page"[^>]*href="\/patient\/dashboard"[^>]*>.*Home<\/a>/,
  );
  const trigger = markup.match(/<button[^>]*>/)?.[0] ?? "";
  assert.match(trigger, /aria-label="More"/);
  assert.match(trigger, /aria-haspopup="dialog"/);
  assert.doesNotMatch(markup, /Track|Medication|Open workspace navigation/);
});

test("patient care team uses the existing More menu and generic breadcrumb", () => {
  const navigation = getSidebarNavigation("PATIENT");
  const markup = renderToStaticMarkup(
    <PathnameContext.Provider value="/patient/care-team">
      <NavigationBreadcrumbs navigation={navigation} />
      <PatientBottomNavigation navigation={navigation} />
    </PathnameContext.Provider>,
  );
  assert.match(markup, /aria-current="page"[^>]*>My Care Team<\/span>/);
  assert.match(markup, /aria-label="More, contains current page"/);
  assert.match(markup, /href="\/patient\/dashboard"/);
});

test("More identifies the active profile without claiming to be the current page", () => {
  const markup = renderToStaticMarkup(
    <PathnameContext.Provider value="/account">
      <PatientBottomNavigation navigation={getSidebarNavigation("PATIENT")} />
    </PathnameContext.Provider>,
  );
  assert.match(markup, /aria-label="More, contains current page"/);
  assert.doesNotMatch(markup, /aria-current/);
});

for (const role of ["DOCTOR", "NUTRITIONIST", "ADMIN"] as const) {
  test(`${role} gets a named, initially closed mobile dialog trigger`, () => {
    const markup = renderToStaticMarkup(
      <WorkspaceMobileNavigation navigation={getSidebarNavigation(role)} />,
    );
    const button = markup.match(/<button[^>]*>/)?.[0] ?? "";
    assert.match(button, /aria-label="Open workspace navigation"/);
    assert.match(button, /aria-haspopup="dialog"/);
    assert.match(button, /aria-expanded="false"/);
    assert.doesNotMatch(markup, /Patient bottom navigation|role="dialog"/);
  });
}

test("account breadcrumbs link only to the authorized role dashboard", () => {
  const navigation = getSidebarNavigation("NUTRITIONIST");
  for (const pathname of ["/account/", "/nutritionist/dashboard"]) {
    const markup = renderToStaticMarkup(
      <PathnameContext.Provider value={pathname}>
        <NavigationBreadcrumbs navigation={navigation} />
      </PathnameContext.Provider>,
    );
    assert.match(markup, /<nav[^>]*aria-label="Breadcrumb"/);
    if (pathname === "/account/") {
      assert.deepEqual(
        [...markup.matchAll(/href="([^"]+)"/g)].map((match) => match[1]),
        ["/nutritionist/dashboard"],
      );
      assert.match(markup, /aria-current="page"[^>]*>Account<\/span>/);
    } else {
      assert.doesNotMatch(markup, /href=/);
      assert.match(markup, /aria-current="page"[^>]*>Dashboard<\/span>/);
    }
  }
});

for (const role of ["DOCTOR", "NUTRITIONIST"] as const) {
  test(`${role} patient breadcrumbs use generic labels and the same workspace link`, () => {
    const directory = `/${role.toLowerCase()}/patients`;
    const navigation = getSidebarNavigation(role);
    for (const [path, label] of [
      [directory, "My Patients"],
      [`${directory}/synthetic-private-profile`, "Patient Overview"],
    ]) {
      const markup = renderToStaticMarkup(
        <PathnameContext.Provider value={path}>
          <NavigationBreadcrumbs navigation={navigation} />
          <WorkspaceMobileNavigation navigation={navigation} />
        </PathnameContext.Provider>,
      );
      assert.match(
        markup,
        new RegExp(`aria-current="page"[^>]*>${label}</span>`),
      );
      assert.match(markup, /Open workspace navigation/);
      assert.doesNotMatch(markup, /private-profile/);
      if (label === "Patient Overview")
        assert.ok(markup.includes(`href="${directory}"`));
    }
  });
}

for (const [role, parentPath, parentLabel, detailLabel] of [
  ["DOCTOR", "/doctor/medical-notes", "Medical Notes", "Patient Medical Notes"],
  [
    "NUTRITIONIST",
    "/nutritionist/diet-plans",
    "Diet Plans",
    "Patient Diet Plans",
  ],
] as const) {
  test(`${detailLabel} keeps its parent link visible beside the narrow header controls`, () => {
    const navigation = getSidebarNavigation(role);
    const dashboardPath = `/${role.toLowerCase()}/dashboard`;
    const markup = renderToStaticMarkup(
      <PathnameContext.Provider value={`${parentPath}/synthetic-profile/`}>
        <ApplicationHeader
          breadcrumbs={<NavigationBreadcrumbs navigation={navigation} />}
          hasDesktopSidebar
          navigation={<WorkspaceMobileNavigation navigation={navigation} />}
          profile={{
            email: "clinician@example.test",
            fullName: "Synthetic Clinician",
            role,
          }}
        />
      </PathnameContext.Provider>,
    );
    assert.match(markup, /aria-label="Open workspace navigation"/);
    assert.match(markup, /aria-label="Account menu for Synthetic Clinician"/);
    const trail = markup.match(
      /<nav[^>]*aria-label="Breadcrumb"[^>]*>[\s\S]*?<\/nav>/,
    )?.[0];
    assert.ok(trail);
    assert.deepEqual(
      [...trail.matchAll(/href="([^"]+)"/g)].map((match) => match[1]),
      [dashboardPath, parentPath],
    );
    const parentItem = trail.match(
      new RegExp(
        `<li[^>]*>(<a[^>]*href="${parentPath}"[^>]*>${parentLabel}</a>)</li>`,
      ),
    )?.[0];
    assert.ok(parentItem);
    assert.match(parentItem, /wrap-anywhere/);
    assert.match(parentItem, /focus-visible:outline-ring/);
    assert.doesNotMatch(parentItem, /\bhidden\b|tabindex="-1"/i);
    assert.match(
      trail,
      new RegExp(
        `<li[^>]*hidden lg:inline-flex[^>]*><a[^>]*href="${dashboardPath}"`,
      ),
    );
    assert.match(
      trail,
      new RegExp(
        `<li[^>]*hidden lg:inline-flex[^>]*><span[^>]*aria-current="page"[^>]*>${detailLabel}</span>`,
      ),
    );
    assert.equal(trail.match(/hidden lg:block/g)?.length, 2);

    const directory = renderToStaticMarkup(
      <PathnameContext.Provider value={parentPath}>
        <NavigationBreadcrumbs navigation={navigation} />
      </PathnameContext.Provider>,
    );
    assert.match(
      directory,
      new RegExp(`aria-current="page"[^>]*>${parentLabel}</span>`),
    );
    assert.doesNotMatch(directory, /hidden lg:/);
  });
}

test("administrator assignment breadcrumbs use generic labels for list, creation and detail", () => {
  const navigation = getSidebarNavigation("ADMIN");
  for (const [path, label] of [
    ["/admin/assignments", "Care Assignments"],
    ["/admin/assignments/new", "New Assignment"],
    ["/admin/assignments/private-assignment", "Assignment Details"],
  ]) {
    const markup = renderToStaticMarkup(
      <PathnameContext.Provider value={path}>
        <NavigationBreadcrumbs navigation={navigation} />
        <WorkspaceMobileNavigation navigation={navigation} />
      </PathnameContext.Provider>,
    );
    assert.match(
      markup,
      new RegExp(`aria-current="page"[^>]*>${label}</span>`),
    );
    assert.doesNotMatch(markup, /private-assignment/);
    assert.match(markup, /Open workspace navigation/);
    if (label !== "Care Assignments")
      assert.match(markup, /href="\/admin\/assignments"/);
  }
});

test("dynamic breadcrumbs require an explicit safe label and a filtered parent", () => {
  const navigation = getSidebarNavigation("PATIENT");
  const route = navigation.groups
    .flatMap(({ items }) => items)
    .find(({ id }) => id === "profile");
  assert.ok(route);
  // Simulate a future feature with descendants without adding a route.
  route.match = "nested";
  const path = "/account/private-fixture-id";
  function render(detail?: { parentId: string; label: string }) {
    return renderToStaticMarkup(
      <PathnameContext.Provider value={path}>
        <NavigationBreadcrumbs detail={detail} navigation={navigation} />
      </PathnameContext.Provider>,
    );
  }
  assert.equal(render(), "");
  assert.equal(render({ parentId: "unknown", label: "Details" }), "");
  const markup = render({ parentId: "profile", label: "Details" });
  assert.deepEqual(
    [...markup.matchAll(/href="([^"]+)"/g)].map((match) => match[1]),
    ["/patient/dashboard", "/account"],
  );
  assert.match(markup, /aria-current="page"[^>]*>Details<\/span>/);
  assert.doesNotMatch(markup, /private-fixture-id/);
});

test("patient tracking, profile and setup use More and breadcrumb route matching", () => {
  const navigation = getSidebarNavigation("PATIENT");
  for (const [path, label] of [
    ["/patient/glucose", "Blood Glucose"],
    ["/patient/meals", "Meal Tracking"],
    ["/patient/exercise", "Exercise"],
    ["/patient/profile", "Health profile"],
    ["/patient/onboarding/", "Complete health profile"],
  ]) {
    const markup = renderToStaticMarkup(
      <PathnameContext.Provider value={path}>
        <NavigationBreadcrumbs navigation={navigation} />
        <PatientBottomNavigation navigation={navigation} />
      </PathnameContext.Provider>,
    );
    assert.match(markup, /aria-label="More, contains current page"/);
    assert.match(
      markup,
      new RegExp(`aria-current="page"[^>]*>${label}</span>`),
    );
    assert.match(markup, /href="\/patient\/dashboard"/);
    if (path.includes("onboarding"))
      assert.match(markup, /href="\/patient\/profile"/);
  }
});

test("account details use the administrator directory breadcrumb without exposing the reference", () => {
  const path = "/admin/users/private-reference";
  const navigation = getSidebarNavigation("ADMIN");
  const markup = renderToStaticMarkup(
    <PathnameContext.Provider value={path}>
      <NavigationBreadcrumbs navigation={navigation} />
      <WorkspaceMobileNavigation navigation={navigation} />
    </PathnameContext.Provider>,
  );
  assert.match(markup, /href="\/admin\/dashboard"/);
  assert.match(markup, /href="\/admin\/users"/);
  assert.match(markup, /aria-current="page"[^>]*>Account details<\/span>/);
  assert.match(markup, /aria-label="Open workspace navigation"/);
  assert.doesNotMatch(markup, /private-reference/);
  for (const role of ["PATIENT", "DOCTOR", "NUTRITIONIST"] as const) {
    assert.ok(
      getSidebarNavigation(role).groups.every(({ items }) =>
        items.every(({ href }) => href !== "/admin/users"),
      ),
    );
  }
});
