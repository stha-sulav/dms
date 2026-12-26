import "server-only";

import { getPatientReportAccess } from "@/features/auth/server/session";
import { readPatientProfileId } from "@/features/patients/server/patient-profile-repository";
import {
  type PatientReport,
  queryPatientReportRecords,
  reportUuid,
  signPatientReportObject,
} from "@/server/aws/report-read-storage";
import { reportReadsEnabled } from "@/server/aws/task2-api";
import { reportServerError } from "@/server/report-server-error";

async function getReportAccess() {
  const access = await getPatientReportAccess();
  if (access.status !== "allowed") return access;
  const patient = reportUuid.safeParse(
    await readPatientProfileId(access.userId),
  );
  return patient.success
    ? ({ ...access, patientId: patient.data } as const)
    : ({ status: "missing-profile" } as const);
}

export async function listMyReports(input?: unknown) {
  try {
    const access = await getReportAccess();
    if (access.status === "missing-profile")
      return {
        status: "listed",
        reports: [] as PatientReport[],
        next: undefined,
      } as const;
    if (access.status !== "allowed") return access;
    if (!reportReadsEnabled()) return { status: "unavailable" } as const;
    const page = await queryPatientReportRecords(
      access.patientId,
      access.accessToken,
      reportUuid.safeParse(input).data,
    );
    return { status: "listed", ...page } as const;
  } catch (error) {
    reportServerError("List patient reports failed", error);
    return { status: "unavailable" } as const;
  }
}

export async function getMyReportDownload(input: unknown) {
  try {
    const access = await getReportAccess();
    if (access.status === "missing-profile")
      return { status: "not-found" } as const;
    if (access.status !== "allowed") return access;
    const reportId = reportUuid.safeParse(input);
    if (!reportId.success) return { status: "not-found" } as const;
    if (!reportReadsEnabled()) return { status: "unavailable" } as const;
    const url = await signPatientReportObject(
      access.patientId,
      reportId.data,
      access.accessToken,
    );
    return url
      ? ({ status: "ready", url } as const)
      : ({ status: "not-found" } as const);
  } catch (error) {
    reportServerError("Download patient report failed", error);
    return { status: "unavailable" } as const;
  }
}
