import { reportServerError } from "@/server/report-server-error";
import "server-only";

import { and, count, eq, or } from "drizzle-orm";
import { dietPlans } from "@/db/schema/diet-plans";
import { prescriptions } from "@/db/schema/prescriptions";
import {
  DIRECTORY_READ_DEADLINE_MS,
  withDirectoryDeadline,
} from "@/features/admin-users/server/cognito-directory-candidates";
import {
  boundCareAssignmentScope,
  getProviderRecordAccess,
} from "@/features/authorization/server/patient-record-access";
import type { ProfessionalRole } from "@/features/care-assignments/assignment-types";
import {
  ASSIGNED_PATIENT_PAGE_SIZE,
  findAssignedPatientCandidates,
  readEligibleAssignedPatients,
} from "@/features/care-assignments/server/assigned-patient-repository";
import { eligibleAssignmentAccounts } from "@/features/care-assignments/server/assignment-eligibility";
import type { AssignmentKeyset } from "@/features/care-assignments/server/assignment-references";

const RECENT_PATIENT_LIMIT = 5;

type Binding = Parameters<typeof boundCareAssignmentScope>[0];

async function countAuthoredRecords(
  role: ProfessionalRole,
  bindings: Binding[],
) {
  if (bindings.length === 0) return 0;
  const { db } = await import("@/db");
  const source = role === "DOCTOR" ? prescriptions : dietPlans;
  const authorId =
    role === "DOCTOR" ? prescriptions.doctorId : dietPlans.nutritionistId;
  const [row] = await db
    .select({ total: count() })
    .from(source)
    .where(
      and(
        eq(authorId, bindings[0].provider.userId),
        or(
          ...bindings.map((binding) =>
            boundCareAssignmentScope(binding, source.patientId),
          ),
        ),
      ),
    );
  return row.total;
}

export async function readClinicianDashboard(role: ProfessionalRole) {
  try {
    const permission =
      role === "DOCTOR"
        ? "prescriptions:manage-assigned"
        : "diet-plans:manage-assigned";
    const access = await getProviderRecordAccess(permission, role);
    if (access.status !== "allowed") return undefined;

    const provider = {
      userId: access.user.id,
      subject: access.identity.sub,
      careScope: access.careScope,
    };
    const signal = AbortSignal.timeout(DIRECTORY_READ_DEADLINE_MS);
    const seen = new Set<string>();
    const recentPatients: Awaited<
      ReturnType<typeof readEligibleAssignedPatients>
    > = [];
    let authoredTotal = 0;
    let cursor: AssignmentKeyset | undefined;
    do {
      const candidates = await withDirectoryDeadline(
        () => findAssignedPatientCandidates(provider, { search: "", cursor }),
        signal,
      );
      const inspected = candidates.slice(0, ASSIGNED_PATIENT_PAGE_SIZE);
      const eligible = await eligibleAssignmentAccounts(
        inspected,
        "PATIENT",
        signal,
      );
      if (!eligible) return undefined;
      const bindings = eligible.map(({ candidate }) => candidate);
      const patients = await withDirectoryDeadline(
        () => readEligibleAssignedPatients(provider, bindings),
        signal,
      );
      const currentBindings = new Map(
        bindings.map((binding) => [binding.patientProfileId, binding]),
      );
      const newBindings: Binding[] = [];
      for (const patient of patients) {
        const binding = currentBindings.get(patient.patientProfileId);
        if (!binding || seen.has(patient.patientProfileId)) continue;
        seen.add(patient.patientProfileId);
        if (recentPatients.length < RECENT_PATIENT_LIMIT)
          recentPatients.push(patient);
        newBindings.push({
          patientProfileId: binding.patientProfileId,
          patient: { userId: binding.userId, subject: binding.subject },
          provider,
          careScope: provider.careScope,
        });
      }
      authoredTotal += await withDirectoryDeadline(
        () => countAuthoredRecords(role, newBindings),
        signal,
      );
      const last = inspected.at(-1);
      cursor =
        last && candidates.length > inspected.length
          ? { id: last.id, assignedAt: last.assignedAt }
          : undefined;
    } while (cursor);
    return { patientTotal: seen.size, authoredTotal, recentPatients };
  } catch (error) {
    reportServerError("Load clinician dashboard failed", error);
    return undefined;
  }
}
