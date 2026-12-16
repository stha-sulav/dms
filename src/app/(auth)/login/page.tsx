import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { LoginForm } from "@/features/auth/components/login-form";
import {
  type PasswordChallengeMessage,
  passwordChallengeMessages,
} from "@/features/auth/password-challenge-feedback";

export const metadata: Metadata = {
  title: "Sign in | Diabetes Management System",
};

type LoginSearchParams = Promise<Record<string, string | string[] | undefined>>;

async function PasswordSetupFeedback({
  searchParams,
}: {
  searchParams: LoginSearchParams;
}) {
  const { passwordSetup } = await searchParams;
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
      <div className="mt-4 flex flex-wrap gap-x-5 text-sm font-medium">
        <Link
          className="inline-flex min-h-9 items-center underline underline-offset-4"
          href="/register"
        >
          Create account
        </Link>
        <Link
          className="inline-flex min-h-9 items-center underline underline-offset-4"
          href="/verify-email"
        >
          Verify email
        </Link>
        <Link
          className="inline-flex min-h-9 items-center underline underline-offset-4"
          href="/forgot-password"
        >
          Forgot password?
        </Link>
      </div>
    </section>
  );
}
