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
import { mealTypeLabels } from "../meal-fields";
import { submitMeal, submitMealCorrection } from "../server/meal-actions";

const INITIAL_DRAFT = {
  foodName: "",
  mealType: "",
  notes: "",
};
const mealTypeOptions = Object.entries(mealTypeLabels).map(
  ([value, label]) => ({
    value,
    label,
  }),
);

type MealEdit = {
  id: string;
  initialDraft: typeof INITIAL_DRAFT;
  consumptionTime: ReactNode;
  onCancel: () => void;
  onSaved: () => void;
};

export function MealForm({ edit }: { edit?: MealEdit }) {
  const [draft, setDraft] = useState(edit?.initialDraft ?? INITIAL_DRAFT);
  const [state, submit, pending] = useActionState(
    edit ? submitMealCorrection.bind(null, edit.id) : submitMeal,
    { status: "idle" },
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
        if (!pending) submit(draft);
      }}
      noValidate
    >
      <FormSection
        title={edit ? "Edit meal" : "Log a meal"}
        description={
          edit
            ? undefined
            : "Saving uses the current time as the consumption time."
        }
      >
        {edit && (
          <p className="text-dms-secondary text-muted-foreground">
            Consumed {edit.consumptionTime}
          </p>
        )}
        <FormField
          description="You can include several foods in one entry."
          error={errors?.foodName?.[0]}
          label="Food or meal description"
          required
        >
          {({ labelId: _labelId, ...field }) => (
            <Input
              {...field}
              className="h-11"
              name="foodName"
              onChange={(event) =>
                setDraft({ ...draft, foodName: event.currentTarget.value })
              }
              readOnly={pending}
              required
              value={draft.foodName}
            />
          )}
        </FormField>
        <FormField
          error={errors?.mealType?.[0]}
          label="Meal type"
          group
          required
        >
          {({ labelId, ...field }) => (
            <Select
              disabled={pending}
              items={mealTypeOptions}
              name="mealType"
              onValueChange={(value) =>
                setDraft({ ...draft, mealType: value ?? "" })
              }
              required
              value={draft.mealType || null}
            >
              <SelectTrigger
                {...field}
                aria-labelledby={labelId}
                className="w-full data-[size=default]:h-11"
              >
                <SelectValue placeholder="Select a meal type" />
              </SelectTrigger>
              <SelectContent>
                {mealTypeOptions.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </FormField>
        <FormField
          description="Add portion details or anything else you want to remember."
          error={errors?.notes?.[0]}
          label="Notes (optional)"
        >
          {({ labelId: _labelId, ...field }) => (
            <Textarea
              {...field}
              name="notes"
              onChange={(event) =>
                setDraft({ ...draft, notes: event.currentTarget.value })
              }
              readOnly={pending}
              value={draft.notes}
            />
          )}
        </FormField>
        <div className="flex flex-wrap gap-2">
          <Button disabled={pending} type="submit">
            {pending ? "Saving…" : edit ? "Save changes" : "Log now"}
          </Button>
          {edit && (
            <Button
              disabled={pending}
              onClick={edit.onCancel}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
          )}
        </div>
        {!pending && state.status === "error" && (
          <p className="text-dms-secondary text-destructive" role="alert">
            {state.message}
          </p>
        )}
        <output className="block text-dms-secondary">
          {!edit && !pending && state.status === "saved"
            ? "Meal logged."
            : null}
        </output>
      </FormSection>
    </form>
  );
}
