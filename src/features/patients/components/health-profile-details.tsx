import { diabetesTypeLabels } from "../schemas/patient-profile-schema";
import type { HealthProfile } from "../server/patient-profile-repository";

export function HealthProfileDetails({
  profile,
  complete,
}: {
  profile?: Partial<HealthProfile>;
  complete: boolean;
}) {
  const type = profile?.diabetesType;
  const fields = [
    ["Date of birth", profile?.dateOfBirth],
    ["Contact number", profile?.contactNumber],
    [
      "Diabetes type",
      type && (type !== "UNKNOWN" || complete)
        ? diabetesTypeLabels[type]
        : undefined,
    ],
    ["Diagnosis date", profile?.diagnosisDate],
    ["Height", profile?.heightCm ? `${profile.heightCm} cm` : null],
    ["Weight", profile?.weightKg ? `${profile.weightKg} kg` : null],
    [
      "Glucose target range (set by your doctor)",
      profile?.targetGlucoseMin && profile?.targetGlucoseMax
        ? `${Number(profile.targetGlucoseMin)}–${Number(profile.targetGlucoseMax)} mg/dL`
        : null,
    ],
  ];
  return (
    <dl className="grid gap-4 text-dms-secondary sm:grid-cols-2">
      {fields.map(([label, value]) => (
        <div key={label}>
          <dt className="font-medium">{label}</dt>
          <dd className="text-muted-foreground">{value || "Not provided"}</dd>
        </div>
      ))}
    </dl>
  );
}
