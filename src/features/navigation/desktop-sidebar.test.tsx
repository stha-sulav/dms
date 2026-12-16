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
  ["DOCTOR", "Doctor", "/doctor/dashboard", "Account"],
  ["NUTRITIONIST", "Nutritionist", "/nutritionist/dashboard", "Account"],
  ["ADMIN", "Administrator", "/admin/dashboard", "Account"],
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
        [
          secondGroup,
          [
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
        "/account",
        ...(role === "PATIENT" ? ["/patient/profile"] : []),
      ],
    );
    assert.deepEqual(
      [...markup.matchAll(/<p[^>]* id="[^"]+">([^<]+)<\/p>/g)].map(
        (heading) => heading[1],
      ),
      ["Overview", secondGroup],
    );
    assert.match(
      markup,
      new RegExp(`aria-label="${workspace} workspace navigation"`),
    );
    assert.match(markup, /aria-current="page"[^>]*href="\/[^"]+\/dashboard"/);
  });
}

test("expanded and collapsed markup keep named links and an operable toggle", () => {
  const navigation = getSidebarNavigation("PATIENT");
  for (const expanded of [true, false]) {
    const markup = renderSidebar(navigation, "/account/", expanded);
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
    assert.match(markup, /aria-current="page"[^>]*href="\/account"/);
    const visibleLabel = expanded ? "<span>" : '<span class="sr-only">';
    assert.ok(markup.includes(`${visibleLabel}Dashboard</span>`));
    assert.ok(markup.includes(`${visibleLabel}Profile</span>`));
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
