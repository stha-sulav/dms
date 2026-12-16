import type { mealTypeEnum } from "@/db/schema/enums";

export const mealsPath = "/patient/meals";

export const mealTypeLabels = {
  BREAKFAST: "Breakfast",
  LUNCH: "Lunch",
  DINNER: "Dinner",
  SNACK: "Snack",
} satisfies Record<(typeof mealTypeEnum.enumValues)[number], string>;

export const nutrients = [
  { key: "calories", label: "Calories", unit: "kcal" },
  { key: "carbohydratesG", label: "Carbohydrates", unit: "g" },
  { key: "proteinG", label: "Protein", unit: "g" },
  { key: "fatG", label: "Fat", unit: "g" },
] as const;
