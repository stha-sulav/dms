"use client";

import { useActionState, useState } from "react";
import { FormField } from "@/shared/components/form-layout";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import {
  saveTargetRange,
  type TargetRangeState,
} from "../server/target-range-actions";

const fields = [
  { name: "targetGlucoseMin", label: "Lowest target (mg/dL)" },
  { name: "targetGlucoseMax", label: "Highest target (mg/dL)" },
] as const;

const asText = (value: number | null) => (value === null ? "" : String(value));

/** Doctor-only. The patient sees the saved range read-only in their health profile. */
export function TargetRangeForm({
  patientId,
  min,
  max,
}: {
  patientId: string;
  min: number | null;
  max: number | null;
}) {
  const [draft, setDraft] = useState({
    targetGlucoseMin: asText(min),
    targetGlucoseMax: asText(max),
  });
  const [state, submit, pending] = useActionState<
    TargetRangeState,
    typeof draft & { patientId: string }
  >(saveTargetRange, { status: "idle" });
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const current =
    min !== null && max !== null ? `${min}–${max} mg/dL` : "Not set";

  return (
    <details className="group rounded-2xl border bg-card shadow-card">
      <summary className="flex min-h-14 cursor-pointer flex-wrap items-center justify-between gap-2 px-5 py-3 sm:px-6">
        <span className="font-heading font-semibold">
          Glucose target range{" "}
          <span className="font-normal text-muted-foreground">· {current}</span>
        </span>
        <span className="font-medium text-primary text-sm group-open:hidden">
          Edit target range
        </span>
      </summary>
      <form
        action={() => {
          if (!pending) submit({ patientId, ...draft });
        }}
        className="space-y-3 border-t px-5 py-4 sm:px-6"
        noValidate
      >
        <p className="text-dms-secondary text-muted-foreground">
          Readings outside this range are marked low or high here, and the
          patient sees it in their health profile. Leave both blank to clear it.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map(({ name, label }) => (
            <FormField error={errors?.[name]?.[0]} key={name} label={label}>
              {({ labelId: _labelId, ...field }) => (
                <Input
                  {...field}
                  className="h-11"
                  inputMode="decimal"
                  name={name}
                  onChange={(event) =>
                    setDraft({ ...draft, [name]: event.currentTarget.value })
                  }
                  readOnly={pending}
                  value={draft[name]}
                />
              )}
            </FormField>
          ))}
        </div>
        <Button disabled={pending} size="action" type="submit">
          {pending ? "Saving…" : "Save target range"}
        </Button>
        {!pending && state.status === "error" && (
          <p className="text-dms-secondary text-destructive" role="alert">
            {state.message}
          </p>
        )}
        <output className="block text-dms-secondary">
          {!pending && state.status === "saved" ? "Target range saved." : null}
        </output>
      </form>
    </details>
  );
}
