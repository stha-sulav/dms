"use client";

import { type ReactNode, useActionState, useEffect, useState } from "react";
import { FormField, FormSection } from "@/shared/components/form-layout";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";
import { Textarea } from "@/shared/components/ui/textarea";
import { glucoseContextLabels } from "../glucose-context-labels";
import {
  submitGlucoseCorrection,
  submitGlucoseReading,
} from "../server/glucose-actions";

const INITIAL_DRAFT = { glucoseMgDl: "", context: "", notes: "" };
const contextOptions = Object.entries(glucoseContextLabels).map(
  ([value, label]) => ({ value, label }),
);

type GlucoseEdit = {
  id: string;
  initialDraft: typeof INITIAL_DRAFT;
  measurementTime: ReactNode;
  onCancel: () => void;
  onSaved: () => void;
};

export function GlucoseForm({ edit }: { edit?: GlucoseEdit }) {
  const [draft, setDraft] = useState(edit?.initialDraft ?? INITIAL_DRAFT);
  const [state, submit, isPending] = useActionState(
    edit ? submitGlucoseCorrection.bind(null, edit.id) : submitGlucoseReading,
    {
      status: "idle",
    },
  );
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const onSaved = edit?.onSaved;

  useEffect(() => {
    if (state.status !== "saved") return;
    if (onSaved) onSaved();
    else setDraft(INITIAL_DRAFT);
  }, [onSaved, state]);

  return (
    <form
      action={() => {
        if (isPending) return;
        submit(draft);
      }}
      className="space-y-4"
      noValidate
    >
      <FormSection
        title={edit ? "Edit reading" : "Record a reading"}
        description={edit ? undefined : "Saving records the current time."}
      >
        {edit && (
          <p className="text-dms-secondary text-muted-foreground">
            Measured {edit.measurementTime}
          </p>
        )}
        <FormField
          error={errors?.glucoseMgDl?.[0]}
          label="Glucose (mg/dL)"
          required
        >
          {({ labelId: _labelId, ...field }) => (
            <Input
              {...field}
              className="h-11"
              inputMode="decimal"
              name="glucoseMgDl"
              onChange={(event) =>
                setDraft({ ...draft, glucoseMgDl: event.currentTarget.value })
              }
              readOnly={isPending}
              required
              value={draft.glucoseMgDl}
            />
          )}
        </FormField>
        <FormField
          error={errors?.context?.[0]}
          label="Measurement context"
          group
          required
        >
          {({ labelId, ...field }) => (
            <Select
              disabled={isPending}
              items={contextOptions}
              name="context"
              onValueChange={(value) =>
                setDraft({ ...draft, context: value ?? "" })
              }
              required
              value={draft.context || null}
            >
              <SelectTrigger
                {...field}
                aria-labelledby={labelId}
                className="w-full data-[size=default]:h-11"
              >
                <SelectValue placeholder="Select a context" />
              </SelectTrigger>
              <SelectContent>
                {contextOptions.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </FormField>
        <FormField error={errors?.notes?.[0]} label="Notes (optional)">
          {({ labelId: _labelId, ...field }) => (
            <Textarea
              {...field}
              name="notes"
              onChange={(event) =>
                setDraft({ ...draft, notes: event.currentTarget.value })
              }
              readOnly={isPending}
              value={draft.notes}
            />
          )}
        </FormField>
        <div className="flex flex-wrap gap-2">
          <Button disabled={isPending} type="submit">
            {isPending ? "Saving…" : edit ? "Save changes" : "Record now"}
          </Button>
          {edit && (
            <Button
              disabled={isPending}
              onClick={edit.onCancel}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
          )}
        </div>
        {isPending ? null : state.status === "error" ? (
          <p className="text-dms-secondary text-destructive" role="alert">
            {state.message}
          </p>
        ) : (
          <output className="block text-dms-secondary">
            {state.status === "saved" && !edit ? "Reading recorded." : null}
          </output>
        )}
      </FormSection>
    </form>
  );
}
