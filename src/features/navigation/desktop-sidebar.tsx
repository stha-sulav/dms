"use client";

import { HeartPulse, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useState } from "react";
import { Button } from "@/shared/components/ui/button";
import { Separator } from "@/shared/components/ui/separator";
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

  function toggleSidebar() {
    const nextExpanded = !expanded;
    setExpanded(nextExpanded);
    saveSidebarPreference(nextExpanded);
  }

  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-dvh flex-col border-sidebar-border border-e bg-sidebar text-sidebar-foreground lg:flex",
        expanded ? "w-64" : "w-18",
      )}
      data-state={expanded ? "expanded" : "collapsed"}
    >
      <TooltipProvider delay={250}>
        <div className={cn("shrink-0 py-4", expanded ? "px-4" : "px-2")}>
          <div
            className={cn(
              "flex items-center gap-3",
              !expanded && "justify-center",
            )}
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-sidebar-accent text-sidebar-accent-foreground">
              <HeartPulse aria-hidden="true" className="size-5" />
            </span>
            <div className={expanded ? "min-w-0" : "sr-only"}>
              <p className="text-sm font-semibold">
                Diabetes Management System
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {navigation.workspace}
              </p>
            </div>
          </div>
          <div className={cn("mt-3 flex", !expanded && "justify-center")}>
            <Tooltip disabled={expanded}>
              <TooltipTrigger
                render={
                  <Button
                    aria-controls={navId}
                    aria-expanded={expanded}
                    aria-label={toggleLabel}
                    className={cn(
                      "min-h-11 min-w-11 focus-visible:outline-2 focus-visible:outline-sidebar-ring",
                      expanded && "px-3",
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
        </div>
        <Separator
          aria-hidden="true"
          className="h-px w-full bg-sidebar-border"
        />
        <nav
          aria-label={`${navigation.workspace} navigation`}
          className={cn(
            "min-h-0 flex-1 space-y-4 overflow-y-auto py-4",
            expanded ? "px-4" : "px-2",
          )}
          id={navId}
        >
          {navigation.groups.map((group) => {
            const labelId = `${navId}-${group.id}`;
            return (
              <div key={group.id}>
                <p
                  className={
                    expanded
                      ? "mb-1 px-3 font-medium text-muted-foreground text-xs"
                      : "sr-only"
                  }
                  id={labelId}
                >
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
                                  "relative flex min-h-11 items-center gap-3 rounded-lg py-2 text-sm hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-sidebar-ring",
                                  expanded ? "px-3" : "justify-center",
                                  current &&
                                    "bg-sidebar-accent font-semibold text-sidebar-accent-foreground before:absolute before:inset-y-2 before:start-0 before:w-1 before:rounded-full before:bg-sidebar-primary before:content-['']",
                                )}
                                href={item.href}
                                prefetch={false}
                              />
                            }
                          >
                            <Icon
                              aria-hidden="true"
                              className="size-5 shrink-0"
                            />
                            <span className={expanded ? undefined : "sr-only"}>
                              {item.label}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent side="inline-end">
                            {item.label}
                          </TooltipContent>
                        </Tooltip>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>
      </TooltipProvider>
    </aside>
  );
}
