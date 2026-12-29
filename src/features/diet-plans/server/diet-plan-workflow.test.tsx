import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { GET as getNotificationFeed } from "@/app/api/notifications/route";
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
  refresh,
  requestHeaders,
  revalidatePath,
  signJwt,
} from "@/features/auth/server/session-test-setup.mjs";
import type { ApplicationRole } from "@/features/authorization/role-policy";
import { getSidebarNavigation } from "@/features/navigation/sidebar-navigation";
import { NotificationFeedProvider } from "@/features/notifications/components/notification-feed-provider";
import { NotificationInbox } from "@/features/notifications/components/notification-inbox";
import { changeNotification } from "@/features/notifications/server/notification-actions";
import { readMyNotifications } from "@/features/notifications/server/notification-repository";
import { calendarDateInZone } from "@/shared/lib/patient-date-time";
import {
  AssignedPatientDietPlans,
  PatientDietPlans,
} from "../components/diet-plan-pages";
import { saveDietPlan } from "./diet-plan-actions";
import {
  readAssignedPatientDietPlans,
  readPatientDietPlans,
} from "./diet-plan-repository";

const uuid = (n: number) =>
  `d2000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const timezone = "Pacific/Kiritimati";
function account(n: number, role: ApplicationRole) {
  return {
    id: uuid(n),
    sub: uuid(n + 10),
    name: `Synthetic person ${n}`,
    role,
  };
}
const author = account(1, "NUTRITIONIST");
const colleague = account(2, "NUTRITIONIST");
const patientA = account(3, "PATIENT");
const patientB = account(4, "PATIENT");
const people = [author, colleague, patientA, patientB];
const profileA = uuid(30);
const profileB = uuid(31);
const patients = new Map([
  [profileA, patientA],
  [profileB, patientB],
]);
const version = "2026-12-17T12:00:00.123456Z";
const newVersion = "2026-12-17T12:01:00.654321Z";
const details = {
  title: "Synthetic plan A",
  description: "Synthetic guidance",
  dailyCalorieTarget: "1500.25",
  dailyCarbTargetG: "0",
  startDate: "2020-01-01",
  endDate: "",
};
const breakfast = {
  foodName: "Synthetic oats",
  dayNumber: "1",
  mealType: "BREAKFAST",
  portion: "1 cup",
  calories: "100",
  carbohydratesG: "25",
  proteinG: "",
  fatG: "",
  instructions: "Synthetic preparation",
};
const dinner = {
  ...breakfast,
  foodName: "Synthetic dinner",
  mealType: "DINNER",
  dayNumber: "2",
};
const create = {
  operation: "create",
  patientId: profileA,
  status: "DRAFT",
  details,
  items: [dinner, breakfast],
};

type PlanRow = {
  id: string;
  patient: unknown;
  author: unknown;
  values: unknown[];
  version: string;
};
type ItemRow = { id: string; plan: unknown; values: unknown[] };
type NoticeRow = {
  id: string;
  userId: string;
  key: string;
  status: string;
  createdAt: string;
  readAt: string | null;
  dismissedAt?: string;
  message?: string;
};
type Storage = { plans: PlanRow[]; items: ItemRow[]; notices: NoticeRow[] };
let storage: Storage;
let beforeTransaction: Storage;
let actor: typeof author;
let assignments: Set<string>;
let failItem: boolean;
let failRead: boolean;
let failNotification: boolean;
let queryUsers: typeof import("@/features/auth/server/session-test-setup.mjs").queryUsers;
const noResults = { rows: [] };
const searchParams = Promise.resolve({});

function attributes(person: typeof author) {
  return [
    { Name: "sub", Value: person.sub },
    { Name: "email_verified", Value: "true" },
    { Name: "email", Value: "synthetic@example.test" },
  ];
}

async function signIn(person: typeof author) {
  actor = person;
  cookieJar.clear();
  const claims = { iss: issuer, sub: person.sub, exp: epochSeconds() + 360 };
  initiate.mock.mockImplementationOnce(async () => ({
    AuthenticationResult: {
      AccessToken: signJwt({
        ...claims,
        token_use: "access",
        client_id: config.clientId,
        username: person.id,
        scope: "aws.cognito.signin.user.admin",
        "cognito:groups": [person.role],
      }),
      IdToken: signJwt({
        ...claims,
        token_use: "id",
        aud: config.clientId,
        email: "synthetic@example.test",
        email_verified: true,
        name: person.name,
      }),
      RefreshToken: "synthetic-refresh",
    },
  }));
  assert.equal(
    (
      await startSession({
        email: "synthetic@example.test",
        password: "Synthetic-Password123",
      })
    ).status,
    "authenticated",
  );
}

function scopedPatient(text: string, params: unknown[]) {
  const patient = [...patients].find(([id]) => params.includes(id));
  assert.ok(patient);
  assert.match(text, /"care_assignments"\."revoked_at" is null/);
  assert.ok(
    [
      actor.id,
      actor.sub,
      patient[1].id,
      patient[1].sub,
      "NUTRITION",
      "ACTIVE",
    ].every((value) => params.includes(value)),
  );
  return {
    id: patient[0],
    name: patient[1].name,
    allowed: assignments.has(`${actor.id}/${patient[0]}`),
  };
}

function readPlanRows(text: string, params: unknown[]) {
  assert.match(
    text,
    /left join "diet_plan_items" on "diet_plan_items"\."diet_plan_id" = "plans"\."id"/,
  );
  assert.match(
    text,
    /order by .*"diet_plan_items"\."day_number", "diet_plan_items"\."meal_type"/,
  );
  if (failRead) throw new Error("Synthetic read failure");
  const today = actor.role === "PATIENT" ? calendarDateInZone(timezone) : null;
  let visible: PlanRow[];
  if (today) {
    assert.match(text, /"diet_plans"\."status" <> \$\d+/);
    assert.match(text, /"patient_profiles"\."user_id" = \$\d+/);
    assert.match(text, /end_date" < \$\d+::date/);
    assert.ok(params.includes(today));
    assert.ok(params.includes(actor.id));
    assert.ok(params.includes("DRAFT"));
    visible = storage.plans.filter(
      (row) =>
        patients.get(String(row.patient)) === actor &&
        row.values[6] !== "DRAFT",
    );
  } else {
    const patient = scopedPatient(text, params);
    assert.match(text, /"diet_plans"\."nutritionist_id" = \$\d+/);
    visible = storage.plans.filter(
      (row) =>
        patient.allowed &&
        row.patient === patient.id &&
        row.author === actor.id,
    );
  }
  return {
    rows: visible.flatMap((plan) => {
      const [, , , , startDate, endDate, status] = plan.values;
      const period =
        today === null
          ? null
          : status !== "ACTIVE" || (endDate && String(endDate) < today)
            ? 2
            : String(startDate) > today
              ? 1
              : 0;
      const fields = [
        plan.id,
        ...plan.values,
        plan.version,
        people.find(({ id }) => id === plan.author)?.name,
        period,
      ];
      const items = storage.items
        .filter((item) => item.plan === plan.id)
        .sort((a, b) => Number(a.values[0]) - Number(b.values[0]));
      return items.length
        ? items.map((item) => [...fields, item.id, ...item.values])
        : [[...fields, ...Array(10).fill(null)]];
    }),
  };
}

function mockPostgres() {
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text === "begin") {
      beforeTransaction = structuredClone(storage);
      return noResults;
    }
    if (text === "rollback") {
      storage = beforeTransaction;
      return noResults;
    }
    if (text === "commit") return noResults;
    if (
      text.startsWith(
        'select "users"."id", "users"."cognito_sub" from "patient_profiles"',
      )
    ) {
      const patient = patients.get(String(params[0]));
      return patient ? { rows: [[patient.id, patient.sub]] } : noResults;
    }
    if (text.endsWith("for share") && text.includes('"assignment_provider"')) {
      const patient = patients.get(String(params[1]));
      assert.ok(patient);
      assert.ok(
        [patient.id, patient.sub, actor.id, actor.sub].every((value) =>
          params.includes(value),
        ),
      );
      return { rows: [[params[1]]] };
    }
    if (text.endsWith("for share")) {
      assert.match(text, /from "care_assignments"/);
      return scopedPatient(text, params).allowed
        ? { rows: [[uuid(50)]] }
        : noResults;
    }
    if (text.startsWith('select "users"."full_name" from "patient_profiles"')) {
      const patient = scopedPatient(text, params);
      return patient.allowed ? { rows: [[patient.name]] } : noResults;
    }
    if (text.startsWith('insert into "diet_plans"')) {
      const [patient, authorId, ...values] = params;
      assert.equal(authorId, actor.id);
      const id = uuid(100 + storage.plans.length);
      storage.plans.push({ id, patient, author: authorId, values, version });
      return { rows: [[id]] };
    }
    const lockingPlan = text.startsWith('select "status" from "diet_plans"');
    if (lockingPlan || text.startsWith('update "diet_plans"')) {
      const patient = scopedPatient(text, params);
      assert.match(
        text,
        /"diet_plans"\."id" = \$\d+ and "diet_plans"\."nutritionist_id" = \$\d+/,
      );
      const statusFilter = text.match(/"diet_plans"\."status" in \(([^)]+)\)/);
      assert.ok(statusFilter);
      assert.match(text, /"diet_plans"\."updated_at" = \$\d+::timestamptz/);
      const writableStatuses = statusFilter[1]
        .split(", ")
        .map((placeholder) => params[Number(placeholder.slice(1)) - 1]);
      const plan = storage.plans.find(
        (row) =>
          row.id === params[lockingPlan ? 0 : 7] &&
          row.author === params[lockingPlan ? 1 : 8] &&
          row.patient === patient.id &&
          row.version === params.at(-1) &&
          writableStatuses.includes(row.values[6]),
      );
      if (!plan || !patient.allowed) return noResults;
      if (lockingPlan) {
        assert.match(text, /for update$/);
        return { rows: [[plan.values[6]]] };
      }
      plan.values = params.slice(0, 7);
      plan.version = newVersion;
      return { rows: [[plan.id]] };
    }
    if (text.startsWith('insert into "diet_plan_items"')) {
      for (let index = 0; index < params.length; index += 10) {
        const id = uuid(200 + storage.items.length);
        storage.items.push({
          id,
          plan: params[index],
          values: params.slice(index + 1, index + 10),
        });
        if (failItem) throw new Error("Synthetic item write failure");
      }
      return noResults;
    }
    if (text.startsWith('update "diet_plan_items"')) {
      assert.match(
        text,
        /"diet_plan_items"\."id" = \$\d+ and "diet_plan_items"\."diet_plan_id" = \$\d+/,
      );
      const item = storage.items.find(
        (row) => row.id === params[9] && row.plan === params[10],
      );
      if (!item) return noResults;
      item.values = params.slice(0, 9);
      if (failItem) throw new Error("Synthetic item write failure");
      return { rows: [[item.id]] };
    }
    if (text.startsWith('insert into "notifications"')) {
      assert.match(text, /on conflict \("deduplication_key"\) do nothing/);
      assert.match(text, /now\(\)/);
      const [userId, type, title, message, status, key] = params.map(String);
      assert.equal(type, "DIET_PLAN_UPDATE");
      assert.equal(title, "Diet plan update");
      assert.equal(message, "A diet plan has been published for you.");
      assert.equal(status, "SENT");
      const plan = storage.plans.find(
        ({ id }) => key === `diet-plan-published:${id}`,
      );
      assert.equal(plan?.values[6], "ACTIVE");
      assert.equal(userId, patients.get(String(plan?.patient))?.id);
      if (!storage.notices.some((notice) => notice.key === key))
        storage.notices.push({
          id: uuid(300 + storage.notices.length),
          userId,
          key,
          status,
          createdAt: version,
          readAt: null,
        });
      if (failNotification)
        throw new Error("Synthetic notification write failure");
      return noResults;
    }
    if (
      /^(begin isolation level repeatable read read only|commit|rollback)$/.test(
        text,
      )
    ) {
      return noResults;
    }
    if (text.includes('from "notifications"')) {
      assert.match(text, /"user_id" = \$1 and "notifications"\."status" = \$2/);
      assert.match(text, /"notifications"\."dismissed_at" is null/);
      assert.equal(params[0], actor.id);
      assert.equal(params[1], "SENT");
      const visible = storage.notices.filter(
        (row) =>
          row.userId === params[0] &&
          row.status === params[1] &&
          !row.dismissedAt &&
          (!text.includes("not coalesce(starts_with") ||
            !row.key.startsWith("dms-app:USER_FIRST_LOGIN:")),
      );
      if (text.startsWith("select count(*)")) {
        assert.match(text, /"notifications"\."read_at" is null/);
        return {
          rows: [[String(visible.filter(({ readAt }) => !readAt).length)]],
        };
      }
      assert.match(
        text,
        /order by "notifications"\."created_at" desc, "notifications"\."id" desc/,
      );
      assert.doesNotMatch(text, /"title"/);
      if (actor.role !== "ADMIN") assert.doesNotMatch(text, /"message"/);
      return {
        rows: visible
          .sort(
            (a, b) =>
              b.createdAt.localeCompare(a.createdAt) ||
              b.id.localeCompare(a.id),
          )
          .slice(
            Number(params[3] ?? 0),
            Number(params[3] ?? 0) + Number(params[2]),
          )
          .map(({ id, createdAt, readAt, key, message }) => [
            id,
            key.startsWith("diet-plan-published:")
              ? "DIET_PLAN_UPDATE"
              : "SYSTEM",
            createdAt,
            readAt,
            key,
            actor.role === "ADMIN" &&
            key.startsWith("dms-app:USER_FIRST_LOGIN:")
              ? message
              : null,
          ]),
      };
    }
    if (text.startsWith('update "notifications"')) {
      assert.match(text, /"user_id" = \$1 and "notifications"\."status" = \$2/);
      assert.match(text, /"notifications"\."dismissed_at" is null/);
      assert.equal(params[0], actor.id);
      assert.equal(params[1], "SENT");
      const visible = storage.notices.filter(
        (row) =>
          row.userId === params[0] &&
          row.status === params[1] &&
          !row.dismissedAt &&
          (!text.includes("not coalesce(starts_with") ||
            !row.key.startsWith("dms-app:USER_FIRST_LOGIN:")),
      );
      if (params.length === 2) {
        assert.match(text, /set "read_at" = now\(\).*"read_at" is null/);
        for (const notice of visible) notice.readAt ??= newVersion;
        return noResults;
      }
      assert.match(text, /"id" = \$3\) returning "id"/);
      const notice = visible.find((row) => row.id === params[2]);
      if (text.includes('set "dismissed_at"')) {
        assert.match(text, /set "dismissed_at" = now\(\)/);
        if (notice) notice.dismissedAt = newVersion;
      } else {
        assert.match(
          text,
          /set "read_at" = coalesce\("notifications"\."read_at", now\(\)\)/,
        );
        if (notice) notice.readAt ??= newVersion;
      }
      return { rows: notice ? [[notice.id]] : [] };
    }
    assert.match(text, /from "diet_plans"/);
    return readPlanRows(text, params);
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
    refresh,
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
  storage = { plans: [], items: [], notices: [] };
  assignments = new Set([
    `${author.id}/${profileA}`,
    `${author.id}/${profileB}`,
  ]);
  failItem = false;
  failRead = false;
  failNotification = false;
  getUser.mock.mockImplementation(async () => ({
    Username: actor.id,
    UserAttributes: attributes(actor),
  }));
  findUserByCognitoSub.mock.mockImplementation(async (sub) => {
    const person = people.find((candidate) => candidate.sub === sub);
    return (
      person && {
        id: person.id,
        cognitoSub: sub,
        fullName: person.name,
        timezone,
      }
    );
  });
  listDirectoryUsers.mock.mockImplementation(async ({ input }) => ({
    Users: people
      .filter(({ sub }) => input.Filter === `sub = "${sub}"`)
      .map((person) => ({
        Username: person.id,
        Enabled: true,
        UserStatus: "CONFIRMED",
        Attributes: attributes(person),
      })),
  }));
  adminGetUser.mock.mockImplementation(async ({ input }) => {
    const person = people.find(({ id }) => id === input.Username);
    assert.ok(person);
    return {
      Username: person.id,
      Enabled: true,
      UserStatus: "CONFIRMED",
      UserAttributes: attributes(person),
    };
  });
  listGroups.mock.mockImplementation(async ({ input }) => ({
    Groups: [
      {
        GroupName:
          input.Username === actor.id
            ? actor.role
            : people.find(({ id }) => id === input.Username)?.role,
      },
    ],
  }));
  mockPostgres();
});

function edit(plan: PlanRow, items: unknown[] = []) {
  return {
    ...create,
    operation: "edit",
    planId: plan.id,
    version: plan.version,
    status: "ACTIVE",
    items,
  };
}

test("reads back a draft with ordered items, prefills the edit form, and shares an active plan", async () => {
  await signIn(author);
  const today = calendarDateInZone(timezone);
  const form = {
    ...create,
    details: { ...details, startDate: today, endDate: today },
  };
  assert.deepEqual(
    await saveDietPlan(form),
    { status: "saved" },
    queryUsers.mock.calls
      .map(({ arguments: [query] }) => query.text)
      .join("\n"),
  );
  assert.deepEqual(
    revalidatePath.mock.calls.map(({ arguments: args }) => args[0]),
    [
      `/nutritionist/diet-plans/${profileA}`,
      "/patient/diet-plans",
      "/nutritionist/dashboard",
    ],
  );
  const result = await readAssignedPatientDietPlans(profileA, 1);
  assert.equal(result.status, "ready");
  assert.deepEqual(
    result.rows[0].items.map(({ foodName }) => foodName),
    [breakfast.foodName, dinner.foodName],
  );
  const markup = renderToStaticMarkup(
    await AssignedPatientDietPlans({
      params: Promise.resolve({ patientId: profileA }),
      searchParams,
    }),
  );
  assert.match(markup, /value="Synthetic oats"/);
  assert.match(markup, /value="1 cup"/);
  assert.ok(markup.includes(`value="${today}"`));
  assert.match(markup, /Synthetic guidance<\/textarea>/);

  await signIn(patientA);
  assert.match(
    renderToStaticMarkup(await PatientDietPlans({ searchParams })),
    /No diet plans yet/,
  );
  assert.equal((await saveDietPlan(create)).status, "error");
  await signIn(author);
  const itemId = result.rows[0].items[0].id;
  assert.deepEqual(
    await saveDietPlan({
      ...edit(storage.plans[0], [{ ...breakfast, itemId, portion: "2 cups" }]),
      details: form.details,
    }),
    { status: "saved" },
  );
  await signIn(patientA);
  const patientMarkup = renderToStaticMarkup(
    await PatientDietPlans({ searchParams }),
  );
  assert.match(patientMarkup, /Current today/);
  assert.match(patientMarkup, /2 cups/);
  assert.match(patientMarkup, /Synthetic dinner/);
  assert.match(patientMarkup, /1500.25 kcal/);
  assert.doesNotMatch(patientMarkup, /Save changes|Log a meal/);
  assert.ok(
    queryUsers.mock.calls.every(
      ({ arguments: [query] }) => !query.text.includes('"meal_logs"'),
    ),
  );
});

test("isolates two patients, denies an unassigned nutritionist, and enforces authorship", async () => {
  await signIn(author);
  assert.equal(
    (await saveDietPlan({ ...create, status: "ACTIVE" })).status,
    "saved",
  );
  assert.equal(
    (
      await saveDietPlan({
        ...create,
        patientId: profileB,
        status: "ACTIVE",
        details: { ...details, title: "Synthetic plan B" },
      })
    ).status,
    "saved",
  );
  const [first, second] = storage.plans;
  assert.equal((await saveDietPlan(edit(second))).status, "error");
  for (const [person, ownId] of [
    [patientA, first.id],
    [patientB, second.id],
  ] as const) {
    await signIn(person);
    const result = await readPatientDietPlans(1);
    assert.equal(result.status, "ready");
    assert.deepEqual(
      result.rows.map(({ id }) => id),
      [ownId],
    );
  }
  await signIn(colleague);
  assert.equal(
    (await readAssignedPatientDietPlans(profileA, 1)).status,
    "forbidden",
  );
  assert.equal((await saveDietPlan(create)).status, "error");
  assignments.add(`${colleague.id}/${profileA}`);
  const assigned = await readAssignedPatientDietPlans(profileA, 1);
  assert.equal(assigned.status, "ready");
  assert.equal(assigned.rows.length, 0);
  assert.equal((await saveDietPlan(edit(first))).status, "error");
});

test("rejects invalid dates, nutrition amounts, unsupported transitions, and missing origin", async () => {
  await signIn(author);
  for (const invalid of [
    { ...create, details: { ...details, startDate: "2026-02-29" } },
    { ...create, details: { ...details, startDate: "0000-01-01" } },
    { ...create, details: { ...details, endDate: "2019-12-31" } },
    { ...create, details: { ...details, dailyCalorieTarget: "0.00" } },
    { ...create, items: [{ ...breakfast, dayNumber: "0" }] },
    { ...create, items: [{ ...breakfast, proteinG: "1000000" }] },
    { ...create, status: "CANCELLED" },
  ]) {
    assert.equal((await saveDietPlan(invalid)).status, "error");
  }
  requestHeaders.delete("origin");
  assert.equal((await saveDietPlan(create)).status, "error");
  assert.equal(queryUsers.mock.callCount(), 0);
});

test("reports date-range errors by field and accepts corrected new and existing drafts with meal items", async () => {
  await signIn(author);
  const lunch = {
    ...dinner,
    foodName: "Synthetic lunch",
    mealType: "LUNCH",
  };
  const draft = { ...create, items: [breakfast, lunch, dinner] };
  const rangeError = "The end date must be on or after the start date.";
  const dateError = {
    status: "error",
    message: rangeError,
    fieldErrors: { "details.endDate": rangeError },
  };
  const invalidDetails = { ...details, endDate: "2019-12-31" };
  assert.deepEqual(
    await saveDietPlan({ ...draft, details: invalidDetails }),
    dateError,
  );
  assert.deepEqual(
    await saveDietPlan({
      ...draft,
      details: { ...invalidDetails, title: " " },
      items: [breakfast, { ...lunch, foodName: " " }, dinner],
    }),
    {
      status: "error",
      message: "Enter the plan title.",
      fieldErrors: {
        "details.title": "Enter the plan title.",
        "details.endDate": rangeError,
        "items.1.foodName": "Enter the food name.",
      },
    },
  );
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.deepEqual(
    await saveDietPlan({
      ...draft,
      details: { ...details, endDate: details.startDate },
    }),
    { status: "saved" },
  );

  const before = structuredClone(storage);
  const revision = {
    ...edit(
      storage.plans[0],
      draft.items.map((item, index) => ({
        ...item,
        itemId: storage.items[index].id,
        instructions: "Updated synthetic instructions",
      })),
    ),
    status: "DRAFT",
  };
  assert.deepEqual(
    await saveDietPlan({ ...revision, details: invalidDetails }),
    dateError,
  );
  assert.deepEqual(storage, before);
  assert.deepEqual(
    await saveDietPlan({
      ...revision,
      details: { ...details, endDate: "2020-01-02" },
    }),
    { status: "saved" },
  );
  const result = await readAssignedPatientDietPlans(profileA, 1);
  assert.equal(result.status, "ready");
  assert.equal(result.rows[0].endDate, "2020-01-02");
  assert.deepEqual(
    result.rows[0].items.map(({ foodName, instructions }) => [
      foodName,
      instructions,
    ]),
    [breakfast, lunch, dinner].map(({ foodName }) => [
      foodName,
      "Updated synthetic instructions",
    ]),
  );
});

test("rolls back on failed item inserts, item updates, and a foreign-plan item ID", async () => {
  await signIn(author);
  failItem = true;
  assert.equal((await saveDietPlan(create)).status, "error");
  assert.equal(storage.plans.length, 0);
  assert.equal(storage.items.length, 0);
  assert.equal(revalidatePath.mock.callCount(), 0);
  failItem = false;
  assert.equal((await saveDietPlan(create)).status, "saved");
  assert.equal(
    (await saveDietPlan({ ...create, patientId: profileB })).status,
    "saved",
  );
  const [plan] = storage.plans;
  const local = {
    ...dinner,
    itemId: storage.items[0].id,
    foodName: "Unsaved change",
  };
  const foreign = { ...dinner, itemId: storage.items[2].id };
  const original = structuredClone(storage);
  assert.equal(
    (await saveDietPlan(edit(plan, [local, foreign]))).status,
    "error",
  );
  assert.deepEqual(storage, original);
  failItem = true;
  assert.equal(
    (await saveDietPlan(edit(storage.plans[0], [local]))).status,
    "error",
  );
  assert.deepEqual(storage, original);
  assert.equal(
    queryUsers.mock.calls.filter(
      ({ arguments: [query] }) => query.text === "rollback",
    ).length,
    3,
  );
});

test("checks assignment before save, rejects a concurrent stale edit, and preserves history", async () => {
  await signIn(author);
  assert.equal(
    (await saveDietPlan({ ...create, status: "ACTIVE" })).status,
    "saved",
  );
  assert.equal(
    (await readAssignedPatientDietPlans(profileA, 1)).status,
    "ready",
  );
  const previous = edit(storage.plans[0]);
  assignments.delete(`${author.id}/${profileA}`);
  queryUsers.mock.resetCalls();
  assert.equal((await saveDietPlan(previous)).status, "error");
  const statements = queryUsers.mock.calls.map(
    ({ arguments: [query] }) => query.text,
  );
  const profileLock = statements.findIndex(
    (text) =>
      text.includes('"assignment_provider"') && text.endsWith("for share"),
  );
  const assignmentLock = statements.findIndex(
    (text) =>
      text.includes('from "care_assignments"') && text.endsWith("for share"),
  );
  assert.ok(profileLock >= 0 && profileLock < assignmentLock);
  assert.ok(!statements.some((text) => text.startsWith('update "diet_plans"')));
  assignments.add(`${author.id}/${profileA}`);
  assert.equal((await saveDietPlan(previous)).status, "saved");
  assert.equal((await saveDietPlan(previous)).status, "error");
  assert.equal(
    (await saveDietPlan({ ...edit(storage.plans[0]), status: "DRAFT" })).status,
    "error",
  );
  storage.plans[0].values[6] = "COMPLETED";
  assert.equal((await saveDietPlan(edit(storage.plans[0]))).status, "error");
  await signIn(patientA);
  assert.match(
    renderToStaticMarkup(await PatientDietPlans({ searchParams })),
    /Diet plan history/,
  );
  failRead = true;
  assert.match(
    renderToStaticMarkup(await PatientDietPlans({ searchParams })),
    /temporarily unavailable/,
  );
});

test("patients see open-ended, upcoming, and expired plans without meal items", async () => {
  await signIn(author);
  for (const fixture of [
    { title: "Open-ended plan", startDate: "2020-01-01", endDate: "" },
    { title: "Upcoming plan", startDate: "2099-03-01", endDate: "" },
    { title: "Expired plan", startDate: "2020-01-01", endDate: "2020-01-07" },
  ]) {
    assert.equal(
      (
        await saveDietPlan({
          ...create,
          status: "ACTIVE",
          details: { ...details, ...fixture },
          items: [],
        })
      ).status,
      "saved",
    );
  }
  await signIn(patientA);
  const result = await readPatientDietPlans(1);
  assert.equal(result.status, "ready");
  assert.deepEqual(
    result.rows.map(({ title, period, items, startDate }) => ({
      title,
      period,
      items,
      startDate,
    })),
    [
      {
        title: "Open-ended plan",
        period: 0,
        items: [],
        startDate: "2020-01-01",
      },
      { title: "Upcoming plan", period: 1, items: [], startDate: "2099-03-01" },
      { title: "Expired plan", period: 2, items: [], startDate: "2020-01-01" },
    ],
  );
});

test("diet plan navigation is enabled only for the patient and nutritionist", () => {
  for (const [role, href] of [
    ["PATIENT", "/patient/diet-plans"],
    ["NUTRITIONIST", "/nutritionist/diet-plans"],
    ["DOCTOR", undefined],
    ["ADMIN", undefined],
  ] as const) {
    const route = getSidebarNavigation(role)
      .groups.flatMap(({ items }) => items)
      .find(({ id }) => id === "diet-plans");
    assert.equal(route?.href, href);
  }
});

test("a draft publication commits one notice for its patient and a second plan is a new event", async () => {
  await signIn(author);
  assert.equal((await saveDietPlan(create)).status, "saved");
  assert.equal(storage.notices.length, 0);
  const publish = edit(storage.plans[0]);
  const beforePublish = structuredClone(storage);

  failItem = true;
  assert.equal(
    (await saveDietPlan({ ...publish, items: [breakfast] })).status,
    "error",
  );
  assert.deepEqual(storage, beforePublish);
  failItem = false;
  failNotification = true;
  assert.equal((await saveDietPlan(publish)).status, "error");
  assert.deepEqual(storage, beforePublish);

  failNotification = false;
  assert.equal((await saveDietPlan(publish)).status, "saved");
  assert.equal((await saveDietPlan(publish)).status, "error");
  assert.equal((await saveDietPlan(edit(storage.plans[0]))).status, "saved");
  assert.equal(storage.notices.length, 1);
  assert.equal(storage.notices[0].userId, patientA.id);

  assert.equal((await saveDietPlan(create)).status, "saved");
  assert.equal((await saveDietPlan(edit(storage.plans[1]))).status, "saved");
  assert.equal(storage.notices.length, 2);
  assert.notEqual(storage.notices[0].key, storage.notices[1].key);
});

async function renderNotificationInbox() {
  return renderToStaticMarkup(
    <NotificationFeedProvider enabled initialFeed={null}>
      {await NotificationInbox({ searchParams })}
    </NotificationFeedProvider>,
  );
}

test("the inbox and read action isolate recipients and retain the original read timestamp", async () => {
  await signIn(author);
  for (const [index, patientId] of [profileA, profileB, profileA].entries()) {
    assert.equal(
      (await saveDietPlan({ ...create, patientId })).status,
      "saved",
    );
    assert.equal(
      (await saveDietPlan({ ...edit(storage.plans[index]), patientId })).status,
      "saved",
    );
  }
  const [first, other, latest] = storage.notices;
  const pending = {
    ...first,
    id: uuid(400),
    status: "PENDING",
    key: "pending",
  };
  storage.notices.push(pending);
  const mark = (id: string) => changeNotification({ type: "read", id });

  await signIn(patientA);
  const initial = await readMyNotifications(1);
  assert.equal(initial.status, "ready");
  assert.deepEqual(
    initial.inbox.items.map(({ id }) => id),
    [latest.id, first.id],
  );
  const unread = await renderNotificationInbox();
  assert.match(unread, /Diet plan update/);
  assert.match(unread, /<time datetime=/i);
  assert.doesNotMatch(unread, /Synthetic plan|Synthetic guidance/);
  assert.equal(unread.match(/>Unread</g)?.length, 2);

  assert.equal(await mark(other.id), false);
  assert.equal(await mark(pending.id), false);
  assert.equal(other.readAt, null);
  assert.equal(pending.readAt, null);
  assert.equal(await mark(first.id), true);
  assert.ok(first.readAt);
  const readAt = first.readAt;
  await mark(first.id);
  assert.equal(first.readAt, readAt);
  await signIn(patientA);
  const reloaded = await readMyNotifications(1);
  assert.equal(reloaded.status, "ready");
  assert.equal(reloaded.inbox.items[1].unread, false);
  assert.equal((await renderNotificationInbox()).match(/>Unread</g)?.length, 1);

  await signIn(patientB);
  const ownInbox = await readMyNotifications(1);
  assert.equal(ownInbox.status, "ready");
  assert.deepEqual(
    ownInbox.inbox.items.map(({ id, unread }) => [id, unread]),
    [[other.id, true]],
  );
  cookieJar.clear();
  assert.equal((await readMyNotifications(1)).status, "unauthenticated");
  assert.equal(await mark(other.id), false);
  assert.equal(other.readAt, null);
});

test("the report-ready inbox links only the recipient to My Reports and keeps read state", async () => {
  const reportNotice = {
    id: uuid(500),
    userId: patientA.id,
    key: `report-ready:${profileA}:${uuid(501)}`,
    status: "SENT",
    createdAt: version,
    readAt: null,
  };
  storage.notices.push(reportNotice, {
    ...reportNotice,
    id: uuid(502),
    userId: patientB.id,
    key: "system-notice",
  });
  await signIn(patientA);
  const unread = await renderNotificationInbox();
  assert.match(unread, /Your report is ready/);
  assert.match(unread, /href="\/patient\/reports"/);
  assert.match(unread, />Unread</);
  assert.doesNotMatch(unread, /report-ready:|500.*501/);
  await changeNotification({ type: "read", id: reportNotice.id });
  const read = await renderNotificationInbox();
  assert.match(read, /href="\/patient\/reports"/);
  assert.doesNotMatch(read, />Unread</);
  await signIn(patientB);
  const other = await renderNotificationInbox();
  assert.match(other, /System notification/);
  assert.doesNotMatch(other, /Your report is ready|\/patient\/reports/);
});

test("the notification feed counts all visible unread rows and bulk read is owner-scoped", async () => {
  const others = [patientB.id, patientA.id, patientA.id].map(
    (userId, index) => ({
      id: uuid(600 + index),
      userId,
      key: `fixture:${index}`,
      status: index === 1 ? "PENDING" : "SENT",
      createdAt: version,
      readAt: null,
      dismissedAt: index === 2 ? version : undefined,
    }),
  );
  const own = Array.from({ length: 23 }, (_, index) => ({
    id: uuid(700 + index),
    userId: patientA.id,
    key: `own:${index}`,
    status: "SENT",
    createdAt: version,
    readAt: index === 0 ? version : null,
  }));
  storage.notices.push(...others, ...own);
  const request = new Request(
    `https://dms.example/api/notifications?page=2&userId=${patientB.id}`,
  );
  cookieJar.clear();
  assert.equal((await getNotificationFeed(request)).status, 401);
  await signIn(patientA);
  const response = await getNotificationFeed(request);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const feed = await response.json();
  assert.equal(feed.items.length, 5);
  assert.equal(feed.unreadCount, 22);
  assert.deepEqual(
    feed.inbox.items.map(({ id }: { id: string }) => id),
    own
      .slice(0, 3)
      .reverse()
      .map(({ id }) => id),
  );
  assert.equal(
    await changeNotification({ type: "read-all", userId: patientB.id }),
    false,
  );
  assert.equal(await changeNotification({ type: "read-all" }), true);
  assert.equal(
    (await (await getNotificationFeed(request)).json()).unreadCount,
    0,
  );
  assert.equal(own[0].readAt, version);
  assert.ok(own.every(({ readAt }) => readAt));
  assert.ok(others.every(({ readAt }) => readAt === null));
});

