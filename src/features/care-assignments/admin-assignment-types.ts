import type {
  AssignmentStatus,
  CareScope,
  ProfessionalRole,
} from "./assignment-types";

export type { ProfessionalRole } from "./assignment-types";
export type SelectorRole = "PATIENT" | ProfessionalRole;

export type AssignmentSummary = {
  id: string;
  patientName: string;
  providerName: string;
  careScope: CareScope | null;
  status: AssignmentStatus;
  assignedAt: string;
  revokedAt: string | null;
};

export type AssignmentFilters = {
  patient: string;
  provider: string;
  status: "ALL" | AssignmentStatus;
  scope: "ALL" | CareScope | "UNCLASSIFIED";
};

export const initialAssignmentFilters: AssignmentFilters = {
  patient: "",
  provider: "",
  status: "ALL",
  scope: "ALL",
};

export type AccountOption = {
  name: string;
  email: string | null;
  photoUrl?: string;
  profileCode: string;
  reference: string;
};
export type AssignmentReadFailure = {
  status:
    | "unauthenticated"
    | "renewable"
    | "forbidden"
    | "unavailable"
    | "invalid-input"
    | "invalid-cursor";
  operationId?: string;
};

export type AssignmentPage<T> =
  | { status: "ready"; rows: T[]; next: string | null }
  | AssignmentReadFailure;
