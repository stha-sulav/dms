import Link from "next/link";
import { redirect } from "next/navigation";
import { submitLogout } from "@/features/auth/server/session-actions";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import type { ApplicationRole, Permission } from "../role-policy";
import { getPermissionAccess } from "../server/authorization";
import { ProtectedAccessMessage } from "./protected-access-message";

const dashboards = {
  PATIENT: {
    permission: "dashboard:patient",
    label: "Patient",
    description:
      "Track your glucose readings, meals, activity, and medication adherence. Review the care plans and feedback shared with you.",
  },
  DOCTOR: {
    permission: "dashboard:doctor",
    label: "Doctor",
    description:
      "Monitor health records for your assigned patients, manage their prescriptions, and share medical feedback.",
  },
  NUTRITIONIST: {
    permission: "dashboard:nutritionist",
    label: "Nutritionist",
    description:
      "Review nutrition information for your assigned patients, analyze food logs, and provide diet plans and recommendations.",
  },
  ADMIN: {
    permission: "dashboard:admin",
    label: "Administrator",
    description:
      "Manage user accounts, coordinate care assignments, and maintain the educational resources available in the application.",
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
}: {
  entry: Awaited<ReturnType<typeof getDashboardEntryData>>;
}) {
  return (
    <section className="rounded-2xl border bg-card p-6 text-card-foreground shadow-sm sm:p-10">
      {access.status === "allowed" ? (
        <>
          <Badge variant="secondary">{dashboard.label}</Badge>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
            {dashboard.label} dashboard
          </h1>
          <p className="mt-5 break-words font-medium">
            Welcome, {access.user.fullName}
          </p>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            {dashboard.description}
          </p>
        </>
      ) : (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">
            {access.status === "forbidden" ? "Access denied" : "Dashboard"}
          </h1>
          <ProtectedAccessMessage access={access} />
        </>
      )}
      <nav
        aria-label="Session navigation"
        className="mt-6 flex flex-wrap items-center gap-4 border-t pt-5"
      >
        {access.status === "allowed" && (
          <Link
            className="text-sm font-medium underline underline-offset-4"
            href="/account"
            prefetch={false}
          >
            View account
          </Link>
        )}
        <form action={submitLogout}>
          <Button type="submit" variant="outline">
            Sign out
          </Button>
        </form>
      </nav>
    </section>
  );
}
