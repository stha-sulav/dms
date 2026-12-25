import Link from "next/link";
import { redirect } from "next/navigation";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { reportServerError } from "@/server/report-server-error";
import { BrowserTime } from "@/shared/components/browser-time";
import { EmptyState, ErrorState } from "@/shared/components/feedback-states";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { notificationPreview } from "../notification-previews";
import { notificationsPath } from "../notifications-path";
import { readMyNotifications } from "../server/notification-repository";
import { MarkNotificationReadForm } from "./mark-notification-read-form";

export async function NotificationInbox({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const { page: rawPage } = await searchParams;
  const page =
    typeof rawPage === "string" && /^[1-9]\d{0,5}$/.test(rawPage)
      ? Number(rawPage)
      : 1;
  const result = await readMyNotifications(page).catch((error) => {
    reportServerError("Load notifications failed", error);
    return { status: "load-error" } as const;
  });
  if (result.status === "unauthenticated") redirect("/login");
  if (result.status === "load-error")
    return (
      <ErrorState
        title="Notifications temporarily unavailable"
        description="Reload this page to try again."
      />
    );
  if (result.status !== "ready")
    return <ProtectedAccessMessage access={result} />;

  return (
    <div className="space-y-4">
      {result.rows.length === 0 ? (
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
          {result.rows.map(
            ({ id, type, readAt, createdAt, deduplicationKey }) => {
              const { title, message, href } = notificationPreview(
                type,
                deduplicationKey,
              );
              return (
                <li
                  key={id}
                  className={`rounded-xl border bg-card p-4 sm:p-6 ${readAt ? "" : "border-s-primary border-s-4"}`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-dms-card-heading">{title}</h2>
                    {!readAt && <Badge variant="secondary">Unread</Badge>}
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {message}
                  </p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    <BrowserTime instant={createdAt.toISOString()} />
                  </p>
                  {(href || !readAt) && (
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
                      {!readAt && <MarkNotificationReadForm id={id} />}
                    </div>
                  )}
                </li>
              );
            },
          )}
        </ul>
      )}
      {(page > 1 || result.hasNext) && (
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
          {result.hasNext && page < 999999 && (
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
