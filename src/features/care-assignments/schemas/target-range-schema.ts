import { z } from "zod";

export const targetRangeIncomplete =
  "Enter both the lowest and highest target, or leave both blank to clear the range.";
export const targetRangeOrder =
  "The highest target must be greater than the lowest target.";

const target = z
  .string()
  .trim()
  .refine(
    (value) =>
      value === "" ||
      (/^[0-9]{1,3}(?:\.[0-9]{1,2})?$/.test(value) && Number(value) > 0),
    "Enter a positive value in mg/dL with up to 3 digits and 2 decimals.",
  )
  .transform((value) => value || null);

// Mirrors chk_patient_profiles_glucose_targets: both or neither, and max > min.
export const targetRangeSchema = z
  .strictObject({
    patientId: z.uuid(),
    targetGlucoseMin: target,
    targetGlucoseMax: target,
  })
  .superRefine(({ targetGlucoseMin: min, targetGlucoseMax: max }, context) => {
    if (min === null && max === null) return;
    if (min === null || max === null)
      context.addIssue({
        code: "custom",
        path: [min === null ? "targetGlucoseMin" : "targetGlucoseMax"],
        message: targetRangeIncomplete,
      });
    else if (Number(max) <= Number(min))
      context.addIssue({
        code: "custom",
        path: ["targetGlucoseMax"],
        message: targetRangeOrder,
      });
  });

export type TargetRangeInput = z.output<typeof targetRangeSchema>;
