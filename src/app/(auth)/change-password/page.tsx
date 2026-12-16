import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ChangePasswordForm } from "@/features/auth/components/change-password-form";
import { missingPasswordSetupProfile } from "@/features/auth/password-challenge-feedback";
import {
  cancelPasswordChallenge,
  type PasswordChallengeFormState,
  submitPasswordChallenge,
} from "@/features/auth/server/password-challenge-actions";
import { getPasswordChallengeForm } from "@/features/auth/server/password-challenge-state";
import { Button } from "@/shared/components/ui/button";

export const metadata: Metadata = {
  title: "Set your new password | Diabetes Management System",
};

async function PendingPasswordChange() {
  const challenge = await getPasswordChallengeForm();
  if (!challenge) redirect("/login");
  const { email, formKey, requiresFullName, hasUnsupportedRequiredAttributes } =
    challenge;

  async function submit(state: PasswordChallengeFormState, formData: FormData) {
    "use server";
    return submitPasswordChallenge(formKey, state, formData);
  }

  async function cancel() {
    "use server";
    await cancelPasswordChallenge(formKey);
  }

  return (
    <section
      aria-labelledby="change-password-heading"
      className="rounded-2xl border bg-card p-5 text-card-foreground shadow-sm sm:p-8"
    >
      <h1
        className="text-2xl font-semibold tracking-tight sm:text-3xl"
        id="change-password-heading"
      >
        Set your new password
      </h1>
      {hasUnsupportedRequiredAttributes ? (
        <>
          <p
            className="mt-2 text-sm leading-relaxed text-destructive"
            role="alert"
          >
            {missingPasswordSetupProfile}
          </p>
          <form action={cancel} className="mt-2">
            <Button className="px-0" type="submit" variant="link">
              Back to sign in
            </Button>
          </form>
        </>
      ) : (
        <>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            You are signing in for the first time. Create a new password to
            activate your account and continue.
          </p>
          <ChangePasswordForm
            cancel={cancel}
            email={email}
            requiresFullName={requiresFullName}
            submit={submit}
          />
        </>
      )}
    </section>
  );
}

export default function ChangePasswordPage() {
  return (
    <Suspense fallback={<output>Checking your sign-in attempt…</output>}>
      <PendingPasswordChange />
    </Suspense>
  );
}
