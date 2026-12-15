import type { Metadata } from "next";
import Link from "next/link";
import { LoginForm } from "@/features/auth/components/login-form";

export const metadata: Metadata = {
  title: "Sign in | Diabetes Management System",
};

export default function LoginPage() {
  return (
    <section className="rounded-2xl border bg-card p-5 text-card-foreground shadow-sm sm:p-8">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
        Welcome back
      </h1>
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
