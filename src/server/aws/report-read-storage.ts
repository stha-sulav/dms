import "server-only";

import { z } from "zod";
import { callTask2, checkedObjectUrl, Task2ApiError } from "./task2-api";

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
  after?: string,
) {
  return listing.parse(await callTask2("reportList", patientId, { after }));
}

export async function signPatientReportObject(
  patientId: string,
  reportId: string,
) {
  try {
    const { url } = location.parse(
      await callTask2("reportDownload", patientId, { reportId }),
    );
    return checkedObjectUrl(url, `task2/reports/${patientId}/${reportId}.csv`);
  } catch (error) {
    if (error instanceof Task2ApiError && error.status === 404) return null;
    throw error;
  }
}
