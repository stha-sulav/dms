import { z } from "zod";
import {
  MAX_PASSWORD_LENGTH,
  passwordFields,
  passwordMismatch,
  passwordsMatch,
} from "./password-schema";
import { registrationSchema } from "./registration-schema";

// Mirror the owner-managed Cognito pool policy here after verifying its settings.
const policy = {
  minimumLength: 8,
  requireUppercase: true,
  requireLowercase: true,
  requireNumbers: true,
  requireSymbols: true,
};

const categories = [
  [policy.requireUppercase, /[A-Z]/, "an uppercase letter"],
  [policy.requireLowercase, /[a-z]/, "a lowercase letter"],
  [policy.requireNumbers, /[0-9]/, "a number"],
  [
    policy.requireSymbols,
    /[\^$*.[\]{}()?"!@#%&/\\,><':;|_~`=+-]|\S.* .*\S/,
    "a special character",
  ],
] as const;

const requiredCategories = categories.filter(([required]) => required);
const categoryList = new Intl.ListFormat("en", { type: "conjunction" }).format(
  requiredCategories.map(([, , category]) => category),
);
export const challengePasswordRequirements =
  `Use ${policy.minimumLength} to ${MAX_PASSWORD_LENGTH} characters.` +
  (categoryList ? ` Include ${categoryList}.` : "");

const passwordChallengeFields = z
  .strictObject({
    password: z
      .string({ error: "Enter a new password." })
      .min(1, "Enter a new password.")
      .max(
        MAX_PASSWORD_LENGTH,
        `Use ${MAX_PASSWORD_LENGTH} characters or fewer.`,
      )
      .superRefine((password, context) => {
        if (!password || password.length > MAX_PASSWORD_LENGTH) return;
        if (password.length < policy.minimumLength)
          context.addIssue({
            code: "custom",
            message: `Use at least ${policy.minimumLength} characters.`,
          });
        for (const [, pattern, category] of requiredCategories) {
          if (!pattern.test(password))
            context.addIssue({
              code: "custom",
              message: `Include ${category}.`,
            });
        }
      }),
    confirmPassword: passwordFields.confirmPassword,
  })
  .refine(passwordsMatch, passwordMismatch);

const passwordChallengeWithName = passwordChallengeFields.safeExtend({
  fullName: registrationSchema.shape.fullName.refine(
    (name) => !/\p{Cc}/u.test(name),
    "Enter a full name without control characters.",
  ),
});

export function passwordChallengeSchema(requiresFullName: boolean) {
  return requiresFullName ? passwordChallengeWithName : passwordChallengeFields;
}

export type PasswordChallengeInput = z.infer<typeof passwordChallengeFields> & {
  fullName?: string;
};
