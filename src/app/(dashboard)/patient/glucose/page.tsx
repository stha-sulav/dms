import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { GlucoseForm } from "@/features/glucose/components/glucose-form";
import { GlucoseHistory } from "@/features/glucose/components/glucose-history";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "Blood Glucose | Diabetes Management System",
};

export default async function PatientGlucosePage({
  searchParams,
}: {
  searchParams?: PageProps<"/patient/glucose">["searchParams"];
} = {}) {
  const access = await getPermissionAccess("glucose:manage-own");
  if (access.status === "unauthenticated") redirect("/login");

  if (access.status !== "allowed")
    return (
      <section className="mx-auto max-w-2xl rounded-xl border bg-card p-5 sm:p-8">
        <PageHeader
          title={
            access.status === "forbidden" ? "Access denied" : "Blood Glucose"
          }
        />
        <ProtectedAccessMessage access={access} />
      </section>
    );

  return (
    <section className="mx-auto max-w-2xl space-y-6">
      <PageHeader title="Blood Glucose" />
      <GlucoseForm />
      <GlucoseHistory
        userId={access.user.id}
        today={(await searchParams)?.today}
      />
    </section>
  );
}
