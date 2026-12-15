"use client";

import { Ellipsis, HeartPulse, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useId, useState } from "react";
import { Button } from "@/shared/components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/shared/components/ui/sheet";
import { cn } from "@/shared/lib/utils";
import { sidebarIcons } from "./sidebar-icons";
import type { SidebarNavigation } from "./sidebar-navigation";
import { getSidebarCurrent } from "./sidebar-route";

const BOTTOM_ITEM =
  "flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-md px-2 text-sm font-medium focus-visible:-outline-offset-2";

function MobileNavigationSheet({
  navigation,
  pathname,
  trigger,
  isPatientMore = false,
}: {
  navigation: SidebarNavigation;
  pathname: string | null;
  trigger: ReactNode;
  isPatientMore?: boolean;
}) {
  const groupPrefix = useId();
  const [openAt, setOpenAt] = useState<{ pathname: string | null } | null>(
    null,
  );

  useEffect(() => {
    setOpenAt((previous) =>
      previous?.pathname === pathname ? previous : null,
    );
  }, [pathname]);

  useEffect(() => {
    // Match Tailwind's lg breakpoint used by DesktopSidebar.
    const desktop = window.matchMedia("(min-width: 64rem)");
    function closeOnDesktop() {
      if (desktop.matches) setOpenAt(null);
    }
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  return (
    <Sheet
      onOpenChange={(open) => setOpenAt(open ? { pathname } : null)}
      open={openAt !== null && openAt.pathname === pathname}
    >
      {trigger}
      <SheetContent
        className="max-h-dvh min-w-0 gap-0 pb-[env(safe-area-inset-bottom)] lg:hidden"
        showCloseButton={false}
        side={isPatientMore ? "bottom" : "left"}
      >
        <SheetHeader className="shrink-0 border-b pt-[max(1rem,env(safe-area-inset-top))] pe-16">
          <SheetTitle className="flex items-center gap-2">
            <HeartPulse
              aria-hidden="true"
              className="size-5 shrink-0 text-primary"
            />
            {isPatientMore ? "More navigation" : "Diabetes Management System"}
          </SheetTitle>
          <SheetDescription>{navigation.workspace} navigation</SheetDescription>
        </SheetHeader>
        <SheetClose
          aria-label="Close navigation"
          render={
            <Button
              className="absolute end-2 top-[max(0.5rem,env(safe-area-inset-top))] size-11"
              variant="ghost"
            />
          }
        >
          <X aria-hidden="true" />
        </SheetClose>
        <nav
          aria-label={`${navigation.workspace} mobile links`}
          className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-4 py-3"
        >
          {navigation.groups.map((group) => (
            <div key={group.id}>
              <p
                className="px-3 pb-1 text-dms-caption text-muted-foreground"
                id={`${groupPrefix}-${group.id}`}
              >
                {group.label}
              </p>
              <ul aria-labelledby={`${groupPrefix}-${group.id}`}>
                {group.items.map((item) => {
                  const Icon = sidebarIcons[item.icon];
                  const current = getSidebarCurrent(pathname, item);
                  return (
                    <li key={item.id}>
                      <Link
                        aria-current={current}
                        className={cn(
                          "flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                          current &&
                            "bg-sidebar-accent font-semibold text-sidebar-accent-foreground",
                        )}
                        href={item.href}
                        onNavigate={() => setOpenAt(null)}
                        prefetch={false}
                      >
                        <Icon aria-hidden="true" className="size-5 shrink-0" />
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </SheetContent>
    </Sheet>
  );
}

export function WorkspaceMobileNavigation({
  navigation,
}: {
  navigation: SidebarNavigation;
}) {
  const pathname = usePathname();
  return (
    <MobileNavigationSheet
      navigation={navigation}
      pathname={pathname}
      trigger={
        <SheetTrigger
          aria-label="Open workspace navigation"
          render={
            <Button className="size-11 shrink-0 lg:hidden" variant="ghost" />
          }
        >
          <Menu aria-hidden="true" />
        </SheetTrigger>
      }
    />
  );
}

export function getPatientMobileLinks(navigation: SidebarNavigation) {
  const home = navigation.groups
    .flatMap(({ items }) => items)
    .find(({ id }) => id === "dashboard");
  const moreGroups = navigation.groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => item !== home),
    }))
    .filter(({ items }) => items.length > 0);
  return { home, moreGroups };
}

export function PatientBottomNavigation({
  navigation,
}: {
  navigation: SidebarNavigation;
}) {
  const pathname = usePathname();
  const { home, moreGroups } = getPatientMobileLinks(navigation);
  const moreActive = moreGroups.some(({ items }) =>
    items.some((item) => getSidebarCurrent(pathname, item)),
  );
  const homeCurrent = home && getSidebarCurrent(pathname, home);

  return (
    <nav
      aria-label="Patient bottom navigation"
      className="fixed inset-x-0 bottom-0 z-30 flex border-t bg-card ps-[env(safe-area-inset-left)] pe-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] text-card-foreground lg:hidden"
    >
      {home && (
        <Link
          aria-current={homeCurrent}
          className={cn(
            BOTTOM_ITEM,
            homeCurrent &&
              "bg-primary-soft font-semibold text-primary-soft-foreground",
          )}
          href={home.href}
          prefetch={false}
        >
          <sidebarIcons.dashboard aria-hidden="true" className="size-5" />
          Home
        </Link>
      )}
      {moreGroups.length > 0 && (
        <MobileNavigationSheet
          isPatientMore
          navigation={{ ...navigation, groups: moreGroups }}
          pathname={pathname}
          trigger={
            <SheetTrigger
              aria-label={moreActive ? "More, contains current page" : "More"}
              className={cn(
                BOTTOM_ITEM,
                moreActive &&
                  "bg-primary-soft font-semibold text-primary-soft-foreground",
              )}
            >
              <Ellipsis aria-hidden="true" className="size-5" />
              More
            </SheetTrigger>
          }
        />
      )}
    </nav>
  );
}
