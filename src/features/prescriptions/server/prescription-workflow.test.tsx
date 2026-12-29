import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { startSession } from "@/features/auth/server/session";
import { epochSeconds } from "@/features/auth/server/session-cookies";
import {
  adminGetUser,
  config,
  cookieJar,
  findUserByCognitoSub,
  getUser,
  initiate,
  issuer,
  listDirectoryUsers,
  listGroups,
  requestHeaders,
  revalidatePath,
  signJwt,
} from "@/features/auth/server/session-test-setup.mjs";
import type { ApplicationRole } from "@/features/authorization/role-policy";
import { getSidebarNavigation } from "@/features/navigation/sidebar-navigation";
import { PrescriptionSummary } from "../components/prescription-details";
import {
  DoctorPatientPrescriptions,
  PatientPrescriptions,
} from "../components/prescription-pages";
import { localPrescriptionDate } from "../prescription-period";
import { savePrescriptionSchema } from "../prescription-schema";
import { savePrescription } from "./prescription-actions";
import {
  readDoctorPrescriptions,
  readPatientPrescriptions,
} from "./prescription-repository";

const uuid = (id: number) =>
  `d1800000-0000-4000-8000-${String(id).padStart(12, "0")}`;
function account(id: number, role: ApplicationRole) {
  return {
    id: uuid(id),
    sub: uuid(id + 10),
    username: `synthetic-${id}`,
    name: `Synthetic account ${id}`,
    role,
  };
}
type Account = ReturnType<typeof account>;
const doctor = account(1, "DOCTOR");
const otherDoctor = account(2, "DOCTOR");
const patientA = account(3, "PATIENT");
const patientB = account(4, "PATIENT");
const nutritionist = account(5, "NUTRITIONIST");
const patients = new Map([
  [uuid(30), patientA],
  [uuid(31), patientB],
]);
const people = [doctor, otherDoctor, patientA, patientB, nutritionist];
const [profileA, profileB] = [...patients.keys()];
const details = {
  medicationName: "Synthetic medication A",
  dosage: "Fixture dose A",
  frequency: "Fixture frequency A",
  instructions: "Fixture instructions A",
  startDate: "2020-01-01",
  endDate: "",
};
const secondDetails = {
  ...details,
  medicationName: "Synthetic medication B",
  dosage: "Fixture dose B",
  frequency: "Fixture frequency B",
  instructions: "",
  startDate: "2099-12-01",
};
const create = { operation: "create", patientId: profileA, details };
const originalVersion = "2026-12-17T12:00:00.123456Z";
const updatedVersion = "2026-12-17T12:05:00.654321Z";
type Stored = {
  id: string;
  patient: string;
  doctor: string;
  fields: unknown[];
  status: string;
  version: string;
};
let actor: Account;
let assignments: Set<string>;
let rows: Stored[];
let transactionStart: Stored[];
let failWrite: boolean;
let failRead: boolean;
let queryUsers: typeof import("@/features/auth/server/session-test-setup.mjs").queryUsers;

function attributes(person: Account) {
  return [
    { Name: "sub", Value: person.sub },
    { Name: "email_verified", Value: "true" },
    { Name: "email", Value: "fixture@example.test" },
  ];
}

async function signIn(person: Account) {
  actor = person;
  cookieJar.clear();
  const claims = { iss: issuer, exp: epochSeconds() + 360, sub: person.sub };
  initiate.mock.mockImplementationOnce(async () => ({
    AuthenticationResult: {
      AccessToken: signJwt({
        ...claims,
        token_use: "access",
        client_id: config.clientId,
        username: person.username,
        scope: "aws.cognito.signin.user.admin",
        "cognito:groups": [person.role],
      }),
      IdToken: signJwt({
        ...claims,
        token_use: "id",
        aud: config.clientId,
        email: "fixture@example.test",
        email_verified: true,
        name: person.name,
      }),
      RefreshToken: "synthetic-refresh",
    },
  }));
  assert.equal(
    (
      await startSession({
        email: "fixture@example.test",
        password: "Synthetic-Password123",
      })
    ).status,
    "authenticated",
  );
}

