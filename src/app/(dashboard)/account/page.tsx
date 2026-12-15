import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountDetails } from "@/features/auth/components/account-details";
import { CardLoading, LoadingState } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "Account | Diabetes Management System",
};

export default function AccountPage() {
  return (
    <section className="mx-auto max-w-lg rounded-2xl border bg-card p-5 text-card-foreground shadow-sm sm:p-8">
      <PageHeader title="Account" />
      <Suspense
        fallback={
          <LoadingState label="Checking your session…">
            <CardLoading />
          </LoadingState>
        }
      >
        <AccountDetails />
      </Suspense>
    </section>
  );
}
