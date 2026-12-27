import "server-only";

import { z } from "zod";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { getPatientReportSession } from "@/features/auth/server/session";
import { readPatientProfileId } from "@/features/patients/server/patient-profile-repository";
import { requestReport } from "@/server/aws/report-api-client";
import { reportServerError } from "@/server/report-server-error";

export type GlucoseReportState =
  | { status: "processing" | "ready"; reportId: string }
  | { status: "dry-run"; rangeStart: string; rangeEnd: string }
  | { status: "error" | "unknown" | "failed"; message: string };

const accessError = {
  status: "error",
  message: "We couldn't verify your access. Reload this page to continue.",
} as const;

const inFlight = new Map<string, Promise<GlucoseReportState>>();
const reportIdSchema = z.uuidv4().refine((id) => id === id.toLowerCase());

async function sendReport(
  patientId: string,
  reportId: string,
  accessToken: string,
): Promise<GlucoseReportState> {
  const result = await requestReport(
    { patientId, reportId },
    accessToken,
  ).catch(() => null);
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
      return { status: result.status, reportId: result.reportId };
  }
}

// Recheck the account captured by the page before using the submitted ID.
export async function submitGlucoseReport(
  expectedUserId: string,
  input: unknown,
): Promise<GlucoseReportState> {
  let patientId: string | undefined;
  let accessToken: string;
  try {
    if (!(await hasActionOrigin())) return accessError;
    const session = await getPatientReportSession(expectedUserId);
    if (!session) return accessError;
    patientId = await readPatientProfileId(session.userId);
    accessToken = session.accessToken;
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

  const parsedId = reportIdSchema.safeParse(input);
  if (!parsedId.success)
    return { status: "error", message: "The report request is invalid." };

  const reportId = parsedId.data;
  const key = `${patientId}:${reportId}`;
  const pending = inFlight.get(key);
  if (pending) return pending;

  const request = sendReport(patientId, reportId, accessToken);
  inFlight.set(key, request);
  try {
    return await request;
  } finally {
    inFlight.delete(key);
  }
}
