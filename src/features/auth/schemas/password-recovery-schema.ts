import { z } from "zod";
import { emailSchema } from "./email-schema";
import {
  passwordFields,
  passwordMismatch,
  passwordsMatch,
} from "./password-schema";

export const forgotPasswordSchema = z.strictObject({ email: emailSchema });

export const resetPasswordSchema = forgotPasswordSchema
  .extend({
    code: z
      .string({ error: "Enter your recovery code." })
      .trim()
      .min(1, "Enter your recovery code.")
      .pipe(
        z.string().regex(/^[0-9]{6}$/, "Enter the six-digit recovery code."),
      ),
    ...passwordFields,
  })
  .refine(passwordsMatch, passwordMismatch);

export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
