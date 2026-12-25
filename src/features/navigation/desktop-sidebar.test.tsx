import assert from "node:assert/strict";
import { test } from "node:test";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { DesktopSidebar } from "./desktop-sidebar";
import { getSidebarNavigation } from "./sidebar-navigation";
import { isSidebarExpanded, saveSidebarPreference } from "./sidebar-preference";
import { getSidebarCurrent } from "./sidebar-route";

const workspaces = [
  ["PATIENT", "Patient", "/patient/dashboard", "Resources"],
  ["DOCTOR", "Doctor", "/doctor/dashboard", "Resources"],
  ["NUTRITIONIST", "Nutritionist", "/nutritionist/dashboard", "Resources"],
  ["ADMIN", "Administrator", "/admin/dashboard", "Resources"],
] as const;

function renderSidebar(
  navigation: ReturnType<typeof getSidebarNavigation>,
  pathname: string,
  expanded = true,
) {
  return renderToStaticMarkup(
    <PathnameContext.Provider value={pathname}>
      <DesktopSidebar initiallyExpanded={expanded} navigation={navigation} />
    </PathnameContext.Provider>,
  );
}

for (const [role, workspace, dashboard, secondGroup] of workspaces) {
  test(`${role} only receives and renders authorized destinations`, () => {
    const navigation = getSidebarNavigation(role);
    const patientItems =
      role === "PATIENT"
        ? [
            {
              id: "blood-glucose",
              label: "Blood Glucose",
              href: "/patient/glucose",
              icon: "activity",
              match: "exact",
            },
            {
              id: "meal-tracking",
              label: "Meal Tracking",
              href: "/patient/meals",
              icon: "utensils",
              match: "exact",
            },
            {
              id: "exercise",
              label: "Exercise",
              href: "/patient/exercise",
              icon: "activity",
              match: "exact",
            },
            {
              id: "my-reports",
              label: "My Reports",
              href: "/patient/reports",
              icon: "chart",
              match: "exact",
            },
          ]
        : [];
    const adminItems =
      role === "ADMIN"
        ? [
            {
              id: "user-management",
              label: "User Management",
              href: "/admin/users",
              icon: "users",
              match: "nested",
            },
            {
              id: "care-assignments",
              label: "Care Assignments",
              href: "/admin/assignments",
              icon: "users",
              match: "nested",
            },
            {
              id: "educational-content",
              label: "Educational Content",
              href: "/admin/education",
              icon: "book",
              match: "nested",
            },
          ]
        : [];
    const patientCareItems =
      role === "PATIENT"
        ? [
            {
              id: "care-team",
              label: "My Care Team",
              href: "/patient/care-team",
              icon: "users",
              match: "exact",
            },
            {
              id: "prescriptions",
              label: "Prescriptions",
              href: "/patient/prescriptions",
              icon: "pill",
              match: "exact",
            },
            {
              id: "diet-plans",
              label: "Diet Plans",
              href: "/patient/diet-plans",
              icon: "utensils",
              match: "exact",
            },
            {
              id: "medical-feedback",
              label: "Medical Feedback",
              href: "/patient/medical-feedback",
              icon: "notes",
              match: "exact",
            },
          ]
        : [];
    const professionalItems =
      role === "DOCTOR" || role === "NUTRITIONIST"
        ? [
            {
              id: "my-patients",
              label: "My Patients",
              href: `/${role.toLowerCase()}/patients`,
              icon: "users",
              match: "nested",
            },
            ...(role === "DOCTOR"
              ? [
                  {
                    id: "prescriptions",
                    label: "Prescriptions",
                    href: "/doctor/prescriptions",
                    icon: "pill",
                    match: "nested",
                  },
                  {
                    id: "medical-notes",
                    label: "Medical Notes",
                    href: "/doctor/medical-notes",
                    icon: "notes",
                    match: "nested",
                  },
                ]
              : [
                  {
                    id: "diet-plans",
                    label: "Diet Plans",
                    href: "/nutritionist/diet-plans",
                    icon: "utensils",
                    match: "nested",
                  },
                ]),
          ]
        : [];
    assert.deepEqual(
      navigation.groups.map(({ label, items }) => [
        label,
        items.map(({ id, label, href, icon, match }) => ({
          id,
          label,
          href,
          icon,
          match,
        })),
      ]),
      [
        [
          "Overview",
          [
            {
              id: "dashboard",
              label: "Dashboard",
              href: dashboard,
              icon: "dashboard",
              match: "exact",
            },
          ],
        ],
        ...(patientItems.length ? [["Health tracking", patientItems]] : []),
        ...(patientCareItems.length ? [["My care", patientCareItems]] : []),
        ...(professionalItems.length
          ? [["Patient care", professionalItems]]
          : []),
        ...(adminItems.length ? [["Management", adminItems]] : []),
        [
          secondGroup,
          [
            {
              id: "education",
              label: "Education",
              href: "/education",
              icon: "book",
              match: "nested",
            },
            {
              id: "notifications",
              label: "Notifications",
              href: "/notifications",
              icon: "bell",
              match: "exact",
            },
            {
              id: "profile",
              label: "Profile",
              href: "/account",
              icon: "user",
              match: "exact",
            },
            ...(role === "PATIENT"
              ? [
                  {
                    id: "health-profile",
                    label: "Health profile",
                    href: "/patient/profile",
                    icon: "notes",
                    match: "exact",
                  },
                ]
              : []),
          ],
        ],
      ],
    );
    const markup = renderSidebar(navigation, dashboard);
    assert.deepEqual(
      [...markup.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map((link) => link[1]),
      [
        dashboard,
        ...patientItems.map(({ href }) => href),
        ...patientCareItems.map(({ href }) => href),
        ...professionalItems.map(({ href }) => href),
        ...adminItems.map(({ href }) => href),
        // Notifications and Profile live in the header, not the sidebar.
        "/education",
        ...(role === "PATIENT" ? ["/patient/profile"] : []),
      ],
    );
    assert.deepEqual(
      [...markup.matchAll(/<p[^>]* id="[^"]+">([^<]+)<\/p>/g)].map(
        (heading) => heading[1],
      ),
      [
        "Overview",
        ...(patientItems.length ? ["Health tracking"] : []),
        ...(patientCareItems.length ? ["My care"] : []),
        ...(professionalItems.length ? ["Patient care"] : []),
        ...(adminItems.length ? ["Management"] : []),
        secondGroup,
      ],
    );
    assert.match(
      markup,
      new RegExp(`aria-label="${workspace} workspace navigation"`),
    );
    assert.match(markup, /aria-current="page"[^>]*href="\/[^"]+\/dashboard"/);
  });
}

test("patient care team destination is current on the desktop sidebar", () => {
  const markup = renderSidebar(
    getSidebarNavigation("PATIENT"),
    "/patient/care-team",
  );
  assert.match(markup, /aria-current="page"[^>]*href="\/patient\/care-team"/);
});

test("admin details keep User Management active", () => {
  const markup = renderSidebar(
    getSidebarNavigation("ADMIN"),
    "/admin/users/private-reference",
  );
  assert.match(markup, /aria-current="location"[^>]*href="\/admin\/users"/);
});

test("Blood Glucose is current on the patient glucose page", () => {
  const markup = renderSidebar(
    getSidebarNavigation("PATIENT"),
    "/patient/glucose",
  );
  assert.match(markup, /aria-current="page"[^>]*href="\/patient\/glucose"/);
});

test("expanded and collapsed markup keep named links and an operable toggle", () => {
  const navigation = getSidebarNavigation("PATIENT");
  for (const expanded of [true, false]) {
    const markup = renderSidebar(navigation, "/education/", expanded);
    const action = expanded ? "Collapse" : "Expand";
    assert.match(
      markup,
      new RegExp(
        `<aside[^>]*data-state="${expanded ? "expanded" : "collapsed"}"`,
      ),
    );
    const button = markup.match(/<button\b[^>]*>/)?.[0];
    assert.ok(button);
    assert.ok(button.includes(`aria-label="${action} sidebar"`));
    assert.ok(button.includes(`aria-expanded="${expanded}"`));
    assert.match(button, /type="button"/);
    const controlledId = button.match(/aria-controls="([^"]+)"/)?.[1];
    assert.ok(controlledId);
    assert.ok(
      markup.match(/<nav\b[^>]*>/)?.[0].includes(`id="${controlledId}"`),
    );
    assert.match(markup, /aria-current="page"[^>]*href="\/education"/);
    const visibleLabel = expanded ? "<span>" : '<span class="sr-only">';
    assert.ok(markup.includes(`${visibleLabel}Dashboard</span>`));
    assert.ok(markup.includes(`${visibleLabel}Education</span>`));
    assert.doesNotMatch(markup, /href="\/(?:account|notifications)"/);
  }
});