function activeScope(statement: string, params: unknown[]) {
  const patient = [...patients].find(([id]) => params.includes(id));
  assert.ok(patient);
  assert.match(statement, /"care_assignments"\."revoked_at" is null/);
  assert.ok(
    [
      actor.id,
      actor.sub,
      patient[1].id,
      patient[1].sub,
      "ACTIVE",
      "MEDICAL",
    ].every((value) => params.includes(value)),
  );
  return {
    id: patient[0],
    name: patient[1].name,
    allowed: assignments.has(`${actor.id}/${patient[0]}`),
  };
}

function mockDatabase() {
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text === "begin") {
      transactionStart = structuredClone(rows);
      return { rows: [] };
    }
    if (text === "rollback") {
      rows = transactionStart;
      return { rows: [] };
    }
    if (text === "commit") return { rows: [] };
    if (
      text.startsWith(
        'select "users"."id", "users"."cognito_sub" from "patient_profiles"',
      )
    ) {
      const patient = patients.get(String(params[0]));
      return { rows: patient ? [[patient.id, patient.sub]] : [] };
    }
    if (text.endsWith("for share") && text.includes('"assignment_provider"')) {
      const patient = patients.get(String(params[1]));
      assert.ok(patient);
      assert.ok(
        [actor.id, actor.sub, patient.id, patient.sub].every((value) =>
          params.includes(value),
        ),
      );
      return { rows: [[params[1]]] };
    }
    if (text.endsWith("for share")) {
      assert.match(text, /from "care_assignments"/);
      return { rows: activeScope(text, params).allowed ? [[uuid(50)]] : [] };
    }
    if (text.startsWith('insert into "prescriptions"')) {
      const [patient, doctorId, ...fields] = params;
      assert.equal(doctorId, actor.id);
      assert.match(text, /"reminder_times".*default/);
      const id = uuid(100 + rows.length);
      rows.push({
        id,
        patient: String(patient),
        doctor: String(doctorId),
        fields,
        status: "ACTIVE",
        version: originalVersion,
      });
      if (failWrite) throw new Error("Synthetic write failure");
      return { rows: [[id]] };
    }
    if (text.startsWith('update "prescriptions"')) {
      const patient = activeScope(text, params);
      assert.match(
        text,
        /"prescriptions"\."id" = \$\d+ and "prescriptions"\."doctor_id" = \$\d+/,
      );
      assert.match(
        text,
        /"prescriptions"\."status" = \$\d+ and "prescriptions"\."updated_at" = \$\d+::timestamptz/,
      );
      assert.doesNotMatch(
        text.split(" where ")[0],
        /reminder_times|doctor_id|patient_id/,
      );
      const current = rows.find(
        (row) =>
          row.id === params[7] &&
          row.doctor === actor.id &&
          row.patient === patient.id &&
          row.status === "ACTIVE" &&
          row.version === params.at(-1),
      );
      if (!current || !patient.allowed) return { rows: [] };
      current.fields = params.slice(0, 6);
      current.status = String(params[6]);
      current.version = updatedVersion;
      return { rows: [[current.id]] };
    }
    if (text.startsWith('select "users"."full_name" from "patient_profiles"')) {
      const patient = activeScope(text, params);
      return { rows: patient.allowed ? [[patient.name]] : [] };
    }
    assert.match(text, /from "prescriptions"/);
    if (failRead) throw new Error("Synthetic storage outage");
    if (actor.role === "PATIENT") {
      assert.match(text, /where "patient_profiles"\."user_id" = \$\d+/);
      assert.match(text, /end_date" < \$\d+::date/);
      assert.match(text, /start_date" > \$\d+::date/);
      assert.ok(params.includes(actor.id));
      const visible = rows.filter((row) => patients.get(row.patient) === actor);
      const today = params[0];
      return {
        rows: visible.map((row) => [
          row.id,
          ...row.fields,
          row.status,
          row.version,
          [],
          people.find(({ id }) => id === row.doctor)?.name,
          row.status !== "ACTIVE" ||
          (row.fields[5] && String(row.fields[5]) < String(today))
            ? 2
            : String(row.fields[4]) > String(today)
              ? 1
              : 0,
        ]),
      };
    }
    const patient = activeScope(text, params);
    assert.match(text, /where \("prescriptions"\."doctor_id" = \$\d+/);
    return {
      rows: rows
        .filter(
          (row) =>
            patient.allowed &&
            row.patient === patient.id &&
            row.doctor === actor.id,
        )
        .map((row) => [row.id, ...row.fields, row.status, row.version, []]),
    };
  });
}

