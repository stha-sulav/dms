import { z } from "zod";
import type { medicationStatusEnum } from "@/db/schema/enums";

export const ADHERENCE_NOTES_LIMIT = 1000;
export const adherenceOutcomes = {
  TAKEN: "Taken",
  MISSED: "Missed",
  SKIPPED: "Skipped",
} satisfies Record<(typeof medicationStatusEnum.enumValues)[number], string>;

const doseInstant = z.iso.datetime().transform((value) => new Date(value));

const doseFields = {
  prescriptionId: z.uuid(),
  scheduledAt: doseInstant,
  notes: z
    .string()
    .max(ADHERENCE_NOTES_LIMIT)
    .refine((value) => !value.includes("\0"))
    .optional()
    .transform((value) => value?.trim() || null),
};

export const adherenceSchema = z.discriminatedUnion("status", [
  z.strictObject({
    ...doseFields,
    status: z.literal("TAKEN"),
    takenAt: doseInstant,
  }),
  z.strictObject({
    ...doseFields,
    status: z.enum(["MISSED", "SKIPPED"]),
  }),
]);

export type AdherenceInput = z.output<typeof adherenceSchema>;
