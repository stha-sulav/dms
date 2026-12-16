export type SidebarRoute = {
  href: `/${string}`;
  match: "exact" | "nested";
  related?: { href: `/${string}`; label: string };
};

export function getSidebarCurrent(
  pathname: string | null,
  { href, match, related }: SidebarRoute,
): "page" | "location" | undefined {
  if (!pathname) return;
  const current = pathname.replace(/\/+$/, "") || "/";
  const target = href.replace(/\/+$/, "") || "/";
  if (current === target) return "page";
  if (current === related?.href) return "location";
  if (
    match === "nested" &&
    current.startsWith(`${target === "/" ? "" : target}/`)
  )
    return "location";
}
