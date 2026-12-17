"use client";

import { usePathname } from "next/navigation";
import { Breadcrumbs } from "@/shared/components/breadcrumbs";
import type { SidebarNavigation } from "./sidebar-navigation";
import { getSidebarCurrent } from "./sidebar-route";

type DetailBreadcrumb = { parentId: string; label: string };

export function NavigationBreadcrumbs({
  navigation,
  detail,
}: {
  navigation: SidebarNavigation;
  detail?: DetailBreadcrumb;
}) {
  const pathname = usePathname();
  const links = navigation.groups.flatMap(({ items }) => items);
  const dashboard = links.find(({ id }) => id === "dashboard");
  const page = links.find(
    (link) => getSidebarCurrent(pathname, link) === "page",
  );
  const related = links.find(
    (link) =>
      link.related && link.related.href === pathname?.replace(/\/+$/, ""),
  );
  const descendant = links.find(
    (link) =>
      link.descendantLabel && getSidebarCurrent(pathname, link) === "location",
  );
  const currentDetail =
    detail ??
    (pathname?.replace(/\/+$/, "") === "/admin/users/new"
      ? { parentId: "user-management", label: "Create professional account" }
      : pathname?.startsWith("/admin/users/provisioning")
        ? { parentId: "user-management", label: "Professional provisioning" }
        : undefined) ??
    (related?.related && {
      parentId: related.id,
      label: related.related.label,
    }) ??
    (descendant?.descendantLabel
      ? { parentId: descendant.id, label: descendant.descendantLabel }
      : undefined);
  const parent =
    currentDetail &&
    links.find(
      (link) =>
        link.id === currentDetail.parentId &&
        getSidebarCurrent(pathname, link) === "location",
    );
  const active = page ?? parent;
  if (!active) return null;

  const ancestors = [];
  if (dashboard && dashboard !== active) {
    ancestors.push({ label: dashboard.label, href: dashboard.href });
  }
  const label = active.breadcrumbLabel ?? active.label;
  if (!page && currentDetail) {
    ancestors.push({ label, href: active.href });
  }

  return (
    <Breadcrumbs
      ancestors={ancestors}
      current={page ? label : (currentDetail?.label ?? label)}
      parentOnlyOnNarrow={!page && parent?.collapseDescendantBreadcrumb}
    />
  );
}
