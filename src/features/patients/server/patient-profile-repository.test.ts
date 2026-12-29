import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { applicationUser } from "@/features/auth/server/session-test-setup.mjs";
import {
  hasCompletedPatientOnboarding,
  readPatientProfile,
  savePatientProfile,
} from "./patient-profile-repository";

const userId = applicationUser.id;
const required = {
  dateOfBirth: "2000-02-29",
  diabetesType: "UNKNOWN",
} as const;
// Columns: birth, type, diagnosis, height, weight, completed, contact, target min, target max.
const initializedRow = [
  null,
  "UNKNOWN",
  null,
  null,
  null,
  null,
  null,
  null,
  null,
];
const completedAt = "2026-12-16T12:00:00.000Z";
const completedRow = [
  required.dateOfBirth,
  required.diabetesType,
  null,
  null,
  null,
  completedAt,
  null,
  null,
  null,
];
const updateSql = /^update "patient_profiles"/;
const beginSql = /^begin isolation level read committed$/;

let queryUsers: typeof import("../../auth/server/session-test-setup.mjs").queryUsers;

beforeEach(async () => {
  ({ queryUsers } = await import("../../auth/server/session-test-setup.mjs"));
  queryUsers.mock.restore();
  queryUsers.mock.resetCalls();
});

test("profile reads use the verified internal user ID, omit protected fields and handle missing rows", async () => {
  queryUsers.mock.mockImplementationOnce(async () => ({
    rows: [initializedRow],
  }));
  assert.deepEqual(await readPatientProfile(userId), {
    complete: false,
    profile: {
      dateOfBirth: null,
      diabetesType: "UNKNOWN",
      diagnosisDate: null,
      heightCm: null,
      weightKg: null,
      contactNumber: null,
      targetGlucoseMin: null,
      targetGlucoseMax: null,
    },
  });
  queryUsers.mock.mockImplementationOnce(async () => ({ rows: [] }));
  assert.equal(await readPatientProfile(userId), undefined);
  for (const {
    arguments: [query, params],
  } of queryUsers.mock.calls) {
    assert.match(query.text, /where "patient_profiles"."user_id" = \$1$/);
    assert.doesNotMatch(query.text.split(" from ")[0], /user_id|cognito/);
    assert.deepEqual(params, [userId]);
  }
});

test("readiness only fetches the completion flag and supports new or missing profiles", async () => {
  for (const rows of [[], [[false]], [[true]]]) {
    queryUsers.mock.mockImplementationOnce(async ({ text }, params) => {
      assert.match(
        text,
        /select "onboarding_completed_at" is not null from "patient_profiles"/,
      );
      assert.deepEqual(params, [userId]);
      return { rows };
    });
    assert.equal(
      await hasCompletedPatientOnboarding(userId),
      rows[0]?.[0] === true,
    );
  }
});

test("onboarding ensures a missing row, locks it, and stores explicit UNKNOWN and completion in one transaction", async () => {
  let created = false;
  let committed = false;
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (beginSql.test(text)) return { rows: [] };
    if (text.startsWith('insert into "patient_profiles"')) {
      assert.match(text, /on conflict \("user_id"\) do nothing$/);
      assert.deepEqual(params, [userId]);
      created = true;
      return { rows: [] };
    }
    if (text.endsWith("for update")) {
      assert.equal(created, true);
      assert.deepEqual(params, [userId]);
      return { rows: [initializedRow] };
    }
    if (updateSql.test(text)) {
      assert.match(
        text,
        /set "date_of_birth" = \$1, "diabetes_type" = \$2, "onboarding_completed_at" = clock_timestamp\(\)/,
      );
      assert.match(text, /where "patient_profiles"."user_id" = \$3 returning/);
      assert.deepEqual(params, [
        required.dateOfBirth,
        required.diabetesType,
        userId,
      ]);
      return { rows: [completedRow] };
    }
    assert.equal(text, "commit");
    committed = true;
    return { rows: [] };
  });

  const result = await savePatientProfile(userId, required, true);
  assert.equal(result.status, "saved");
  assert.equal(committed, true);
  assert.equal(queryUsers.mock.callCount(), 5);
  assert.equal(result.profile.diabetesType, "UNKNOWN");
  assert.equal(result.profile.dateOfBirth, required.dateOfBirth);
});

test("duplicate and concurrent onboarding keep the first submission and never perform a second update", async () => {
  let row = initializedRow;
  let lockCount = 0;
  const firstCommit = Promise.withResolvers<void>();
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.endsWith("for update")) {
      assert.deepEqual(params, [userId]);
      if (++lockCount > 1) await firstCommit.promise;
      return { rows: [row] };
    }
    if (updateSql.test(text)) {
      assert.deepEqual(params, [
        required.dateOfBirth,
        required.diabetesType,
        userId,
      ]);
      row = completedRow;
      return { rows: [row] };
    }
    if (text === "commit") firstCommit.resolve();
    return { rows: [] };
  });

  const different = { ...required, diabetesType: "TYPE_2" } as const;
  const [first, concurrent] = await Promise.all([
    savePatientProfile(userId, required, true),
    savePatientProfile(userId, different, true),
  ]);
  const later = await savePatientProfile(userId, different, true);
  assert.deepEqual(concurrent, first);
  assert.deepEqual(later, first);
  assert.equal(lockCount, 3);
  assert.equal(
    queryUsers.mock.calls.filter(({ arguments: [{ text }] }) =>
      updateSql.test(text),
    ).length,
    1,
  );
});

