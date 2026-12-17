import { reportServerError } from "@/server/report-server-error";
import { TodayFilter } from "@/shared/components/today-filter";
import { todayInTimezone } from "@/shared/lib/patient-date-time";
import { readRecentExercise } from "../server/exercise-repository";
import { ExerciseHistoryList } from "./exercise-history-list";

export async function ExerciseHistory({
  userId,
  today,
}: {
  userId: string;
  today?: string | string[];
}) {
  const day = todayInTimezone(today);
  const entries = await readRecentExercise(userId, day?.range).catch(
    (error) => {
      reportServerError("Read exercise entry history failed", error);
      return null;
    },
  );

  return (
    <div className="space-y-4">
      <TodayFilter path="/patient/exercise" timezone={day?.timezone} />
      <ExerciseHistoryList
        isToday={Boolean(day)}
        entries={
          entries?.map(({ performedAt, ...entry }) => ({
            ...entry,
            performedAt: performedAt.toISOString(),
          })) ?? null
        }
      />
    </div>
  );
}
