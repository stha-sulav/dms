import { redirect } from "next/navigation";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { ErrorState } from "@/shared/components/feedback-states";
import { PageHeader } from "@/shared/components/page-header";
import { RouteButton } from "@/shared/components/route-button";
import { getOwnPatientProfile } from "../server/patient-profile-service";
import { HealthProfileDetails } from "./health-profile-details";
import { PatientProfileForm } from "./patient-profile-form";

export async function PatientHealthPage({
  mode,
}: {
  mode: "onboarding" | "profile";
}) {
  const result = await getOwnPatientProfile();
  if (result.status === "denied") {
    if (result.access.status === "unauthenticated") redirect("/login");
    return (
      <section className="mx-auto max-w-2xl rounded-xl border bg-card p-5 sm:p-8">
        <PageHeader
          title={
            result.access.status === "forbidden"
              ? "Access denied"
              : "Health profile"
          }
        />
        <ProtectedAccessMessage access={result.access} />
      </section>
    );
  }

  if (result.status === "unavailable")
    return (
      <ErrorState
        description="Your health information is temporarily unavailable. Reload this page to try again."
        heading="h1"
        navigation={
          <RouteButton href="/patient/dashboard">
            Go to your dashboard
          </RouteButton>
        }
        title="Health profile unavailable"
      />
    );

  if (mode === "onboarding") {
    if (result.health?.complete) redirect("/patient/profile");
    return (
      <section className="mx-auto max-w-2xl">
        <PageHeader
          description="Tell us a little about yourself to get started."
          title="Complete your health profile"
        />
        <PatientProfileForm
          fullName={result.fullName}
          mode="onboarding"
          personalInAccount={result.personalInAccount}
          profile={result.health?.profile}
          suggestedBirthDate={result.suggestedBirthDate}
          today={result.today}
        />
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-2xl">
      <PageHeader
        description="View and manage your patient-reported health information."
        title="Health profile"
      />
      {result.health?.complete ? (
        <>
          <output className="mt-4 block w-fit rounded-md bg-primary-soft px-3 py-2 text-dms-secondary font-medium text-primary-soft-foreground">
            Health profile setup complete
          </output>
          <PatientProfileForm
            mode="edit"
            personalInAccount={result.personalInAccount}
            profile={result.health.profile}
            today={result.today}
          />
        </>
      ) : (
        <section className="space-y-4 rounded-xl border bg-card p-4 sm:p-6">
          <h2 className="text-dms-card-heading">Setup incomplete</h2>
          <HealthProfileDetails
            complete={false}
            profile={result.health?.profile}
          />
          <RouteButton variant="default" href="/patient/onboarding">
            Complete health profile
          </RouteButton>
        </section>
      )}
    </section>
  );
}
