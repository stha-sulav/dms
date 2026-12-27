import { redirect } from "next/navigation";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { reportServerError } from "@/server/report-server-error";
import { readMyNotifications } from "../server/notification-repository";
import { NotificationInboxView } from "./notification-inbox-view";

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
    return <NotificationInboxView initialPage={null} page={page} />;
  if (result.status !== "ready")
    return <ProtectedAccessMessage access={result} />;

  return <NotificationInboxView initialPage={result.inbox} page={page} />;
}
