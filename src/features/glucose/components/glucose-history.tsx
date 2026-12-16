import { readRecentGlucose } from "../server/glucose-repository";
import { GlucoseHistoryList } from "./glucose-history-list";

function measurementDateFormat(timezone: string) {
  const options = { dateStyle: "medium", timeStyle: "long" } as const;
  try {
    return new Intl.DateTimeFormat("en", { ...options, timeZone: timezone });
  } catch {
    return new Intl.DateTimeFormat("en", { ...options, timeZone: "UTC" });
  }
}

export async function GlucoseHistory({
  userId,
  timezone,
}: {
  userId: string;
  timezone: string;
}) {
  const readings = await readRecentGlucose(userId).catch(() => {
    console.warn("Glucose reading storage unavailable", {
      operation: "read-history",
    });
    return null;
  });
  const dateFormat = measurementDateFormat(timezone);

  return (
    <GlucoseHistoryList
      readings={
        readings?.map(({ measuredAt, ...reading }) => ({
          ...reading,
          measuredAt: measuredAt.toISOString(),
          measuredLabel: dateFormat.format(measuredAt),
        })) ?? null
      }
    />
  );
}
