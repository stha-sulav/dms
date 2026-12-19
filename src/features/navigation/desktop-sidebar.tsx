"use client";

import { HeartPulse, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useState } from "react";
import { Button } from "@/shared/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/shared/components/ui/tooltip";
import { cn } from "@/shared/lib/utils";
import { sidebarIcons } from "./sidebar-icons";
import type { SidebarNavigation } from "./sidebar-navigation";
import { saveSidebarPreference } from "./sidebar-preference";
import { getSidebarCurrent } from "./sidebar-route";

type Group = SidebarNavigation["groups"][number];

// Reached from the header (bell and account menu), so not repeated here.
const HEADER_DESTINATIONS = new Set(["notifications", "profile"]);

function NavigationGroup({
  group,
  navId,
  expanded,
  pathname,
}: {
  group: Group;
  navId: string;
  expanded: boolean;
  pathname: string | null;
}) {
  const labelId = `${navId}-${group.id}`;
  return (
    <div>
      {/* Group names stay available to screen readers; the list reads flat. */}
      <p className="sr-only" id={labelId}>
        {group.label}
      </p>
      <ul aria-labelledby={labelId} className="space-y-1">
        {group.items.map((item) => {
          const Icon = sidebarIcons[item.icon];
          const current = getSidebarCurrent(pathname, item);
          return (
            <li key={item.id}>
              <Tooltip disabled={expanded}>
                <TooltipTrigger
                  render={
                    <Link
                      aria-current={current}
                      className={cn(
                        "flex min-h-11 items-center gap-3 rounded-lg py-2.5 text-muted-foreground text-sm transition-colors duration-150 ease-out hover:bg-muted hover:text-foreground focus-visible:outline-sidebar-ring",
                        expanded ? "px-3" : "justify-center",
                        current &&
                          "bg-sidebar-primary font-semibold text-sidebar-primary-foreground shadow-card hover:bg-sidebar-primary hover:text-sidebar-primary-foreground",
                      )}
                      href={item.href}
                      prefetch={false}
                    />
                  }
                >
                  <Icon aria-hidden="true" className="size-5 shrink-0" />
                  <span className={expanded ? undefined : "sr-only"}>
                    {item.label}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="inline-end">{item.label}</TooltipContent>
              </Tooltip>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function DesktopSidebar({
  navigation,
  initiallyExpanded,
}: {
  navigation: SidebarNavigation;
  initiallyExpanded: boolean;
}) {
  const pathname = usePathname();
  const navId = useId();
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const toggleLabel = expanded ? "Collapse sidebar" : "Expand sidebar";
  const ToggleIcon = expanded ? PanelLeftClose : PanelLeftOpen;
  const groups = navigation.groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !HEADER_DESTINATIONS.has(item.id)),
    }))
    .filter((group) => group.items.length > 0);

  function toggleSidebar() {
    const nextExpanded = !expanded;
    setExpanded(nextExpanded);
    saveSidebarPreference(nextExpanded);
  }

  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-dvh flex-col border-sidebar-border border-e bg-sidebar text-sidebar-foreground lg:flex",
        expanded ? "w-60" : "w-18",
      )}
      data-state={expanded ? "expanded" : "collapsed"}
    >
      <TooltipProvider delay={250}>
        <div
          className={cn(
            "flex h-16 shrink-0 items-center gap-2.5 border-sidebar-border border-b",
            expanded ? "px-6" : "justify-center px-2",
          )}
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
            <HeartPulse aria-hidden="true" className="size-[18px]" />
          </span>
          <div className={expanded ? "min-w-0" : "sr-only"}>
            <p className="font-heading font-semibold text-lg leading-tight">
              DMS
              <span className="sr-only"> Diabetes Management System</span>
            </p>
            <p className="truncate text-muted-foreground text-xs">
              {navigation.workspace}
            </p>
          </div>
        </div>
        <nav
          aria-label={`${navigation.workspace} navigation`}
          className={cn(
            "flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-4",
            !expanded && "px-2",
          )}
          id={navId}
        >
          {groups.map((group) => (
            <NavigationGroup
              expanded={expanded}
              group={group}
              key={group.id}
              navId={navId}
              pathname={pathname}
            />
          ))}
        </nav>
        <div
          className={cn(
            "flex shrink-0 border-sidebar-border border-t py-3",
            expanded ? "px-4" : "justify-center px-2",
          )}
        >
          <Tooltip disabled={expanded}>
            <TooltipTrigger
              render={
                <Button
                  aria-controls={navId}
                  aria-expanded={expanded}
                  aria-label={toggleLabel}
                  className={cn(
                    "min-h-11 min-w-11 rounded-lg text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-sidebar-ring",
                    expanded && "w-full justify-start gap-3 px-3",
                  )}
                  onClick={toggleSidebar}
                  type="button"
                  variant="ghost"
                />
              }
            >
              <ToggleIcon aria-hidden="true" className="size-5" />
              {expanded && "Collapse sidebar"}
            </TooltipTrigger>
            <TooltipContent side="inline-end">{toggleLabel}</TooltipContent>
          </Tooltip>
        </div>
      </TooltipProvider>
    </aside>
  );
}
