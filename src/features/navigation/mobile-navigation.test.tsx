import assert from "node:assert/strict";
import { test } from "node:test";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { renderToStaticMarkup } from "react-dom/server";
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

test("dynamic breadcrumbs require an explicit safe label and a filtered parent", () => {
  const navigation = getSidebarNavigation("PATIENT");
  const route = navigation.groups[1].items[0];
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

test("patient profile and setup use the existing More and breadcrumb route matching", () => {
  const navigation = getSidebarNavigation("PATIENT");
  for (const [path, label] of [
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
