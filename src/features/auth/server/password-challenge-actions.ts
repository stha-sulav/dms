import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  missingPasswordSetupProfile,
  type PasswordChallengeMessage,
} from "../password-challenge-feedback";
import {
  type PasswordChallengeInput,
  passwordChallengeSchema,
} from "../schemas/password-challenge-schema";
import { hasActionOrigin } from "./auth-action-origin";
import {
  consumePasswordChallenge,
  readPasswordChallengeForForm,
} from "./password-challenge-state";
import { completePasswordChallenge } from "./session";
import { validateAuthForm } from "./validate-auth-form";

export type PasswordChallengeFormState =
  | { status: "idle" }
  | {
      status: "error";
      message: string;
      fieldErrors?: Partial<Record<keyof PasswordChallengeInput, string[]>>;
    };

function signInWithMessage(message: PasswordChallengeMessage): never {
  redirect(`/login?passwordSetup=${message}`);
}

export async function submitPasswordChallenge(
  formKey: string,
  _state: PasswordChallengeFormState,
  formData: FormData,
): Promise<PasswordChallengeFormState> {
  if (!(await hasActionOrigin()))
    return { status: "error", message: "Reload the page and try again." };

  const store = await cookies();
  const pending = readPasswordChallengeForForm(store, formKey);
  if (!pending) signInWithMessage("expired");
  if (pending.hasUnsupportedRequiredAttributes)
    return { status: "error", message: missingPasswordSetupProfile };
  const parsed = validateAuthForm(
    passwordChallengeSchema(pending.requiresFullName).safeExtend({
      browserTimezone: z.string().optional(),
    }),
    formData,
  );
  if (!parsed.success) return parsed.error;

  const challenge = consumePasswordChallenge(store, formKey);
  if (!challenge) signInWithMessage("expired");
  const { browserTimezone, ...credentials } = parsed.data;
  const result = await completePasswordChallenge(
    challenge,
    credentials,
    store,
    browserTimezone,
  );
  switch (result.status) {
    case "authenticated":
      return redirect(result.dashboardPath, "replace");
    case "professional-verification":
      return redirect("/verify-professional-email", "replace");
    case "challenge-expired":
      return signInWithMessage("expired");
    case "challenge-rejected":
      return signInWithMessage("rejected");
    case "password-rejected":
      return signInWithMessage("policy");
    case "rate-limited":
      return signInWithMessage("throttled");
    case "unsupported-challenge":
      return signInWithMessage("additional");
    case "verify-email":
    case "unverified-email":
      return signInWithMessage("email-unverified");
    case "disabled":
      return signInWithMessage("disabled");
    case "not-provisioned":
      return signInWithMessage("role-missing");
    case "conflicting-roles":
      return signInWithMessage("role-conflict");
    case "stale-role":
      return signInWithMessage("role-changed");
    case "denied":
    case "token-rejected":
    case "invalid-identity":
    case "unsupported-role":
      return signInWithMessage("denied");
    default:
      return signInWithMessage("unavailable");
  }
}

export async function cancelPasswordChallenge(formKey: string) {
  if (await hasActionOrigin())
    consumePasswordChallenge(await cookies(), formKey);
  redirect("/login", "replace");
}
