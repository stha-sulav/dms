import type { z } from "zod";
import type { CareAssignment } from "@/db/schema/care-assignments";
import type { assignmentStatusEnum, careScopeEnum } from "@/db/schema/enums";
import type {
  activateAssignmentSchema,
  createAssignmentSchema,
  revokeAssignmentSchema,
} from "./schemas/assignment-schema";

export type AssignmentStatus = (typeof assignmentStatusEnum.enumValues)[number];
export type CareScope = (typeof careScopeEnum.enumValues)[number];
export type AssignmentId = CareAssignment["id"];
export type CurrentAssignmentStatus = Exclude<AssignmentStatus, "REVOKED">;
export type CreateAssignmentInput = z.infer<typeof createAssignmentSchema>;
export type ProfessionalRole = CreateAssignmentInput["providerRole"];
export type ActivateAssignmentInput = z.infer<typeof activateAssignmentSchema>;
export type RevokeAssignmentInput = z.infer<typeof revokeAssignmentSchema>;

export type AssignmentEligibility =
  | {
      status: "eligible";
      role: "PATIENT" | CreateAssignmentInput["providerRole"];
    }
  | {
      status:
        | "ineligible"
        | "missing-account"
        | "ambiguous-account"
        | "unavailable";
    };

export type AssignmentServiceResult<TAssignment = CareAssignment> =
  | { status: "success"; assignment: TAssignment }
  | { status: "already-revoked"; assignment: CareAssignment }
  | {
      status:
        | "unauthenticated"
        | "renewable"
        | "forbidden"
        | "unavailable"
        | "unconfirmed"
        | "invalid-input"
        | "invalid-selection"
        | "not-found"
        | "stale"
        | "unclassified"
        | "self-assignment";
    }
  | { status: "conflict"; assignmentId?: AssignmentId }
  | {
      status: "ineligible" | "missing-account" | "ambiguous-account";
      party: "patient" | "provider";
    };
