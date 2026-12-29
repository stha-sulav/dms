"use client";

import {
  type ReactNode,
  useActionState,
  useEffect,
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
import { exerciseIntensityLabels } from "../exercise-intensity-labels";
import {
  submitExercise,
  submitExerciseCorrection,
} from "../server/exercise-actions";

const INITIAL_DRAFT = {
  activityName: "",
  durationMinutes: "",
  intensity: "",
  caloriesBurned: "",
  notes: "",
};

const intensityOptions = Object.entries(exerciseIntensityLabels).map(
  ([value, label]) => ({ value, label }),
);

type ExerciseEdit = {
  id: string;
  initialDraft: typeof INITIAL_DRAFT;
  performedTime: ReactNode;
  onCancel: () => void;
  onSaved: () => void;
};

export function ExerciseForm({ edit }: { edit?: ExerciseEdit }) {
  const [draft, setDraft] = useState(edit?.initialDraft ?? INITIAL_DRAFT);
  // Optional calories stay folded unless they already have a value or an error.
  const [showCalories, setShowCalories] = useState(
    () => draft.caloriesBurned !== "",
  );
  const [state, submit, pending] = useActionState(
    edit ? submitExerciseCorrection.bind(null, edit.id) : submitExercise,
    { status: "idle" },
  );
  const submitting = useRef(false);
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const onSaved = edit?.onSaved;
  const hasCaloriesError = Boolean(errors?.caloriesBurned?.length);

  useEffect(() => {
    if (hasCaloriesError) setShowCalories(true);
  }, [hasCaloriesError]);

  useEffect(() => {
    if (pending) return;
    submitting.current = false;
    if (state.status !== "saved") return;
    if (onSaved) onSaved();
    else setDraft(INITIAL_DRAFT);
  }, [onSaved, pending, state]);

  return (
    <form
      action={() => {
        if (pending || submitting.current) return;
        submitting.current = true;
        submit(draft);
      }}
      noValidate
    >
      <FormSection
        title={edit ? "Edit activity" : "Log an activity"}
        description={
          edit
            ? undefined
            : "Saving records the current time as the activity time."
        }
      >
        {edit && (
          <p className="text-dms-secondary text-muted-foreground">
            Performed {edit.performedTime}
          </p>
        )}
        <FormField
          error={errors?.activityName?.[0]}
          label="Activity name"
          required
        >
          {({ labelId: _labelId, ...field }) => (
            <Input
              {...field}
              className="h-11"
              name="activityName"
              onChange={(event) =>
                setDraft({ ...draft, activityName: event.currentTarget.value })
              }
              readOnly={pending}
              required
              value={draft.activityName}
            />
          )}
        </FormField>
        <FormField
          error={errors?.durationMinutes?.[0]}
          label="Duration (minutes)"
          required
        >
          {({ labelId: _labelId, ...field }) => (
            <Input
              {...field}
              className="h-11"
              inputMode="numeric"
              name="durationMinutes"
              onChange={(event) =>
                setDraft({
                  ...draft,
                  durationMinutes: event.currentTarget.value,
                })
              }
              readOnly={pending}
              required
              value={draft.durationMinutes}
            />
          )}
        </FormField>
        <FormField
          error={errors?.intensity?.[0]}
          label="Intensity"
          group
          required
        >
          {({ labelId, ...field }) => (
            <Select
              disabled={pending}
              items={intensityOptions}
              name="intensity"
              onValueChange={(value) =>
                setDraft({ ...draft, intensity: value ?? "" })
              }
              required
              value={draft.intensity || null}
            >
              <SelectTrigger
                {...field}
                aria-labelledby={labelId}
                className="w-full data-[size=default]:h-11"
              >
                <SelectValue placeholder="Select an intensity" />
              </SelectTrigger>
              <SelectContent>
                {intensityOptions.map(({ value, label }) => (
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
          onToggle={(event) => setShowCalories(event.currentTarget.open)}
          open={showCalories}
        >
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-primary">
            Add calories burned (optional)
          </summary>
          <div className="pb-2">
            <FormField
              error={errors?.caloriesBurned?.[0]}
              label="Calories burned (kcal, optional)"
              description="From your fitness tracker or an estimate. Your nutritionist sees this."
            >
              {({ labelId: _labelId, ...field }) => (
                <Input
                  {...field}
                  className="h-11"
                  inputMode="decimal"
                  name="caloriesBurned"
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      caloriesBurned: event.currentTarget.value,
                    })
                  }
                  readOnly={pending}
                  value={draft.caloriesBurned}
                />
              )}
            </FormField>
          </div>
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
        {!edit && (
          <output className="block text-dms-secondary">
            {!pending && state.status === "saved" ? "Activity logged." : null}
          </output>
        )}
      </FormSection>
    </form>
  );
}
