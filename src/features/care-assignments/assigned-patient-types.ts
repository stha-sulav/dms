import type { CareScope, ProfessionalRole } from "./assignment-types";

export const assignedPatientPaths = {
  DOCTOR: "/doctor/patients",
  NUTRITIONIST: "/nutritionist/patients",
} as const satisfies Record<ProfessionalRole, string>;

export type AssignedPatientOverview = {
  name: string;
  careScope: CareScope;
  assignedAt: string;
};

export type AssignedPatient = AssignedPatientOverview & {
  patientProfileId: string;
};
export type AssignedPatientAccessFailure = {
  status: "unauthenticated" | "renewable" | "forbidden" | "unavailable";
};
export type AssignedPatientPage =
  | { status: "ready"; rows: AssignedPatient[]; next: string | null }
  | AssignedPatientAccessFailure
  | { status: "invalid-input" | "invalid-cursor" };

export type AssignedPatientDetail =
  | { status: "ready"; patient: AssignedPatientOverview }
  | AssignedPatientAccessFailure
  | { status: "not-found" };
