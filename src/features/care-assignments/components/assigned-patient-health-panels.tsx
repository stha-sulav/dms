import { Activity, Droplet, Flame, Pill, Target, Utensils } from "lucide-react";
import { GlucoseTrend } from "@/features/dashboards/glucose-trend";
import { BrowserTime } from "@/shared/components/browser-time";
import {
  ChartContainer,
  DashboardSection,
  StatisticCard,
} from "@/shared/components/dashboard-presentation";
import { ErrorState } from "@/shared/components/feedback-states";
import { cn } from "@/shared/lib/utils";
import {
  HEALTH_WINDOW_DAYS,
  NUTRITION_WINDOW_DAYS,
  readAssignedPatientHealth,
  readAssignedPatientNutrition,
} from "../server/assigned-patient-health";
import { NutritionDailyTotals } from "./nutrition-daily-totals";
import { PatientProfileCard } from "./patient-profile-card";
import { TargetRangeForm } from "./target-range-form";

// Used only until the doctor sets the patient's own target range below.
const DEFAULT_TARGET_LOW = 70;
const DEFAULT_TARGET_HIGH = 180;
const RECENT_ROWS = 8;

const CONTEXT_LABELS: Record<string, string> = {
  FASTING: "Fasting",
  BEFORE_MEAL: "Before meal",
  AFTER_MEAL: "After meal",
  BEDTIME: "Bedtime",
  RANDOM: "Random",
};

function glucoseBand(value: number, low: number, high: number) {
  if (value < low)
    return { label: "Low", tone: "bg-destructive/10 text-destructive" };
  if (value > high)
    return {
      label: "High",
      tone: "bg-tint-amber text-tint-amber-foreground",
    };
  return {
    label: "In range",
    tone: "bg-success-soft text-success-foreground",
  };
}

function Unavailable({ title }: { title: string }) {
  return (
    <ErrorState
      title={`${title} temporarily unavailable`}
      description="The patient's records could not be loaded. Reload this page to try again."
    />
  );
}

