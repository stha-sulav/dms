import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountDetails } from "@/features/auth/components/account-details";

export const metadata: Metadata = {
  title: "Account | Diabetes Management System",
};

export default function AccountPage() {
  return (
    <section className="rounded-2xl border bg-card p-5 text-card-foreground shadow-sm sm:p-8">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
        Account
      </h1>
      <Suspense
        fallback={
          <p className="mt-2 text-sm text-muted-foreground">
            Checking your session…
          </p>
        }
      >
        <AccountDetails />
      </Suspense>
    </section>
  );
}
