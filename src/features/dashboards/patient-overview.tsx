import { Activity, Footprints, Pill } from "lucide-react";
import { careTeamPath } from "@/features/care-assignments/care-team-types";
import { patientDietPlansPath } from "@/features/diet-plans/diet-plan-paths";
import { mealsPath } from "@/features/meals/meal-fields";
import { patientPrescriptionsPath } from "@/features/prescriptions/prescription-paths";
import { BrowserTime } from "@/shared/components/browser-time";
import {
  ChartContainer,
  DashboardSection,
  QuickActions,
  StatisticCard,
} from "@/shared/components/dashboard-presentation";
import { DashboardLink } from "./dashboard-link";
import { GlucoseTrend } from "./glucose-trend";
import type { readPatientDashboard } from "./server/patient-dashboard";

export function PatientOverview({
  data,
}: {
  data: Awaited<ReturnType<typeof readPatientDashboard>>;
}) {
  const latest = data.glucose?.[0];
  return (
    <>
      <DashboardSection title="Personal health overview">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <StatisticCard
            icon={Activity}
            label="Latest glucose reading"
            value={latest && `${latest.glucoseMgDl} mg/dL`}
            emptyLabel={
              data.glucose ? "No readings yet." : "Could not load readings."
            }
            detail={latest && <BrowserTime instant={latest.measuredAt} />}
          />
          <StatisticCard
            icon={Footprints}
            label="Exercise minutes in the last 7 days"
            value={data.exercise ?? undefined}
            emptyLabel={
              data.exercise === null
                ? "No exercise logged."
                : "Could not load exercise."
            }
            detail="Total duration of logged sessions."
          />
          <StatisticCard
            icon={Pill}
            label="Current prescriptions"
            value={data.currentPrescriptions}
            detail="Active prescriptions within their dates in your account time zone."
          />
        </div>
        <QuickActions label="Health records">
          <DashboardLink href="/patient/glucose">Glucose history</DashboardLink>
          <DashboardLink href="/patient/exercise">
            Exercise history
          </DashboardLink>
          <DashboardLink href={patientPrescriptionsPath}>
            Prescriptions and dose history
          </DashboardLink>
        </QuickActions>
      </DashboardSection>

      <div className="grid items-start gap-6 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-8">
          <ChartContainer
            title="Recent glucose readings"
            unavailableDescription="Reload the dashboard to try loading your readings again."
          >
            {data.glucose &&
              (data.glucose.length > 0 ? (
                <GlucoseTrend readings={[...data.glucose].reverse()} />
              ) : (
                <p className="p-3 text-dms-secondary text-muted-foreground">
                  No readings yet.
                </p>
              ))}
          </ChartContainer>
        </div>
        <div className="min-w-0 xl:col-span-4">
          <DashboardSection title="Recorded dose outcomes in the last 7 days">
            {data.doseOutcomes ? (
              <dl className="grid grid-cols-3 gap-3">
                {(
                  [
                    ["Taken", data.doseOutcomes.TAKEN, "bg-success-soft"],
                    ["Missed", data.doseOutcomes.MISSED, "bg-destructive-soft"],
                    ["Skipped", data.doseOutcomes.SKIPPED, "bg-tint-amber"],
                  ] as const
                ).map(([label, count, tone]) => (
                  <div
                    className={`rounded-xl border p-4 text-center shadow-card ${tone}`}
                    key={label}
                  >
                    <dt className="font-medium text-muted-foreground text-sm">
                      {label}
                    </dt>
                    <dd className="mt-1 font-bold font-heading text-2xl tabular-nums">
                      {count}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="rounded-xl border border-dashed bg-card p-5 text-dms-secondary text-muted-foreground">
                {data.doseOutcomes === null
                  ? "No dose outcomes recorded."
                  : "Could not load dose outcomes."}
              </p>
            )}
          </DashboardSection>
        </div>
      </div>

      <QuickActions label="Daily care shortcuts">
        <DashboardLink href={careTeamPath}>My Care Team</DashboardLink>
        <DashboardLink href={mealsPath}>Meal Tracking</DashboardLink>
        <DashboardLink href={patientDietPlansPath}>Diet Plans</DashboardLink>
      </QuickActions>
    </>
  );
}
