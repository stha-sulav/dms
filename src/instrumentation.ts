import type { Instrumentation } from "next";
import { reportServerError } from "@/server/report-server-error";

export async function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.DMS_NOTIFICATION_DISPATCH_ENABLED === "true"
  ) {
    const { startNotificationDispatcher } = await import(
      "@/features/notifications/server/notification-dispatcher"
    );
    startNotificationDispatcher();
  }
}

export const onRequestError: Instrumentation.onRequestError = (
  error,
  _request,
  context,
) => {
  reportServerError(`Unhandled ${context.routeType} error`, error);
};
