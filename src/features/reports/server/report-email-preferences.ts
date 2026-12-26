import "server-only";

import { z } from "zod";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { getPatientReportAccess } from "@/features/auth/server/session";
import { readPatientProfileId } from "@/features/patients/server/patient-profile-repository";
import {
  callReportEmailPreferences,
  reportEmailPreferencesEnabled,
} from "@/server/aws/task2-api";

const statusResponse = z.strictObject({
  status: z.enum([
    "disabled",
    "pending",
    "active",
    "needs-consent",
    "blocked",
    "retry",
  ]),
});

export type ReportEmailStatus =
  | z.infer<typeof statusResponse>["status"]
  | "unavailable";

export async function readReportEmailPreference(
  expectedUserId: string,
  action: "status" | "enable" | "disable",
): Promise<ReportEmailStatus> {
  if (!reportEmailPreferencesEnabled()) return "unavailable";
  try {
    if (action !== "status" && !(await hasActionOrigin())) return "unavailable";
    const access = await getPatientReportAccess();
    if (access.status !== "allowed" || access.userId !== expectedUserId)
      return "unavailable";
    const patientId = await readPatientProfileId(access.userId);
    if (!patientId) return "unavailable";
    const result = statusResponse.safeParse(
      await callReportEmailPreferences(patientId, access.accessToken, action),
    );
    return result.success ? result.data.status : "unavailable";
  } catch {
    return "unavailable";
  }
}
