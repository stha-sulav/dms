import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountDetails } from "@/features/auth/components/account-details";
import { LoadingState } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";
import { Skeleton } from "@/shared/components/ui/skeleton";

export const metadata: Metadata = {
  title: "Account | Diabetes Management System",
};

export default function AccountPage() {
  return (
    <div className="max-w-3xl">
      <PageHeader title="Account" />
      <Suspense
        fallback={
          <LoadingState label="Checking your session…">
            <div className="space-y-5">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-5 w-56 max-w-full" />
              <Skeleton className="h-5 w-36" />
            </div>
          </LoadingState>
        }
      >
        <AccountDetails />
      </Suspense>
    </div>
  );
}
