import { z } from "zod";
import { exerciseIntensityEnum } from "@/db/schema/enums";

const durationError = "Enter a positive whole number of minutes.";

// Left out = keep the saved value (older clients), blank = clear it.
const caloriesBurned = z
  .string()
  .trim()
  .refine(
    (value) =>
      value === "" ||
      /^(?:0*[0-9]{1,6}(?:\.[0-9]{1,2})?|\.[0-9]{1,2})$/.test(value),
    "Enter a value from 0 to 999999.99 with up to two decimal places.",
  )
  .optional()
  .transform((value) => (value === undefined ? undefined : value || null));

export const logExerciseSchema = z.strictObject({
  activityName: z
    .string({ error: "Enter an activity name." })
    .trim()
    .min(1, "Enter an activity name.")
    .refine((value) => [...value].length <= 150, "Use 150 characters or fewer.")
    .refine(
      (value) => !value.includes("\0"),
      "Enter a plain text activity name.",
    ),
  durationMinutes: z
    .string({ error: durationError })
    .trim()
    .regex(/^\d+$/, durationError)
    .transform(Number)
    .pipe(
      z
        .int32({ error: "Enter no more than 2,147,483,647 minutes." })
        .positive(durationError),
    ),
  intensity: z.enum(exerciseIntensityEnum.enumValues, {
    error: "Select an intensity.",
  }),
  caloriesBurned,
  notes: z
    .string()
    .refine((value) => !value.includes("\0"), "Enter notes as plain text.")
    .optional()
    .transform((value) => value?.trim() || null),
});

export type LogExerciseInput = z.output<typeof logExerciseSchema>;
