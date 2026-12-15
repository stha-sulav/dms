import { createHash } from "node:crypto";
import { z } from "zod";
import { isApplicationRole } from "../../src/features/authorization/role-policy";

export const subjectPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const applicationRoles = z.enum(["PATIENT", "DOCTOR", "NUTRITIONIST", "ADMIN"]);
const legacyStatuses = z.enum(["ACTIVE", "INACTIVE", "SUSPENDED"]);
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const boundarySchema = z.strictObject({
  account: z.string().regex(/^\d{12}$/),
  region: z.string().regex(/^[a-z]+(?:-[a-z0-9]+)+-\d+$/),
  pool: z.string().regex(/^[a-z0-9-]+_[a-zA-Z0-9]+$/),
});
export type Boundary = z.infer<typeof boundarySchema>;

const stateSchema = z.strictObject({
  identity: fingerprint,
  groups: fingerprint,
  enabled: z.boolean(),
  confirmation: z.string(),
  role: applicationRoles.nullable(),
  status: legacyStatuses,
});
const changeSchema = z.strictObject({
  ref: fingerprint,
  previous: stateSchema,
  action: z.enum(["disable", "PATIENT", "DOCTOR", "NUTRITIONIST"]),
});
const summarySchema = z.strictObject({
  postgresAccounts: z.number(),
  cognitoIdentities: z.number(),
  matched: z.number(),
  alreadyReconciled: z.number(),
  pendingPatient: z.number(),
  pendingDoctor: z.number(),
  pendingNutritionist: z.number(),
  adminReview: z.number(),
  disablements: z.number(),
  conflictingRoles: z.number(),
  multipleGroups: z.number(),
  missingCognito: z.number(),
  cognitoOnly: z.number(),
  unconfirmed: z.number(),
  unsupportedRoleOrStatus: z.number(),
  unresolved: z.number(),
  activeButDisabled: z.number(),
  awsFailures: z.number(),
  totalProposedChanges: z.number(),
});
const findingSchema = z.strictObject({ ref: fingerprint, finding: z.string() });
export const planSchema = z.strictObject({
  version: z.literal(1),
  boundary: boundarySchema,
  createdAt: z.number().int(),
  summary: summarySchema,
  findings: z.array(findingSchema),
  changes: z.array(changeSchema),
});
export type Plan = z.infer<typeof planSchema>;
type Change = z.infer<typeof changeSchema>;
type State = z.infer<typeof stateSchema>;

export type Account = {
  id: string;
  sub: string | null;
  role: string | null;
  status: string | null;
};
export type ListedIdentity = {
  username?: string;
  sub?: string;
  confirmation?: string;
};
export type Identity = {
  username: string;
  sub: string;
  enabled: boolean;
  confirmation: string;
  groups: string[];
};
export type ReconciliationSource = {
  boundary(): Promise<Boundary>;
  accounts(): Promise<Account[]>;
  account(id: string): Promise<Account | undefined>;
  identities(): Promise<ListedIdentity[]>;
  identity(username: string): Promise<Identity | undefined>;
  disable(username: string): Promise<void>;
  grant(
    username: string,
    role: Exclude<Change["action"], "disable">,
  ): Promise<void>;
};

export function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function accountRef(pool: string, account: Account) {
  return digest(JSON.stringify([pool, account.id, account.sub]));
}

function membership(groups: string[]) {
  return digest(JSON.stringify([...groups].sort()));
}

function state(account: Account, identity: Identity): State | undefined {
  const status = legacyStatuses.safeParse(account.status);
  if (!status.success) return;
  return {
    identity: digest(JSON.stringify([identity.sub, identity.username])),
    groups: membership(identity.groups),
    enabled: identity.enabled,
    confirmation: identity.confirmation,
    role: isApplicationRole(account.role) ? account.role : null,
    status: status.data,
  };
}

function sameBoundary(actual: Boundary, expected: Boundary) {
  return (
    actual.account === expected.account &&
    actual.region === expected.region &&
    actual.pool === expected.pool
  );
}

async function verifyBoundary(
  source: ReconciliationSource,
  expected: Boundary,
) {
  if (
    !expected.pool.startsWith(`${expected.region}_`) ||
    !sameBoundary(await source.boundary(), expected)
  ) {
    throw new Error("AWS account, region, or user pool boundary mismatch.");
  }
}

function indexBy<T>(items: T[], key: (item: T) => string | null | undefined) {
  const index = new Map<string, T[]>();
  for (const item of items) {
    const value = key(item);
    if (!value) continue;
    const matches = index.get(value) ?? [];
    matches.push(item);
    index.set(value, matches);
  }
  return index;
}

