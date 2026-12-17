import assert from "node:assert/strict";
import { test } from "node:test";
import {
  pictureKey,
  pictureReference,
} from "../../src/features/users/profile-picture-reference";
import { type LegacyProfile, runProfileMigration } from "./profile-migration";
import { postgresProfileDiagnostic } from "./profile-migration-errors";

const bucket = "synthetic-profile-bucket";

test("migration diagnostics distinguish schema, permissions, and network failures without printing connection details", () => {
  const message = "synthetic-private-connection-detail";
  for (const [code, hint] of [
    ["42703", /migrations through 0007/],
    ["42501", /SELECT access/],
    ["ECONNREFUSED", /host and port/],
    ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", /TLS configuration/],
    ["synthetic-private-code", /Check DATABASE_URL/],
  ] as const) {
    const diagnostic = postgresProfileDiagnostic({ code, message });
    assert.match(diagnostic, hint);
    assert.doesNotMatch(diagnostic, /synthetic-private/);
  }
});
const id = "9531065a-8046-49eb-be99-69620e979e76";
const key = `profile-photos/${id}/c83aff2b-76a2-42ac-8254-ffd8382bd218.webp`;
const first = {
  id,
  sub: "synthetic-one",
  fullName: "Saved Name",
  birthdate: "2000-02-29",
  zoneinfo: "Asia/Kathmandu",
  contactNumber: "+9779800000000",
  photoKey: key,
};
const second = {
  ...first,
  sub: "synthetic-two",
  fullName: "Second Saved Name",
  photoKey: null,
  contactNumber: null,
};
const rows: LegacyProfile[] = [
  first,
  second,
  { ...second, sub: "missing" },
  { ...second, sub: null },
];

test("dry-run and restart after an uncertain provider write preserve names, DOB, photos and verified phones", async () => {
  const provider = new Map([
    [
      "one",
      {
        sub: first.sub,
        name: "Previous Provider Name",
        phone_number: "+12025550101",
        phone_number_verified: "true",
      },
    ],
    ["two", { sub: second.sub, name: "Second Provider Name" }],
  ]);
  const writes: string[] = [];
  let failReadback = true;
  const run = (mode: "dry-run" | "apply" | "verify") =>
    runProfileMigration({
      mode,
      bucket,
      directory: new Map([
        [first.sub, "one"],
        [second.sub, "two"],
      ]),
      rows: (async function* () {
        yield* rows;
      })(),
      async read(username) {
        return provider.get(username) ?? {};
      },
      async write(username, changes) {
        assert.doesNotMatch(Object.keys(changes).join(","), /phone/);
        writes.push(username);
        const current = provider.get(username);
        assert.ok(current);
        Object.assign(current, changes);
        if (username === "one" && failReadback)
          throw new Error("Synthetic ambiguous write");
      },
      async project() {
        assert.fail("Backfill cannot write the name projection");
      },
    });

  const dryRun = await run("dry-run");
  assert.equal(dryRun.pendingChanges, 2);
  assert.equal(dryRun.verifiedPhoneConflict, 1);
  assert.equal(dryRun.unlinked, 1);
  assert.equal(dryRun.missingCognitoUser, 1);
  assert.deepEqual(writes, []);
  const partial = await run("apply");
  assert.equal(partial.failed, 1);
  assert.equal(partial.updated, 1);
  failReadback = false;
  const retried = await run("apply");
  assert.equal(retried.ready, 2);
  assert.equal(retried.updated, 0);
  assert.deepEqual(writes, ["one", "two"]);
  assert.equal((await run("verify")).pendingChanges, 0);
  assert.deepEqual(provider.get("one"), {
    sub: first.sub,
    phone_number: "+12025550101",
    phone_number_verified: "true",
    name: first.fullName,
    birthdate: first.birthdate,
    zoneinfo: first.zoneinfo,
    picture: pictureReference(bucket, first.id, key),
  });
});

test("photo references bind the configured storage location and owner and reject presigned or foreign references", () => {
  const reference = pictureReference(bucket, id, key);
  assert.ok(reference);
  assert.equal(pictureKey(bucket, id, reference), key);
  assert.equal(pictureKey("different-bucket", id, reference), null);
  assert.equal(pictureKey(bucket, "another-owner", reference), null);
  assert.equal(
    pictureKey(bucket, id, `${reference}?signature=synthetic`),
    null,
  );
  assert.equal(pictureKey(bucket, id, `https://example.test/${key}`), null);
});
