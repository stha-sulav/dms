import { z } from "zod";
import { careScopeEnum } from "@/db/schema/enums";

export const assignmentIdSchema = z.uuid().transform((id) => id.toLowerCase());
export const careScopeSchema = z.enum(careScopeEnum.enumValues);
export const professionalRoleSchema = z.enum(["DOCTOR", "NUTRITIONIST"]);
const referenceSchema = z.string().min(1).max(32_000);
const searchSchema = z.string().trim().max(150).toLowerCase();

export const createAssignmentSchema = z.strictObject({
  patientProfileId: assignmentIdSchema,
  providerUserId: assignmentIdSchema,
  providerRole: professionalRoleSchema,
});

export const createSelectedAssignmentSchema = z.strictObject({
  patientReference: referenceSchema,
  providerReference: referenceSchema,
  providerRole: professionalRoleSchema,
});

export const directorySearchSchema = z.strictObject({
  patient: searchSchema,
  provider: searchSchema,
  status: z.enum(["ALL", "PENDING", "ACTIVE", "REVOKED"]),
  scope: z.enum(["ALL", "MEDICAL", "NUTRITION", "UNCLASSIFIED"]),
});

export const selectorSearchSchema = z.strictObject({
  role: z.enum(["PATIENT", "DOCTOR", "NUTRITIONIST"]),
  search: searchSchema,
});

export const activateAssignmentSchema = z.strictObject({
  assignmentId: assignmentIdSchema,
  expectedStatus: z.literal("PENDING"),
});

export const revokeAssignmentSchema = z.strictObject({
  assignmentId: assignmentIdSchema,
  expectedStatus: z.enum(["PENDING", "ACTIVE"]),
});
