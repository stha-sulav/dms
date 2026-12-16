import "server-only";

import { randomUUID } from "node:crypto";
import type { CareAssignment } from "@/db/schema/care-assignments";
import { getDirectoryCognito } from "@/features/admin-users/server/cognito-admin";
import type { AssignmentSummary } from "../admin-assignment-types";
import type {
  AssignmentServiceResult,
  CreateAssignmentInput,
} from "../assignment-types";
import {
  activateAssignmentSchema,
  assignmentIdSchema,
  careScopeSchema,
  createAssignmentSchema,
  createSelectedAssignmentSchema,
  revokeAssignmentSchema,
} from "../schemas/assignment-schema";
import { getAssignmentAdminAccess } from "./assignment-admin-access";
import { checkAssignmentEligibility } from "./assignment-eligibility";
import { findAssignmentSummary } from "./assignment-query-repository";
import { assignmentReferences } from "./assignment-references";
import {
  activatePendingAssignment,
  findAssignmentById,
  findCurrentAssignment,
  findPatientCandidate,
  findProviderCandidate,
  insertPendingAssignment,
  revokeCurrentAssignment,
} from "./assignment-repository";
import { getProviderCareScope } from "./care-scope";

type AuditContext = {
  action: "create" | "activate" | "revoke" | "cancel" | "detail";
  actor: string | null;
  assignmentId: string | null;
  patientId: string | null;
  providerId: string | null;
};

async function withAdminAssignmentAccess<T = CareAssignment>(
  action: AuditContext["action"],
  execute: (
    audit: AuditContext,
    subject: string,
  ) => Promise<AssignmentServiceResult<T>>,
) {
  const operationId = randomUUID();
  const audit: AuditContext = {
    action,
    actor: null,
    assignmentId: null,
    patientId: null,
    providerId: null,
  };
  const result = await (async (): Promise<AssignmentServiceResult<T>> => {
    const access = await getAssignmentAdminAccess();
    if (access.status !== "allowed") return { status: access.status };
    if (access.role !== "ADMIN") return { status: "forbidden" };
    audit.actor = access.user.id;
    return execute(audit, access.identity.sub);
  })().catch((): AssignmentServiceResult<T> => ({ status: "unavailable" }));
  if (action !== "detail" || result.status !== "success")
    console.info("Admin care assignment", {
      ...audit,
      timestamp: new Date().toISOString(),
      operationId,
      outcome: result.status,
    });
  return { ...result, operationId };
}

function recordAssignment(audit: AuditContext, assignment: CareAssignment) {
  audit.assignmentId = assignment.id;
  audit.patientId = assignment.patientId;
  audit.providerId = assignment.providerId;
}

async function eligibleParties(
  patientProfileId: string,
  providerUserId: string,
  intent: CreateAssignmentInput["providerRole"] | "PROVIDER",
  audit: AuditContext,
  expectedSubjects?: { patient: string; provider: string },
) {
  const [patient, provider] = await Promise.all([
    findPatientCandidate(patientProfileId),
    findProviderCandidate(providerUserId),
  ]);
  if (patient) audit.patientId = patientProfileId;
  if (provider) audit.providerId = provider.userId;
  if (patient && provider && patient.userId === provider.userId)
    return { status: "self-assignment" } as const;
  if (!patient?.subject)
    return { status: "missing-account", party: "patient" } as const;
  if (!provider?.subject)
    return { status: "missing-account", party: "provider" } as const;
  if (
    expectedSubjects &&
    (expectedSubjects.patient !== patient.subject ||
      expectedSubjects.provider !== provider.subject)
  )
    return { status: "invalid-selection" } as const;

  const [patientResult, providerResult] = await Promise.all([
    checkAssignmentEligibility(patient, "PATIENT"),
    checkAssignmentEligibility(provider, intent),
  ]);
  if (
    patientResult.status === "unavailable" ||
    providerResult.status === "unavailable"
  )
    return { status: "unavailable" } as const;
  if (patientResult.status !== "eligible")
    return { status: patientResult.status, party: "patient" } as const;
  if (providerResult.status !== "eligible")
    return { status: providerResult.status, party: "provider" } as const;
  const careScope = getProviderCareScope(providerResult.role);
  if (!careScope) return { status: "ineligible", party: "provider" } as const;
  return {
    status: "ready",
    parties: { patientProfileId, patient, provider },
    careScope,
  } as const;
}

