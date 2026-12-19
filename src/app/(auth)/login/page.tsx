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

/** Keeps the RouteButton destinations but draws them as quiet text links. */
const TEXT_LINK =
  "h-auto min-h-9 border-0 bg-transparent px-1 font-semibold text-primary text-sm hover:bg-transparent hover:text-primary hover:underline";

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
    <section className="rounded-2xl border bg-card p-6 text-card-foreground shadow-card sm:p-8">
      <h1 className="font-bold font-heading text-[1.75rem] text-primary leading-9 tracking-tight">
        Sign in to DMS
      </h1>
      <p className="mt-1 text-muted-foreground text-sm">
        Welcome back. Enter your email and password.
      </p>
      {searchParams && (
        <Suspense>
          <PasswordSetupFeedback searchParams={searchParams} />
        </Suspense>
      )}
      <LoginForm
        passwordAction={
          <RouteButton className={TEXT_LINK} href="/forgot-password">
            Forgot password?
          </RouteButton>
        }
      />
      <div className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-1 border-t pt-4">
        <RouteButton className={TEXT_LINK} href="/register">
          Create account
        </RouteButton>
        <RouteButton className={TEXT_LINK} href="/verify-email">
          Verify email
        </RouteButton>
      </div>
    </section>
  );
}
