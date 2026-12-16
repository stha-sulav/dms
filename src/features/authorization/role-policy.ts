export type ApplicationRole = "PATIENT" | "DOCTOR" | "NUTRITIONIST" | "ADMIN";

const dashboardPaths = {
  PATIENT: "/patient/dashboard",
  DOCTOR: "/doctor/dashboard",
  NUTRITIONIST: "/nutritionist/dashboard",
  ADMIN: "/admin/dashboard",
} as const satisfies Record<ApplicationRole, string>;

export type DashboardPath = (typeof dashboardPaths)[ApplicationRole];

const commonPermissions = [
  "account:view-own",
  "profile:manage-own",
  "education:view-published",
  "notifications:access-own",
] as const;

const patientRecordPermissions = [
  "glucose:manage-own",
  "meals:manage-own",
  "exercise:manage-own",
  "medication:record-own-adherence",
  "prescriptions:view-own-applicable",
  "diet-plans:view-own-applicable",
  "medical-feedback:view-own-visible",
] as const;

const sharedProviderPermissions = ["patients:view-assigned"] as const;

const doctorRecordPermissions = [
  "health-records:monitor-assigned",
  "prescriptions:manage-assigned",
  "medical-feedback:provide-assigned",
] as const;

const nutritionistRecordPermissions = [
  "nutrition:review-assigned",
  "nutrition:analyze-assigned",
  "diet-plans:manage-assigned",
  "dietary-recommendations:provide-assigned",
] as const;

const providerRecordPermissions = [
  ...sharedProviderPermissions,
  ...doctorRecordPermissions,
  ...nutritionistRecordPermissions,
] as const;

const rolePermissions = {
  PATIENT: [
    ...commonPermissions,
    "dashboard:patient",
    "patient-health-profile:manage-own",
    "care-team:view-own",
    ...patientRecordPermissions,
  ],
  DOCTOR: [
    ...commonPermissions,
    "dashboard:doctor",
    ...sharedProviderPermissions,
    ...doctorRecordPermissions,
  ],
  NUTRITIONIST: [
    ...commonPermissions,
    "dashboard:nutritionist",
    ...sharedProviderPermissions,
    ...nutritionistRecordPermissions,
  ],
  ADMIN: [
    ...commonPermissions,
    "dashboard:admin",
    "users:manage",
    "care-assignments:manage",
    "education:manage",
  ],
} as const satisfies Record<ApplicationRole, readonly string[]>;

export type Permission = (typeof rolePermissions)[ApplicationRole][number];
export type PatientRecordPermission =
  | "profile:manage-own"
  | (typeof patientRecordPermissions)[number];
export type ProviderRecordPermission =
  (typeof providerRecordPermissions)[number];

export function isApplicationRole(role: unknown): role is ApplicationRole {
  return typeof role === "string" && Object.hasOwn(dashboardPaths, role);
}

export function getDashboardPath(role: unknown): DashboardPath | undefined {
  return isApplicationRole(role) ? dashboardPaths[role] : undefined;
}

export function hasPermission(role: unknown, permission: unknown): boolean {
  return (
    isApplicationRole(role) &&
    rolePermissions[role].some((allowed) => allowed === permission)
  );
}

export function isPatientRecordPermission(
  permission: unknown,
): permission is PatientRecordPermission {
  return (
    permission === "profile:manage-own" ||
    patientRecordPermissions.some((allowed) => allowed === permission)
  );
}

export function isProviderRecordPermission(
  permission: unknown,
): permission is ProviderRecordPermission {
  return providerRecordPermissions.some((allowed) => allowed === permission);
}
