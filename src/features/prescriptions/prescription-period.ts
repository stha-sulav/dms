import { patientDateTimeFormat } from "@/shared/lib/patient-date-time";

export function localPrescriptionDate(timezone: string, now = new Date()) {
  const parts = patientDateTimeFormat(timezone, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((value) => value.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
