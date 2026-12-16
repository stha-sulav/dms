import { patientDateTimeFormat } from "@/shared/lib/patient-date-time";

const DAY_MS = 24 * 60 * 60 * 1000;

export function resolveMealTime(localDateTime: string, timezone: string) {
  const wallTime = Date.parse(`${localDateTime}:00Z`);
  const formatter = patientDateTimeFormat(timezone, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  function offsetAt(time: number) {
    const parts = Object.fromEntries(
      formatter.formatToParts(time).map(({ type, value }) => [type, value]),
    );
    const year = parts.year.padStart(4, "0");
    return (
      Date.parse(
        `${year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`,
      ) - time
    );
  }

  // Try the offsets on both sides of a nearby clock change and round-trip each candidate.
  const offsets = new Set(
    [-DAY_MS, 0, DAY_MS].map((delta) => offsetAt(wallTime + delta)),
  );
  const matches = [...offsets]
    .map((offset) => ({ time: wallTime - offset, offset }))
    .filter(
      ({ time, offset }) => Number.isFinite(time) && offsetAt(time) === offset,
    );

  if (matches.length > 1) return { status: "ambiguous" } as const;
  if (!matches[0]) return { status: "skipped" } as const;
  return { status: "valid", date: new Date(matches[0].time) } as const;
}