async function inspect(source: ReconciliationSource, boundary: Boundary) {
  const accounts = await source.accounts();
  const summary: Plan["summary"] = {
    postgresAccounts: accounts.length,
    cognitoIdentities: 0,
    matched: 0,
    alreadyReconciled: 0,
    pendingPatient: 0,
    pendingDoctor: 0,
    pendingNutritionist: 0,
    adminReview: 0,
    disablements: 0,
    conflictingRoles: 0,
    multipleGroups: 0,
    missingCognito: 0,
    cognitoOnly: 0,
    unconfirmed: 0,
    unsupportedRoleOrStatus: 0,
    unresolved: 0,
    activeButDisabled: 0,
    awsFailures: 0,
    totalProposedChanges: 0,
  };
  const findings: Plan["findings"] = [];
  const changes: Change[] = [];
  const matches = new Map<string, { account: Account; identity: Identity }>();
  let identities: ListedIdentity[];
  try {
    identities = await source.identities();
  } catch {
    summary.awsFailures++;
    findings.push({
      ref: digest(boundary.pool),
      finding: "identity-list-failed",
    });
    return { summary, findings, changes, matches };
  }
  summary.cognitoIdentities = identities.length;
  const bySub = indexBy(identities, (identity) => identity.sub);
  const byUsername = indexBy(identities, (identity) => identity.username);
  const databaseSubjects = indexBy(accounts, (account) => account.sub);

  for (const [index, listed] of identities.entries()) {
    if (
      !listed.sub ||
      !subjectPattern.test(listed.sub) ||
      !listed.username ||
      bySub.get(listed.sub)?.length !== 1 ||
      byUsername.get(listed.username)?.length !== 1
    ) {
      summary.unresolved++;
      findings.push({
        ref: digest(JSON.stringify([boundary.pool, index])),
        finding: "invalid-or-duplicate-cognito-identity",
      });
    } else if (!databaseSubjects.has(listed.sub)) {
      summary.cognitoOnly++;
      const ref = digest(JSON.stringify([boundary.pool, listed.sub]));
      findings.push({ ref, finding: "cognito-only" });
      if (listed.confirmation && listed.confirmation !== "CONFIRMED") {
        summary.unconfirmed++;
        findings.push({ ref, finding: "unconfirmed" });
      }
    }
  }

  for (const account of accounts) {
    const ref = accountRef(boundary.pool, account);
    const reported = new Set<string>();
    const record = (finding: keyof typeof summary) => {
      if (reported.has(finding)) return;
      reported.add(finding);
      summary[finding]++;
      findings.push({ ref, finding });
    };
    const status = legacyStatuses.safeParse(account.status);
    const role = applicationRoles.safeParse(account.role);
    if (!status.success || !role.success) {
      record("unsupportedRoleOrStatus");
      record("unresolved");
    }
    if (
      !account.sub ||
      !subjectPattern.test(account.sub) ||
      databaseSubjects.get(account.sub)?.length !== 1
    ) {
      record("unresolved");
      continue;
    }
    const listed = bySub.get(account.sub);
    if (!listed) {
      record("missingCognito");
      record("unresolved");
      continue;
    }
    const username = listed[0]?.username;
    if (
      listed.length !== 1 ||
      !username ||
      byUsername.get(username)?.length !== 1
    ) {
      record("unresolved");
      continue;
    }

    let identity: Identity | undefined;
    try {
      identity = await source.identity(username);
    } catch {
      record("awsFailures");
      record("unresolved");
      continue;
    }
    if (
      !identity ||
      identity.sub !== account.sub ||
      identity.username !== username
    ) {
      record("unresolved");
      continue;
    }
    summary.matched++;
    matches.set(ref, { account, identity });
    if (identity.confirmation !== "CONFIRMED") record("unconfirmed");
    const roles = [...new Set(identity.groups.filter(isApplicationRole))];
    if (roles.length > 1) record("multipleGroups");
    else if (roles.length === 1 && role.success) {
      record(roles[0] === role.data ? "alreadyReconciled" : "conflictingRoles");
    }

    const previous = state(account, identity);
    if (!previous) continue;
    if (previous.status !== "ACTIVE") {
      if (identity.enabled) {
        record("disablements");
        changes.push({ ref, previous, action: "disable" });
      } else {
        findings.push({ ref, finding: "already-disabled" });
      }
      continue;
    }
    if (!identity.enabled) {
      record("activeButDisabled");
      continue;
    }
    if (
      identity.confirmation !== "CONFIRMED" ||
      roles.length > 0 ||
      !role.success
    )
      continue;
    switch (role.data) {
      case "ADMIN":
        record("adminReview");
        continue;
      case "PATIENT":
        record("pendingPatient");
        break;
      case "DOCTOR":
        record("pendingDoctor");
        break;
      case "NUTRITIONIST":
        record("pendingNutritionist");
        break;
    }
    changes.push({ ref, previous, action: role.data });
  }
  summary.totalProposedChanges = changes.length;
  return { summary, findings, changes, matches };
}

export async function dryRun(
  source: ReconciliationSource,
  boundary: Boundary,
  now = Date.now(),
): Promise<Plan> {
  await verifyBoundary(source, boundary);
  const { summary, findings, changes } = await inspect(source, boundary);
  return { version: 1, boundary, createdAt: now, summary, findings, changes };
}

