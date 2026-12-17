"use client";

import { format } from "date-fns";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { Textarea } from "@/shared/components/ui/textarea";
import {
  getBrowserTimezone,
  resolvePatientDateTime,
} from "@/shared/lib/patient-date-time";
import { ADHERENCE_NOTES_LIMIT, adherenceOutcomes } from "../adherence-schema";
import { saveAdherence } from "../server/adherence-actions";

type FormValues = {
  status: "" | keyof typeof adherenceOutcomes;
  scheduledAt: string;
  takenAt: string;
  notes: string;
};

export function AdherenceForm({
  prescriptionId,
  medicationName,
  historyHref,
}: {
  prescriptionId: string;
  medicationName: string;
  historyHref: string;
}) {
  const id = useId();
  const saving = useRef(false);
  const [latestDoseTime, setLatestDoseTime] = useState<string>();
  const [result, setResult] = useState<
    { status: "saved" } | { status: "error"; message: string }
  >();
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<FormValues>({
    defaultValues: { status: "", scheduledAt: "", takenAt: "", notes: "" },
  });
  const status = useWatch({ control, name: "status" });

  function refreshLatestDoseTime() {
    setLatestDoseTime(format(new Date(), "yyyy-MM-dd'T'HH:mm"));
  }

  async function submit({ takenAt, ...dose }: FormValues) {
    if (saving.current) return;
    const timezone = getBrowserTimezone();
    const scheduled = resolvePatientDateTime(dose.scheduledAt, timezone);
    const taken =
      dose.status === "TAKEN"
        ? resolvePatientDateTime(takenAt, timezone)
        : null;
    if (scheduled.status !== "valid" || (taken && taken.status !== "valid")) {
      const time = scheduled.status !== "valid" ? scheduled : taken;
      setResult({
        status: "error",
        message:
          time?.status === "ambiguous"
            ? "That time occurs twice when the clocks change. Choose an unambiguous time."
            : time?.status === "skipped"
              ? "That time does not exist when the clocks change. Check the date and time."
              : "Enter a valid date and time.",
      });
      return;
    }
    saving.current = true;
    setResult(undefined);
    try {
      const outcome = await saveAdherence({
        prescriptionId,
        ...dose,
        scheduledAt: scheduled.date.toISOString(),
        ...(taken ? { takenAt: taken.date.toISOString() } : {}),
      });
      setResult(outcome);
      if (outcome.status === "saved") reset();
    } catch {
      setResult({
        status: "error",
        message:
          "We couldn't confirm the save. Check your adherence history before trying again.",
      });
    } finally {
      saving.current = false;
    }
  }

  return (
    <details
      className="space-y-3 border-t pt-3"
      onToggle={refreshLatestDoseTime}
    >
      <summary className="min-h-11 cursor-pointer text-sm font-medium">
        Log a dose<span className="sr-only"> for {medicationName}</span>
      </summary>
      <form
        onSubmit={handleSubmit(submit)}
        onFocus={refreshLatestDoseTime}
        onInput={refreshLatestDoseTime}
        className="space-y-3"
      >
        <fieldset
          disabled={isSubmitting}
          className="grid min-w-0 gap-4 sm:grid-cols-2"
          aria-describedby={`${id}-timezone`}
        >
          <legend className="sr-only">Dose details for {medicationName}</legend>
          <p
            id={`${id}-timezone`}
            className="text-sm text-muted-foreground sm:col-span-2"
          >
            Enter times in your device’s time zone, up to the current time.
          </p>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor={`${id}-status`}>Outcome</Label>
            <select
              id={`${id}-status`}
              required
              className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm sm:max-w-xs"
              {...register("status")}
            >
              <option value="">Select an outcome</option>
              {Object.entries(adherenceOutcomes).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${id}-scheduled`}>Scheduled dose time</Label>
            <Input
              id={`${id}-scheduled`}
              type="datetime-local"
              max={latestDoseTime}
              required
              {...register("scheduledAt")}
            />
          </div>
          {status === "TAKEN" && (
            <div className="space-y-2">
              <Label htmlFor={`${id}-taken`}>Time taken</Label>
              <Input
                id={`${id}-taken`}
                type="datetime-local"
                max={latestDoseTime}
                required
                {...register("takenAt")}
              />
            </div>
          )}
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor={`${id}-notes`}>Notes (optional)</Label>
            <Textarea
              id={`${id}-notes`}
              maxLength={ADHERENCE_NOTES_LIMIT}
              {...register("notes")}
            />
          </div>
        </fieldset>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? "Saving…" : "Save dose"}
        </Button>
        {result?.status === "saved" && (
          <output className="block text-sm">
            Dose saved.{" "}
            <Link href={historyHref} className="underline">
              View latest adherence history
            </Link>
          </output>
        )}
        {result?.status === "error" && (
          <p role="alert" className="text-sm text-destructive">
            {result.message}
          </p>
        )}
      </form>
    </details>
  );
}
