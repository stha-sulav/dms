"use server";

import {
  type EmailConfirmationInput,
  emailConfirmationSchema,
  type ResendConfirmationInput,
  resendConfirmationSchema,
} from "@/features/auth/schemas/email-verification-schema";
import { loginSchema } from "../schemas/login-schema";
import { hasActionOrigin } from "./auth-action-origin";
import { resendConfirmationCode } from "./email-verification";
import {
  confirmAndProvisionPublicPatient,
  retryPublicPatientProvisioning,
} from "./public-patient-provisioning";
import { validateAuthForm } from "./validate-auth-form";

type FormError<Field extends string> = {
  status: "error";
  message: string;
  fieldErrors?: Partial<Record<Field, string[]>>;
};

export type EmailConfirmationResult =
  | { status: "verified" }
  | { status: "setup-retry" | "setup-support"; message: string }
  | FormError<keyof EmailConfirmationInput>;

export type ResendConfirmationResult =
  | { status: "accepted"; message: string }
  | FormError<keyof ResendConfirmationInput>;

export async function submitEmailConfirmation(
  formData: FormData,
): Promise<EmailConfirmationResult> {
  const parsed = validateAuthForm(emailConfirmationSchema, formData);
  if (!parsed.success) return parsed.error;

  const outcome = await confirmAndProvisionPublicPatient(parsed.data);
  switch (outcome) {
    case "verified":
      return { status: "verified" };
    case "setup-retry":
      return {
        status: outcome,
        message:
          "Email verified. Patient account setup is temporarily unavailable. Use Retry patient account setup below.",
      };
    case "setup-support":
      return {
        status: outcome,
        message:
          "Email verified. Contact your account administrator for help with patient account setup.",
      };
    case "invalid-code":
      return {
        status: "error",
        message:
          "We could not verify your email. Check the email address and code, or request a new code.",
      };
    case "expired-code":
      return {
        status: "error",
        message: "This code has expired. Request a new code and try again.",
      };
    case "rate-limited":
      return {
        status: "error",
        message: "Too many attempts. Wait a few minutes and try again.",
      };
    case "unavailable":
      return {
        status: "error",
        message:
          "Email verification is temporarily unavailable. Try again later.",
      };
  }
}

export type PatientSetupState = {
  status: "idle" | "ready" | "error";
  message?: string;
};

export async function submitPatientSetupRetry(
  _previous: PatientSetupState,
  formData: FormData,
): Promise<PatientSetupState> {
  if (!(await hasActionOrigin()))
    return { status: "error", message: "Reload this page and try again." };

  const parsed = validateAuthForm(loginSchema, formData);
  if (!parsed.success)
    return {
      status: "error",
      message: "Enter your email address and password.",
    };

  const result = await retryPublicPatientProvisioning(parsed.data);
  switch (result) {
    case "ready":
      return {
        status: "ready",
        message: "Patient account setup is complete. You can now sign in.",
      };
    case "unavailable":
      return {
        status: "error",
        message:
          "Patient account setup is temporarily unavailable. Try again later.",
      };
    case "support":
      return {
        status: "error",
        message:
          "We could not complete patient account setup. Check your credentials or contact your account administrator.",
      };
  }
}

export async function submitConfirmationResend(
  formData: FormData,
): Promise<ResendConfirmationResult> {
  const parsed = validateAuthForm(resendConfirmationSchema, formData);
  if (!parsed.success) return parsed.error;

  const outcome = await resendConfirmationCode(parsed.data);
  if (outcome === "accepted") {
    return {
      status: "accepted",
      message:
        "If your account is eligible for verification, a new confirmation code will be sent to your email.",
    };
  }
  return {
    status: "error",
    message: "We could not process your request right now. Try again later.",
  };
}
