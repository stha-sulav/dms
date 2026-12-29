import { z } from "zod";
import { DIABETES_TYPES } from "@/shared/constants/diabetes-types";

export const diabetesTypeLabels = {
  TYPE_1: "Type 1",
  TYPE_2: "Type 2",
  GESTATIONAL: "Gestational diabetes",
  PREDIABETES: "Prediabetes",
  OTHER: "Other",
  UNKNOWN: "Not sure",
} satisfies Record<(typeof DIABETES_TYPES)[number], string>;

export const targetRangeIncomplete =
  "Enter both the lowest and highest target, or leave both blank.";
export const targetRangeOrder =
  "The highest target must be greater than the lowest target.";

export const diagnosisBeforeBirth =
  "Diagnosis date must be on or after your date of birth.";

function calendarDate(today: string, label: string) {
  return z.iso
    .date({ error: `Enter a valid ${label}.` })
    .refine((date) => !date.startsWith("0000"), `Enter a valid ${label}.`)
    .refine((date) => date <= today, `The ${label} cannot be in the future.`);
}

function optionalMeasurement(wholeDigits: number, unit: string) {
  const decimal = new RegExp(`^[0-9]{1,${wholeDigits}}(?:\\.[0-9]{1,2})?$`);
  const step = z
    .string()
    .trim()
    .refine(
      (value) => decimal.test(value) && Number(value) > 0,
      `Enter a positive value in ${unit} with up to ${wholeDigits} digits before and 2 digits after the decimal point.`,
    );
  return z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? null : value,
    step.nullable().optional(),
  );
}

export function patientProfileSchemas(today: string) {
  const dateOfBirth = calendarDate(today, "date of birth");
  const fields = z.strictObject({
    dateOfBirth,
    contactNumber: z
      .string()
      .trim()
      .max(40)
      .transform((value) =>
        value === "" ? null : value.replace(/[ ().-]/g, ""),
      )
      .refine(
        (value) => value === null || /^\+[1-9]\d{6,14}$/.test(value),
        "Enter an international contact number with its country code, such as +977.",
      )
      .nullable()
      .optional(),
    diabetesType: z.enum(DIABETES_TYPES, { error: "Select a diabetes type." }),
    diagnosisDate: z.preprocess(
      (value) => (value === "" ? null : value),
      calendarDate(today, "diagnosis date").nullable().optional(),
    ),
    heightCm: optionalMeasurement(3, "cm"),
    weightKg: optionalMeasurement(4, "kg"),
    targetGlucoseMin: optionalMeasurement(3, "mg/dL"),
    targetGlucoseMax: optionalMeasurement(3, "mg/dL"),
  });
  const clinical = fields.omit({ dateOfBirth: true, contactNumber: true });

  return {
    clinical,
    clinicalChanges: clinical.partial(),
    birth: fields.pick({ dateOfBirth: true }),
    personal: fields.pick({ dateOfBirth: true, contactNumber: true }),
    onboarding: fields.refine(
      ({ dateOfBirth, diagnosisDate }) =>
        !diagnosisDate || diagnosisDate >= dateOfBirth,
      { path: ["diagnosisDate"], error: diagnosisBeforeBirth },
    ),
    changes: fields.partial(),
  };
}

export type PatientProfileChanges = z.output<
  ReturnType<typeof patientProfileSchemas>["changes"]
>;
export type PatientProfileField = keyof PatientProfileChanges;
export type PatientProfileErrors = Partial<
  Record<PatientProfileField, string[]>
>;

export const PATIENT_PROFILE_FIELDS = [
  "dateOfBirth",
  "contactNumber",
  "diabetesType",
  "diagnosisDate",
  "heightCm",
  "weightKg",
  "targetGlucoseMin",
  "targetGlucoseMax",
] as const satisfies readonly PatientProfileField[];