test("dismissed report notifications stay hidden and preserve their original deduplication key", async () => {
  const reportId = uuid(811);
  const notice: NoticeRow = {
    id: uuid(810),
    userId: patientA.id,
    key: `report-ready:${profileA}:${reportId}`,
    status: "SENT",
    createdAt: version,
    readAt: null,
  };
  storage.notices.push(notice);
  const dismiss = () => changeNotification({ type: "dismiss", id: notice.id });
  await signIn(patientB);
  assert.equal(await dismiss(), false);
  await signIn(patientA);
  const request = new Request("https://dms.example/api/notifications?page=1");
  const before = await (await getNotificationFeed(request)).json();
  assert.equal(before.items[0].href, "/patient/reports");
  assert.equal(before.unreadCount, 1);
  const original = { ...notice };
  assert.equal(await dismiss(), true);
  assert.deepEqual(storage.notices, [{ ...original, dismissedAt: newVersion }]);
  await signIn(patientA);
  assert.deepEqual(await (await getNotificationFeed(request)).json(), {
    items: [],
    unreadCount: 0,
    inbox: { page: 1, items: [], hasNext: false },
  });
  assert.doesNotMatch(await renderNotificationInbox(), /Your report is ready/);
});

test("admin-only onboarding notices disappear on demotion and cannot be read or dismissed", async () => {
  const notice: NoticeRow = {
    id: uuid(890),
    userId: patientA.id,
    key: `dms-app:USER_FIRST_LOGIN:${uuid(891)}:${patientA.id}`,
    status: "SENT",
    createdAt: version,
    readAt: null,
    message:
      "<b>Synthetic patient</b> (Patient) completed their first sign-in.",
  };
  storage.notices.push(notice);
  const request = new Request("https://dms.example/api/notifications?page=1");
  await signIn({ ...patientA, role: "ADMIN" });
  const before = await (await getNotificationFeed(request)).json();
  assert.equal(before.unreadCount, 1);
  assert.equal(before.items[0].message, notice.message);
  assert.match(
    await renderNotificationInbox(),
    /&lt;b&gt;Synthetic patient&lt;\/b&gt;/,
  );

  await signIn(patientA);
  const after = await (await getNotificationFeed(request)).json();
  assert.equal(after.unreadCount, 0);
  assert.deepEqual(after.items, []);
  assert.deepEqual(after.inbox.items, []);
  assert.equal(
    await changeNotification({ type: "read", id: notice.id }),
    false,
  );
  assert.equal(
    await changeNotification({ type: "dismiss", id: notice.id }),
    false,
  );
  assert.equal(await changeNotification({ type: "read-all" }), true);
  assert.equal(notice.readAt, null);
  assert.equal(notice.dismissedAt, undefined);
});
