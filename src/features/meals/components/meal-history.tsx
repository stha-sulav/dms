import { readRecentMeals } from "../server/meal-repository";
import { MealHistoryList } from "./meal-history-list";

export async function MealHistory({ userId }: { userId: string }) {
  const meals = await readRecentMeals(userId).catch(() => {
    console.warn("Meal storage unavailable", { operation: "read-history" });
    return null;
  });

  return (
    <MealHistoryList
      meals={
        meals?.map((meal) => ({
          ...meal,
          consumedAt: meal.consumedAt.toISOString(),
        })) ?? null
      }
    />
  );
}
