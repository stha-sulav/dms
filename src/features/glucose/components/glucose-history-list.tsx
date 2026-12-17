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
import { glucoseContextLabels } from "../glucose-context-labels";
import { submitGlucoseDeletion } from "../server/glucose-actions";
import {
  GlucoseHistoryEntry,
  type GlucoseHistoryReading,
} from "./glucose-history-entry";

export function GlucoseDeletePrompt({
  reading,
  pending,
  error,
  cancelRef,
  onConfirm,
}: {
  reading: GlucoseHistoryReading;
  pending: boolean;
  error: string | null;
  cancelRef: RefObject<HTMLButtonElement | null>;
  onConfirm: () => void;
}) {
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>Delete this glucose reading?</AlertDialogTitle>
        <AlertDialogDescription>
          {reading.glucoseMgDl} mg/dL · {glucoseContextLabels[reading.context]}{" "}
          · <BrowserTime instant={reading.measuredAt} />. Deletion is permanent.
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
          {pending ? "Deleting…" : "Delete reading"}
        </AlertDialogAction>
      </AlertDialogFooter>
    </>
  );
}

export function GlucoseHistoryList({
  readings,
  isToday = false,
}: {
  readings: GlucoseHistoryReading[] | null;
  isToday?: boolean;
}) {
  const [selected, setSelected] = useState<GlucoseHistoryReading | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);
  const [pending, startTransition] = useTransition();
  const running = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);

  function openConfirmation(
    reading: GlucoseHistoryReading,
    trigger: HTMLElement,
  ) {
    opener.current = trigger;
    setError(null);
    setDeleted(false);
    setSelected(reading);
  }

  function confirmDeletion() {
    if (!selected || pending || running.current) return;
    running.current = true;
    setError(null);

    startTransition(async () => {
      try {
        const result = await submitGlucoseDeletion(selected.id);
        if (result.status === "error") {
          setError(result.message);
        } else {
          setSelected(null);
          setDeleted(true);
        }
      } catch {
        setError(
          "We couldn't confirm the deletion. Reload this page to check your recent readings.",
        );
      } finally {
        running.current = false;
      }
    });
  }

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 sm:p-6">
      <h2 className="text-dms-card-heading" ref={heading} tabIndex={-1}>
        {isToday ? "Today's readings" : "Recent readings"}
      </h2>
      <output className="text-dms-secondary">
        {deleted ? "Reading deleted." : null}
      </output>
      {readings === null ? (
        <p className="text-dms-secondary text-muted-foreground">
          Recent readings couldn't be loaded. Reload this page to try again.
        </p>
      ) : readings.length === 0 ? (
        <p className="text-dms-secondary text-muted-foreground">
          {isToday
            ? "No glucose readings today."
            : "You have no glucose readings yet."}
        </p>
      ) : (
        <ul className="divide-y">
          {readings.map((reading) => (
            <GlucoseHistoryEntry
              key={reading.id}
              {...reading}
              onDelete={(trigger) => openConfirmation(reading, trigger)}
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
            <GlucoseDeletePrompt
              reading={selected}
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
