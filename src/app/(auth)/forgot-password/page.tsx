import type { Metadata } from "next";
import Link from "next/link";
import { ForgotPasswordForm } from "@/features/auth/components/forgot-password-form";

export const metadata: Metadata = {
  title: "Forgot password | Diabetes Management System",
};

export default function ForgotPasswordPage() {
  return (
    <section
      aria-labelledby="forgot-password-heading"
      className="rounded-2xl border bg-card p-5 text-card-foreground shadow-sm sm:p-8"
    >
      <h1
        className="text-2xl font-semibold tracking-tight sm:text-3xl"
        id="forgot-password-heading"
      >
        Forgot password
      </h1>
      <ForgotPasswordForm />
      <Link
        className="mt-4 inline-flex min-h-9 items-center text-sm font-medium underline underline-offset-4"
        href="/login"
      >
        Back to login
      </Link>
    </section>
  );
}
