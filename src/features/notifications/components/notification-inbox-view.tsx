"use client";

import Link from "next/link";
import { useEffect } from "react";
import { BrowserTime } from "@/shared/components/browser-time";
import { EmptyState, ErrorState } from "@/shared/components/feedback-states";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import type { NotificationPage } from "../notification-feed";
import { notificationsPath } from "../notifications-path";
import { NotificationActionForm } from "./mark-notification-read-form";
import { useNotificationFeed } from "./notification-feed-provider";
import { NotificationIcon } from "./notification-icon";

export function NotificationInboxView({
  initialPage,
  page,
}: {
  initialPage: NotificationPage | null;
  page: number;
}) {
  const { feed, error, isLoading, refresh, watchInbox } = useNotificationFeed();
  useEffect(() => watchInbox(page), [page, watchInbox]);

  if (error === "denied") {
    return (
      <ErrorState
        title="Notifications unavailable"
        description="Sign in with an authorized account to view notifications."
      />
    );
  }
  const inbox = feed?.inbox?.page === page ? feed.inbox : initialPage;
  const retry = (
    <Button
      disabled={isLoading}
      onClick={refresh}
      type="button"
      variant="outline"
    >
      Try again
    </Button>
  );
  if (!inbox) {
    return isLoading ? (
      <output>Loading notifications…</output>
    ) : (
      <ErrorState
        title="Notifications temporarily unavailable"
        description="Try again to load your inbox."
        navigation={retry}
      />
    );
  }

  return (
    <div className="space-y-4">
      {error === "unavailable" && (
        <div className="flex flex-wrap items-center gap-2">
          <output className="text-muted-foreground text-sm">
            Could not refresh notifications.
          </output>
          {retry}
        </div>
      )}
      {Boolean(feed?.unreadCount) && (
        <NotificationActionForm change={{ type: "read-all" }} />
      )}
      {inbox.items.length === 0 ? (
        <EmptyState
          title={
            page === 1
              ? "No notifications yet"
              : "No notifications on this page"
          }
          description="New notifications appear here when they are delivered."
        />
      ) : (
        <ul className="space-y-3">
          {inbox.items.map(
            ({ id, title, message, href, createdAt, unread, icon }) => (
              <li
                key={id}
                className={`rounded-xl border bg-card p-4 sm:p-6 ${unread ? "border-s-primary border-s-4" : ""}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {icon && <NotificationIcon icon={icon} />}
                  <h2 className="text-dms-card-heading">{title}</h2>
                  {unread && <Badge variant="secondary">Unread</Badge>}
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{message}</p>
                <p className="mt-2 text-sm text-muted-foreground">
                  <BrowserTime instant={createdAt} />
                </p>
                <div className="mt-3 flex flex-wrap items-start gap-2">
                  {href && (
                    <Button
                      nativeButton={false}
                      render={<Link href={href} prefetch={false} />}
                      variant="outline"
                    >
                      View My Reports
                    </Button>
                  )}
                  {unread && (
                    <NotificationActionForm change={{ type: "read", id }} />
                  )}
                  <NotificationActionForm change={{ type: "dismiss", id }} />
                </div>
              </li>
            ),
          )}
        </ul>
      )}
      {(page > 1 || inbox.hasNext) && (
        <nav
          aria-label="Notification pages"
          className="flex flex-wrap items-center gap-3"
        >
          {page > 1 && (
            <Button
              nativeButton={false}
              render={
                <Link
                  href={
                    page === 2
                      ? notificationsPath
                      : `${notificationsPath}?page=${page - 1}`
                  }
                  prefetch={false}
                />
              }
              variant="outline"
            >
              Newer
            </Button>
          )}
          <span className="text-sm">Page {page}</span>
          {inbox.hasNext && page < 999999 && (
            <Button
              nativeButton={false}
              render={
                <Link
                  href={`${notificationsPath}?page=${page + 1}`}
                  prefetch={false}
                />
              }
              variant="outline"
            >
              Older
            </Button>
          )}
        </nav>
      )}
    </div>
  );
}
