import "server-only";

import { z } from "zod";
import { callReportRead, checkedObjectUrl, Task2ApiError } from "./task2-api";

export const reportUuid = z
  .uuid()
  .refine((value) => value === value.toLowerCase());
const time = z.iso
  .datetime()
  .refine((value) => Number.isFinite(Date.parse(value)));
const report = z.object({
  id: reportUuid,
  status: z.enum(["Processing", "Ready", "Failed"]),
  rangeStart: time,
  rangeEnd: time,
  createdAt: time,
  generatedAt: time.optional(),
  rowCount: z.int().nonnegative().optional(),
  canDownload: z.boolean(),
});
const listing = z.object({
  reports: z.array(report).max(20),
  next: reportUuid.optional(),
});
const location = z.object({ url: z.url(), expiresAt: time });
export type PatientReport = z.infer<typeof report>;

export async function queryPatientReportRecords(
  patientId: string,
  accessToken: string,
  after?: string,
) {
  return listing.parse(
    await callReportRead("reportList", { patientId, after }, accessToken),
  );
}

export async function signPatientReportObject(
  patientId: string,
  reportId: string,
  accessToken: string,
) {
  try {
    const { url, expiresAt } = location.parse(
      await callReportRead(
        "reportDownload",
        { patientId, reportId },
        accessToken,
      ),
    );
    if (Date.parse(expiresAt) <= Date.now()) return null;
    return checkedObjectUrl(url, `task2/reports/${patientId}/${reportId}.csv`);
  } catch (error) {
    if (error instanceof Task2ApiError && error.status === 404) return null;
    throw error;
  }
}
