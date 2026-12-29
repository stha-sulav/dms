import type { CareScope, ProfessionalRole } from "./assignment-types";

export const careTeamPath = "/patient/care-team";
export type CareTeamScope = "ALL" | CareScope;

export type CareTeamMember = {
  id: string;
  name: string;
  role: ProfessionalRole;
  careScope: CareScope;
  assignedAt: string;
  photoUrl?: string;
};

export type CareTeamPage =
  | { status: "ready"; rows: CareTeamMember[]; next: string | null }
  | {
      status:
        | "unauthenticated"
        | "renewable"
        | "forbidden"
        | "unavailable"
        | "profile-missing"
        | "invalid-input"
        | "invalid-cursor";
    };
