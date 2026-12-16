import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AccountAccessControls } from "@/features/admin-users/components/account-access-controls";
import {
  confirmationLabels,
  enablementLabels,
  onboardingLabels,
  profileLabels,
  roleLabels,
  verificationLabels,
} from "@/features/admin-users/components/account-labels";
import { getUserDetail } from "@/features/admin-users/server/admin-user-directory";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { EmptyState, ErrorState } from "@/shared/components/feedback-states";
import { FormLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";
import { RouteButton } from "@/shared/components/route-button";

export const metadata: Metadata = {
  title: "Account details | Diabetes Management System",
};

const dateFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "UTC",
});

async function AccountDetails({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const accountResult = await getUserDetail(id);
  if (accountResult.status === "unauthenticated") redirect("/login");
  const back = (
    <RouteButton href="/admin/users" variant="outline">
      Back to user management
    </RouteButton>
  );
  if (accountResult.status === "not-found")
    return (
      <EmptyState
        title="Account details not found"
        description="Open the account again from the directory to get a current link."
        primaryAction={back}
      />
    );
  if (accountResult.status === "account-unavailable")
    return (
      <ErrorState
        title="Account details unavailable"
        description={`Reload this page to try again. Reference ${accountResult.incident}.`}
        navigation={back}
      />
    );
  if (accountResult.status !== "ready")
    return <ProtectedAccessMessage access={accountResult} />;

  const { account } = accountResult;
  const fields = [
    [
      account.profile === "present"
        ? "Application display name"
        : "Cognito name",
      account.name ?? "Unavailable",
    ],
    ["Cognito email", account.email ?? "Unavailable"],
    ["Email verification", verificationLabels[account.emailVerification]],
    ["Application role", roleLabels[account.role]],
    ["Account access", enablementLabels[account.enabled]],
    ["Cognito status", confirmationLabels[account.confirmation]],
    [
      "Cognito account created (UTC)",
      account.createdAt ? (
        <time dateTime={account.createdAt} key="created">
          {dateFormat.format(new Date(account.createdAt))}
        </time>
      ) : (
        "Unavailable"
      ),
    ],
    ["Application profile", profileLabels[account.profile]],
    ["Patient onboarding", onboardingLabels[account.onboarding]],
  ] as const;
  return (
    <>
      <dl className="grid gap-x-6 gap-y-4 rounded-xl border bg-card p-4 text-card-foreground sm:grid-cols-2 sm:p-6">
        {fields.map(([label, value]) => (
          <div className="min-w-0 space-y-1" key={label}>
            <dt className="text-dms-label">{label}</dt>
            <dd className="wrap-anywhere text-dms-body text-muted-foreground">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <AccountAccessControls
        control={accountResult.accessControl}
        reference={id}
      />
      <div className="mt-4">{back}</div>
    </>
  );
}

export default function AdminUserDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <div className="max-w-3xl">
      <PageHeader title="Account details" />
      <Suspense fallback={<FormLoading label="Loading account details" />}>
        <AccountDetails params={params} />
      </Suspense>
    </div>
  );
}
