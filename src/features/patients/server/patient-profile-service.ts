import "server-only";

import { z } from "zod";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { calendarDateInZone } from "@/shared/lib/patient-date-time";
import { patientProfileSchemas } from "../schemas/patient-profile-schema";
import {
  hasCompletedPatientOnboarding,
  readPatientProfile,
  savePatientProfile,
} from "./patient-profile-repository";

async function getPatientAccess() {
  const access = await getPermissionAccess("patient-health-profile:manage-own");
  if (access.status === "allowed" && access.role !== "PATIENT")
    return {
      status: "forbidden",
      dashboardPath: access.dashboardPath,
    } as const;
  return access;
}

export async function getOwnPatientProfile() {
  const access = await getPatientAccess();
  if (access.status !== "allowed") return { status: "denied", access } as const;

  try {
    const health = await readPatientProfile(access.user.id);
    return {
      status: "ready",
      health,
      today: calendarDateInZone(access.user.timezone),
      fullName: access.user.fullName,
    } as const;
  } catch {
    console.warn("Patient health profile storage unavailable", {
      operation: "read-profile",
    });
    return { status: "unavailable" } as const;
  }
}

export async function getOwnOnboardingState() {
  const access = await getPatientAccess();
  if (access.status !== "allowed") return { status: "denied", access } as const;

  try {
    const complete = await hasCompletedPatientOnboarding(access.user.id);
    return { status: "ready", complete } as const;
  } catch {
    console.warn("Patient health profile storage unavailable", {
      operation: "read-completion",
    });
    return { status: "unavailable" } as const;
  }
}

async function saveOwnProfile(input: unknown, isOnboarding: boolean) {
  const access = await getPatientAccess();
  if (access.status !== "allowed") return { status: "denied", access } as const;

  const schemas = patientProfileSchemas(
    calendarDateInZone(access.user.timezone),
  );
  const parsed = (
    isOnboarding ? schemas.onboarding : schemas.changes
  ).safeParse(input);
  if (!parsed.success)
    return {
      status: "invalid",
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
    } as const;

  try {
    return await savePatientProfile(access.user.id, parsed.data, isOnboarding);
  } catch {
    console.warn("Patient health profile storage unavailable", {
      operation: isOnboarding ? "complete-onboarding" : "edit-profile",
    });
    return { status: "unavailable" } as const;
  }
}

export async function completeOwnPatientOnboarding(input: unknown) {
  return saveOwnProfile(input, true);
}

export async function updateOwnPatientHealthProfile(input: unknown) {
  return saveOwnProfile(input, false);
}
