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
import {
  DoctorPatientMedicalNotes,
  PatientMedicalFeedback,
} from "../components/medical-note-pages";
import { saveMedicalNote } from "./medical-note-actions";
import {
  readDoctorMedicalNotes,
  readPatientMedicalFeedback,
} from "./medical-note-repository";

const uuid = (id: number) =>
  `d2100000-0000-4000-8000-${String(id).padStart(12, "0")}`;

function account(id: number, role: ApplicationRole) {
  return {
    id: uuid(id),
    sub: uuid(id + 10),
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
const admin = account(6, "ADMIN");
const accounts = [doctor, otherDoctor, patientA, patientB, nutritionist, admin];
const profileA = uuid(30);
const profileB = uuid(31);
const patients = new Map([
  [profileA, patientA],
  [profileB, patientB],
]);
const dbTime = "2026-09-10T12:00:00.000Z";
const privateText = "Synthetic PRIVATE marker 2193";
const sharedText =
  "First synthetic paragraph.\n\n<em>Literal second paragraph</em>";
const input = {
  patientId: profileA,
  title: "Synthetic note",
  content: privateText,
  audience: "private",
};
const searchParams = Promise.resolve({});

type Stored = {
  id: string;
  patientId: string;
  providerId: string;
  title: string;
  content: string;
  visible: boolean;
};
let actor: Account;
let assignments: Set<string>;
let notes: Stored[];
let failHistory: boolean;
let queryUsers: typeof import("@/features/auth/server/session-test-setup.mjs").queryUsers;

function userAttributes(person: Account) {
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
        username: person.name,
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
  const result = await startSession({
    email: "fixture@example.test",
    password: "Synthetic-Password123",
  });
  assert.equal(result.status, "authenticated");
}

function hasAssignment(profileId: string) {
  return assignments.has(`${actor.id}/${profileId}`);
}

function assertAssignmentConditions(sql: string, params: unknown[]) {
  assert.match(sql, /"care_assignments"\."revoked_at" is null/);
  for (const value of [actor.id, "ACTIVE", "MEDICAL"])
    assert.ok(params.includes(value));
}

function mockDatabase() {
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (["begin", "commit", "rollback"].includes(text)) return { rows: [] };
    if (
      text.startsWith(
        'select "users"."id", "users"."cognito_sub" from "patient_profiles"',
      )
    ) {
      const patient = patients.get(String(params[0]));
      return { rows: patient ? [[patient.id, patient.sub]] : [] };
    }
    if (text.endsWith("for share") && text.includes('"assignment_provider"')) {
      const profileId = String(params[1]);
      const patient = patients.get(profileId);
      assert.ok(patient);
      for (const value of [actor.id, actor.sub, patient.id, patient.sub])
        assert.ok(params.includes(value));
      return { rows: [[profileId]] };
    }
    if (text.endsWith("for share")) {
      assert.match(
        text,
        /from "care_assignments" where \("care_assignments"\."patient_id" = \$1/,
      );
      assertAssignmentConditions(text, params);
      return { rows: hasAssignment(String(params[0])) ? [[uuid(40)]] : [] };
    }
    if (text.startsWith('insert into "medical_notes"')) {
      const [patientId, providerId, title, content, visible] = params;
      assert.equal(providerId, actor.id);
      assert.ok(hasAssignment(String(patientId)));
      assert.match(
        text,
        /"created_at", "updated_at"\) values \(default, \$1, \$2, \$3, \$4, \$5, default, default\)/,
      );
      const id = uuid(100 + notes.length);
      notes.push({
        id,
        patientId: String(patientId),
        providerId: String(providerId),
        title: String(title),
        content: String(content),
        visible: visible === true,
      });
      return { rows: [[id]] };
    }
    if (text.startsWith('select "users"."full_name" from "patient_profiles"')) {
      assertAssignmentConditions(text, params);
      const profileId = String(params[0]);
      return {
        rows: hasAssignment(profileId) ? [[patients.get(profileId)?.name]] : [],
      };
    }
    assert.match(text, /from "medical_notes"/);
    if (failHistory) throw new Error("Synthetic database outage");

    const project = (note: Stored) => [
      note.id,
      note.title,
      note.content,
      dbTime,
      accounts.find(({ id }) => id === note.providerId)?.name,
    ];
    if (actor.role === "PATIENT") {
      assert.match(
        text,
        /where \("patient_profiles"\."user_id" = \$1 and "medical_notes"\."visible_to_patient" = \$2\)/,
      );
      assert.deepEqual(params.slice(0, 2), [actor.id, true]);
      const selection = text.split(" from ")[0];
      assert.doesNotMatch(
        selection,
        /patient_id|provider_id|visible_to_patient/,
      );
      return {
        rows: notes
          .filter(
            (note) => note.visible && patients.get(note.patientId) === actor,
          )
          .map(project),
      };
    }
    assertAssignmentConditions(text, params);
    assert.match(
      text,
      /where \("medical_notes"\."provider_id" = \$1 and "medical_notes"\."patient_id" in/,
    );
    assert.equal(params[0], actor.id);
    const profileId = String(params[1]);
    return {
      rows: notes
        .filter(
          (note) =>
            hasAssignment(profileId) &&
            note.patientId === profileId &&
            note.providerId === actor.id,
        )
        .map((note) => [...project(note), note.visible]),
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
  cookieJar.clear();
  requestHeaders.set("origin", "https://example.test");
  Object.assign(process.env, {
    AUTH_SESSION_SECRET: "a5".repeat(32),
    COGNITO_USER_POOL_ID: config.userPoolId,
    COGNITO_CLIENT_ID: config.clientId,
    COGNITO_CLIENT_SECRET: config.clientSecret,
    AWS_REGION: "us-east-1",
  });
  assignments = new Set([
    `${doctor.id}/${profileA}`,
    `${otherDoctor.id}/${profileB}`,
  ]);
  notes = [];
  failHistory = false;
  getUser.mock.mockImplementation(async () => ({
    Username: actor.name,
    UserAttributes: userAttributes(actor),
  }));
  findUserByCognitoSub.mock.mockImplementation(async (sub) => {
    const person = accounts.find((candidate) => candidate.sub === sub);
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
    Users: accounts
      .filter((person) => input.Filter === `sub = "${person.sub}"`)
      .map((person) => ({
        Username: person.name,
        Enabled: true,
        UserStatus: "CONFIRMED",
        Attributes: userAttributes(person),
      })),
  }));
  adminGetUser.mock.mockImplementation(async ({ input }) => {
    const person = accounts.find(({ name }) => name === input.Username);
    assert.ok(person);
    return {
      Username: person.name,
      Enabled: true,
      UserStatus: "CONFIRMED",
      UserAttributes: userAttributes(person),
    };
  });
  listGroups.mock.mockImplementation(async ({ input }) => ({
    Groups: [
      { GroupName: accounts.find(({ name }) => name === input.Username)?.role },
    ],
  }));
  mockDatabase();
});

test("doctor saves private notes and feedback; private content stays out of patient data and markup", async () => {
  await signIn(doctor);
  assert.deepEqual(await saveMedicalNote(input), { status: "saved" });
  assert.deepEqual(
    await saveMedicalNote({
      ...input,
      title: "Shared feedback",
      content: sharedText,
      audience: "patient",
    }),
    { status: "saved" },
  );
  assert.deepEqual(
    revalidatePath.mock.calls.map(({ arguments: [path] }) => path),
    [
      `/doctor/medical-notes/${profileA}`,
      `/doctor/medical-notes/${profileA}`,
      "/patient/medical-feedback",
    ],
  );
  const markup = renderToStaticMarkup(
    await DoctorPatientMedicalNotes({
      params: Promise.resolve({ patientId: profileA }),
      searchParams,
    }),
  );
  assert.match(markup, /New note for Synthetic account 3/);
  assert.match(markup, /Private clinical note[\s\S]*Shared with patient/);
  assert.ok(markup.includes(privateText));
  assert.match(markup, /Synthetic account 1/);
  assert.ok(markup.includes(dbTime));

  await signIn(patientA);
  const response = await readPatientMedicalFeedback(1);
  assert.equal(response.status, "ready");
  if (response.status !== "ready") return;
  assert.deepEqual(
    response.rows.map(({ author, content }) => [author, content]),
    [[doctor.name, sharedText]],
  );
  assert.doesNotMatch(
    JSON.stringify(response),
    /PRIVATE marker 2193|Synthetic note/,
  );
  const patientMarkup = renderToStaticMarkup(
    await PatientMedicalFeedback({ searchParams }),
  );
  assert.match(
    patientMarkup,
    /First synthetic paragraph\.\n\n&lt;em&gt;Literal second paragraph&lt;\/em&gt;/,
  );
  assert.match(patientMarkup, /Shared feedback[\s\S]*Synthetic account 1/);
  assert.doesNotMatch(
    patientMarkup,
    /PRIVATE marker 2193|Synthetic note|Save note/,
  );
});

test("isolates both patients, rejects an unassigned doctor, and keeps other authors out of doctor history", async () => {
  await signIn(otherDoctor);
  assert.deepEqual(
    await saveMedicalNote({
      ...input,
      patientId: profileB,
      title: "Patient B feedback",
      audience: "patient",
    }),
    { status: "saved" },
  );
  await signIn(doctor);
  assert.equal(
    (await saveMedicalNote({ ...input, patientId: profileB })).status,
    "error",
  );
  assert.equal((await readDoctorMedicalNotes(profileB, 1)).status, "forbidden");
  assignments.add(`${doctor.id}/${profileB}`);
  assert.equal(
    (
      await saveMedicalNote({
        ...input,
        patientId: profileB,
        title: "Second B entry",
      })
    ).status,
    "saved",
  );
  const bHistory = await readDoctorMedicalNotes(profileB, 1);
  assert.equal(bHistory.status, "ready");
  if (bHistory.status === "ready")
    assert.deepEqual(
      bHistory.rows.map(({ title }) => title),
      ["Second B entry"],
    );
  await signIn(patientA);
  assert.doesNotMatch(
    renderToStaticMarkup(await PatientMedicalFeedback({ searchParams })),
    /Patient B feedback|Second B entry/,
  );
  await signIn(patientB);
  const bMarkup = renderToStaticMarkup(
    await PatientMedicalFeedback({ searchParams }),
  );
  assert.match(bMarkup, /Patient B feedback/);
  assert.doesNotMatch(bMarkup, /Second B entry/);
});

test("rechecks the exact assignment at save time even when another assignment stays active", async () => {
  await signIn(doctor);
  assignments.add(`${doctor.id}/${profileB}`);
  assert.equal((await readDoctorMedicalNotes(profileA, 1)).status, "ready");
  assignments.delete(`${doctor.id}/${profileA}`);
  assert.equal((await saveMedicalNote(input)).status, "error");
  assert.equal((await readDoctorMedicalNotes(profileA, 1)).status, "forbidden");
  assert.equal(notes.length, 0);
});

test("existing shared nutritionist feedback remains readable; other roles cannot create entries", async () => {
  notes.push({
    id: uuid(90),
    patientId: profileA,
    providerId: nutritionist.id,
    title: "Existing nutrition feedback",
    content: sharedText,
    visible: true,
  });
  for (const person of [patientA, nutritionist, admin]) {
    await signIn(person);
    assert.equal((await saveMedicalNote(input)).status, "error");
    await assert.rejects(readDoctorMedicalNotes(profileA, 1), {
      code: "forbidden",
    });
    if (person !== patientA)
      assert.equal((await readPatientMedicalFeedback(1)).status, "forbidden");
  }
  await signIn(patientA);
  assert.match(
    renderToStaticMarkup(await PatientMedicalFeedback({ searchParams })),
    /Existing nutrition feedback[\s\S]*Synthetic account 5/,
  );
  assert.equal(notes.length, 1);
});

test("enforces the server fields, request origin, and read-only history", async () => {
  await signIn(doctor);
  const invalid = [
    { title: " \n\t " },
    { title: "x".repeat(201) },
    { content: " \n\t " },
    { content: "invalid\0text" },
    { patientId: "invalid" },
    { audience: undefined },
    { providerId: otherDoctor.id },
    { createdAt: dbTime },
    { operation: "edit", noteId: uuid(100) },
  ];
  for (const overrides of invalid)
    assert.equal(
      (await saveMedicalNote({ ...input, ...overrides })).status,
      "error",
    );
  requestHeaders.delete("origin");
  assert.equal((await saveMedicalNote(input)).status, "error");
  assert.equal(notes.length, 0);
  requestHeaders.set("origin", "https://example.test");
  assert.equal(
    (await saveMedicalNote({ ...input, title: "📘".repeat(200) })).status,
    "saved",
  );
  const original = notes[0];
  assert.equal(
    (
      await saveMedicalNote({
        ...input,
        operation: "edit",
        noteId: original.id,
        content: "Replacement",
      })
    ).status,
    "error",
  );
  assert.deepEqual(notes, [original]);
});

test("an empty history and an unavailable history render distinct responses", async () => {
  await signIn(patientA);
  assert.match(
    renderToStaticMarkup(await PatientMedicalFeedback({ searchParams })),
    /No entries on this page/,
  );
  failHistory = true;
  const markup = renderToStaticMarkup(
    await PatientMedicalFeedback({ searchParams }),
  );
  assert.match(markup, /History temporarily unavailable/);
  assert.doesNotMatch(markup, /No entries/);
});
