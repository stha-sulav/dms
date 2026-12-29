"use client";

import {
  BrowserTime,
  useBrowserTimezone,
} from "@/shared/components/browser-time";
import { patientDateTimeFormat } from "@/shared/lib/patient-date-time";
import type {
  ExerciseEntry,
  MealEntry,
} from "../server/assigned-patient-health";

const RECENT_MEALS = 10;
const RECENT_EXERCISE = 5;

type DayTotals = {
  key: string;
  label: string;
  meals: number;
  calories: number | null;
  carbs: number | null;
  protein: number | null;
  fat: number | null;
  minutes: number;
};

// null stays null until a meal with a value arrives, so "not recorded" differs from 0.
const add = (total: number | null, value: number | null) =>
  value === null ? total : (total ?? 0) + value;

function Amount({ value, unit }: { value: number | null; unit: string }) {
  if (value === null)
    return (
      <span className="text-muted-foreground">
        <span aria-hidden="true">–</span>
        <span className="sr-only">Not recorded</span>
      </span>
    );
  return (
    <>
      {Math.round(value)} {unit}
    </>
  );
}

function mealNutrition({ calories, carbohydratesG }: MealEntry) {
  const parts = [
    calories !== null && `${Math.round(calories)} kcal`,
    carbohydratesG !== null && `${Math.round(carbohydratesG)} g carbs`,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Nutrition not recorded";
}

export function NutritionDailyTotals({
  meals,
  exercise,
}: {
  meals: MealEntry[];
  exercise: ExerciseEntry[];
}) {
  const zone = useBrowserTimezone();
  if (!zone) return null;
  const keyFormat = patientDateTimeFormat(zone, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const labelFormat = patientDateTimeFormat(zone, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const days = new Map<string, DayTotals>();
  const dayFor = (instant: string) => {
    const date = new Date(instant);
    const key = keyFormat.format(date);
    let day = days.get(key);
    if (!day) {
      day = {
        key,
        label: labelFormat.format(date),
        meals: 0,
        calories: null,
        carbs: null,
        protein: null,
        fat: null,
        minutes: 0,
      };
      days.set(key, day);
    }
    return day;
  };
  for (const meal of meals) {
    const day = dayFor(meal.consumedAt);
    day.meals++;
    day.calories = add(day.calories, meal.calories);
    day.carbs = add(day.carbs, meal.carbohydratesG);
    day.protein = add(day.protein, meal.proteinG);
    day.fat = add(day.fat, meal.fatG);
  }
  for (const session of exercise)
    dayFor(session.performedAt).minutes += session.durationMinutes;
  const rows = [...days.values()].sort((a, b) => b.key.localeCompare(a.key));

  if (rows.length === 0)
    return (
      <p className="rounded-2xl border bg-card p-5 text-dms-secondary text-muted-foreground shadow-card">
        This patient has not logged any meals or exercise in this period.
      </p>
    );

  return (
    <div className="grid items-start gap-6 xl:grid-cols-2">
      <div className="min-w-0 overflow-hidden rounded-2xl border bg-card shadow-card">
        <h3 className="border-b px-5 py-3 font-semibold text-sm">
          Daily totals
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/60 text-muted-foreground text-xs">
              <tr>
                {[
                  "Day",
                  "Meals",
                  "Calories",
                  "Carbs",
                  "Protein",
                  "Fat",
                  "Exercise",
                ].map((heading) => (
                  <th
                    className="whitespace-nowrap px-3 py-2.5 font-medium first:ps-5 last:pe-5"
                    key={heading}
                    scope="col"
                  >
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y tabular-nums">
              {rows.map((day) => (
                <tr key={day.key}>
                  <th
                    className="whitespace-nowrap px-3 py-2.5 ps-5 font-medium"
                    scope="row"
                  >
                    {day.label}
                  </th>
                  <td className="px-3 py-2.5">{day.meals}</td>
                  {[day.calories, day.carbs, day.protein, day.fat].every(
                    (value) => value === null,
                  ) ? (
                    <td
                      className="px-3 py-2.5 text-muted-foreground"
                      colSpan={4}
                    >
                      {day.meals ? "Nutrition not recorded" : "No meals logged"}
                    </td>
                  ) : (
                    <>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <Amount value={day.calories} unit="kcal" />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <Amount value={day.carbs} unit="g" />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <Amount value={day.protein} unit="g" />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <Amount value={day.fat} unit="g" />
                      </td>
                    </>
                  )}
                  <td className="whitespace-nowrap px-3 py-2.5 pe-5">
                    {day.minutes} min
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="min-w-0 overflow-hidden rounded-2xl border bg-card shadow-card">
        <h3 className="border-b px-5 py-3 font-semibold text-sm">
          Recent meals
        </h3>
        {meals.length === 0 ? (
          <p className="px-5 py-4 text-dms-secondary text-muted-foreground">
            No meals logged in this period.
          </p>
        ) : (
          <ul className="divide-y">
            {meals.slice(0, RECENT_MEALS).map((meal) => (
              <li
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3"
                key={meal.consumedAt + meal.foodName}
              >
                <div className="min-w-0">
                  <p className="font-medium wrap-anywhere">{meal.foodName}</p>
                  <p className="text-[13px] text-muted-foreground">
                    <BrowserTime instant={meal.consumedAt} />
                  </p>
                  {meal.notes && (
                    <p className="wrap-anywhere whitespace-pre-wrap text-[13px]">
                      Note: {meal.notes}
                    </p>
                  )}
                </div>
                <p className="whitespace-nowrap text-[13px] text-muted-foreground tabular-nums">
                  {mealNutrition(meal)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {exercise.length > 0 && (
        <div className="min-w-0 overflow-hidden rounded-2xl border bg-card shadow-card xl:col-span-2">
          <h3 className="border-b px-5 py-3 font-semibold text-sm">
            Recent exercise
          </h3>
          <ul className="divide-y">
            {exercise.slice(0, RECENT_EXERCISE).map((session) => (
              <li
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3"
                key={session.performedAt + session.activityName}
              >
                <div className="min-w-0">
                  <p className="wrap-anywhere font-medium">
                    {session.activityName}
                  </p>
                  <p className="text-[13px] text-muted-foreground">
                    <BrowserTime instant={session.performedAt} />
                  </p>
                  {session.notes && (
                    <p className="wrap-anywhere whitespace-pre-wrap text-[13px]">
                      Note: {session.notes}
                    </p>
                  )}
                </div>
                <p className="whitespace-nowrap text-[13px] text-muted-foreground tabular-nums">
                  {session.durationMinutes} min
                  {session.caloriesBurned !== null &&
                    ` · ${Math.round(session.caloriesBurned)} kcal burned`}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
