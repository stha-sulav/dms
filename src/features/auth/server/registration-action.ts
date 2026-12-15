"use server";

import {
  type RegistrationInput,
  registrationSchema,
} from "@/features/auth/schemas/registration-schema";
import { registerPatient } from "./register-patient";
import { validateAuthForm } from "./validate-auth-form";

type RegistrationFieldErrors = Partial<
  Record<keyof RegistrationInput, string[]>
>;

export type RegistrationState =
  | { status: "idle" }
  | { status: "error"; message: string; fieldErrors?: RegistrationFieldErrors }
  | { status: "check-email" }
  | { status: "confirmed" | "ready" };

export async function submitRegistration(
  _previousState: RegistrationState,
  formData: FormData,
): Promise<RegistrationState> {
  const parsed = validateAuthForm(registrationSchema, formData);
  if (!parsed.success) return parsed.error;

  const { email, fullName, password } = parsed.data;
  const outcome = await registerPatient({ email, fullName, password });
  switch (outcome) {
    case "check-email":
    case "confirmed":
    case "ready":
      return { status: outcome };
    case "invalid-password":
      return {
        status: "error",
        message: "Choose a different password and try again.",
        fieldErrors: {
          password: ["This password does not meet the account requirements."],
        },
      };
    case "invalid-parameters":
      return {
        status: "error",
        message: "Check your registration details and try again.",
      };
    case "rate-limited":
      return {
        status: "error",
        message: "Too many attempts. Wait a few minutes and try again.",
      };
    case "unavailable":
      return {
        status: "error",
        message: "Registration is temporarily unavailable. Try again later.",
      };
  }
}