beforeEach(async () => {
  ({ queryUsers } = await import(
    "@/features/auth/server/session-test-setup.mjs"
  ));
  for (const fn of [
    adminGetUser,
    findUserByCognitoSub,
    getUser,
    initiate,
    listDirectoryUsers,
    listGroups,
    queryUsers,
    revalidatePath,
  ]) {
    fn.mock.restore();
    fn.mock.resetCalls();
  }
  requestHeaders.set("origin", "https://example.test");
  process.env.AUTH_SESSION_SECRET = "a5".repeat(32);
  process.env.COGNITO_USER_POOL_ID = config.userPoolId;
  process.env.COGNITO_CLIENT_ID = config.clientId;
  process.env.COGNITO_CLIENT_SECRET = config.clientSecret;
  process.env.AWS_REGION = "us-east-1";
  rows = [];
  assignments = new Set([
    `${doctor.id}/${profileA}`,
    `${otherDoctor.id}/${profileB}`,
  ]);
  failWrite = false;
  failRead = false;
  getUser.mock.mockImplementation(async () => ({
    Username: actor.username,
    UserAttributes: attributes(actor),
  }));
  findUserByCognitoSub.mock.mockImplementation(async (sub) => {
    const person = people.find((candidate) => candidate.sub === sub);
    return (
      person && {
        id: person.id,
        cognitoSub: person.sub,
        fullName: person.name,
        timezone: "UTC",
      }
    );
  });
  listDirectoryUsers.mock.mockImplementation(async ({ input }) => ({
    Users: people
      .filter((person) => input.Filter === `sub = "${person.sub}"`)
      .map((person) => ({
        Username: person.username,
        Enabled: true,
        UserStatus: "CONFIRMED",
        Attributes: attributes(person),
      })),
  }));
  adminGetUser.mock.mockImplementation(async ({ input }) => {
    const person = people.find(({ username }) => username === input.Username);
    assert.ok(person);
    return {
      Username: person.username,
      Enabled: true,
      UserStatus: "CONFIRMED",
      UserAttributes: attributes(person),
    };
  });
  listGroups.mock.mockImplementation(async ({ input }) => ({
    Groups: [
      {
        GroupName: people.find(({ username }) => username === input.Username)
          ?.role,
      },
    ],
  }));
  mockDatabase();
});

function edit(row: Stored, overrides?: object) {
  return {
    operation: "edit",
    patientId: row.patient,
    prescriptionId: row.id,
    version: row.version,
    status: "COMPLETED",
    details,
    ...overrides,
  };
}

