"use server";

import {
  type ForgotPasswordInput,
  forgotPasswordSchema,
  type ResetPasswordInput,
  resetPasswordSchema,
} from "../schemas/password-recovery-schema";
import { hasActionOrigin } from "./auth-action-origin";
import {
  confirmPasswordRecovery,
  requestPasswordRecovery,
} from "./password-recovery";
import { findRecoverySessionCleanup } from "./recovery-session";
import { validateAuthForm } from "./validate-auth-form";

type FormError<Field extends string> = {
  status: "error";
  message: string;
  fieldErrors?: Partial<Record<Field, string[]>>;
};

export type RecoveryRequestResult =
  | { status: "accepted"; message: string }
  | FormError<keyof ForgotPasswordInput>;

export type PasswordResetResult =
  | { status: "reset" }
  | FormError<keyof ResetPasswordInput>;

const invalidOrigin = {
  status: "error",
  message: "Reload this page and try again.",
} as const;

export async function submitRecoveryRequest(
  formData: FormData,
): Promise<RecoveryRequestResult> {
  if (!(await hasActionOrigin())) return invalidOrigin;

  const parsed = validateAuthForm(forgotPasswordSchema, formData);
  if (!parsed.success) return parsed.error;

  const outcome = await requestPasswordRecovery(parsed.data);
  if (outcome !== "unconfigured") {
    return {
      status: "accepted",
      message:
        "If an eligible account exists for this email address, you will receive a password reset code.",
    };
  }
  return {
    status: "error",
    message: "Password recovery is temporarily unavailable. Try again later.",
  };
}

export async function submitPasswordReset(
  formData: FormData,
): Promise<PasswordResetResult> {
  if (!(await hasActionOrigin())) return invalidOrigin;

  const parsed = validateAuthForm(resetPasswordSchema, formData);
  if (!parsed.success) return parsed.error;

  const clearMatchingSession = await findRecoverySessionCleanup(
    parsed.data.email,
  );
  const outcome = await confirmPasswordRecovery(parsed.data);
  switch (outcome) {
    case "reset":
      clearMatchingSession?.();
      return { status: "reset" };
    case "invalid-code":
      return {
        status: "error",
        message:
          "We could not reset your password. Check the email address and code, or request a new code.",
      };
    case "expired-code":
      return {
        status: "error",
        message: "This code has expired. Request a new code and try again.",
      };
    case "invalid-password":
    case "password-reused":
      return {
        status: "error",
        message: "Choose a different password and try again.",
        fieldErrors: {
          password: [
            outcome === "password-reused"
              ? "Choose a password you have not used recently."
              : "Cognito rejected this password. Try another password that meets the requirements.",
          ],
        },
      };
    case "rate-limited":
      return {
        status: "error",
        message: "Too many attempts. Wait a few minutes and try again.",
      };
    case "unavailable":
      return {
        status: "error",
        message: "Password reset is temporarily unavailable. Try again later.",
      };
  }
}
