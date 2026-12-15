export const SIDEBAR_PREFERENCE_COOKIE = "dms-sidebar";

export function isSidebarExpanded(value: string | undefined) {
  return value !== "collapsed";
}

export function saveSidebarPreference(
  expanded: boolean,
  browser: { cookie: string; location: { protocol: string } } = document,
) {
  try {
    const value = expanded ? "expanded" : "collapsed";
    const secure = browser.location.protocol === "https:" ? "; Secure" : "";
    browser.cookie = `${SIDEBAR_PREFERENCE_COOKIE}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  } catch {
    // The toggle still works for this visit when cookies are blocked.
  }
}
