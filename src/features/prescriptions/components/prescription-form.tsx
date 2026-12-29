"use client";

import { useId, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import type { Prescription } from "@/db/schema/prescriptions";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { Textarea } from "@/shared/components/ui/textarea";
import { MAX_REMINDER_TIMES } from "../prescription-schema";
import { savePrescription } from "../server/prescription-actions";
import type { PrescriptionDetails } from "../server/prescription-repository";
import {
  prescriptionStatusLabels,
  reminderLabel,
} from "./prescription-details";

type FormValues = Pick<
  Prescription,
  "medicationName" | "dosage" | "frequency" | "status"
> & {
  startDate: string;
  endDate: string;
  instructions: string;
  reminderTimes: string[];
};

const reminderSlots = (saved: string[] | undefined) =>
  Array.from(
    { length: MAX_REMINDER_TIMES },
    (_, index) => (saved?.[index] && reminderLabel(saved[index])) || "",
  );

const textFields = [
  { name: "medicationName", label: "Medication name", maxLength: 255 },
  { name: "dosage", label: "Dose", maxLength: 100 },
  { name: "frequency", label: "Frequency", maxLength: 150 },
] as const;

export function PrescriptionForm({
  patientId,
  prescription,
}: {
  patientId: string;
  prescription?: PrescriptionDetails;
}) {
  const id = useId();
  const [result, setResult] =
    useState<Awaited<ReturnType<typeof savePrescription>>>();
  const saving = useRef(false);
  // Show only the saved times plus one empty box; more appear on request.
  const [visibleSlots, setVisibleSlots] = useState(() =>
    Math.max(1, prescription?.reminderTimes?.length ?? 0),
  );
  const values = {
    medicationName: prescription?.medicationName ?? "",
    dosage: prescription?.dosage ?? "",
    frequency: prescription?.frequency ?? "",
    startDate: prescription?.startDate ?? "",
    endDate: prescription?.endDate ?? "",
    instructions: prescription?.instructions ?? "",
    reminderTimes: reminderSlots(prescription?.reminderTimes),
    status: prescription?.status ?? "ACTIVE",
  } satisfies FormValues;
  const {
    register,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<FormValues>({
    defaultValues: values,
    values,
  });

  async function submit({ status, ...details }: FormValues) {
    if (saving.current) return;
    saving.current = true;
    setResult(undefined);
    try {
      const outcome = await savePrescription(
        prescription
          ? {
              operation: "edit",
              patientId,
              prescriptionId: prescription.id,
              version: prescription.version,
              status,
              details,
            }
          : { operation: "create", patientId, details },
      );
      setResult(outcome);
      if (outcome.status === "saved" && !prescription) {
        reset();
        setVisibleSlots(1);
      }
    } catch {
      setResult({
        status: "error",
        message:
          "We could not confirm the save. Reload and check the prescription list.",
      });
    } finally {
      saving.current = false;
    }
  }

  return (
    <form onSubmit={handleSubmit(submit)} className="space-y-3">
      <fieldset
        disabled={isSubmitting}
        className="grid min-w-0 gap-4 sm:grid-cols-2"
      >
        {textFields.map(({ name, label, maxLength }) => (
          <div key={name} className="space-y-2">
            <Label htmlFor={`${id}-${name}`}>{label}</Label>
            <Input
              id={`${id}-${name}`}
              maxLength={maxLength}
              defaultValue={values[name]}
              required
              {...register(name)}
            />
          </div>
        ))}
        {prescription && (
          <div className="space-y-2">
            <Label htmlFor={`${id}-status`}>Status</Label>
            <select
              id={`${id}-status`}
              defaultValue={values.status}
              className="h-11 w-full rounded-lg border border-input bg-card px-3 text-sm"
              {...register("status")}
            >
              {Object.entries(prescriptionStatusLabels).map(
                ([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ),
              )}
            </select>
            <p className="text-sm text-muted-foreground">
              Completing or cancelling locks this prescription in history.
            </p>
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor={`${id}-start`}>Start date</Label>
          <Input
            id={`${id}-start`}
            defaultValue={values.startDate}
            type="date"
            required
            {...register("startDate")}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-end`}>End date (optional)</Label>
          <Input
            id={`${id}-end`}
            type="date"
            defaultValue={values.endDate}
            {...register("endDate")}
          />
        </div>
        <fieldset className="space-y-2 sm:col-span-2">
          <legend className="font-medium text-sm">
            Daily reminder times (optional)
          </legend>
          <p
            className="text-sm text-muted-foreground"
            id={`${id}-reminder-help`}
          >
            The patient sees these times on their prescription. Automatic
            reminder messages are not sent yet.
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {values.reminderTimes.slice(0, visibleSlots).map((time, index) => (
              <div className="space-y-1" key={`slot-${index + 1}`}>
                <Label className="sr-only" htmlFor={`${id}-reminder-${index}`}>
                  Reminder time {index + 1}
                </Label>
                <Input
                  aria-describedby={`${id}-reminder-help`}
                  defaultValue={time}
                  id={`${id}-reminder-${index}`}
                  type="time"
                  {...register(`reminderTimes.${index}`)}
                />
              </div>
            ))}
          </div>
          {visibleSlots < MAX_REMINDER_TIMES && (
            <Button
              onClick={() => setVisibleSlots(visibleSlots + 1)}
              type="button"
              variant="outline"
            >
              Add another time
            </Button>
          )}
        </fieldset>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor={`${id}-instructions`}>Instructions (optional)</Label>
          <Textarea
            id={`${id}-instructions`}
            defaultValue={values.instructions}
            rows={3}
            {...register("instructions")}
          />
        </div>
      </fieldset>
      <Button type="submit" size="action" disabled={isSubmitting}>
        {isSubmitting
          ? "Saving…"
          : prescription
            ? "Save changes"
            : "Save prescription"}
      </Button>
      {result?.status === "error" && (
        <p role="alert" className="text-sm text-destructive">
          {result.message}
        </p>
      )}
      {result?.status === "saved" && (
        <output className="block text-sm">Prescription saved.</output>
      )}
    </form>
  );
}
