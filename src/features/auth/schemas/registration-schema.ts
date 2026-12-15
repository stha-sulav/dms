import { z } from "zod";
import { emailSchema } from "./email-schema";
import {
  passwordFields,
  passwordMismatch,
  passwordsMatch,
} from "./password-schema";

export const registrationSchema = z
  .strictObject({
    fullName: z
      .string({ error: "Enter your full name." })
      .trim()
      .min(1, "Enter your full name.")
      .max(150, "Use 150 characters or fewer for your full name."),
    email: emailSchema,
    ...passwordFields,
  })
  .refine(passwordsMatch, passwordMismatch);

export type RegistrationInput = z.infer<typeof registrationSchema>;
