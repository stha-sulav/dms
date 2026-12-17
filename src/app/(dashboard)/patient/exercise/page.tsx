import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { ExerciseForm } from "@/features/exercise/components/exercise-form";
import { ExerciseHistory } from "@/features/exercise/components/exercise-history";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "Exercise | Diabetes Management System",
};

export default async function PatientExercisePage({
  searchParams,
}: {
  searchParams?: PageProps<"/patient/exercise">["searchParams"];
} = {}) {
  const access = await getPermissionAccess("exercise:manage-own");
  if (access.status === "unauthenticated") redirect("/login");

  if (access.status !== "allowed")
    return (
      <section className="mx-auto max-w-2xl rounded-xl border bg-card p-5 sm:p-8">
        <PageHeader
          title={access.status === "forbidden" ? "Access denied" : "Exercise"}
        />
        <ProtectedAccessMessage access={access} />
      </section>
    );

  return (
    <section className="mx-auto max-w-2xl space-y-6">
      <PageHeader title="Exercise" />
      <ExerciseForm />
      <ExerciseHistory
        userId={access.user.id}
        today={(await searchParams)?.today}
      />
    </section>
  );
}
