"use client";

import { useEffect, useRef, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { mealTypeLabels, nutrients } from "@/features/meals/meal-fields";
import { FormActions } from "@/shared/components/form-actions";
import { FormField, FormSection } from "@/shared/components/form-layout";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Textarea } from "@/shared/components/ui/textarea";
import type { DietPlanFormValues } from "../diet-plan-schema";
import { saveDietPlan } from "../server/diet-plan-actions";
import type { DietPlanDetails } from "../server/diet-plan-repository";

const blankItem = {
  dayNumber: "1",
  mealType: "BREAKFAST",
  foodName: "",
  portion: "",
  calories: "",
  carbohydratesG: "",
  proteinG: "",
  fatG: "",
  instructions: "",
} satisfies DietPlanFormValues["items"][number];

const selectClass =
  "h-11 w-full rounded-lg border border-input bg-card px-3 text-sm";
const amount = {
  type: "number",
  min: 0,
  max: 999999.99,
  step: "0.01",
} as const;

function formValues(plan?: DietPlanDetails): DietPlanFormValues {
  return {
    status: plan?.status === "ACTIVE" ? "ACTIVE" : "DRAFT",
    details: {
      title: plan?.title ?? "",
      description: plan?.description ?? "",
      dailyCalorieTarget: plan?.dailyCalorieTarget ?? "",
      dailyCarbTargetG: plan?.dailyCarbTargetG ?? "",
      startDate: plan?.startDate ?? "",
      endDate: plan?.endDate ?? "",
    },
    items:
      plan?.items.map((item) => ({
        itemId: item.id,
        dayNumber: String(item.dayNumber),
        mealType: item.mealType,
        foodName: item.foodName,
        portion: item.portion ?? "",
        calories: item.calories ?? "",
        carbohydratesG: item.carbohydratesG ?? "",
        proteinG: item.proteinG ?? "",
        fatG: item.fatG ?? "",
        instructions: item.instructions ?? "",
      })) ?? [],
  };
}

