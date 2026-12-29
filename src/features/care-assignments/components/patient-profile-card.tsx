import { diabetesTypeLabels } from "@/features/patients/schemas/patient-profile-schema";
import type { PatientHealthProfile } from "../server/assigned-patient-health";

const formatNumber = (value: number) => String(Number(value.toFixed(2)));

// Calendar dates have no time zone; format in UTC so the day never shifts.
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const formatDate = (date: string | null) =>
  date === null ? null : dateFormat.format(new Date(`${date}T00:00:00Z`));

/** Patient-reported details, shown read-only to the assigned doctor or nutritionist. */
export function PatientProfileCard({
  profile,
}: {
  profile: PatientHealthProfile;
}) {
  const type = profile.diabetesType as keyof typeof diabetesTypeLabels | null;
  const fields: [string, string | null][] = [
    ["Diabetes type", type ? (diabetesTypeLabels[type] ?? type) : null],
    ["Diagnosis date", formatDate(profile.diagnosisDate)],
    ["Date of birth", formatDate(profile.dateOfBirth)],
    [
      "Height",
      profile.heightCm === null ? null : `${formatNumber(profile.heightCm)} cm`,
    ],
    [
      "Weight",
      profile.weightKg === null ? null : `${formatNumber(profile.weightKg)} kg`,
    ],
    [
      "Glucose target range",
      profile.targetGlucoseMin === null || profile.targetGlucoseMax === null
        ? null
        : `${formatNumber(profile.targetGlucoseMin)}–${formatNumber(profile.targetGlucoseMax)} mg/dL`,
    ],
  ];

  return (
    <section
      aria-labelledby="patient-profile-heading"
      className="rounded-2xl border bg-card p-5 shadow-card sm:p-6"
    >
      <h2
        className="font-heading font-semibold text-lg"
        id="patient-profile-heading"
      >
        Health profile
      </h2>
      <p className="mt-1 text-dms-secondary text-muted-foreground">
        Reported by the patient. The glucose target range is set by their
        doctor.
      </p>
      <dl className="mt-4 grid gap-4 text-dms-secondary sm:grid-cols-2 lg:grid-cols-3">
        {fields.map(([label, value]) => (
          <div className="min-w-0" key={label}>
            <dt className="font-medium">{label}</dt>
            <dd className="wrap-anywhere text-muted-foreground">
              {value ?? "Not provided"}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