test("doctor saves separate prescriptions, patient sees their directions, and a permitted edit completes one", async () => {
  await signIn(doctor);
  assert.deepEqual(await savePrescription(create), { status: "saved" });
  assert.deepEqual(
    await savePrescription({ ...create, details: secondDetails }),
    { status: "saved" },
  );
  assert.deepEqual(
    revalidatePath.mock.calls.slice(0, 2).map(({ arguments: [path] }) => path),
    [`/doctor/prescriptions/${profileA}`, "/patient/prescriptions"],
  );
  const saved = await readDoctorPrescriptions(profileA, 1);
  assert.equal(saved.status, "ready");
  if (saved.status === "ready") {
    assert.deepEqual(
      saved.rows.map((row) => [row.medicationName, row.dosage, row.frequency]),
      [
        [details.medicationName, details.dosage, details.frequency],
        [
          secondDetails.medicationName,
          secondDetails.dosage,
          secondDetails.frequency,
        ],
      ],
    );
  }
  const doctorMarkup = renderToStaticMarkup(
    await DoctorPatientPrescriptions({
      params: Promise.resolve({ patientId: profileA }),
      searchParams: Promise.resolve({}),
    }),
  );
  assert.match(doctorMarkup, /value="Fixture dose A"/);
  assert.match(doctorMarkup, /value="Fixture frequency B"/);
  assert.match(doctorMarkup, /value="2099-12-01"/);
  await signIn(patientA);
  const page = await PatientPrescriptions({
    searchParams: Promise.resolve({}),
  });
  const markup = renderToStaticMarkup(page);
  assert.match(markup, /Current prescriptions/);
  assert.match(markup, /Upcoming prescriptions/);
  assert.match(
    markup,
    /Fixture dose A.*Fixture frequency A.*Fixture instructions A/,
  );
  assert.match(
    markup,
    /Fixture dose B.*Fixture frequency B.*No additional instructions/,
  );
  assert.match(markup, /Synthetic account 1/);
  assert.match(markup, /Fixture frequency A.*Log a dose.*Scheduled dose time/);
  assert.equal(markup.match(/Log a dose/g)?.length, 1);
  assert.doesNotMatch(markup, /Save changes|Edit prescription/);
  assert.equal((await savePrescription(edit(rows[0]))).status, "error");

  await signIn(doctor);
  assert.deepEqual(
    await savePrescription(
      edit(rows[0], {
        details: { ...details, instructions: "Updated fixture directions" },
      }),
    ),
    { status: "saved" },
  );
  assert.equal(
    (await savePrescription(edit(rows[0], { status: "ACTIVE" }))).status,
    "error",
  );
  assert.equal(
    (
      await savePrescription(
        edit(rows[1], { status: "CANCELLED", details: secondDetails }),
      )
    ).status,
    "saved",
  );
  await signIn(patientA);
  const updated = renderToStaticMarkup(
    await PatientPrescriptions({ searchParams: Promise.resolve({}) }),
  );
  assert.match(
    updated,
    /Prescription history.*Completed.*Updated fixture directions/,
  );
  assert.match(updated, /Cancelled.*Fixture dose B/);
  assert.doesNotMatch(updated, /Scheduled dose time/);
});

test("binds patient and author for reads and writes, even when the doctor has access to both profiles", async () => {
  await signIn(otherDoctor);
  assert.equal(
    (await savePrescription({ ...create, patientId: profileB })).status,
    "saved",
  );
  await signIn(doctor);
  assert.equal((await savePrescription(create)).status, "saved");
  assert.equal(
    (await savePrescription({ ...create, patientId: profileB })).status,
    "error",
  );
  assert.equal(
    (await readDoctorPrescriptions(profileB, 1)).status,
    "forbidden",
  );
  assignments.add(`${doctor.id}/${profileB}`);
  assert.equal(
    (await savePrescription(edit(rows[1], { patientId: profileB }))).status,
    "error",
  );
  assert.equal((await savePrescription(edit(rows[0]))).status, "error");
  assignments.delete(`${doctor.id}/${profileA}`);
  assert.equal((await savePrescription(edit(rows[1]))).status, "error");
  await signIn(patientB);
  const list = await readPatientPrescriptions(1);
  assert.equal(list.status, "ready");
  if (list.status === "ready")
    assert.deepEqual(
      list.rows.map(({ id }) => id),
      [rows[0].id],
    );
  await signIn(nutritionist);
  assert.equal((await savePrescription(create)).status, "error");
  assert.equal((await readPatientPrescriptions(1)).status, "forbidden");
});

test("rejects invalid fields, IDs, date ranges, operation fields, statuses and missing origin before writing", async () => {
  await signIn(doctor);
  const invalid = [
    { ...create, patientId: "invalid" },
    { ...create, doctorId: doctor.id },
    { ...create, details: { ...details, medicationName: "   " } },
    { ...create, details: { ...details, dosage: "d".repeat(101) } },
    { ...create, details: { ...details, frequency: "f".repeat(151) } },
    { ...create, details: { ...details, medicationName: "m".repeat(256) } },
    { ...create, details: { ...details, startDate: "2026-02-29" } },
    { ...create, details: { ...details, endDate: "2019-12-31" } },
    { ...create, details: { ...details, endDate: "0000-01-02" } },
    {
      ...create,
      operation: "edit",
      prescriptionId: uuid(100),
      version: originalVersion,
      status: "TAKEN",
    },
  ];
  for (const input of invalid)
    assert.equal((await savePrescription(input)).status, "error");
  requestHeaders.delete("origin");
  assert.equal((await savePrescription(create)).status, "error");
  assert.equal(queryUsers.mock.callCount(), 0);
});

