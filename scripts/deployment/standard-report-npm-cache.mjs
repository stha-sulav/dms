import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

const registry = "https://registry.npmjs.org";
const sha512 = /^sha512-[A-Za-z0-9+/]{86}==$/;

function approvedTarballs(lock) {
  assert.equal(
    lock.lockfileVersion,
    3,
    "Expected the approved npm v3 lockfile.",
  );
  assert.ok(lock.packages[""], "The lockfile is missing its root package.");
  const tarballs = new Map();
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (!path) continue;
    assert.ok(!entry.link, `Unexpected linked dependency at ${path}.`);
    if (entry.inBundle) {
      // Bundled packages are covered by the integrity hash of their parent tarball.
      let parentPath = path.slice(0, path.lastIndexOf("/node_modules/"));
      while (lock.packages[parentPath]?.inBundle) {
        parentPath = parentPath.slice(
          0,
          parentPath.lastIndexOf("/node_modules/"),
        );
      }
      assert.ok(
        lock.packages[parentPath]?.resolved,
        `Missing bundle parent for ${path}.`,
      );
      assert.ok(
        !entry.resolved && !entry.integrity,
        `Unexpected separate tarball metadata for ${path}.`,
      );
      continue;
    }

    const url = new URL(entry.resolved);
    assert.ok(
      url.origin === registry &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        url.pathname.endsWith(`-${entry.version}.tgz`),
      `Expected an exact public npm tarball URL for ${path}.`,
    );
    assert.match(
      entry.integrity,
      sha512,
      `Expected a SHA-512 integrity hash for ${path}.`,
    );
    const existing = tarballs.get(entry.resolved);
    if (existing)
      assert.equal(
        existing,
        entry.integrity,
        `Conflicting integrity for ${entry.resolved}.`,
      );
    tarballs.set(entry.resolved, entry.integrity);
  }
  return tarballs;
}

async function main() {
  const [mode, lockPath, output, npmRoot] = process.argv.slice(2);
  assert.ok(
    (mode === "collect" || mode === "verify") && lockPath && output,
    "Usage: node standard-report-npm-cache.mjs <collect|verify> <package-lock.json> <cache-directory> [npm-root]",
  );
  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  const tarballs = approvedTarballs(lock);
  assert.ok(tarballs.size, "The lockfile has no downloadable packages.");
  const npmRequire = createRequire(
    resolve(
      npmRoot ?? join(dirname(process.execPath), "node_modules", "npm"),
      "package.json",
    ),
  );
  const cacache = npmRequire("cacache");
  const pacote = mode === "collect" ? npmRequire("pacote") : null;
  const cache = join(output, "_cacache");
  let acquired = 0;

  // Walk the lockfile without OS filtering so Linux/amd64 optional packages are included on Windows.
  for (const [url, integrity] of tarballs) {
    if (pacote && !(await cacache.get.hasContent(cache, integrity))) {
      const tarball = await pacote.tarball(url, {
        cache,
        registry,
        integrity,
        preferOffline: true,
        fetchRetries: 2,
        fetchTimeout: 60_000,
      });
      await cacache.put(cache, `dms-approved:${url}`, tarball, {
        integrity,
        algorithms: ["sha512"],
      });
      acquired += 1;
    }
    try {
      await cacache.get.byDigest(cache, integrity);
    } catch (error) {
      throw new Error(
        `Missing or invalid npm cache content for ${url} (${error.code ?? "read error"}).`,
      );
    }
  }
  console.log(
    `PASS verified ${tarballs.size} npm tarballs by SHA-512 (${acquired} downloaded)`,
  );
}

await main();
