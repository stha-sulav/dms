"use client";

import { type RefObject, useRef, useState, useTransition } from "react";
import { BrowserTime } from "@/shared/components/browser-time";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/components/ui/alert-dialog";
import { mealTypeLabels } from "../meal-fields";
import { submitMealDeletion } from "../server/meal-actions";
import { MealHistoryEntry, type MealHistoryItem } from "./meal-history-entry";

export function MealDeletePrompt({
  meal,
  pending,
  error,
  cancelRef,
  onConfirm,
}: {
  meal: MealHistoryItem;
  pending: boolean;
  error: string | null;
  cancelRef: RefObject<HTMLButtonElement | null>;
  onConfirm: () => void;
}) {
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>Delete this meal?</AlertDialogTitle>
        <AlertDialogDescription className="wrap-anywhere">
          {meal.foodName} · {mealTypeLabels[meal.mealType]} ·{" "}
          <BrowserTime instant={meal.consumedAt} />. Deletion is permanent.
        </AlertDialogDescription>
      </AlertDialogHeader>
      {error && (
        <p className="text-dms-secondary text-destructive" role="alert">
          {error}
        </p>
      )}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={pending} ref={cancelRef} type="button">
          Cancel
        </AlertDialogCancel>
        <AlertDialogAction
          disabled={pending}
          onClick={onConfirm}
          type="button"
          variant="destructive"
        >
          {pending ? "Deleting…" : "Delete meal"}
        </AlertDialogAction>
      </AlertDialogFooter>
    </>
  );
}

export function MealHistoryList({
  meals,
  isToday = false,
}: {
  meals: MealHistoryItem[] | null;
  isToday?: boolean;
}) {
  const [selected, setSelected] = useState<MealHistoryItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);
  const [pending, startTransition] = useTransition();
  const running = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);

  function openConfirmation(meal: MealHistoryItem, trigger: HTMLButtonElement) {
    opener.current = trigger;
    setError(null);
    setDeleted(false);
    setSelected(meal);
  }

  function confirmDeletion() {
    if (!selected || pending || running.current) return;
    running.current = true;
    setError(null);

    startTransition(async () => {
      try {
        const result = await submitMealDeletion(selected.id);
        if (result.status === "error") {
          setError(result.message);
        } else {
          setSelected(null);
          setDeleted(true);
        }
      } catch {
        setError(
          "We couldn't confirm the deletion. Reload this page to check your recent meals.",
        );
      } finally {
        running.current = false;
      }
    });
  }

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 sm:p-6">
      <h2 className="text-dms-card-heading" ref={heading} tabIndex={-1}>
        {isToday ? "Today's meals" : "Recent meals"}
      </h2>
      <output className="text-dms-secondary">
        {deleted ? "Meal deleted." : null}
      </output>
      {meals === null ? (
        <p className="text-dms-secondary text-muted-foreground">
          Recent meals couldn't be loaded. Reload this page to try again.
        </p>
      ) : meals.length === 0 ? (
        <p className="text-dms-secondary text-muted-foreground">
          {isToday ? "No meals logged today." : "You have no meals logged yet."}
        </p>
      ) : (
        <ul className="divide-y">
          {meals.map((meal) => (
            <MealHistoryEntry
              key={meal.id}
              {...meal}
              onDelete={(trigger) => openConfirmation(meal, trigger)}
            />
          ))}
        </ul>
      )}
      <AlertDialog
        open={selected !== null}
        onOpenChange={(open, event) => {
          if (open) return;
          if (running.current) event.cancel();
          else setSelected(null);
        }}
      >
        <AlertDialogContent
          initialFocus={cancelButton}
          finalFocus={() =>
            opener.current?.isConnected ? opener.current : heading.current
          }
        >
          {selected && (
            <MealDeletePrompt
              meal={selected}
              pending={pending}
              error={error}
              cancelRef={cancelButton}
              onConfirm={confirmDeletion}
            />
          )}
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
