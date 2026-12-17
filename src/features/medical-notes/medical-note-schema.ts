import { z } from "zod";

export const MEDICAL_NOTE_TITLE_LIMIT = 200;

export const medicalNoteSchema = z.strictObject({
  patientId: z.uuid(),
  title: z
    .string()
    .trim()
    .min(1, "Enter a title.")
    .refine(
      (title) => [...title].length <= MEDICAL_NOTE_TITLE_LIMIT,
      "Use 200 characters or fewer for the title.",
    )
    .refine((title) => !title.includes("\0"), "Enter a valid title."),
  content: z
    .string()
    .trim()
    .min(1, "Enter a message.")
    .refine((content) => !content.includes("\0"), "Enter a valid message."),
  audience: z.enum(["private", "patient"]),
});

export type MedicalNoteInput = z.infer<typeof medicalNoteSchema>;
