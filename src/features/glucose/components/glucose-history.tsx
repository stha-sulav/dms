import { patientDateTimeFormat } from "@/shared/lib/patient-date-time";
import { readRecentGlucose } from "../server/glucose-repository";
import { GlucoseHistoryList } from "./glucose-history-list";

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
  const dateFormat = patientDateTimeFormat(timezone);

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
