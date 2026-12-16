import { ClipboardList } from "lucide-react";
import { RouteButton } from "@/shared/components/route-button";

export function PatientProfileReminder() {
  return (
    <section className="flex flex-wrap items-start gap-4 rounded-xl border bg-primary-soft p-4 text-primary-soft-foreground sm:items-center sm:p-6">
      <ClipboardList aria-hidden="true" className="size-6 shrink-0" />
      <div className="min-w-0 flex-1 basis-48">
        <h2 className="text-dms-card-heading">Complete your health profile</h2>
        <p className="mt-1 text-dms-secondary">
          Add your health information to personalize your diabetes management
          experience.
        </p>
      </div>
      <RouteButton variant="default" href="/patient/onboarding">
        Complete health profile
      </RouteButton>
    </section>
  );
}
