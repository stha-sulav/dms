import { readRecentGlucose } from "../server/glucose-repository";
import { GlucoseHistoryList } from "./glucose-history-list";

export async function GlucoseHistory({ userId }: { userId: string }) {
  const readings = await readRecentGlucose(userId).catch(() => {
    console.warn("Glucose reading storage unavailable", {
      operation: "read-history",
    });
    return null;
  });

  return (
    <GlucoseHistoryList
      readings={
        readings?.map(({ measuredAt, ...reading }) => ({
          ...reading,
          measuredAt: measuredAt.toISOString(),
        })) ?? null
      }
    />
  );
}
