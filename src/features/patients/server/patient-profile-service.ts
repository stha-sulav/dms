import { reportServerError } from "@/server/report-server-error";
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
    const today = calendarDateInZone(access.user.timezone);
    const suggestedBirth = health?.profile.dateOfBirth
      ? undefined
      : patientProfileSchemas(today).birth.safeParse({
          dateOfBirth: access.identity.birthdate,
        });
    return {
      status: "ready",
      health:
        health && access.cognitoProfile
          ? {
              ...health,
              profile: {
                ...health.profile,
                dateOfBirth: access.cognitoProfile.birthdate ?? null,
                contactNumber: access.cognitoProfile.phoneVerified
                  ? (access.cognitoProfile.phone ?? null)
                  : null,
              },
            }
          : health,
      personalInAccount: Boolean(access.cognitoProfile),
      today,
      suggestedBirthDate: suggestedBirth?.success
        ? suggestedBirth.data.dateOfBirth
        : undefined,
      fullName: access.user.fullName,
    } as const;
  } catch (error) {
    reportServerError("read-profile", error);
    return { status: "unavailable" } as const;
  }
}

export async function getOwnOnboardingState() {
  const access = await getPatientAccess();
  if (access.status !== "allowed") return { status: "denied", access } as const;

  try {
    const complete = await hasCompletedPatientOnboarding(access.user.id);
    return { status: "ready", complete } as const;
  } catch (error) {
    reportServerError("read-completion", error);
    return { status: "unavailable" } as const;
  }
}

async function saveOwnProfile(input: unknown, isOnboarding: boolean) {
  const access = await getPatientAccess();
  if (access.status !== "allowed") return { status: "denied", access } as const;

  const schemas = patientProfileSchemas(
    calendarDateInZone(access.user.timezone),
  );
  const schema = access.cognitoProfile
    ? isOnboarding
      ? schemas.clinical
      : schemas.clinicalChanges
    : isOnboarding
      ? schemas.onboarding
      : schemas.changes;
  const parsed = schema.safeParse(input);
  if (!parsed.success)
    return {
      status: "invalid",
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
    } as const;

  try {
    const result = await savePatientProfile(
      access.user.id,
      parsed.data,
      isOnboarding,
      access.cognitoProfile && { date: access.cognitoProfile.birthdate },
    );
    if (result.status !== "saved" || !access.cognitoProfile) return result;
    return {
      ...result,
      profile: {
        ...result.profile,
        dateOfBirth: access.cognitoProfile.birthdate ?? null,
        contactNumber: access.cognitoProfile.phoneVerified
          ? (access.cognitoProfile.phone ?? null)
          : null,
      },
    };
  } catch (error) {
    reportServerError(
      isOnboarding ? "complete-onboarding" : "edit-profile",
      error,
    );
    return { status: "unavailable" } as const;
  }
}

export async function completeOwnPatientOnboarding(input: unknown) {
  return saveOwnProfile(input, true);
}

export async function updateOwnPatientHealthProfile(input: unknown) {
  return saveOwnProfile(input, false);
}
