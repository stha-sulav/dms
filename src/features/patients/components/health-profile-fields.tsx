"use client";

import { FormField, FormSection } from "@/shared/components/form-layout";
import { Input } from "@/shared/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";
import { DIABETES_TYPES } from "@/shared/constants/diabetes-types";
import {
  diabetesTypeLabels,
  type PatientProfileErrors,
  type PatientProfileField,
} from "../schemas/patient-profile-schema";
import type { HealthProfile } from "../server/patient-profile-repository";

export type ProfileDraft = Record<PatientProfileField, string>;
export function profileDraft(
  profile: HealthProfile | undefined,
  onboarding: boolean,
  suggestedBirthDate?: string,
): ProfileDraft {
  return {
    dateOfBirth: profile?.dateOfBirth ?? suggestedBirthDate ?? "",
    contactNumber: profile?.contactNumber ?? "",
    diabetesType: onboarding ? "" : (profile?.diabetesType ?? ""),
    diagnosisDate: profile?.diagnosisDate ?? "",
    heightCm: profile?.heightCm ?? "",
    weightKg: profile?.weightKg ?? "",
    targetGlucoseMin: profile?.targetGlucoseMin ?? "",
    targetGlucoseMax: profile?.targetGlucoseMax ?? "",
  };
}

type FieldsProps = {
  draft: ProfileDraft;
  errors?: PatientProfileErrors;
  disabled: boolean;
  today: string;
  change: (field: PatientProfileField, value: string) => void;
};

const diabetesTypeOptions = DIABETES_TYPES.map((value) => ({
  value,
  label: diabetesTypeLabels[value],
}));

const measurements = [
  { name: "heightCm", label: "Height (cm)" },
  { name: "weightKg", label: "Weight (kg)" },
] as const;

const targets = [
  { name: "targetGlucoseMin", label: "Lowest target (mg/dL)" },
  { name: "targetGlucoseMax", label: "Highest target (mg/dL)" },
] as const;

export function BirthField({
  draft,
  errors,
  disabled,
  today,
  change,
}: FieldsProps) {
  return (
    <FormField error={errors?.dateOfBirth?.[0]} label="Date of birth" required>
      {({ labelId: _labelId, ...field }) => (
        <Input
          {...field}
          autoComplete="bday"
          className="h-11"
          max={today}
          name="dateOfBirth"
          onChange={(event) => change("dateOfBirth", event.currentTarget.value)}
          readOnly={disabled}
          required
          type="date"
          value={draft.dateOfBirth}
        />
      )}
    </FormField>
  );
}

export function ContactNumberField({
  draft,
  errors,
  disabled,
  change,
}: FieldsProps) {
  return (
    <FormField error={errors?.contactNumber?.[0]} label="Contact number">
      {({ labelId: _labelId, ...field }) => (
        <Input
          {...field}
          autoComplete="tel"
          className="h-11"
          maxLength={40}
          name="contactNumber"
          onChange={(event) =>
            change("contactNumber", event.currentTarget.value)
          }
          placeholder="+977"
          readOnly={disabled}
          type="tel"
          value={draft.contactNumber}
        />
      )}
    </FormField>
  );
}

export function DiabetesFields({
  draft,
  errors,
  disabled,
  today,
  change,
}: FieldsProps) {
  return (
    <FormSection
      description="This is patient-reported information. You can skip the optional fields."
      title="Diabetes and health information"
    >
      <FormField
        error={errors?.diabetesType?.[0]}
        label="Diabetes type"
        group
        required
      >
        {({ labelId, ...field }) => (
          <Select
            disabled={disabled}
            items={diabetesTypeOptions}
            onValueChange={(value) => change("diabetesType", value ?? "")}
            required
            value={draft.diabetesType || null}
          >
            <SelectTrigger
              {...field}
              aria-labelledby={labelId}
              className="w-full data-[size=default]:h-11"
            >
              <SelectValue placeholder="Select a diabetes type" />
            </SelectTrigger>
            <SelectContent>
              {diabetesTypeOptions.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </FormField>
      <FormField
        error={errors?.diagnosisDate?.[0]}
        label="Diagnosis date (optional)"
      >
        {({ labelId: _labelId, ...field }) => (
          <Input
            {...field}
            className="h-11"
            max={today}
            min={draft.dateOfBirth || undefined}
            name="diagnosisDate"
            onChange={(event) =>
              change("diagnosisDate", event.currentTarget.value)
            }
            readOnly={disabled}
            type="date"
            value={draft.diagnosisDate}
          />
        )}
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        {measurements.map(({ name, label }) => (
          <FormField
            key={name}
            error={errors?.[name]?.[0]}
            label={`${label} (optional)`}
          >
            {({ labelId: _labelId, ...field }) => (
              <Input
                {...field}
                className="h-11"
                inputMode="decimal"
                name={name}
                onChange={(event) => change(name, event.currentTarget.value)}
                readOnly={disabled}
                value={draft[name]}
              />
            )}
          </FormField>
        ))}
      </div>
      <fieldset className="space-y-2">
        <legend className="font-medium">Glucose target range (optional)</legend>
        <p className="text-dms-secondary text-muted-foreground">
          Use the range your doctor gave you. Your doctor sees readings outside
          it as low or high.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {targets.map(({ name, label }) => (
            <FormField key={name} error={errors?.[name]?.[0]} label={label}>
              {({ labelId: _labelId, ...field }) => (
                <Input
                  {...field}
                  className="h-11"
                  inputMode="decimal"
                  name={name}
                  onChange={(event) => change(name, event.currentTarget.value)}
                  readOnly={disabled}
                  value={draft[name]}
                />
              )}
            </FormField>
          ))}
        </div>
      </fieldset>
    </FormSection>
  );
}
