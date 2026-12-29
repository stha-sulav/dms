import { z } from "zod";
import { prescriptionStatusEnum } from "@/db/schema/enums";

const prescriptionIdSchema = z.uuid();
export const MAX_REMINDER_TIMES = 4;
const reminderTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const prescriptionFields = {
  medicationName: z
    .string()
    .trim()
    .min(1, "Enter the medication name.")
    .max(255),
  dosage: z.string().trim().min(1, "Enter the prescribed dose.").max(100),
  frequency: z
    .string()
    .trim()
    .min(1, "Enter the prescribed frequency.")
    .max(150),
  startDate: z.iso
    .date("Enter a valid start date.")
    .refine(validYear, "Enter a start date in year 0001 or later."),
  endDate: z.union([
    z.literal(""),
    z.iso
      .date("Enter a valid end date.")
      .refine(validYear, "Enter an end date in year 0001 or later."),
  ]),
  instructions: z.string().trim(),
  // Daily times shown to the patient. Blank slots are dropped. Left out = keep saved times.
  reminderTimes: z
    .array(
      z
        .string()
        .trim()
        .refine(
          (value) => value === "" || reminderTime.test(value),
          "Enter reminder times as HH:MM.",
        ),
    )
    .max(MAX_REMINDER_TIMES)
    .optional()
    .transform((times) =>
      times === undefined
        ? undefined
        : [...new Set(times.filter(Boolean))].sort(),
    ),
};

const prescriptionDetailsSchema = z
  .strictObject(prescriptionFields)
  .refine(({ startDate, endDate }) => !endDate || endDate >= startDate, {
    path: ["endDate"],
    message: "The end date must be on or after the start date.",
  })
  .transform(({ endDate, instructions, ...details }) => ({
    ...details,
    endDate: endDate || null,
    instructions: instructions || null,
  }));

export const savePrescriptionSchema = z.discriminatedUnion("operation", [
  z.strictObject({
    operation: z.literal("create"),
    patientId: prescriptionIdSchema,
    details: prescriptionDetailsSchema,
  }),
  z.strictObject({
    operation: z.literal("edit"),
    patientId: prescriptionIdSchema,
    prescriptionId: prescriptionIdSchema,
    version: z.iso.datetime(),
    details: prescriptionDetailsSchema,
    status: z.enum(prescriptionStatusEnum.enumValues),
  }),
]);

export type PrescriptionInput = z.output<typeof savePrescriptionSchema>;

function validYear(date: string) {
  return !date.startsWith("0000");
}
