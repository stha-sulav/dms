"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { useBrowserTimeLabel } from "@/shared/components/browser-time";
import { Button } from "@/shared/components/ui/button";
import { mealTypeLabels, nutrients } from "../meal-fields";
import { MealForm } from "./meal-form";

export type MealHistoryItem = {
  id: string;
  foodName: string;
  mealType: keyof typeof mealTypeLabels;
  consumedAt: string;
  notes: string | null;
} & Record<(typeof nutrients)[number]["key"], string | null>;

// Postgres returns numeric(8,2) as "250.00"; show it as "250".
function displayNutrient(value: string | null) {
  return value === null ? "" : String(Number(value));
}

export function MealHistoryEntry({
  id,
  foodName,
  mealType,
  consumedAt,
  notes,
  onDelete,
  ...nutrition
}: MealHistoryItem & { onDelete: (trigger: HTMLButtonElement) => void }) {
  const [view, setView] = useState<"history" | "edit" | "saved">("history");
  const isEditing = view === "edit";
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const consumedLabel = useBrowserTimeLabel(consumedAt);
  const consumptionTime = (
    <time dateTime={consumedAt}>{consumedLabel ?? "\u2026"}</time>
  );
  const recordedNutrients = nutrients.filter(
    ({ key }) => nutrition[key] !== null,
  );

  useLayoutEffect(() => {
    if (wasEditing.current && !isEditing) editButton.current?.focus();
    wasEditing.current = isEditing;
  }, [isEditing]);

  return (
    <li className="space-y-2 py-3">
      {isEditing ? (
        <MealForm
          edit={{
            id,
            initialDraft: {
              foodName,
              mealType,
              notes: notes ?? "",
              calories: displayNutrient(nutrition.calories),
              carbohydratesG: displayNutrient(nutrition.carbohydratesG),
              proteinG: displayNutrient(nutrition.proteinG),
              fatG: displayNutrient(nutrition.fatG),
            },
            consumptionTime,
            onCancel: () => setView("history"),
            onSaved: () => setView("saved"),
          }}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="wrap-anywhere font-medium">{foodName}</p>
              <p className="text-dms-secondary text-muted-foreground">
                {mealTypeLabels[mealType]} · {consumptionTime}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                aria-label={`Edit ${foodName}, ${mealTypeLabels[mealType]}${consumedLabel ? `, ${consumedLabel}` : ""}`}
                onClick={() => setView("edit")}
                ref={editButton}
                type="button"
                variant="outline"
              >
                Edit
              </Button>
              <Button
                aria-haspopup="dialog"
                aria-label={`Delete ${foodName}, ${mealTypeLabels[mealType]}${consumedLabel ? `, ${consumedLabel}` : ""}`}
                onClick={(event) => onDelete(event.currentTarget)}
                type="button"
                variant="outline"
              >
                Delete
              </Button>
            </div>
          </div>
          {recordedNutrients.length > 0 && (
            <dl className="flex flex-wrap gap-x-4 gap-y-1 text-dms-secondary">
              {recordedNutrients.map(({ key, label, unit }) => (
                <div className="flex gap-1" key={key}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd>
                    {displayNutrient(nutrition[key])} {unit}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {notes && (
            <p className="wrap-anywhere whitespace-pre-wrap text-dms-secondary">
              {notes}
            </p>
          )}
          <output className="block text-dms-secondary">
            {view === "saved" ? "Changes saved." : null}
          </output>
        </>
      )}
    </li>
  );
}
