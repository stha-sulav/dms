"use server";

import {
  type EmailConfirmationInput,
  emailConfirmationSchema,
  type ResendConfirmationInput,
  resendConfirmationSchema,
} from "@/features/auth/schemas/email-verification-schema";
import {
  confirmRegistration,
  resendConfirmationCode,
} from "./email-verification";
import { validateAuthForm } from "./validate-auth-form";

type FormError<Field extends string> = {
  status: "error";
  message: string;
  fieldErrors?: Partial<Record<Field, string[]>>;
};

export type EmailConfirmationResult =
  | { status: "verified" }
  | FormError<keyof EmailConfirmationInput>;

export type ResendConfirmationResult =
  | { status: "accepted"; message: string }
  | FormError<keyof ResendConfirmationInput>;

export async function submitEmailConfirmation(
  formData: FormData,
): Promise<EmailConfirmationResult> {
  const parsed = validateAuthForm(emailConfirmationSchema, formData);
  if (!parsed.success) return parsed.error;

  const outcome = await confirmRegistration(parsed.data);
  switch (outcome) {
    case "verified":
      return { status: "verified" };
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
