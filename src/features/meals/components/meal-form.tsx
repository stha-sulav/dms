"use client";

import {
  type ReactNode,
  useActionState,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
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
import { mealTypeLabels, nutrients } from "../meal-fields";
import {
  type MealActionState,
  submitMeal,
  submitMealCorrection,
} from "../server/meal-actions";

const INITIAL_DRAFT = {
  foodName: "",
  mealType: "",
  notes: "",
  calories: "",
  carbohydratesG: "",
  proteinG: "",
  fatG: "",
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
  // Optional nutrition stays folded unless it already has values or an error.
  const [showNutrition, setShowNutrition] = useState(() =>
    nutrients.some(({ key }) => draft[key] !== ""),
  );
  const [state, submit, pending] = useActionState<
    MealActionState,
    typeof INITIAL_DRAFT
  >(
    async (previous, input) => {
      if (!edit) return submitMeal(previous, input);
      try {
        return await submitMealCorrection(edit.id, previous, input);
      } catch {
        return {
          status: "error",
          message: "We couldn't confirm the save. Try again.",
        };
      }
    },
    { status: "idle" },
  );
  const isEditing = Boolean(edit);
  const form = useRef<HTMLFormElement>(null);
  const firstField = useRef<HTMLInputElement>(null);
  const handledFocusState = useRef<MealActionState | null>(null);
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const onSaved = edit?.onSaved;
  const hasNutritionError = nutrients.some(({ key }) => errors?.[key]?.length);

  useEffect(() => {
    if (hasNutritionError) setShowNutrition(true);
  }, [hasNutritionError]);

  useLayoutEffect(() => {
    if (!isEditing || pending || handledFocusState.current === state) return;
    handledFocusState.current = state;
    const element = form.current;
    if (
      state.status === "idle" ||
      (state.status === "error" &&
        element &&
        !element.contains(element.ownerDocument.activeElement))
    ) {
      firstField.current?.focus();
    }
  }, [isEditing, pending, state]);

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
      ref={form}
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
              ref={firstField}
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
        <details
          className="rounded-lg border px-4 py-2"
          onToggle={(event) => setShowNutrition(event.currentTarget.open)}
          open={showNutrition}
        >
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-primary">
            Add nutrition details (optional)
          </summary>
          <fieldset className="space-y-2 pb-2">
            <legend className="sr-only">Nutrition (optional)</legend>
            <p className="text-dms-secondary text-muted-foreground">
              Add what you know from the food label or an estimate. Your
              nutritionist sees these totals.
            </p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {nutrients.map(({ key, label, unit }) => (
                <FormField
                  error={errors?.[key]?.[0]}
                  key={key}
                  label={`${label} (${unit})`}
                >
                  {({ labelId: _labelId, ...field }) => (
                    <Input
                      {...field}
                      className="h-11"
                      inputMode="decimal"
                      name={key}
                      onChange={(event) =>
                        setDraft({ ...draft, [key]: event.currentTarget.value })
                      }
                      readOnly={pending}
                      value={draft[key]}
                    />
                  )}
                </FormField>
              ))}
            </div>
          </fieldset>
        </details>
        <FormField error={errors?.notes?.[0]} label="Notes (optional)">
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
