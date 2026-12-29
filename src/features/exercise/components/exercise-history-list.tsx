"use client";

import { type RefObject, useRef, useState, useTransition } from "react";
import {
  BrowserTime,
  useBrowserTimeLabel,
} from "@/shared/components/browser-time";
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
import { Button } from "@/shared/components/ui/button";
import { exerciseIntensityLabels } from "../exercise-intensity-labels";
import { submitExerciseDeletion } from "../server/exercise-actions";
import { ExerciseForm } from "./exercise-form";

type ExerciseHistoryItem = {
  id: string;
  activityName: string;
  durationMinutes: number;
  intensity: keyof typeof exerciseIntensityLabels;
  performedAt: string;
  notes: string | null;
  caloriesBurned?: string | null;
};

function ExerciseHistoryEntry({
  entry,
  onDelete,
}: {
  entry: ExerciseHistoryItem;
  onDelete: (trigger: HTMLButtonElement) => void;
}) {
  const [view, setView] = useState<"history" | "edit" | "saved">("history");
  const {
    id,
    activityName,
    durationMinutes,
    intensity,
    performedAt,
    notes,
    caloriesBurned,
  } = entry;
  // numeric(8,2) arrives as "250.00"; show "250".
  const burned =
    caloriesBurned === null || caloriesBurned === undefined
      ? ""
      : String(Number(caloriesBurned));
  const performedLabel = useBrowserTimeLabel(performedAt);
  const performedTime = (
    <time dateTime={performedAt}>{performedLabel ?? "\u2026"}</time>
  );
  const actionLabel = `${activityName}${performedLabel ? `, ${performedLabel}` : ""}`;

  return (
    <li className="space-y-2 py-3">
      {view === "edit" ? (
        <ExerciseForm
          edit={{
            id,
            initialDraft: {
              activityName,
              durationMinutes: String(durationMinutes),
              intensity,
              caloriesBurned: burned,
              notes: notes ?? "",
            },
            performedTime,
            onCancel: () => setView("history"),
            onSaved: () => setView("saved"),
          }}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="wrap-anywhere font-medium">{activityName}</p>
              <p className="text-dms-secondary text-muted-foreground">
                {durationMinutes} min · {exerciseIntensityLabels[intensity]}{" "}
                intensity{burned && ` · ${burned} kcal burned`} ·{" "}
                {performedTime}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                aria-label={`Edit ${actionLabel}`}
                onClick={() => setView("edit")}
                type="button"
                variant="outline"
              >
                Edit
              </Button>
              <Button
                aria-haspopup="dialog"
                aria-label={`Delete ${actionLabel}`}
                onClick={(event) => onDelete(event.currentTarget)}
                type="button"
                variant="outline"
              >
                Delete
              </Button>
            </div>
          </div>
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

export function ExerciseDeletePrompt({
  entry,
  pending,
  error,
  cancelRef,
  onConfirm,
}: {
  entry: ExerciseHistoryItem;
  pending: boolean;
  error: string | null;
  cancelRef: RefObject<HTMLButtonElement | null>;
  onConfirm: () => void;
}) {
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>Delete this activity?</AlertDialogTitle>
        <AlertDialogDescription className="wrap-anywhere">
          {entry.activityName} · {entry.durationMinutes} min ·{" "}
          <BrowserTime instant={entry.performedAt} />. Deletion is permanent.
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
          {pending ? "Deleting…" : "Delete activity"}
        </AlertDialogAction>
      </AlertDialogFooter>
    </>
  );
}

export function ExerciseHistoryList({
  entries,
  isToday = false,
}: {
  entries: ExerciseHistoryItem[] | null;
  isToday?: boolean;
}) {
  const [selected, setSelected] = useState<ExerciseHistoryItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);
  const [pending, startTransition] = useTransition();
  const running = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);

  function openConfirmation(
    entry: ExerciseHistoryItem,
    trigger: HTMLButtonElement,
  ) {
    opener.current = trigger;
    setError(null);
    setDeleted(false);
    setSelected(entry);
  }

  function confirmDeletion() {
    if (!selected || pending || running.current) return;
    running.current = true;
    setError(null);

    startTransition(async () => {
      try {
        const result = await submitExerciseDeletion(selected.id);
        if (result.status === "error") {
          setError(result.message);
        } else {
          setSelected(null);
          setDeleted(true);
        }
      } catch {
        setError(
          "We couldn't confirm the deletion. Reload this page to check your recent activity.",
        );
      } finally {
        running.current = false;
      }
    });
  }

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 sm:p-6">
      <h2 className="text-dms-card-heading" ref={heading} tabIndex={-1}>
        {isToday ? "Today's activity" : "Recent activity"}
      </h2>
      <output className="text-dms-secondary">
        {deleted ? "Activity deleted." : null}
      </output>
      {entries === null ? (
        <p className="text-dms-secondary text-muted-foreground">
          Recent activity couldn't be loaded. Reload this page to try again.
        </p>
      ) : entries.length === 0 ? (
        <p className="text-dms-secondary text-muted-foreground">
          {isToday
            ? "No activity logged today."
            : "You have no activity logged yet."}
        </p>
      ) : (
        <ul className="divide-y">
          {entries.map((entry) => (
            <ExerciseHistoryEntry
              key={entry.id}
              entry={entry}
              onDelete={(trigger) => openConfirmation(entry, trigger)}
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
            <ExerciseDeletePrompt
              entry={selected}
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