test("route matching marks exact pages and uses whole path segments for nested locations", () => {
  const dashboard = { href: "/patient/dashboard", match: "exact" } as const;
  const feature = { href: "/doctor/patients/", match: "nested" } as const;
  assert.equal(getSidebarCurrent("/patient/dashboard/", dashboard), "page");
  assert.equal(
    getSidebarCurrent("/patient/dashboard/history", dashboard),
    undefined,
  );
  assert.equal(getSidebarCurrent("/doctor/patients", feature), "page");
  assert.equal(getSidebarCurrent("/doctor/patients/123/", feature), "location");
  assert.equal(
    getSidebarCurrent("/doctor/patients-old/123", feature),
    undefined,
  );
  assert.equal(getSidebarCurrent("/other/doctor/patients", feature), undefined);
  assert.equal(getSidebarCurrent(null, feature), undefined);
  const navigation = getSidebarNavigation("DOCTOR");
  navigation.groups[0].items[0] = {
    ...navigation.groups[0].items[0],
    ...feature,
  };
  const markup = renderSidebar(navigation, "/doctor/patients/123/");
  assert.match(markup, /aria-current="location"[^>]*href="\/doctor\/patients"/);
});

test("preference writes only the sidebar state and tolerates blocked browser cookies", () => {
  const browser = { cookie: "", location: { protocol: "https:" } };
  saveSidebarPreference(false, browser);
  assert.equal(
    browser.cookie,
    "dms-sidebar=collapsed; Path=/; Max-Age=31536000; SameSite=Lax; Secure",
  );
  assert.equal(
    isSidebarExpanded(browser.cookie.match(/^dms-sidebar=([^;]+)/)?.[1]),
    false,
  );
  saveSidebarPreference(true, browser);
  assert.match(browser.cookie, /^dms-sidebar=expanded;/);
  assert.equal(isSidebarExpanded("expanded"), true);
  assert.equal(isSidebarExpanded(undefined), true);
  assert.equal(isSidebarExpanded("invalid"), true);
  Object.defineProperty(browser, "cookie", {
    set() {
      throw new Error("Cookies are blocked");
    },
  });
  assert.doesNotThrow(() => saveSidebarPreference(false, browser));
});
