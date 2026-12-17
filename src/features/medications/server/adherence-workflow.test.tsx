import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { NextResponse } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { getSession } from "@/features/auth/server/session";
import {
  epochSeconds,
  setSessionCookies,
} from "@/features/auth/server/session-cookies";
import {
  config,
  cookieJar,
  findUserByCognitoSub,
  getUser,
  issuer,
  listGroups,
  requestHeaders,
  revalidatePath,
  setCookie,
  signJwt,
} from "@/features/auth/server/session-test-setup.mjs";
import { localPrescriptionDate } from "@/features/prescriptions/prescription-period";
import {
  patientDateTimeFormat,
  resolvePatientDateTime,
} from "@/shared/lib/patient-date-time";
import { AdherenceHistory } from "../components/adherence-history";
import { saveAdherence } from "./adherence-actions";
import { readAdherenceHistory } from "./adherence-repository";

const uuid = (number: number) =>
  `d1900000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const timezone = "UTC";
const viewerTimezone = "Asia/Kathmandu";
function browserInstant(localTime: string) {
  const resolved = resolvePatientDateTime(localTime, viewerTimezone);
  assert.equal(resolved.status, "valid");
  return resolved.date.toISOString();
}
const key = Buffer.alloc(32, 0xa5);
const patientA = { id: uuid(1), sub: uuid(2), profile: uuid(3) };
const patientB = { id: uuid(4), sub: uuid(5), profile: uuid(6) };
const prescriptionA = uuid(10);
const prescriptionB = uuid(11);
const sameNamePrescription = uuid(12);
const dose = {
  prescriptionId: prescriptionA,
  scheduledAt: browserInstant("2024-01-15T08:00"),
  takenAt: browserInstant("2024-01-15T08:11"),
  status: "TAKEN",
  notes: " Synthetic first entry ",
};
const eveningDose = {
  prescriptionId: prescriptionA,
  scheduledAt: browserInstant("2024-01-15T20:00"),
  status: "MISSED",
};

type PrescriptionFixture = {
  profile: string;
  status: string;
  startDate: string;
  endDate: string | null;
  dosage: string;
};
let prescriptions: Map<string, PrescriptionFixture>;
let logs: {
  id: string;
  prescriptionId: string;
  scheduledAt: string;
  takenAt: string | null;
  status: string;
  notes: string | null;
  createdAt: string;
}[];
let historyUnavailable: boolean;

function signIn(person: typeof patientA, role = "PATIENT") {
  const username = `synthetic-${person.id}`;
  const claims = { iss: issuer, exp: epochSeconds() + 360, sub: person.sub };
  const identity = {
    sub: person.sub,
    email: "patient@example.test",
    emailVerified: true as const,
    name: "Synthetic Patient",
  };
  getUser.mock.mockImplementation(async () => ({
    Username: username,
    UserAttributes: [
      { Name: "sub", Value: person.sub },
      { Name: "email", Value: identity.email },
      { Name: "email_verified", Value: "true" },
    ],
  }));
  listGroups.mock.mockImplementation(async () => ({
    Groups: [{ GroupName: role }],
  }));
  findUserByCognitoSub.mock.mockImplementation(async (sub) =>
    sub === person.sub
      ? { id: person.id, cognitoSub: sub, fullName: identity.name, timezone }
      : undefined,
  );
  cookieJar.clear();
  const sessionCookies = NextResponse.next().cookies;
  assert.ok(
    setSessionCookies(
      sessionCookies,
      {
        accessToken: signJwt({
          ...claims,
          username,
          token_use: "access",
          client_id: config.clientId,
          scope: "aws.cognito.signin.user.admin",
          "cognito:groups": [role],
        }),
        idToken: signJwt({
          ...claims,
          token_use: "id",
          aud: config.clientId,
          email: identity.email,
          email_verified: true,
          name: identity.name,
        }),
        refreshToken: "synthetic-refresh",
      },
      { identity, accessExpiresAt: claims.exp, idExpiresAt: claims.exp },
      epochSeconds() + 600,
      key,
    ),
  );
  for (const cookie of sessionCookies.getAll())
    setCookie(cookie.name, cookie.value, cookie);
}

beforeEach(async () => {
  const { queryUsers } = await import(
    "@/features/auth/server/session-test-setup.mjs"
  );
  process.env.AUTH_SESSION_SECRET = key.toString("hex");
  process.env.COGNITO_USER_POOL_ID = config.userPoolId;
  process.env.COGNITO_CLIENT_ID = config.clientId;
  process.env.COGNITO_CLIENT_SECRET = config.clientSecret;
  process.env.AWS_REGION = "us-east-1";
  requestHeaders.set("origin", "https://example.test");
  cookieJar.clear();
  queryUsers.mock.resetCalls();
  revalidatePath.mock.resetCalls();
  logs = [];
  historyUnavailable = false;
  const fixture = {
    profile: patientA.profile,
    status: "ACTIVE",
    startDate: "2024-01-01",
    endDate: null,
    dosage: "Synthetic dose A",
  };
  prescriptions = new Map([
    [prescriptionA, fixture],
    [prescriptionB, { ...fixture, profile: patientB.profile }],
    [sameNamePrescription, { ...fixture, dosage: "Synthetic dose B" }],
  ]);
  const profiles = new Map(
    [patientA, patientB].map(({ id, profile }) => [id, profile]),
  );
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (["begin", "commit", "rollback"].includes(text)) return { rows: [] };
    if (text.startsWith('select "id" from "patient_profiles"')) {
      assert.match(
        text,
        /where "patient_profiles"\."user_id" = \$1 for share$/,
      );
      const profile = profiles.get(String(params[0]));
      return { rows: profile ? [[profile]] : [] };
    }
    if (text.includes('from "prescriptions"') && text.endsWith("for share")) {
      assert.match(
        text,
        /where \("prescriptions"\."id" = \$1 and "prescriptions"\."patient_id" = \$2\)/,
      );
      const prescription = prescriptions.get(String(params[0]));
      return {
        rows:
          prescription?.profile === params[1] && prescription
            ? [
                [
                  params[0],
                  prescription.status,
                  prescription.startDate,
                  prescription.endDate,
                ],
              ]
            : [],
      };
    }
    if (text.startsWith('insert into "medication_logs"')) {
      assert.match(
        text,
        /on conflict \("prescription_id","scheduled_at"\) do nothing/,
      );
      const [prescriptionId, scheduledAt, takenAt, status, notes] = params as [
        string,
        string,
        string | null,
        string,
        string | null,
      ];
      if (
        logs.some(
          (log) =>
            log.prescriptionId === prescriptionId &&
            log.scheduledAt === scheduledAt,
        )
      )
        return { rows: [] };
      const id = uuid(20 + logs.length);
      logs.push({
        id,
        prescriptionId,
        scheduledAt,
        takenAt,
        status,
        notes,
        createdAt: "2024-01-16T12:00:00.000Z",
      });
      return { rows: [[id]] };
    }
    assert.match(text, /from "medication_logs" inner join "prescriptions"/);
    assert.match(
      text,
      /where "patient_profiles"\."user_id" = \$1 order by "medication_logs"\."created_at" desc, "medication_logs"\."id" desc/,
    );
    if (historyUnavailable) throw new Error("Synthetic history outage");
    return {
      rows: logs
        .filter(
          (log) =>
            prescriptions.get(log.prescriptionId)?.profile ===
            profiles.get(String(params[0])),
        )
        .reverse()
        .map((log) => [
          log.id,
          log.prescriptionId,
          "Synthetic medication",
          prescriptions.get(log.prescriptionId)?.dosage,
          "Use the written directions",
          "Synthetic doctor",
          prescriptions.get(log.prescriptionId)?.startDate,
          log.scheduledAt,
          log.takenAt,
          log.status,
          log.notes,
          log.createdAt,
        ]),
    };
  });
});

test("saves all three outcomes with their proper timestamps and refreshes history", async () => {
  signIn(patientA);
  assert.equal((await getSession()).status, "authenticated");
  assert.equal((await readAdherenceHistory(1)).status, "ready");
  assert.deepEqual(await saveAdherence(dose), { status: "saved" });
  assert.deepEqual(await saveAdherence(eveningDose), { status: "saved" });
  assert.deepEqual(
    await saveAdherence({
      ...eveningDose,
      prescriptionId: sameNamePrescription,
      status: "SKIPPED",
    }),
    { status: "saved" },
  );
  assert.deepEqual(
    revalidatePath.mock.calls.map(({ arguments: [path] }) => path),
    Array.from({ length: 3 }, () => [
      "/patient/prescriptions",
      "/patient/dashboard",
    ]).flat(),
  );
  const history = await readAdherenceHistory(1);
  assert.equal(history.status, "ready");
  assert.deepEqual(
    history.rows.map(({ prescriptionId, status, takenAt }) => [
      prescriptionId,
      status,
      takenAt?.toISOString(),
    ]),
    [
      [sameNamePrescription, "SKIPPED", undefined],
      [prescriptionA, "MISSED", undefined],
      [prescriptionA, "TAKEN", "2024-01-15T02:26:00.000Z"],
    ],
  );
  assert.equal(
    history.rows[2].scheduledAt.toISOString(),
    "2024-01-15T02:15:00.000Z",
  );
  assert.equal(history.rows[2].notes, "Synthetic first entry");
  const markup = renderToStaticMarkup(
    await AdherenceHistory({ page: 1, href: () => "/patient/prescriptions" }),
  );
  for (const text of [
    "Scheduled dose",
    "Time taken",
    "Entry recorded",
    "Synthetic dose A",
    "Synthetic dose B",
    "Synthetic first entry",
    'dateTime="2024-01-15T02:26:00.000Z"',
  ]) {
    assert.ok(markup.includes(text), text);
  }
});

test("a repeated scheduled time cannot replace the original entry", async () => {
  signIn(patientA);
  assert.equal((await saveAdherence(dose)).status, "saved");
  assert.match(
    (await saveAdherence({ ...eveningDose, scheduledAt: dose.scheduledAt }))
      .message ?? "",
    /already exists/,
  );
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, "TAKEN");
});

test("isolates patients and rejects clinician and missing-origin requests", async () => {
  signIn(patientA);
  assert.equal((await saveAdherence(dose)).status, "saved");
  signIn(patientB);
  const before = await readAdherenceHistory(1);
  assert.equal(before.status, "ready");
  assert.deepEqual(before.rows, []);
  assert.equal((await saveAdherence(eveningDose)).status, "error");
  assert.equal(
    (await saveAdherence({ ...dose, prescriptionId: prescriptionB })).status,
    "saved",
  );
  signIn(patientA);
  const after = await readAdherenceHistory(1);
  assert.equal(after.status, "ready");
  assert.deepEqual(
    after.rows.map((row) => row.prescriptionId),
    [prescriptionA],
  );
  requestHeaders.delete("origin");
  assert.equal((await saveAdherence(eveningDose)).status, "error");
  requestHeaders.set("origin", "https://example.test");
  signIn(patientA, "DOCTOR");
  assert.equal((await saveAdherence(eveningDose)).status, "error");
  assert.equal((await readAdherenceHistory(1)).status, "forbidden");
  assert.equal(logs.length, 2);
});

test("checks prescription status and inclusive local dates at save time and keeps history", async () => {
  signIn(patientA);
  const prescription = prescriptions.get(prescriptionA);
  assert.ok(prescription);
  prescription.startDate = "2024-01-15";
  prescription.endDate = localPrescriptionDate(timezone);
  assert.equal((await saveAdherence(dose)).status, "saved");
  prescription.status = "CANCELLED";
  assert.equal((await saveAdherence(eveningDose)).status, "error");
  prescription.status = "ACTIVE";
  prescription.endDate = "2024-01-15";
  assert.equal((await saveAdherence(eveningDose)).status, "error");
  prescription.endDate = null;
  prescription.startDate = "2099-01-01";
  assert.equal((await saveAdherence(eveningDose)).status, "error");
  const history = await readAdherenceHistory(1);
  assert.equal(history.status, "ready");
  assert.equal(history.rows.length, 1);
});

test("rejects invalid outcomes, dates, taken-time combinations, and notes", async () => {
  signIn(patientA);
  for (const input of [
    { ...dose, status: "UNKNOWN" },
    { ...eveningDose, status: "TAKEN" },
    { ...dose, status: "SKIPPED" },
    { ...dose, scheduledAt: "2024-02-30T08:00:00.000Z" },
    { ...dose, scheduledAt: "2024-01-15T08:00" },
    { ...dose, scheduledAt: "2023-12-31T08:00:00.000Z" },
    { ...dose, takenAt: "2099-01-01T08:00:00.000Z" },
    { ...dose, notes: "x".repeat(1001) },
    { ...dose, notes: "invalid\0text" },
  ])
    assert.equal((await saveAdherence(input)).status, "error");
  assert.equal(logs.length, 0);
});

test("identifies a future time in either dose field, including later today", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: new Date("2026-12-18T09:27:00Z"),
  });
  signIn(patientA);
  const now = browserInstant("2026-12-18T15:12");
  const laterToday = browserInstant("2026-12-18T15:13");
  assert.deepEqual(await saveAdherence({ ...dose, scheduledAt: laterToday }), {
    status: "error",
    message: "Scheduled dose time must be now or earlier.",
  });
  assert.deepEqual(
    await saveAdherence({ ...dose, scheduledAt: now, takenAt: laterToday }),
    { status: "error", message: "Time taken must be now or earlier." },
  );
  assert.equal(logs.length, 0);
  assert.deepEqual(
    await saveAdherence({ ...dose, scheduledAt: now, takenAt: now }),
    { status: "saved" },
  );
});

test("a Kathmandu device saves exact UTC instants for a UTC account, including a prior UTC day", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: new Date("2026-12-18T12:00:00Z"),
  });
  signIn(patientA);
  const scheduledAt = browserInstant("2026-12-17T00:10");
  const takenAt = browserInstant("2026-12-17T10:54");
  assert.equal(scheduledAt, "2026-12-16T18:25:00.000Z");
  assert.equal(takenAt, "2026-12-17T05:09:00.000Z");
  const prescription = prescriptions.get(prescriptionA);
  assert.ok(prescription);
  prescription.startDate = "2026-12-17";
  assert.deepEqual(await saveAdherence({ ...dose, scheduledAt, takenAt }), {
    status: "error",
    message:
      "Scheduled dose time must fall within the prescription dates in your account’s time zone.",
  });
  assert.deepEqual(
    await saveAdherence({
      ...dose,
      scheduledAt: takenAt,
      takenAt: scheduledAt,
    }),
    {
      status: "error",
      message:
        "Time taken must fall within the prescription dates in your account’s time zone.",
    },
  );
  prescription.startDate = "2026-12-16";
  assert.equal(
    (await saveAdherence({ ...dose, scheduledAt, takenAt })).status,
    "saved",
  );
  const history = await readAdherenceHistory(1);
  assert.equal(history.status, "ready");
  const saved = history.rows[0];
  assert.equal(saved.scheduledAt.toISOString(), scheduledAt);
  assert.equal(saved.takenAt?.toISOString(), takenAt);
  assert.match(
    patientDateTimeFormat(viewerTimezone).format(saved.takenAt ?? 0),
    /10:54:00 AM/,
  );
  assert.match(
    patientDateTimeFormat("America/New_York").format(saved.takenAt ?? 0),
    /12:09:00 AM/,
  );
  const markup = renderToStaticMarkup(
    await AdherenceHistory({ page: 1, href: () => "/patient/prescriptions" }),
  );
  assert.match(markup, /Start date 2026-12-16/);
  assert.match(markup, /dateTime="2026-12-17T05:09:00\.000Z"/);
  assert.doesNotMatch(markup, /10:54:00 AM|5:09:00 AM/);
});

test("renders different states for an empty history and a failed load", async () => {
  signIn(patientA);
  const props = { page: 1, href: () => "/patient/prescriptions" };
  assert.match(
    renderToStaticMarkup(await AdherenceHistory(props)),
    /No doses logged yet/,
  );
  historyUnavailable = true;
  assert.match(
    renderToStaticMarkup(await AdherenceHistory(props)),
    /Adherence history unavailable/,
  );
});
