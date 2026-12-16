import { patientDateTimeFormat } from "@/shared/lib/patient-date-time";
import { readRecentMeals } from "../server/meal-repository";
import { MealHistoryList } from "./meal-history-list";

export async function MealHistory({
  userId,
  timezone,
}: {
  userId: string;
  timezone: string;
}) {
  const meals = await readRecentMeals(userId).catch(() => {
    console.warn("Meal storage unavailable", { operation: "read-history" });
    return null;
  });
  const dateFormat = patientDateTimeFormat(timezone);

  return (
    <MealHistoryList
      meals={
        meals?.map((meal) => ({
          ...meal,
          consumedAt: meal.consumedAt.toISOString(),
          consumedLabel: dateFormat.format(meal.consumedAt),
        })) ?? null
      }
    />
  );
}
