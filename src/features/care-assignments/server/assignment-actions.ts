"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import {
  listAssignments,
  listEligibleAssignmentAccounts,
} from "./assignment-directory";
import {
  activateAssignment,
  createAssignmentFromSelections,
  revokeAssignment,
} from "./assignment-service";

function denyOrigin(action: string) {
  const operationId = randomUUID();
  console.info("Admin care assignment", {
    action,
    operationId,
    outcome: "forbidden",
    reason: "origin",
    timestamp: new Date().toISOString(),
  });
  return { status: "forbidden", operationId } as const;
}

export async function searchAssignments(filters: unknown, cursor?: unknown) {
  if (!(await hasActionOrigin())) return denyOrigin("directory");
  return listAssignments(filters, cursor);
}

export async function searchEligibleAssignmentAccounts(
  filters: unknown,
  cursor?: unknown,
) {
  if (!(await hasActionOrigin())) return denyOrigin("selector");
  return listEligibleAssignmentAccounts(filters, cursor);
}

type MutationResult = Awaited<
  ReturnType<typeof createAssignmentFromSelections>
>;

function mutationResponse(result: MutationResult) {
  if (result.status === "success" || result.status === "already-revoked") {
    const assignmentId = result.assignment.id;
    revalidatePath("/admin/assignments");
    revalidatePath(`/admin/assignments/${assignmentId}`);
    revalidatePath("/admin/dashboard");
    return {
      status: result.status,
      assignmentId,
      operationId: result.operationId,
    };
  }
  return result;
}

export async function submitAssignmentCreation(input: unknown) {
  if (!(await hasActionOrigin())) return denyOrigin("create");
  return mutationResponse(await createAssignmentFromSelections(input));
}

export async function submitAssignmentActivation(input: unknown) {
  if (!(await hasActionOrigin())) return denyOrigin("activate");
  return mutationResponse(await activateAssignment(input));
}

export async function submitAssignmentRevocation(input: unknown) {
  if (!(await hasActionOrigin())) return denyOrigin("revoke");
  return mutationResponse(await revokeAssignment(input));
}
