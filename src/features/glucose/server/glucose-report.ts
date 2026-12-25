import "server-only";

import { createHash } from "node:crypto";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { readPatientProfileId } from "@/features/patients/server/patient-profile-repository";
import { requestReport } from "@/server/aws/report-api-client";
import { reportServerError } from "@/server/report-server-error";

export type GlucoseReportState =
  | { status: "processing" | "ready" }
  | { status: "dry-run"; rangeStart: string; rangeEnd: string }
  | { status: "error" | "unknown" | "failed"; message: string };

const accessError = {
  status: "error",
  message: "We couldn't verify your access. Reload this page to continue.",
} as const;

const inFlight = new Map<string, Promise<GlucoseReportState>>();

function dailyReportId(patientId: string, utcDay: string) {
  const bytes = createHash("sha256")
    .update(`dms:glucose-report:${patientId}:${utcDay}`)
    .digest();
  // UUIDv8 with the RFC variant for this deterministic, application-defined ID.
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex", 0, 16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

async function sendReport(
  patientId: string,
  reportId: string,
): Promise<GlucoseReportState> {
  const result = await requestReport({ patientId, reportId }).catch(() => null);
  if (
    !result ||
    (result.status === "request-error" && result.outcome === "unknown")
  )
    return {
      status: "unknown",
      message:
        "We couldn't confirm the request. Retry to check the same report.",
    };

  switch (result.status) {
    case "request-error":
      return {
        status: "error",
        message:
          result.reason === "invalid-config"
            ? "Report generation is currently unavailable."
            : "We couldn't submit the report request. Try again later.",
      };
    case "dry-run":
      return {
        status: "dry-run",
        rangeStart: result.report.rangeStart,
        rangeEnd: result.report.rangeEnd,
      };
    case "failed":
      return {
        status: "failed",
        message: "The report service marked this request as failed.",
      };
    default:
      return { status: result.status };
  }
}

// Both arguments are captured by the page's server action. Recheck the
// current session in case the account changed while the page was open.
export async function submitGlucoseReport(
  expectedUserId: string,
  utcDay: string,
): Promise<GlucoseReportState> {
  let patientId: string | undefined;
  try {
    if (!(await hasActionOrigin())) return accessError;
    const access = await getPermissionAccess("glucose:manage-own", {
      requireEnabled: true,
    });
    if (
      access.status !== "allowed" ||
      access.role !== "PATIENT" ||
      access.user.id !== expectedUserId
    )
      return accessError;
    patientId = await readPatientProfileId(access.user.id);
  } catch (error) {
    reportServerError("Verify glucose report access failed", error);
    return accessError;
  }
  if (!patientId)
    return {
      status: "error",
      message:
        "Your patient profile is unavailable. Reload this page to try again.",
    };

  // This UTC day scopes idempotency. The request Lambda freezes the actual
  // reporting interval at acceptance using the existing two-field contract.
  const reportId = dailyReportId(patientId, utcDay);
  const pending = inFlight.get(reportId);
  if (pending) return pending;

  const request = sendReport(patientId, reportId);
  inFlight.set(reportId, request);
  try {
    return await request;
  } finally {
    inFlight.delete(reportId);
  }
}
