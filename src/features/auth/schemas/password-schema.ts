import { z } from "zod";

export const MAX_PASSWORD_LENGTH = 256;
const maxLengthMessage = "Use 256 characters or fewer.";

export const passwordFields = {
  password: z
    .string({ error: "Enter a password." })
    .min(8, "Use at least 8 characters.")
    .max(MAX_PASSWORD_LENGTH, maxLengthMessage)
    .regex(/[A-Z]/, "Include an uppercase letter.")
    .regex(/[a-z]/, "Include a lowercase letter.")
    .regex(/[0-9]/, "Include a number.")
    .regex(/[^\p{L}\p{N}\s]/u, "Include a special character."),
  confirmPassword: z
    .string({ error: "Confirm your password." })
    .min(1, "Confirm your password.")
    .max(MAX_PASSWORD_LENGTH, maxLengthMessage),
};

export function passwordsMatch({
  password,
  confirmPassword,
}: {
  password: string;
  confirmPassword: string;
}) {
  return password === confirmPassword;
}

export const passwordMismatch = {
  path: ["confirmPassword"],
  error: "Passwords must match.",
};
