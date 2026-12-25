"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { BrowserTime } from "@/shared/components/browser-time";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/shared/components/ui/popover";
import { cn } from "@/shared/lib/utils";

export type HeaderNotification = {
  id: string;
  title: string;
  message: string;
  href?: `/${string}`;
  createdAt: string;
  unread: boolean;
};

export type HeaderNotificationsState =
  | { status: "ready"; items: HeaderNotification[] }
  | { status: "unavailable" };

export function HeaderNotifications({
  href,
  state,
}: {
  href: `/${string}`;
  state: HeaderNotificationsState;
}) {
  const items = state.status === "ready" ? state.items : [];
  const unread = items.filter((item) => item.unread).length;
  return (
    <Popover>
      <PopoverTrigger
        aria-label={
          unread ? `Notifications, ${unread} unread` : "Notifications"
        }
        className="relative grid size-11 shrink-0 place-items-center rounded-lg border bg-card text-muted-foreground transition-colors duration-150 ease-out hover:bg-muted hover:text-foreground data-popup-open:bg-muted data-popup-open:text-foreground"
      >
        <Bell aria-hidden="true" className="size-5" />
        {unread > 0 && (
          <span
            aria-hidden="true"
            className="absolute top-2.5 right-2.5 size-2 rounded-full bg-primary ring-2 ring-card"
          />
        )}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[22rem] max-w-[calc(100vw-2rem)] gap-0 overflow-hidden rounded-xl p-0 shadow-raised"
        sideOffset={8}
      >
        <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
          <PopoverTitle className="font-heading font-semibold text-base">
            Notifications
          </PopoverTitle>
          {unread > 0 && (
            <span className="rounded-full bg-primary px-2 py-0.5 font-semibold text-primary-foreground text-xs">
              {unread} unread
            </span>
          )}
        </div>
        {state.status === "unavailable" ? (
          <p className="px-4 py-8 text-center text-muted-foreground text-sm">
            Notifications are unavailable right now. Open the Notifications page
            to try again.
          </p>
        ) : items.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <span className="mx-auto grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
              <Bell aria-hidden="true" className="size-5" />
            </span>
            <p className="mt-3 font-semibold text-sm">No notifications yet</p>
            <p className="mt-1 text-[13px] text-muted-foreground">
              New notifications appear here when they are delivered.
            </p>
          </div>
        ) : (
          <ul className="max-h-80 divide-y overflow-y-auto">
            {items.map((item) => (
              <li className="flex gap-3 px-4 py-3" key={item.id}>
                <span
                  className={cn(
                    "grid size-9 shrink-0 place-items-center rounded-full",
                    item.unread
                      ? "bg-primary-soft text-primary-soft-foreground"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  <Bell aria-hidden="true" className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 font-semibold text-sm">
                    {item.title}
                    {item.unread && <span className="sr-only">(unread)</span>}
                    {item.unread && (
                      <span
                        aria-hidden="true"
                        className="size-1.5 rounded-full bg-primary"
                      />
                    )}
                  </p>
                  <p className="text-[13px] text-muted-foreground leading-5">
                    {item.message}
                  </p>
                  <p className="mt-0.5 text-muted-foreground text-xs">
                    <BrowserTime instant={item.createdAt} />
                  </p>
                  {item.href && (
                    <Link
                      className="mt-1 inline-block font-medium text-primary text-xs underline"
                      href={item.href}
                      prefetch={false}
                    >
                      View My Reports
                    </Link>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <Link
          className="block border-t px-4 py-3 text-center font-semibold text-primary text-sm transition-colors duration-150 hover:bg-muted"
          href={href}
          prefetch={false}
        >
          View all notifications
        </Link>
      </PopoverContent>
    </Popover>
  );
}
