import type { Notification } from "@/db/schema/notifications";
import { myReportsPath } from "@/features/reports/report-path";

// Keep stored free text out of the inbox, including rows created by other producers.
export const notificationPreviews = {
  DIET_PLAN_UPDATE: {
    title: "Diet plan update",
    message: "A diet plan has been published for you.",
  },
  GLUCOSE_ALERT: {
    title: "Glucose alert",
    message: "You have a glucose tracking notification.",
  },
  MEDICATION_REMINDER: {
    title: "Medication reminder",
    message: "You have a medication reminder.",
  },
  MEDICAL_FEEDBACK: {
    title: "Medical feedback",
    message: "You have a medical feedback notification.",
  },
  SYSTEM: {
    title: "System notification",
    message: "You have an application update.",
  },
} satisfies Record<Notification["type"], { title: string; message: string }>;

export function notificationPreview(
  type: Notification["type"],
  deduplicationKey: string | null,
): { title: string; message: string; href?: typeof myReportsPath } {
  if (type === "SYSTEM" && deduplicationKey?.startsWith("report-ready:"))
    return {
      title: "Your report is ready",
      message: "Open My Reports to download your seven-day report.",
      href: myReportsPath,
    };
  return notificationPreviews[type];
}