export function getAssignmentDetail(input: unknown) {
  return withAdminAssignmentAccess<AssignmentSummary>("detail", async () => {
    const parsed = assignmentIdSchema.safeParse(input);
    if (!parsed.success) return { status: "invalid-input" };
    const assignment = await findAssignmentSummary(parsed.data);
    return assignment
      ? { status: "success", assignment }
      : { status: "not-found" };
  });
}

export function createAssignment(input: unknown) {
  return withAdminAssignmentAccess("create", async (audit) => {
    const parsed = createAssignmentSchema.safeParse(input);
    if (!parsed.success) return { status: "invalid-input" };
    return persistPendingAssignment(parsed.data, audit);
  });
}

export function createAssignmentFromSelections(input: unknown) {
  return withAdminAssignmentAccess("create", async (audit, subject) => {
    const parsed = createSelectedAssignmentSchema.safeParse(input);
    if (!parsed.success) return { status: "invalid-input" };
    const cognito = getDirectoryCognito();
    const refs = cognito && assignmentReferences(subject, cognito.pool);
    if (!refs) return { status: "unavailable" };
    const { patientReference, providerReference, providerRole } = parsed.data;
    const patient = refs.openSelection(patientReference, "PATIENT");
    const provider = refs.openSelection(providerReference, providerRole);
    if (!patient || !provider) return { status: "invalid-selection" };
    return persistPendingAssignment(
      {
        patientProfileId: patient.id,
        providerUserId: provider.id,
        providerRole,
      },
      audit,
      { patient: patient.subject, provider: provider.subject },
    );
  });
}

async function persistPendingAssignment(
  { patientProfileId, providerUserId, providerRole }: CreateAssignmentInput,
  audit: AuditContext,
  expectedSubjects?: { patient: string; provider: string },
): Promise<AssignmentServiceResult> {
  const eligible = await eligibleParties(
    patientProfileId,
    providerUserId,
    providerRole,
    audit,
    expectedSubjects,
  );
  if (eligible.status !== "ready") return eligible;
  const result = await insertPendingAssignment(
    eligible.parties,
    eligible.careScope,
  );
  if (result.status === "success") recordAssignment(audit, result.assignment);
  if (result.status === "conflict") {
    const current = await findCurrentAssignment(
      patientProfileId,
      providerUserId,
    ).catch(() => undefined);
    if (current) recordAssignment(audit, current);
    return { status: "conflict", assignmentId: current?.id };
  }
  return result;
}

export function activateAssignment(input: unknown) {
  return withAdminAssignmentAccess("activate", async (audit) => {
    const parsed = activateAssignmentSchema.safeParse(input);
    if (!parsed.success) return { status: "invalid-input" };
    const { assignmentId, expectedStatus } = parsed.data;
    const assignment = await findAssignmentById(assignmentId);
    if (!assignment) return { status: "not-found" };
    recordAssignment(audit, assignment);
    if (assignment.status !== expectedStatus) return { status: "stale" };
    const scope = careScopeSchema.safeParse(assignment.careScope);
    if (!scope.success) return { status: "unclassified" };

    const eligible = await eligibleParties(
      assignment.patientId,
      assignment.providerId,
      "PROVIDER",
      audit,
    );
    if (eligible.status !== "ready") return eligible;
    if (eligible.careScope !== scope.data)
      return { status: "ineligible", party: "provider" };
    return activatePendingAssignment(
      assignment.id,
      eligible.parties,
      scope.data,
    );
  });
}

export function revokeAssignment(input: unknown) {
  return withAdminAssignmentAccess("revoke", async (audit) => {
    const parsed = revokeAssignmentSchema.safeParse(input);
    if (!parsed.success) return { status: "invalid-input" };
    const { assignmentId, expectedStatus } = parsed.data;
    if (expectedStatus === "PENDING") audit.action = "cancel";
    const assignment = await findAssignmentById(assignmentId);
    if (!assignment) return { status: "not-found" };
    recordAssignment(audit, assignment);
    if (assignment.status === "REVOKED")
      return { status: "already-revoked", assignment };
    if (assignment.status !== expectedStatus) return { status: "stale" };
    return revokeCurrentAssignment(assignment.id, expectedStatus);
  });
}
