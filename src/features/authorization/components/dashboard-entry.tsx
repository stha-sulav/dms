import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { submitLogout } from "@/features/auth/server/session-actions";
import { QuickActions } from "@/shared/components/dashboard-presentation";
import { PageHeader } from "@/shared/components/page-header";
import { TodayLabel } from "@/shared/components/today-label";
import { Button } from "@/shared/components/ui/button";
import type { ApplicationRole, Permission } from "../role-policy";
import { getPermissionAccess } from "../server/authorization";
import { ProtectedAccessMessage } from "./protected-access-message";

const dashboards = {
  PATIENT: { permission: "dashboard:patient", label: "Patient" },
  DOCTOR: { permission: "dashboard:doctor", label: "Doctor" },
  NUTRITIONIST: { permission: "dashboard:nutritionist", label: "Nutritionist" },
  ADMIN: { permission: "dashboard:admin", label: "Administrator" },
} as const satisfies Record<
  ApplicationRole,
  {
    permission: Extract<Permission, `dashboard:${string}`>;
    label: string;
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
  actions,
  children,
}: {
  entry: Awaited<ReturnType<typeof getDashboardEntryData>>;
  /** Shortcuts shown in the welcome banner, when the role has any. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const signOut = (
    <form action={submitLogout}>
      <Button
        className="text-muted-foreground hover:text-foreground"
        size="action"
        type="submit"
        variant="ghost"
      >
        Sign out
      </Button>
    </form>
  );

  if (access.status !== "allowed") {
    return (
      <section className="rounded-2xl border bg-card p-6 text-card-foreground shadow-card sm:p-10">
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

  const name = access.user.fullName.trim();
  return (
    <div className="space-y-6">
      <section
        aria-label={`${dashboard.label} dashboard`}
        className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <h1 className="min-w-0 text-balance font-bold font-heading text-[1.75rem] text-primary leading-9 tracking-tight sm:text-[2rem] sm:leading-10">
          {name ? `Welcome back, ${name}` : `${dashboard.label} dashboard`}
        </h1>
        <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
          {actions && (
            <div className="flex flex-wrap gap-2 sm:justify-end">{actions}</div>
          )}
          <TodayLabel className="text-[13px] text-muted-foreground" />
        </div>
      </section>
      {children}
    </div>
  );
}
