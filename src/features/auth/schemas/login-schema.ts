import { z } from "zod";
import { emailSchema } from "./email-schema";

export const loginSchema = z.strictObject({
  email: emailSchema,
  password: z
    .string({ error: "Enter your password." })
    .min(1, "Enter your password."),
});

export type LoginInput = z.infer<typeof loginSchema>;
