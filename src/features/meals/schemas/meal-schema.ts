import { z } from "zod";
import { mealTypeEnum } from "@/db/schema/enums";

const optionalNutrient = z
  .string()
  .trim()
  .refine(
    (value) =>
      value === "" ||
      /^(?:0*[0-9]{1,6}(?:\.[0-9]{1,2})?|\.[0-9]{1,2})$/.test(value),
    "Enter a value from 0 to 999999.99 with up to two decimal places.",
  )
  .optional()
  .transform((value) => value || null);

export const mealSchema = z.strictObject({
  mealType: z.enum(mealTypeEnum.enumValues, { error: "Select a meal type." }),
  foodName: z
    .string({ error: "Enter a food name." })
    .trim()
    .min(1, "Enter a food name.")
    .refine((value) => [...value].length <= 255, "Use 255 characters or fewer.")
    .refine((value) => !value.includes("\0"), "Enter a plain text food name."),
  consumedAt: z
    .string({ error: "Enter the date and time eaten." })
    .regex(
      /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/,
      "Enter the date and time eaten.",
    )
    .pipe(
      z.iso.datetime({
        local: true,
        precision: -1,
        error: "Enter a valid date and time.",
      }),
    ),
  calories: optionalNutrient,
  carbohydratesG: optionalNutrient,
  proteinG: optionalNutrient,
  fatG: optionalNutrient,
  notes: z
    .string()
    .refine((value) => !value.includes("\0"), "Enter notes as plain text.")
    .optional()
    .transform((value) => value?.trim() || null),
});

export type MealInput = z.output<typeof mealSchema>;

export const logMealNowSchema = mealSchema.pick({
  foodName: true,
  mealType: true,
  notes: true,
});

export type LogMealNowInput = z.output<typeof logMealNowSchema>;
