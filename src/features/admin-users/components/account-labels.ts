import type { DirectoryAccount } from "../admin-user-types";

export const roleLabels = {
  PATIENT: "Patient",
  DOCTOR: "Doctor",
  NUTRITIONIST: "Nutritionist",
  ADMIN: "Administrator",
  missing: "Authorization issue: missing role",
  conflicting: "Authorization issue: conflicting roles",
  unavailable: "Role unavailable",
} satisfies Record<DirectoryAccount["role"], string>;

export const enablementLabels = {
  enabled: "Enabled",
  suspended: "Suspended",
  unavailable: "Unavailable",
} satisfies Record<DirectoryAccount["enabled"], string>;

export const confirmationLabels = {
  CONFIRMED: "Confirmed",
  UNCONFIRMED: "Confirmation pending",
  FORCE_CHANGE_PASSWORD: "Temporary password change required",
  RESET_REQUIRED: "Password reset required",
  EXTERNAL_PROVIDER: "External provider",
  ARCHIVED: "Archived",
  COMPROMISED: "Compromised",
  UNKNOWN: "Unknown",
} satisfies Record<DirectoryAccount["confirmation"], string>;

export const profileLabels = {
  present: "Application profile present",
  missing: "Application profile not created",
  unavailable: "Profile information unavailable",
} satisfies Record<DirectoryAccount["profile"], string>;

export const verificationLabels = {
  verified: "Verified",
  unverified: "Unverified",
  unknown: "Unknown",
} satisfies Record<DirectoryAccount["emailVerification"], string>;

export const onboardingLabels = {
  complete: "Complete",
  pending: "Pending",
  "profile-missing": "Profile not created",
  unavailable: "Unavailable",
  "not-applicable": "Not applicable",
} satisfies Record<DirectoryAccount["onboarding"], string>;
