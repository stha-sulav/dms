import { z } from "zod";
import { emailSchema } from "./email-schema";

export const resendConfirmationSchema = z.strictObject({ email: emailSchema });

export const emailConfirmationSchema = resendConfirmationSchema.extend({
  code: z
    .string({ error: "Enter your confirmation code." })
    .trim()
    .min(1, "Enter your confirmation code.")
    .pipe(
      z
        .string()
        .regex(/^[0-9]{6}$/, "Enter the six-digit code from your email."),
    ),
});

export type EmailConfirmationInput = z.infer<typeof emailConfirmationSchema>;
export type ResendConfirmationInput = z.infer<typeof resendConfirmationSchema>;
