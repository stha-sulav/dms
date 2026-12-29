import type { Notification } from "@/db/schema/notifications";
import { myReportsPath } from "@/features/reports/report-path";
import type { NotificationItem } from "./notification-feed";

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
  onboardingMessage?: string | null,
): Pick<NotificationItem, "title" | "message" | "href" | "icon"> {
  if (type === "SYSTEM" && deduplicationKey?.startsWith("report-ready:"))
    return {
      title: "Your report is ready",
      message: "Open My Reports to download your seven-day report.",
      href: myReportsPath,
    };
  if (type === "SYSTEM" && deduplicationKey?.startsWith("dms-app:")) {
    const event = deduplicationKey.split(":")[1];
    if (event === "USER_FIRST_LOGIN" && onboardingMessage)
      return {
        title: "New user signed in",
        message: onboardingMessage,
        icon: "onboarding",
      };
    if (
      event === "PATIENT_DOCTOR_ASSIGNED" ||
      event === "PATIENT_NUTRITIONIST_ASSIGNED"
    ) {
      const role =
        event === "PATIENT_DOCTOR_ASSIGNED" ? "Doctor" : "Nutritionist";
      return {
        title: `${role} assigned`,
        message: `A ${role.toLowerCase()} assignment on your care team became active.`,
        icon: "assignment",
      };
    }
    if (
      event === "PATIENT_DOCTOR_ASSIGNMENT_REVOKED" ||
      event === "PATIENT_NUTRITIONIST_ASSIGNMENT_REVOKED"
    ) {
      const role =
        event === "PATIENT_DOCTOR_ASSIGNMENT_REVOKED"
          ? "Doctor"
          : "Nutritionist";
      return {
        title: `${role} assignment ended`,
        message: `A ${role.toLowerCase()} assignment on your care team ended.`,
        icon: "revocation",
      };
    }
  }
  return notificationPreviews[type];
}
