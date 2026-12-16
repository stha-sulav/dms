import type { Metadata } from "next";
import { EmailVerification } from "@/features/auth/components/email-verification-form";
import { RouteButton } from "@/shared/components/route-button";

export const metadata: Metadata = {
  title: "Verify your email | Diabetes Management System",
  description: "Verify the email address for your patient account.",
};

export default function VerifyEmailPage() {
  return (
    <section
      aria-labelledby="verify-email-heading"
      className="rounded-2xl border bg-card p-5 text-card-foreground shadow-sm sm:p-8"
    >
      <h1
        className="text-2xl font-semibold tracking-tight sm:text-3xl"
        id="verify-email-heading"
      >
        Verify your email
      </h1>
      <EmailVerification />
      <div className="mt-5 flex flex-wrap gap-3">
        <RouteButton href="/register">Back to registration</RouteButton>
        <RouteButton href="/login">Sign in</RouteButton>
      </div>
    </section>
  );
}
