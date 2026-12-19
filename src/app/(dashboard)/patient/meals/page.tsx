import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { MealForm } from "@/features/meals/components/meal-form";
import { MealHistory } from "@/features/meals/components/meal-history";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "Meal Tracking | Diabetes Management System",
};

export default async function PatientMealsPage({
  searchParams,
}: {
  searchParams?: PageProps<"/patient/meals">["searchParams"];
} = {}) {
  const access = await getPermissionAccess("meals:manage-own");
  if (access.status === "unauthenticated") redirect("/login");

  if (access.status !== "allowed")
    return (
      <section className="mx-auto max-w-2xl rounded-xl border bg-card p-5 sm:p-8">
        <PageHeader
          title={
            access.status === "forbidden" ? "Access denied" : "Meal Tracking"
          }
        />
        <ProtectedAccessMessage access={access} />
      </section>
    );

  return (
    <section className="grid items-start gap-6 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <PageHeader hideTitle title="Meal Tracking" />
      <div className="min-w-0 xl:sticky xl:top-24">
        <MealForm />
      </div>
      <div className="min-w-0">
        <MealHistory
          userId={access.user.id}
          today={(await searchParams)?.today}
        />
      </div>
    </section>
  );
}
