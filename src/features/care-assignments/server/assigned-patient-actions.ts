"use server";

import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import type { AssignedPatientPage } from "../assigned-patient-types";
import { listMyAssignedPatients } from "./assigned-patient-service";

export async function searchDoctorPatients(
  input: unknown,
  cursor?: unknown,
): Promise<AssignedPatientPage> {
  if (!(await hasActionOrigin())) return { status: "forbidden" };
  return listMyAssignedPatients("DOCTOR", input, cursor);
}

export async function searchNutritionistPatients(
  input: unknown,
  cursor?: unknown,
): Promise<AssignedPatientPage> {
  if (!(await hasActionOrigin())) return { status: "forbidden" };
  return listMyAssignedPatients("NUTRITIONIST", input, cursor);
}
