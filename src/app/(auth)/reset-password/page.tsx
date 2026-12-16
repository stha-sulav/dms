import type { Metadata } from "next";
import { ResetPasswordForm } from "@/features/auth/components/reset-password-form";
import { RouteButton } from "@/shared/components/route-button";

export const metadata: Metadata = {
  title: "Reset password | Diabetes Management System",
};

export default function ResetPasswordPage() {
  return (
    <section
      aria-labelledby="reset-password-heading"
      className="rounded-2xl border bg-card p-5 text-card-foreground shadow-sm sm:p-8"
    >
      <h1
        className="text-2xl font-semibold tracking-tight sm:text-3xl"
        id="reset-password-heading"
      >
        Reset password
      </h1>
      <ResetPasswordForm />
      <RouteButton className="mt-4" href="/login">
        Back to login
      </RouteButton>
    </section>
  );
}