test("locks profile then assignment, rolls back a failed save and denies a stale edit", async () => {
  await signIn(doctor);
  failWrite = true;
  assert.equal((await savePrescription(create)).status, "error");
  assert.equal(rows.length, 0);
  assert.equal(revalidatePath.mock.callCount(), 0);
  const statements = queryUsers.mock.calls.map(
    ({ arguments: [query] }) => query.text,
  );
  const begin = statements.indexOf("begin");
  assert.ok(begin >= 0);
  assert.match(statements[begin + 1], /from "patient_profiles".*for share$/);
  assert.match(statements[begin + 2], /from "care_assignments".*for share$/);
  assert.match(statements[begin + 3], /^insert into "prescriptions"/);
  assert.equal(statements[begin + 4], "rollback");
  failWrite = false;
  assert.equal((await savePrescription(create)).status, "saved");
  const stale = edit(rows[0]);
  assert.equal(
    (
      await savePrescription(
        edit(rows[0], { status: "ACTIVE", details: secondDetails }),
      )
    ).status,
    "saved",
  );
  assert.equal((await savePrescription(stale)).status, "error");
  assert.equal(rows[0].fields[0], secondDetails.medicationName);
});

test("patient sees distinct empty and load error states and dates use the saved time zone", async () => {
  await signIn(patientA);
  assert.equal((await readPatientPrescriptions(1)).status, "ready");
  const view = async () =>
    renderToStaticMarkup(
      await PatientPrescriptions({ searchParams: Promise.resolve({}) }),
    );
  assert.match(await view(), /No prescriptions yet/);
  failRead = true;
  assert.match(await view(), /Prescriptions temporarily unavailable/);
  const instant = new Date("2026-12-17T21:00:00Z");
  assert.equal(localPrescriptionDate("Asia/Kathmandu", instant), "2026-12-18");
  assert.equal(localPrescriptionDate("UTC", instant), "2026-12-17");
});

test("prescriptions are available in the doctor and patient navigation only", () => {
  const links = (role: ApplicationRole) =>
    getSidebarNavigation(role)
      .groups.flatMap(({ items }) => items)
      .filter(({ id }) => id === "prescriptions");
  assert.deepEqual(
    links("DOCTOR").map(({ href }) => href),
    ["/doctor/prescriptions"],
  );
  assert.deepEqual(
    links("PATIENT").map(({ href }) => href),
    ["/patient/prescriptions"],
  );
  assert.deepEqual(links("NUTRITIONIST"), []);
  assert.deepEqual(links("ADMIN"), []);
});

test("reminder times are optional, drop blanks, sort, dedupe and reject invalid values", () => {
  const parse = (reminderTimes: unknown) =>
    savePrescriptionSchema.safeParse({
      ...create,
      details: { ...details, reminderTimes },
    });
  const parsed = parse(["20:00", "", "08:00", "20:00"]);
  assert.ok(parsed.success);
  assert.deepEqual(parsed.data.details.reminderTimes, ["08:00", "20:00"]);
  const omitted = savePrescriptionSchema.safeParse(create);
  assert.ok(omitted.success);
  assert.equal(omitted.data.details.reminderTimes, undefined);
  for (const invalid of [
    ["24:00"],
    ["8am"],
    ["08:00", "09:00", "10:00", "11:00", "12:00"],
  ])
    assert.equal(parse(invalid).success, false);

  const markup = renderToStaticMarkup(
    <PrescriptionSummary
      prescription={{
        id: uuid(1),
        medicationName: "Synthetic medication A",
        dosage: "1 tablet",
        frequency: "Twice daily",
        instructions: null,
        startDate: "2099-12-01",
        endDate: null,
        status: "ACTIVE",
        version: originalVersion,
        reminderTimes: ["08:00:00", "20:00:00"],
      }}
    />,
  );
  assert.match(markup, /Daily reminder times[\s\S]*08:00, 20:00/);
});