test("a failed write rolls back onboarding and the newly initialized row", async () => {
  let pending = false;
  let present = false;
  queryUsers.mock.mockImplementation(async ({ text }) => {
    if (text.startsWith("insert")) pending = true;
    if (text.endsWith("for update"))
      return { rows: pending ? [initializedRow] : [] };
    if (updateSql.test(text)) throw new Error("Synthetic constraint error");
    if (text === "commit") present = pending;
    if (text === "rollback") pending = false;
    if (text.startsWith("select"))
      return { rows: present ? [completedRow] : [] };
    return { rows: [] };
  });
  await assert.rejects(savePatientProfile(userId, required, true));
  assert.equal(queryUsers.mock.calls.at(-1)?.arguments[0].text, "rollback");
  assert.equal(await readPatientProfile(userId), undefined);
  assert.equal(await hasCompletedPatientOnboarding(userId), false);
});

test("ordinary edits require a completed row and cannot provision a missing profile", async () => {
  for (const rows of [[], [initializedRow]]) {
    queryUsers.mock.mockImplementation(async ({ text }) => ({
      rows: text.endsWith("for update") ? rows : [],
    }));
    assert.deepEqual(
      await savePatientProfile(userId, { heightCm: "173" }, false),
      { status: "needs-onboarding" },
    );
  }
  for (const {
    arguments: [{ text }],
  } of queryUsers.mock.calls)
    assert.doesNotMatch(text, /^(insert|update)/);
});

test("profile edits patch only supplied fields and preserve the stored completion", async () => {
  const current = [
    required.dateOfBirth,
    "TYPE_1",
    "2010-03-01",
    "180.00",
    "75.00",
    completedAt,
    null,
    null,
    null,
  ];
  const updated = [
    required.dateOfBirth,
    "TYPE_1",
    "2010-03-01",
    null,
    "76.50",
    completedAt,
    null,
    null,
    null,
  ];
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.endsWith("for update")) return { rows: [current] };
    if (updateSql.test(text)) {
      assert.match(
        text,
        /set "height_cm" = \$1, "weight_kg" = \$2 where "patient_profiles"."user_id" = \$3 returning/,
      );
      assert.deepEqual(params, [null, "76.50", userId]);
      return { rows: [updated] };
    }
    return { rows: [] };
  });
  assert.deepEqual(
    await savePatientProfile(
      userId,
      { heightCm: null, weightKg: "76.50" },
      false,
    ),
    {
      status: "saved",
      complete: true,
      profile: {
        dateOfBirth: required.dateOfBirth,
        diabetesType: "TYPE_1",
        diagnosisDate: "2010-03-01",
        heightCm: null,
        weightKg: "76.50",
        contactNumber: null,
        targetGlucoseMin: null,
        targetGlucoseMax: null,
      },
    },
  );
});

test("date edits are checked against the latest stored dates while the row is locked", async () => {
  queryUsers.mock.mockImplementation(async ({ text }) => ({
    rows: text.endsWith("for update")
      ? [
          [
            required.dateOfBirth,
            "UNKNOWN",
            "2010-02-28",
            null,
            null,
            completedAt,
            null,
            null,
            null,
          ],
        ]
      : [],
  }));
  const result = await savePatientProfile(
    userId,
    { dateOfBirth: "2011-01-01" },
    false,
  );
  assert.equal(result.status, "invalid");
  assert.equal(
    queryUsers.mock.calls.some(({ arguments: [{ text }] }) =>
      updateSql.test(text),
    ),
    false,
  );
});

test("concurrent edits patch distinct fields against the row returned by each lock", async () => {
  let row = completedRow;
  let locks = 0;
  const firstCommit = Promise.withResolvers<void>();
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.endsWith("for update")) {
      if (++locks > 1) await firstCommit.promise;
      return { rows: [row] };
    }
    if (updateSql.test(text)) {
      const value = params[0];
      assert.ok(typeof value === "string");
      assert.equal(params[1], userId);
      row = [...row];
      if (text.includes('set "height_cm"')) row[3] = value;
      else if (text.includes('set "weight_kg"')) row[4] = value;
      else assert.fail("Unexpected profile edit");
      return { rows: [row] };
    }
    if (text === "commit") firstCommit.resolve();
    return { rows: [] };
  });

  const [heightEdit, weightEdit] = await Promise.all([
    savePatientProfile(userId, { heightCm: "165.00" }, false),
    savePatientProfile(userId, { weightKg: "62.00" }, false),
  ]);
  assert.equal(heightEdit.status, "saved");
  assert.equal(weightEdit.status, "saved");
  assert.equal(locks, 2);
  assert.equal(weightEdit.profile.heightCm, "165.00");
  assert.equal(weightEdit.profile.weightKg, "62.00");
  assert.equal(row[5], completedAt);
});
