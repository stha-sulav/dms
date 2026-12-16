import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ApplicationRole,
  getDashboardPath,
  hasPermission,
} from "./role-policy";

const shared = [
  "account:view-own",
  "profile:manage-own",
  "education:view-published",
  "notifications:access-own",
];

const approved = {
  PATIENT: [
    "dashboard:patient",
    "patient-health-profile:manage-own",
    "care-team:view-own",
    "glucose:manage-own",
    "meals:manage-own",
    "exercise:manage-own",
    "medication:record-own-adherence",
    "prescriptions:view-own-applicable",
    "diet-plans:view-own-applicable",
    "medical-feedback:view-own-visible",
  ],
  DOCTOR: [
    "dashboard:doctor",
    "patients:view-assigned",
    "health-records:monitor-assigned",
    "prescriptions:manage-assigned",
    "medical-feedback:provide-assigned",
  ],
  NUTRITIONIST: [
    "dashboard:nutritionist",
    "patients:view-assigned",
    "nutrition:review-assigned",
    "nutrition:analyze-assigned",
    "diet-plans:manage-assigned",
    "dietary-recommendations:provide-assigned",
  ],
  ADMIN: [
    "dashboard:admin",
    "users:manage",
    "care-assignments:manage",
    "education:manage",
  ],
} satisfies Record<ApplicationRole, string[]>;

const approvedPermissions = new Set([
  ...shared,
  ...Object.values(approved).flat(),
]);

for (const [role, permissions] of Object.entries(approved)) {
  test(`${role} permissions match the approved requirements`, () => {
    for (const permission of approvedPermissions)
      assert.equal(
        hasPermission(role, permission),
        shared.includes(permission) || permissions.includes(permission),
        permission,
      );
    for (const permission of [
      "*",
      "patients:view-all",
      "clinical-records:manage",
      "constructor",
      undefined,
    ])
      assert.equal(hasPermission(role, permission), false);
  });
}

test("unknown roles fail closed and cannot supply redirect destinations", () => {
  for (const role of [
    "OWNER",
    "patient",
    "constructor",
    "__proto__",
    "/account",
    "//example.test",
    null,
    { role: "ADMIN" },
  ]) {
    assert.equal(hasPermission(role, "account:view-own"), false);
    assert.equal(getDashboardPath(role), undefined);
  }
});