export function DietPlanForm({
  patientId,
  plan,
}: {
  patientId: string;
  plan?: DietPlanDetails;
}) {
  const values = formValues(plan);
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<DietPlanFormValues>({ defaultValues: values, values });
  const { fields, append, remove } = useFieldArray({ control, name: "items" });
  const [result, setResult] =
    useState<Awaited<ReturnType<typeof saveDietPlan>>>();
  const saving = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const fieldErrors =
    result?.status === "error" ? result.fieldErrors : undefined;

  useEffect(() => {
    if (!fieldErrors || isSubmitting) return;
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [fieldErrors, isSubmitting]);

  async function submit(input: DietPlanFormValues) {
    if (saving.current) return;
    saving.current = true;
    setResult(undefined);
    try {
      const outcome = await saveDietPlan(
        plan
          ? {
              ...input,
              operation: "edit",
              patientId,
              planId: plan.id,
              version: plan.version,
            }
          : { ...input, operation: "create", patientId },
      );
      setResult(outcome);
      if (outcome.status === "saved" && !plan) reset(formValues());
    } catch {
      setResult({
        status: "error",
        message: "We could not confirm the save. Reload and check the plan.",
      });
    } finally {
      saving.current = false;
    }
  }

  return (
    <form className="space-y-4" onSubmit={handleSubmit(submit)} ref={form}>
      <fieldset disabled={isSubmitting} className="min-w-0 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            error={fieldErrors?.["details.title"]}
            label="Plan title"
            required
          >
            {({ labelId: _, ...field }) => (
              <Input
                {...field}
                {...register("details.title")}
                defaultValue={values.details.title}
                maxLength={200}
                required
              />
            )}
          </FormField>
          <FormField
            error={fieldErrors?.status}
            label="Status"
            description={
              plan?.status === "ACTIVE"
                ? "Mark the plan completed when it ends, or cancelled if it stops early. Either one locks it in the patient's history."
                : "Patients can see active plans."
            }
          >
            {({ labelId: _, ...field }) => (
              <select
                {...field}
                {...register("status")}
                defaultValue={values.status}
                className={selectClass}
              >
                {plan?.status !== "ACTIVE" && (
                  <option value="DRAFT">Draft</option>
                )}
                <option value="ACTIVE">Active</option>
                {plan?.status === "ACTIVE" && (
                  <>
                    <option value="COMPLETED">Completed</option>
                    <option value="CANCELLED">Cancelled</option>
                  </>
                )}
              </select>
            )}
          </FormField>
          <FormField
            error={fieldErrors?.["details.startDate"]}
            label="Start date"
            required
          >
            {({ labelId: _, ...field }) => (
              <Input
                {...field}
                {...register("details.startDate")}
                type="date"
                defaultValue={values.details.startDate}
                required
              />
            )}
          </FormField>
          <FormField
            error={fieldErrors?.["details.endDate"]}
            label="End date (optional)"
          >
            {({ labelId: _, ...field }) => (
              <Input
                {...field}
                {...register("details.endDate")}
                type="date"
                defaultValue={values.details.endDate}
              />
            )}
          </FormField>
          <FormField
            error={fieldErrors?.["details.dailyCalorieTarget"]}
            label="Daily calorie target (kcal, optional)"
          >
            {({ labelId: _, ...field }) => (
              <Input
                {...field}
                {...amount}
                min={0.01}
                {...register("details.dailyCalorieTarget")}
                defaultValue={values.details.dailyCalorieTarget}
              />
            )}
          </FormField>
          <FormField
            error={fieldErrors?.["details.dailyCarbTargetG"]}
            label="Daily carbohydrate target (g, optional)"
          >
            {({ labelId: _, ...field }) => (
              <Input
                {...field}
                {...amount}
                {...register("details.dailyCarbTargetG")}
                defaultValue={values.details.dailyCarbTargetG}
              />
            )}
          </FormField>
        </div>
        <FormField
          error={fieldErrors?.["details.description"]}
          label="Plan guidance (optional)"
        >
          {({ labelId: _, ...field }) => (
            <Textarea
              {...field}
              {...register("details.description")}
              defaultValue={values.details.description}
            />
          )}
        </FormField>
        {fields.map((item, index) => (
          <FormSection key={item.id} title={`Meal item ${index + 1}`}>
            {item.itemId && (
              <input
                type="hidden"
                {...register(`items.${index}.itemId`)}
                defaultValue={item.itemId}
              />
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                error={fieldErrors?.[`items.${index}.dayNumber`]}
                label="Plan day"
                description="Day 1 is the plan's start date."
                required
              >
                {({ labelId: _, ...field }) => (
                  <Input
                    {...field}
                    {...register(`items.${index}.dayNumber`)}
                    type="number"
                    min={1}
                    max={2147483647}
                    defaultValue={item.dayNumber}
                    required
                  />
                )}
              </FormField>
              <FormField
                error={fieldErrors?.[`items.${index}.mealType`]}
                label="Meal type"
                required
              >
                {({ labelId: _, ...field }) => (
                  <select
                    {...field}
                    {...register(`items.${index}.mealType`)}
                    defaultValue={item.mealType}
                    className={selectClass}
                    required
                  >
                    {Object.entries(mealTypeLabels).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                )}
              </FormField>
              <FormField
                error={fieldErrors?.[`items.${index}.foodName`]}
                label="Food name"
                required
              >
                {({ labelId: _, ...field }) => (
                  <Input
                    {...field}
                    {...register(`items.${index}.foodName`)}
                    defaultValue={item.foodName}
                    maxLength={255}
                    required
                  />
                )}
              </FormField>
              <FormField
                error={fieldErrors?.[`items.${index}.portion`]}
                label="Portion (optional)"
                description="Include the quantity and unit when applicable."
              >
                {({ labelId: _, ...field }) => (
                  <Input
                    {...field}
                    {...register(`items.${index}.portion`)}
                    defaultValue={item.portion}
                    maxLength={100}
                  />
                )}
              </FormField>
              {nutrients.map(({ key, label, unit }) => (
                <FormField
                  error={fieldErrors?.[`items.${index}.${key}`]}
                  key={key}
                  label={`${label} (${unit}, optional)`}
                >
                  {({ labelId: _, ...field }) => (
                    <Input
                      {...field}
                      {...amount}
                      {...register(`items.${index}.${key}`)}
                      defaultValue={item[key]}
                    />
                  )}
                </FormField>
              ))}
            </div>
            <FormField
              error={fieldErrors?.[`items.${index}.instructions`]}
              label="Meal instructions (optional)"
            >
              {({ labelId: _, ...field }) => (
                <Textarea
                  {...field}
                  {...register(`items.${index}.instructions`)}
                  defaultValue={item.instructions}
                />
              )}
            </FormField>
            {!item.itemId && (
              <Button
                type="button"
                variant="outline"
                onClick={() => remove(index)}
              >
                Remove unsaved meal item
              </Button>
            )}
          </FormSection>
        ))}
        <Button
          type="button"
          variant="outline"
          onClick={() => append(blankItem)}
        >
          Add meal item
        </Button>
      </fieldset>
      <FormActions
        submitLabel={plan ? "Save changes" : "Save diet plan"}
        isPending={isSubmitting}
        pendingLabel="Saving diet plan…"
      />
      {result?.status === "error" && (
        <p role="alert" className="text-sm text-destructive">
          {result.message}
        </p>
      )}
      {result?.status === "saved" && (
        <output className="text-sm">Diet plan saved.</output>
      )}
    </form>
  );
}