const PLAN_LIFETIME_MS = 24 * 60 * 60 * 1000;
type Approval = { digest: string; professional: ReadonlySet<string> };
type ApplyResult = {
  ref: string;
  action: Change["action"];
  status:
    | "already-done"
    | "applied"
    | "applied-after-interruption"
    | "stale"
    | "write-unverified"
    | "read-failed"
    | "blocked-after-failure";
};

function expectedAfter(change: Change, current: Identity): State {
  const { previous, action } = change;
  if (action === "disable") return { ...previous, enabled: false };
  return { ...previous, groups: membership([...current.groups, action]) };
}

function matchesState(left: State | undefined, right: State) {
  return (
    !!left &&
    left.identity === right.identity &&
    left.groups === right.groups &&
    left.enabled === right.enabled &&
    left.confirmation === right.confirmation &&
    left.role === right.role &&
    left.status === right.status
  );
}

function permitted(change: Change) {
  const { action, previous } = change;
  if (!previous.enabled) return false;
  return action === "disable"
    ? previous.status !== "ACTIVE"
    : previous.status === "ACTIVE" &&
        previous.confirmation === "CONFIRMED" &&
        previous.role === action;
}

export async function applyPlan(
  source: ReconciliationSource,
  expected: Boundary,
  planText: string,
  approval: Approval | undefined,
  now = Date.now(),
): Promise<ApplyResult[]> {
  if (!approval || digest(planText) !== approval.digest) {
    throw new Error("Apply requires owner approval for the exact plan digest.");
  }
  const plan = planSchema.parse(JSON.parse(planText));
  if (
    !sameBoundary(plan.boundary, expected) ||
    plan.createdAt > now ||
    now - plan.createdAt > PLAN_LIFETIME_MS ||
    plan.summary.awsFailures ||
    plan.summary.totalProposedChanges !== plan.changes.length ||
    new Set(plan.changes.map(({ ref }) => ref)).size !== plan.changes.length ||
    plan.changes.some((change) => !permitted(change))
  ) {
    throw new Error(
      "The approved plan is invalid, incomplete, expired, or for a different boundary.",
    );
  }
  for (const { ref, action } of plan.changes) {
    if (
      (action === "DOCTOR" || action === "NUTRITIONIST") &&
      !approval.professional.has(ref)
    ) {
      throw new Error(
        "Each professional assignment requires approval by reference.",
      );
    }
  }
  await verifyBoundary(source, expected);
  const { summary, matches } = await inspect(source, expected);
  if (summary.awsFailures)
    throw new Error("Current AWS reads failed. No changes attempted.");

  const ordered = plan.changes.toSorted(
    (a, b) => Number(b.action === "disable") - Number(a.action === "disable"),
  );
  const results: ApplyResult[] = [];
  let failed = false;
  for (const change of ordered) {
    const { ref, action, previous } = change;
    const result = (status: ApplyResult["status"]) =>
      results.push({ ref, action, status });
    if (failed) {
      result("blocked-after-failure");
      continue;
    }
    const match = matches.get(ref);
    if (!match) {
      result("stale");
      failed = true;
      continue;
    }
    const { username } = match.identity;
    let account: Account | undefined;
    let latest: Identity | undefined;
    try {
      account = await source.account(match.account.id);
      latest = await source.identity(username);
    } catch {
      result("read-failed");
      failed = true;
      continue;
    }
    if (
      !account ||
      !latest ||
      accountRef(expected.pool, account) !== ref ||
      account.sub !== latest.sub ||
      username !== latest.username
    ) {
      result("stale");
      failed = true;
      continue;
    }
    const current = state(account, latest);
    const existingTarget =
      action === "disable"
        ? { ...current, enabled: true }
        : {
            ...current,
            groups: membership(
              latest.groups.filter((group) => group !== action),
            ),
          };
    if (
      (action === "disable"
        ? !latest.enabled
        : latest.groups.includes(action)) &&
      matchesState(stateSchema.safeParse(existingTarget).data, previous)
    ) {
      result("already-done");
      continue;
    }
    if (
      !matchesState(current, previous) ||
      (action !== "disable" && latest.groups.some(isApplicationRole))
    ) {
      result("stale");
      failed = true;
      continue;
    }
    let writeFailed = false;
    try {
      if (action === "disable") await source.disable(username);
      else await source.grant(username, action);
    } catch {
      writeFailed = true;
    }
    try {
      const after = await source.identity(username);
      if (
        after &&
        matchesState(state(account, after), expectedAfter(change, latest))
      ) {
        result(writeFailed ? "applied-after-interruption" : "applied");
        failed = writeFailed;
        continue;
      }
    } catch {
      // The owner must inspect the account before retrying an ambiguous write.
    }
    result("write-unverified");
    failed = true;
  }
  return results;
}
