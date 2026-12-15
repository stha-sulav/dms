import type { Metadata } from "next";
import Link from "next/link";
import { RegistrationForm } from "@/features/auth/components/registration-form";

export const metadata: Metadata = {
  title: "Create account | Diabetes Management System",
  description: "Create your Diabetes Management System patient account.",
};

export default function RegisterPage() {
  return (
    <section
      aria-labelledby="registration-heading"
      className="rounded-2xl border bg-card p-5 text-card-foreground shadow-sm sm:p-8"
    >
      <h1
        className="text-2xl font-semibold tracking-tight sm:text-3xl"
        id="registration-heading"
      >
        Create account
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        Create a patient account to track your daily diabetes care.
      </p>
      <RegistrationForm />
      <Link
        className="mt-2 inline-flex min-h-9 items-center text-sm font-medium underline underline-offset-4"
        href="/login"
      >
        Sign in
      </Link>
    </section>
  );
}
