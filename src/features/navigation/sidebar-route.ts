export type SidebarRoute = {
  href: `/${string}`;
  match: "exact" | "nested";
};

export function getSidebarCurrent(
  pathname: string | null,
  { href, match }: SidebarRoute,
): "page" | "location" | undefined {
  if (!pathname) return;
  const current = pathname.replace(/\/+$/, "") || "/";
  const target = href.replace(/\/+$/, "") || "/";
  if (current === target) return "page";
  if (
    match === "nested" &&
    current.startsWith(`${target === "/" ? "" : target}/`)
  )
    return "location";
}
