export function patientDateTimeFormat(
  timezone: string,
  options: Intl.DateTimeFormatOptions = {
    dateStyle: "medium",
    timeStyle: "long",
  },
) {
  try {
    return new Intl.DateTimeFormat("en", { ...options, timeZone: timezone });
  } catch {
    return new Intl.DateTimeFormat("en", { ...options, timeZone: "UTC" });
  }
}
