import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { submitLogout } from "@/features/auth/server/session-actions";
import { QuickActions } from "@/shared/components/dashboard-presentation";
import { PageHeader } from "@/shared/components/page-header";
import { Button, buttonVariants } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import type { ApplicationRole, Permission } from "../role-policy";
import { getPermissionAccess } from "../server/authorization";
import { ProtectedAccessMessage } from "./protected-access-message";

const dashboards = {
  PATIENT: {
    permission: "dashboard:patient",
    label: "Patient",
    description: "Your workspace for daily health tracking and care.",
  },
  DOCTOR: {
    permission: "dashboard:doctor",
    label: "Doctor",
    description:
      "Your workspace for monitoring and supporting assigned patients.",
  },
  NUTRITIONIST: {
    permission: "dashboard:nutritionist",
    label: "Nutritionist",
    description: "Your workspace for nutrition care for assigned patients.",
  },
  ADMIN: {
    permission: "dashboard:admin",
    label: "Administrator",
    description:
      "Your workspace for accounts, care assignments, and education.",
  },
} as const satisfies Record<
  ApplicationRole,
  {
    permission: Extract<Permission, `dashboard:${string}`>;
    label: string;
    description: string;
  }
>;

export async function getDashboardEntryData(role: ApplicationRole) {
  const dashboard = dashboards[role];
  const access = await getPermissionAccess(dashboard.permission);
  if (access.status === "unauthenticated") redirect("/login");
  return { dashboard, access };
}

export function DashboardEntry({
  entry: { dashboard, access },
  children,
}: {
  entry: Awaited<ReturnType<typeof getDashboardEntryData>>;
  children: ReactNode;
}) {
  const signOut = (
    <form action={submitLogout}>
      <Button className="min-h-11" type="submit" variant="outline">
        Sign out
      </Button>
    </form>
  );

  if (access.status !== "allowed") {
    return (
      <section className="rounded-2xl border bg-card p-6 text-card-foreground shadow-sm sm:p-10">
        <PageHeader
          title={access.status === "forbidden" ? "Access denied" : "Dashboard"}
        />
        <ProtectedAccessMessage access={access} />
        <div className="mt-6 border-t pt-5">
          <QuickActions label="Session navigation">{signOut}</QuickActions>
        </div>
      </section>
    );
  }

  return (
    <div>
      <PageHeader
        description={dashboard.description}
        metadata={
          access.user.fullName.trim() && `Welcome, ${access.user.fullName}`
        }
        primaryAction={
          <QuickActions label="Session navigation">
            <Link
              className={cn(buttonVariants(), "min-h-11")}
              href="/account"
              prefetch={false}
            >
              View account
            </Link>
            {signOut}
          </QuickActions>
        }
        title={`${dashboard.label} dashboard`}
      />
      <div className="space-y-8">{children}</div>
    </div>
  );
}
