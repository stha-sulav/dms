import { readRecentExercise } from "../server/exercise-repository";
import { ExerciseHistoryList } from "./exercise-history-list";

export async function ExerciseHistory({ userId }: { userId: string }) {
  const entries = await readRecentExercise(userId).catch(() => {
    console.warn("Exercise storage unavailable", { operation: "read-history" });
    return null;
  });

  return (
    <ExerciseHistoryList
      entries={
        entries?.map(({ performedAt, ...entry }) => ({
          ...entry,
          performedAt: performedAt.toISOString(),
        })) ?? null
      }
    />
  );
}
