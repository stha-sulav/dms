"use client";

import { useState } from "react";
import { useBrowserTimeLabel } from "@/shared/components/browser-time";
import { Button } from "@/shared/components/ui/button";
import { glucoseContextLabels } from "../glucose-context-labels";
import { GlucoseForm } from "./glucose-form";

export type GlucoseHistoryReading = {
  id: string;
  glucoseMgDl: string;
  context: keyof typeof glucoseContextLabels;
  notes: string | null;
  measuredAt: string;
};

export function GlucoseHistoryEntry({
  id,
  glucoseMgDl,
  context,
  notes,
  measuredAt,
  onDelete,
}: GlucoseHistoryReading & {
  onDelete: (trigger: HTMLElement) => void;
}) {
  const [view, setView] = useState<"history" | "edit" | "saved">("history");
  const measuredLabel = useBrowserTimeLabel(measuredAt);
  const measurementTime = (
    <time dateTime={measuredAt}>{measuredLabel ?? "\u2026"}</time>
  );

  return (
    <li className="space-y-2 py-3">
      {view === "edit" ? (
        <GlucoseForm
          edit={{
            id,
            initialDraft: { glucoseMgDl, context, notes: notes ?? "" },
            measurementTime,
            onCancel: () => setView("history"),
            onSaved: () => setView("saved"),
          }}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-medium">{glucoseMgDl} mg/dL</p>
              <p className="text-dms-secondary text-muted-foreground">
                {glucoseContextLabels[context]} · {measurementTime}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                aria-label={`Edit reading measured ${measuredLabel ?? "at the listed time"}`}
                onClick={() => setView("edit")}
                type="button"
                variant="outline"
              >
                Edit
              </Button>
              <Button
                aria-haspopup="dialog"
                aria-label={`Delete reading measured ${measuredLabel ?? "at the listed time"}`}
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
