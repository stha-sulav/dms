import { reportServerError } from "@/server/report-server-error";
import { TodayFilter } from "@/shared/components/today-filter";
import { todayInTimezone } from "@/shared/lib/patient-date-time";
import { readRecentMeals } from "../server/meal-repository";
import { MealHistoryList } from "./meal-history-list";

export async function MealHistory({
  userId,
  today,
}: {
  userId: string;
  today?: string | string[];
}) {
  const day = todayInTimezone(today);
  const meals = await readRecentMeals(userId, day?.range).catch((error) => {
    reportServerError("Read meal history failed", error);
    return null;
  });

  return (
    <div className="space-y-4">
      <TodayFilter path="/patient/meals" timezone={day?.timezone} />
      <MealHistoryList
        isToday={Boolean(day)}
        meals={
          meals?.map((meal) => ({
            ...meal,
            consumedAt: meal.consumedAt.toISOString(),
          })) ?? null
        }
      />
    </div>
  );
}
