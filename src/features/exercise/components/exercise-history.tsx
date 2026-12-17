import { patientDateTimeFormat } from "@/shared/lib/patient-date-time";
import { readRecentExercise } from "../server/exercise-repository";
import { ExerciseHistoryList } from "./exercise-history-list";

export async function ExerciseHistory({
  userId,
  timezone,
}: {
  userId: string;
  timezone: string;
}) {
  const entries = await readRecentExercise(userId).catch(() => {
    console.warn("Exercise storage unavailable", { operation: "read-history" });
    return null;
  });
  const dateFormat = patientDateTimeFormat(timezone);

  return (
    <ExerciseHistoryList
      entries={
        entries?.map(({ performedAt, ...entry }) => ({
          ...entry,
          performedAt: performedAt.toISOString(),
          performedLabel: dateFormat.format(performedAt),
        })) ?? null
      }
    />
  );
}
