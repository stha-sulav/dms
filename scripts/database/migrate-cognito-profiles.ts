import {
  AdminGetUserCommand,
  AdminUpdateUserAttributesCommand,
  type AttributeType,
  CognitoIdentityProviderClient,
  ListUsersCommand,
  UserNotFoundException,
} from "@aws-sdk/client-cognito-identity-provider";
import { Pool, type QueryResult } from "pg";
import { requireDatabaseUrl } from "../../src/db/database-url";
import { type LegacyProfile, runProfileMigration } from "./profile-migration";
import { postgresProfileDiagnostic } from "./profile-migration-errors";

function attributes(rows: AttributeType[] = []) {
  const values = new Map<string, string | undefined>();
  for (const { Name, Value } of rows)
    if (Name) {
      if (values.has(Name)) throw new Error("Duplicate attribute");
      values.set(Name, Value);
    }
  return Object.fromEntries(values);
}

async function main() {
  const [flag, ...options] = process.argv.slice(2);
  const mode =
    flag === "--dry-run"
      ? "dry-run"
      : flag === "--apply"
        ? "apply"
        : flag === "--verify"
          ? "verify"
          : flag === "--refresh-names"
            ? "refresh-names"
            : undefined;
  const paused =
    options.length === 1 && options[0] === "--profile-writes-paused";
  const cutover = process.env.COGNITO_PROFILE_ENABLED === "true";
  if (
    !mode ||
    (mode === "apply" ? !paused || cutover : options.length) ||
    (mode === "refresh-names" && !cutover)
  ) {
    console.error(
      "Use --dry-run, --verify, --apply --profile-writes-paused (before cutover), or --refresh-names (after cutover).",
    );
    process.exitCode = 1;
    return;
  }
  const {
    AWS_REGION: region,
    COGNITO_USER_POOL_ID: userPoolId,
    DATABASE_URL: databaseUrl,
    AWS_STORAGE_BUCKET: bucket,
  } = process.env;
  if (!region || !userPoolId || !databaseUrl || !bucket) {
    const missing = [
      !region && "AWS_REGION",
      !userPoolId && "COGNITO_USER_POOL_ID",
      !databaseUrl && "DATABASE_URL",
      !bucket && "AWS_STORAGE_BUCKET",
    ].filter(Boolean);
    console.error(
      `Missing settings: ${missing.join(", ")}. Run npm run cognito:migrate-profiles -- --dry-run to load .env from the project root.`,
    );
    process.exitCode = 1;
    return;
  }
  if (!userPoolId.startsWith(`${region}_`)) {
    console.error("COGNITO_USER_POOL_ID must belong to AWS_REGION.");
    process.exitCode = 1;
    return;
  }

  let connectionString: string;
  try {
    connectionString = requireDatabaseUrl(databaseUrl);
  } catch {
    console.error(
      "DATABASE_URL must be a PostgreSQL URL with a host and database name.",
    );
    process.exitCode = 1;
    return;
  }
  const pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 5_000,
  });
  const cognito = new CognitoIdentityProviderClient({ region, maxAttempts: 1 });
  const directory = new Map<string, string | null>();
  let readingPostgres = false;
  try {
    let token: string | undefined;
    const seenTokens = new Set<string>();
    do {
      const page = await cognito.send(
        new ListUsersCommand({
          UserPoolId: userPoolId,
          Limit: 60,
          PaginationToken: token,
        }),
        { abortSignal: AbortSignal.timeout(15_000) },
      );
      for (const user of page.Users ?? []) {
        const { sub } = attributes(user.Attributes);
        if (!sub || !user.Username) continue;
        directory.set(sub, directory.has(sub) ? null : user.Username);
      }
      token = page.PaginationToken;
      if (token && seenTokens.has(token))
        throw new Error("Directory pagination stalled");
      if (token) seenTokens.add(token);
    } while (token);

    readingPostgres = true;
    async function* legacyRows() {
      let cursor: string | null = null;
      while (true) {
        const result: QueryResult<LegacyProfile> =
          await pool.query<LegacyProfile>(
            'SELECT u.id, u.cognito_sub AS sub, u.full_name AS "fullName", u.timezone AS zoneinfo, u.photo_object_key AS "photoKey", p.date_of_birth::text AS birthdate, p.contact_number AS "contactNumber" FROM users u LEFT JOIN patient_profiles p ON p.user_id = u.id WHERE ($1::uuid IS NULL OR u.id > $1) ORDER BY u.id LIMIT 200',
            [cursor],
          );
        if (!result.rows.length) return;
        yield* result.rows;
        cursor = result.rows.at(-1)?.id ?? null;
      }
    }

    const counts = await runProfileMigration({
      mode,
      rows: legacyRows(),
      bucket,
      directory,
      async read(username) {
        try {
          const user = await cognito.send(
            new AdminGetUserCommand({
              UserPoolId: userPoolId,
              Username: username,
            }),
            { abortSignal: AbortSignal.timeout(8_000) },
          );
          return user.Username === username
            ? attributes(user.UserAttributes)
            : {};
        } catch (error) {
          if (error instanceof UserNotFoundException) return {};
          throw error;
        }
      },
      async write(username, changes) {
        await cognito.send(
          new AdminUpdateUserAttributesCommand({
            UserPoolId: userPoolId,
            Username: username,
            UserAttributes: Object.entries(changes).map(([Name, Value]) => ({
              Name,
              Value,
            })),
          }),
          { abortSignal: AbortSignal.timeout(8_000) },
        );
      },
      async project(id, sub, oldName, name) {
        const result = await pool.query(
          "UPDATE users SET full_name = $1 WHERE id = $2 AND cognito_sub = $3 AND full_name = $4",
          [name, id, sub, oldName],
        );
        return result.rowCount === 1;
      },
    });
    console.log(JSON.stringify({ mode, ...counts }));
    if (
      counts.failed ||
      counts.identityConflict ||
      counts.missingCognitoUser ||
      counts.invalidLegacyAttribute ||
      (mode !== "refresh-names" &&
        (counts.pictureConflict ||
          counts.phoneConflict ||
          counts.phoneNeedsConfirmation)) ||
      (mode === "verify" && counts.pendingChanges)
    )
      process.exitCode = 1;
  } catch (error) {
    console.error(
      readingPostgres
        ? `Profile migration stopped while reading PostgreSQL profiles. ${postgresProfileDiagnostic(error)}`
        : "Profile migration stopped while listing Cognito users. Check the Learner Lab session and cognito-idp:ListUsers permission.",
    );
    process.exitCode = 1;
  } finally {
    cognito.destroy();
    await pool.end();
  }
}

main().catch(() => {
  console.error(
    "Profile migration could not initialize or shut down. Check the runtime configuration.",
  );
  process.exitCode = 1;
});
