import "server-only";

import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { protectedDirectoryReferences } from "@/features/admin-users/server/admin-user-reference";
import { getDirectoryCognito } from "@/features/admin-users/server/cognito-admin";
import {
  DIRECTORY_READ_DEADLINE_MS,
  withDirectoryDeadline,
} from "@/features/admin-users/server/cognito-directory-candidates";
import { getProviderRecordAccess } from "@/features/authorization/server/patient-record-access";
import { readSessionKey } from "@/server/config/session-config";
import { reportServerError } from "@/server/report-server-error";
import type {
  AssignedPatientDetail,
  AssignedPatientPage,
} from "../assigned-patient-types";
import type { ProfessionalRole } from "../assignment-types";
import { assignmentIdSchema } from "../schemas/assignment-schema";
import {
  ASSIGNED_PATIENT_PAGE_SIZE,
  findAssignedPatientCandidates,
  readEligibleAssignedPatients,
} from "./assigned-patient-repository";
import { eligibleAssignmentAccounts } from "./assignment-eligibility";
import { assignmentKeysetSchema } from "./assignment-references";

const CURSOR_TTL_MS = 10 * 60_000;
const assignedPatientFilters = z.strictObject({
  search: z.string().trim().max(150).toLowerCase(),
});

export async function listMyAssignedPatients(
  routeRole: ProfessionalRole,
  input: unknown,
  cursor?: unknown,
): Promise<AssignedPatientPage> {
  try {
    const access = await getProviderRecordAccess(
      "patients:view-assigned",
      routeRole,
    );
    if (access.status !== "allowed") return { status: access.status };
    const filters = assignedPatientFilters.safeParse(input);
    if (!filters.success) return { status: "invalid-input" };
    const key = readSessionKey();
    const cognito = getDirectoryCognito();
    if (!key || !cognito) return { status: "unavailable" };
    const { search } = filters.data;
    const actor = access.identity.sub;
    const { careScope, role } = access;
    const binding = JSON.stringify([role, careScope, search]);
    const references = protectedDirectoryReferences(
      { key, actor, pool: cognito.pool },
      "assigned-patients",
    );
    const position = assignmentKeysetSchema.safeParse(
      references.open(cursor, binding),
    ).data;
    if (cursor !== undefined && !position) return { status: "invalid-cursor" };

    const provider = { userId: access.user.id, subject: actor, careScope };
    const signal = AbortSignal.timeout(DIRECTORY_READ_DEADLINE_MS);
    const page = await withDirectoryDeadline(
      () =>
        findAssignedPatientCandidates(provider, { search, cursor: position }),
      signal,
    );
    const inspected = page.slice(0, ASSIGNED_PATIENT_PAGE_SIZE);
    const eligible = await eligibleAssignmentAccounts(
      inspected,
      "PATIENT",
      signal,
    );
    if (!eligible) return { status: "unavailable" };
    const rows = await withDirectoryDeadline(
      () =>
        readEligibleAssignedPatients(
          provider,
          eligible.map(({ candidate }) => candidate),
          search,
        ),
      signal,
    );
    // Advance past the inspected candidates, leaving the lookahead for the next request.
    const last = inspected.at(-1);
    const next =
      last && page.length > inspected.length
        ? references.seal(
            { id: last.id, assignedAt: last.assignedAt },
            binding,
            CURSOR_TTL_MS,
          )
        : null;
    return {
      status: "ready",
      rows: rows.map((row) => ({ ...row, careScope })),
      next,
    };
  } catch (error) {
    unstable_rethrow(error);
    reportServerError("Load assigned patient information failed", error);
    return { status: "unavailable" };
  }
}

export async function getMyAssignedPatientOverview(
  routeRole: ProfessionalRole,
  input: unknown,
): Promise<AssignedPatientDetail> {
  try {
    const access = await getProviderRecordAccess(
      "patients:view-assigned",
      routeRole,
    );
    if (access.status !== "allowed") return { status: access.status };
    const patientProfileId = assignmentIdSchema.safeParse(input);
    if (!patientProfileId.success) return { status: "not-found" };
    const { careScope } = access;
    const provider = {
      userId: access.user.id,
      subject: access.identity.sub,
      careScope,
    };
    const signal = AbortSignal.timeout(DIRECTORY_READ_DEADLINE_MS);
    const candidates = await withDirectoryDeadline(
      () =>
        findAssignedPatientCandidates(provider, {
          patientProfileId: patientProfileId.data,
        }),
      signal,
    );
    const eligible = await eligibleAssignmentAccounts(
      candidates,
      "PATIENT",
      signal,
    );
    if (!eligible) return { status: "unavailable" };
    const [patient] = await withDirectoryDeadline(
      () =>
        readEligibleAssignedPatients(
          provider,
          eligible.map(({ candidate }) => candidate),
        ),
      signal,
    );
    if (!patient) return { status: "not-found" };
    return {
      status: "ready",
      patient: {
        name: patient.name,
        assignedAt: patient.assignedAt,
        careScope,
      },
    };
  } catch (error) {
    unstable_rethrow(error);
    reportServerError("Load assigned patient information failed", error);
    return { status: "unavailable" };
  }
}
