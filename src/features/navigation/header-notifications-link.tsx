"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { NotificationActionForm } from "@/features/notifications/components/mark-notification-read-form";
import { useNotificationFeed } from "@/features/notifications/components/notification-feed-provider";
import { NotificationIcon } from "@/features/notifications/components/notification-icon";
import { BrowserTime } from "@/shared/components/browser-time";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/shared/components/ui/popover";
import { cn } from "@/shared/lib/utils";

export function HeaderNotifications({ href }: { href: `/${string}` }) {
  const { feed, error, isLoading, refresh } = useNotificationFeed();
  const items = feed?.items ?? [];
  const unread = feed?.unreadCount ?? 0;
  return (
    <Popover
      onOpenChange={(open) => {
        if (open) refresh();
      }}
    >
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
            className="-top-1.5 -right-1.5 absolute grid h-5 min-w-5 place-items-center rounded-full bg-destructive px-1 font-semibold text-[11px] text-white tabular-nums leading-none ring-2 ring-card"
          >
            {unread > 99 ? "99+" : unread}
          </span>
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
        {unread > 0 && (
          <div className="border-b px-4 py-1.5">
            <NotificationActionForm change={{ type: "read-all" }} compact />
          </div>
        )}
        {!feed && isLoading && error !== "denied" ? (
          <output className="block px-4 py-8 text-center text-muted-foreground text-sm">
            Loading notifications…
          </output>
        ) : (
          error && (
            <div className="px-4 py-3 text-muted-foreground text-sm">
              <output className="block">
                {error === "denied"
                  ? "Sign in with an authorized account to view notifications."
                  : feed
                    ? "Could not refresh notifications."
                    : "Notifications are temporarily unavailable."}
              </output>
              {error === "unavailable" && (
                <button
                  className="mt-1 text-primary underline"
                  disabled={isLoading}
                  onClick={refresh}
                  type="button"
                >
                  Try again
                </button>
              )}
            </div>
          )
        )}
        {feed &&
          (items.length === 0 ? (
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
                    <NotificationIcon icon={item.icon} />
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
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      {item.href && (
                        <Link
                          className="font-medium text-primary text-xs underline"
                          href={item.href}
                          prefetch={false}
                        >
                          View My Reports
                        </Link>
                      )}
                      {item.unread && (
                        <NotificationActionForm
                          change={{ type: "read", id: item.id }}
                          compact
                        />
                      )}
                      <NotificationActionForm
                        change={{ type: "dismiss", id: item.id }}
                        compact
                      />
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          ))}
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