export async function DoctorHealthPanel({ id }: { id: string }) {
  const result = await readAssignedPatientHealth(id);
  if (result.status !== "ready") return <Unavailable title="Health summary" />;
  const { glucose, adherence, profile } = result;
  const hasOwnTarget =
    profile.targetGlucoseMin !== null && profile.targetGlucoseMax !== null;
  const targetLow = profile.targetGlucoseMin ?? DEFAULT_TARGET_LOW;
  const targetHigh = profile.targetGlucoseMax ?? DEFAULT_TARGET_HIGH;
  const latest = glucose[0];
  const average = glucose.length
    ? Math.round(glucose.reduce((sum, r) => sum + r.value, 0) / glucose.length)
    : undefined;
  const inRange = glucose.filter(
    (r) => r.value >= targetLow && r.value <= targetHigh,
  ).length;
  const outOfRange = glucose.length - inRange;
  const doses = adherence.taken + adherence.missed + adherence.skipped;

  return (
    <DashboardSection
      title="Health summary"
      description={`Readings and medication doses from the last ${HEALTH_WINDOW_DAYS} days. ${
        hasOwnTarget
          ? `Patient's target range ${targetLow}–${targetHigh} mg/dL.`
          : `No target range is set for this patient yet, so the standard ${targetLow}–${targetHigh} mg/dL is used.`
      }`}
    >
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatisticCard
          icon={Droplet}
          label="Latest reading"
          value={latest ? `${latest.value} mg/dL` : undefined}
          emptyLabel="No readings"
          detail={latest && <BrowserTime instant={latest.measuredAt} />}
        />
        <StatisticCard
          icon={Activity}
          label={`${HEALTH_WINDOW_DAYS}-day average`}
          value={average === undefined ? undefined : `${average} mg/dL`}
          emptyLabel="No readings"
          detail={`${glucose.length} ${glucose.length === 1 ? "reading" : "readings"}`}
          tone="sky"
        />
        <StatisticCard
          icon={Target}
          label="Time in range"
          value={
            glucose.length
              ? `${Math.round((inRange / glucose.length) * 100)}%`
              : undefined
          }
          emptyLabel="No readings"
          detail={`${outOfRange} out of range`}
          tone={outOfRange > 0 ? "amber" : "primary"}
        />
        <StatisticCard
          icon={Pill}
          label="Medication adherence"
          value={
            doses
              ? `${Math.round((adherence.taken / doses) * 100)}%`
              : undefined
          }
          emptyLabel="No doses recorded"
          detail={
            doses
              ? `${adherence.taken} taken · ${adherence.missed} missed · ${adherence.skipped} skipped`
              : undefined
          }
          tone={adherence.missed > 0 ? "amber" : "primary"}
        />
      </div>

      <ChartContainer
        title="Glucose trend"
        unavailableDescription="Reload this page to try again."
      >
        {glucose.length > 0 ? (
          <GlucoseTrend
            readings={[...glucose].reverse().map((r, index) => ({
              id: String(index),
              measuredAt: r.measuredAt,
              glucoseMgDl: r.value,
            }))}
          />
        ) : (
          <p className="p-3 text-dms-secondary text-muted-foreground">
            This patient has not logged any readings in the last{" "}
            {HEALTH_WINDOW_DAYS} days.
          </p>
        )}
      </ChartContainer>

      {glucose.length > 0 && (
        <div className="overflow-hidden rounded-2xl border bg-card shadow-card">
          <h3 className="border-b px-5 py-3 font-semibold text-sm">
            Recent readings
          </h3>
          <ul className="divide-y">
            {glucose.slice(0, RECENT_ROWS).map((reading) => {
              const band = glucoseBand(reading.value, targetLow, targetHigh);
              return (
                <li
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3"
                  key={reading.measuredAt + reading.value}
                >
                  <div className="min-w-0">
                    <p className="font-semibold tabular-nums">
                      {reading.value} mg/dL
                    </p>
                    <p className="text-[13px] text-muted-foreground">
                      {CONTEXT_LABELS[reading.context] ?? reading.context} ·{" "}
                      <BrowserTime instant={reading.measuredAt} />
                    </p>
                    {reading.notes && (
                      <p className="wrap-anywhere whitespace-pre-wrap text-[13px]">
                        Note: {reading.notes}
                      </p>
                    )}
                  </div>
                  <span
                    className={cn(
                      "whitespace-nowrap rounded-full px-2.5 py-0.5 font-semibold text-xs",
                      band.tone,
                    )}
                  >
                    {band.label}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <PatientProfileCard profile={profile} />
      <TargetRangeForm
        max={profile.targetGlucoseMax}
        min={profile.targetGlucoseMin}
        patientId={id}
      />
    </DashboardSection>
  );
}

// Meals logged without nutrition are left out, so blanks don't read as 0 kcal.
function perMeal(values: (number | null)[]) {
  const recorded = values.filter((v): v is number => v !== null);
  if (recorded.length === 0) return undefined;
  const sum = recorded.reduce((total, v) => total + v, 0);
  return { average: Math.round(sum / recorded.length), count: recorded.length };
}

function recordedDetail(stats: ReturnType<typeof perMeal>, mealCount: number) {
  return `${stats?.count ?? 0} of ${mealCount} ${mealCount === 1 ? "meal" : "meals"} recorded`;
}

export async function NutritionReviewPanel({ id }: { id: string }) {
  const result = await readAssignedPatientNutrition(id);
  if (result.status !== "ready")
    return <Unavailable title="Nutrition review" />;
  const { meals, exercise, profile } = result;
  const calories = perMeal(meals.map((m) => m.calories));
  const carbs = perMeal(meals.map((m) => m.carbohydratesG));
  const minutes = exercise.reduce((sum, e) => sum + e.durationMinutes, 0);
  const burned = exercise.filter((e) => e.caloriesBurned !== null);
  const burnedTotal = Math.round(
    burned.reduce((sum, e) => sum + (e.caloriesBurned ?? 0), 0),
  );

  return (
    <DashboardSection
      title="Nutrition review"
      description={`Meals and exercise the patient logged in the last ${NUTRITION_WINDOW_DAYS} days.`}
    >
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatisticCard
          icon={Utensils}
          label="Meals logged"
          value={meals.length}
          detail={`${(meals.length / NUTRITION_WINDOW_DAYS).toFixed(1)} per day`}
        />
        <StatisticCard
          icon={Flame}
          label="Average calories per meal"
          value={calories && `${calories.average} kcal`}
          emptyLabel={meals.length ? "Not recorded" : "No meals"}
          detail={
            meals.length ? recordedDetail(calories, meals.length) : undefined
          }
          tone="amber"
        />
        <StatisticCard
          icon={Droplet}
          label="Average carbohydrates per meal"
          value={carbs && `${carbs.average} g`}
          emptyLabel={meals.length ? "Not recorded" : "No meals"}
          detail={
            meals.length ? recordedDetail(carbs, meals.length) : undefined
          }
          tone="sky"
        />
        <StatisticCard
          icon={Activity}
          label="Exercise"
          value={`${minutes} min`}
          detail={`${exercise.length} ${exercise.length === 1 ? "session" : "sessions"}${
            burned.length ? ` · ${burnedTotal} kcal burned` : ""
          }`}
        />
      </div>
      <NutritionDailyTotals meals={meals} exercise={exercise} />
      <PatientProfileCard profile={profile} />
    </DashboardSection>
  );
}
