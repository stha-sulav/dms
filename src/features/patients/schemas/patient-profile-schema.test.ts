import assert from "node:assert/strict";
import { test } from "node:test";
import { diabetesTypeEnum } from "@/db/schema/enums";
import {
  diabetesTypeLabels,
  patientProfileSchemas,
} from "./patient-profile-schema";

const { birth, onboarding, changes } = patientProfileSchemas("2026-12-16");
const required = { dateOfBirth: "2000-02-29", diabetesType: "UNKNOWN" };

test("onboarding takes an intentional choice from the exact database enum", () => {
  assert.deepEqual(Object.keys(diabetesTypeLabels), [
    ...diabetesTypeEnum.enumValues,
  ]);
  for (const diabetesType of diabetesTypeEnum.enumValues)
    assert.equal(
      onboarding.parse({ ...required, diabetesType }).diabetesType,
      diabetesType,
    );
  assert.equal(
    onboarding.safeParse({ dateOfBirth: required.dateOfBirth }).success,
    false,
  );
  assert.equal(
    onboarding.safeParse({ ...required, diabetesType: "" }).success,
    false,
  );
  assert.equal(
    onboarding.safeParse({ ...required, diabetesType: "UNSUPPORTED" }).success,
    false,
  );
  assert.equal(
    onboarding.safeParse({ diabetesType: required.diabetesType }).success,
    false,
  );
});

test("birth validation preserves dates and rejects future and impossible calendar dates", () => {
  for (const dateOfBirth of ["2000-02-29", "2026-12-16", "0001-01-01"])
    assert.deepEqual(birth.parse({ dateOfBirth }), { dateOfBirth });
  for (const dateOfBirth of [
    "",
    "0000-01-01",
    "2025-02-29",
    "2000-04-31",
    "2026-12-17",
    "2020-2-1",
    "2000-02-29T00:00:00Z",
  ])
    assert.equal(birth.safeParse({ dateOfBirth }).success, false, dateOfBirth);
});

test("optional diagnosis date must be valid and between birth and today", () => {
  assert.equal(
    onboarding.parse({ ...required, diagnosisDate: required.dateOfBirth })
      .diagnosisDate,
    required.dateOfBirth,
  );
  for (const diagnosisDate of [
    "2000-02-28",
    "2026-12-17",
    "2026-11-31",
    "2026-11-1",
  ])
    assert.equal(
      onboarding.safeParse({ ...required, diagnosisDate }).success,
      false,
      diagnosisDate,
    );
});

test("optional health values can be omitted, supplied or cleared independently", () => {
  assert.deepEqual(onboarding.parse(required), required);
  assert.deepEqual(changes.parse({ heightCm: " 150.25 ", weightKg: "62.5" }), {
    heightCm: "150.25",
    weightKg: "62.5",
  });
  assert.deepEqual(
    changes.parse({ diagnosisDate: "", heightCm: "", weightKg: null }),
    { diagnosisDate: null, heightCm: null, weightKg: null },
  );
  assert.equal(changes.safeParse({ dateOfBirth: null }).success, false);
  assert.equal(changes.safeParse({ diabetesType: null }).success, false);
});

test("measurement validation follows positive fixed-point database limits", () => {
  for (const value of [
    "-1",
    "0",
    "0.00",
    "1.001",
    "Infinity",
    "NaN",
    "1e2",
    "1,25",
    Infinity,
    NaN,
    12,
  ]) {
    assert.equal(
      changes.safeParse({ heightCm: value }).success,
      false,
      String(value),
    );
    assert.equal(
      changes.safeParse({ weightKg: value }).success,
      false,
      String(value),
    );
  }
  assert.equal(
    changes.safeParse({ heightCm: "999.99", weightKg: "9999.99" }).success,
    true,
  );
  assert.equal(changes.safeParse({ heightCm: "1000" }).success, false);
  assert.equal(changes.safeParse({ weightKg: "10000" }).success, false);
});

test("health validation rejects extra properties that could modify protected data", () => {
  for (const field of [
    "role",
    "id",
    "userId",
    "patientId",
    "cognitoSub",
    "fullName",
    "timezone",
    "targetGlucoseMin",
    "targetGlucoseMax",
    "onboardingCompletedAt",
  ])
    assert.equal(
      changes.safeParse({ [field]: "synthetic" }).success,
      false,
      field,
    );
});
