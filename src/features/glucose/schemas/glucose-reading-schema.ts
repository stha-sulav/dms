import { z } from "zod";
import { glucoseContextEnum } from "@/db/schema/enums";

export const glucoseReadingSchema = z.strictObject({
  glucoseMgDl: z
    .string()
    .trim()
    .refine(
      (value) =>
        /^[0-9]{1,5}(?:\.[0-9]{1,2})?$/.test(value) && Number(value) > 0,
      "Enter a positive value with up to five digits before the decimal and two after it.",
    ),
  context: z.enum(glucoseContextEnum.enumValues, {
    error: "Select a measurement context.",
  }),
  notes: z
    .string()
    .refine((value) => !value.includes("\0"), "Enter notes as plain text.")
    .transform((value) => value.trim() || null)
    .optional(),
});

export type GlucoseReadingInput = z.output<typeof glucoseReadingSchema>;
