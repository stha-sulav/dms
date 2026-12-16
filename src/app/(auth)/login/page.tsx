import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "@/features/auth/components/login-form";
import {
  type PasswordChallengeMessage,
  passwordChallengeMessages,
} from "@/features/auth/password-challenge-feedback";
import { RouteButton } from "@/shared/components/route-button";

export const metadata: Metadata = {
  title: "Sign in | Diabetes Management System",
};

type LoginSearchParams = Promise<Record<string, string | string[] | undefined>>;

async function PasswordSetupFeedback({
  searchParams,
}: {
  searchParams: LoginSearchParams;
}) {
  const { passwordSetup, professionalEmail } = await searchParams;
  if (professionalEmail === "verified")
    return (
      <output className="mt-3 block text-sm">
        Email verified. Sign in with your new password.
      </output>
    );
  if (professionalEmail === "unavailable")
    return (
      <output className="mt-3 block text-sm">
        Email verification is unavailable or expired. Sign in again to continue.
      </output>
    );
  if (
    typeof passwordSetup !== "string" ||
    !Object.hasOwn(passwordChallengeMessages, passwordSetup)
  )
    return null;
  return (
    <p className="mt-3 text-sm text-destructive" role="alert">
      {passwordChallengeMessages[passwordSetup as PasswordChallengeMessage]}
    </p>
  );
}

export default function LoginPage({
  searchParams,
}: {
  searchParams?: LoginSearchParams;
} = {}) {
  return (
    <section className="rounded-2xl border bg-card p-5 text-card-foreground shadow-sm sm:p-8">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
        Welcome back
      </h1>
      {searchParams && (
        <Suspense>
          <PasswordSetupFeedback searchParams={searchParams} />
        </Suspense>
      )}
      <LoginForm />
      <div className="mt-4 flex flex-wrap gap-3">
        <RouteButton href="/register">Create account</RouteButton>
        <RouteButton href="/verify-email">Verify email</RouteButton>
        <RouteButton href="/forgot-password">Forgot password?</RouteButton>
      </div>
    </section>
  );
}
