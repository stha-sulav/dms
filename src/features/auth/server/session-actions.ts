"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { type LoginInput, loginSchema } from "../schemas/login-schema";
import { hasActionOrigin } from "./auth-action-origin";
import { endSession, refreshSession, startSession } from "./session";
import { validateAuthForm } from "./validate-auth-form";

export type LoginState =
  | { status: "idle" }
  | {
      status: "error";
      message: string;
      fieldErrors?: Partial<Record<keyof LoginInput, string[]>>;
    };

export async function submitLogin(
  _previousState: LoginState,
  formData: FormData,
): Promise<LoginState> {
  if (!(await hasActionOrigin()))
    return {
      status: "error",
      message: "Reload the sign-in page and try again.",
    };

  const parsed = validateAuthForm(
    loginSchema.extend({ browserTimezone: z.string().optional() }),
    formData,
  );
  if (!parsed.success) return parsed.error;

  const { browserTimezone, ...credentials } = parsed.data;
  const outcome = await startSession(credentials, browserTimezone);
  switch (outcome.status) {
    case "authenticated":
      return redirect(outcome.dashboardPath);
    case "password-challenge":
      return redirect("/change-password");
    case "professional-verification":
      return redirect("/verify-professional-email");
    case "invalid-credentials":
    case "verify-email":
    case "password-reset-required":
    case "invalid-parameters":
      return {
        status: "error",
        message:
          "Sign-in failed. Check your email and password, and make sure your email is verified.",
      };
    case "unsupported-challenge":
      return {
        status: "error",
        message:
          "This sign-in requires an additional step. Contact your account administrator for help.",
      };
    case "rate-limited":
      return {
        status: "error",
        message: "Too many attempts. Wait a few minutes and try again.",
      };
    case "not-provisioned":
      return {
        status: "error",
        message:
          "Your account is not set up for application access yet. If you registered as a patient, open Verify email to retry setup, or contact your account administrator.",
      };
    case "unverified-email":
      return {
        status: "error",
        message:
          "Verify your account email before signing in. If your account was created by an administrator, contact them for help.",
      };
    case "conflicting-roles":
      return {
        status: "error",
        message:
          "Your account has multiple application roles. Ask your account administrator to keep the correct role, then sign in again.",
      };
    case "stale-role":
      return {
        status: "error",
        message:
          "Your application role changed during sign-in. Sign in again to continue.",
      };
    case "invalid-identity":
    case "missing-user":
    case "denied":
    case "token-rejected":
    case "unsupported-role":
      return {
        status: "error",
        message:
          "We could not sign you in to the application. Contact your account administrator for help.",
      };
    default:
      return {
        status: "error",
        message: "Sign-in is temporarily unavailable. Try again later.",
      };
  }
}

export async function renewSessionAction() {
  if (!(await hasActionOrigin())) return "unavailable";

  const outcome = await refreshSession();
  if (outcome === "signed-out") redirect("/login");
  if (outcome === "authenticated") return "authenticated";
  if (
    outcome === "unavailable" ||
    outcome === "database-unavailable" ||
    outcome === "database-error"
  )
    return "unavailable";
  return "denied";
}

export async function submitLogout() {
  if (await hasActionOrigin()) await endSession();
  redirect("/login");
}
