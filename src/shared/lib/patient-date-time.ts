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

export function getBrowserTimezone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function validNamedTimezone(value: unknown): string | undefined {
  if (
    typeof value !== "string" ||
    value.length > 100 ||
    !/^[a-z][a-z0-9_+/-]*$/i.test(value)
  )
    return undefined;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return value;
  } catch {
    return undefined;
  }
}

export function calendarDateInZone(timezone: string, now = new Date()) {
  const parts = patientDateTimeFormat(timezone, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: "year" | "month" | "day") =>
    parts.find((value) => value.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function resolvePatientDateTime(
  localDateTime: string,
  timezone: string,
) {
  const wallTime = Date.parse(`${localDateTime}:00Z`);
  if (
    !/^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(localDateTime) ||
    !Number.isFinite(wallTime) ||
    new Date(wallTime).toISOString().slice(0, 16) !== localDateTime
  )
    return { status: "invalid" } as const;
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

  // Round-trip candidate offsets on either side of a possible clock change.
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
