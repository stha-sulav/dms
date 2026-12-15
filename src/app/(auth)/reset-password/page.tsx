import type { Metadata } from "next";
import Link from "next/link";
import { ResetPasswordForm } from "@/features/auth/components/reset-password-form";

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
      <Link
        className="mt-4 inline-flex min-h-9 items-center text-sm font-medium underline underline-offset-4"
        href="/login"
      >
        Back to login
      </Link>
    </section>
  );
}
