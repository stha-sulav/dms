# Task 2 Lambda packaging on Node.js 26

## S3 missing-object revision

The two revised ZIPs use the original pinned Node.js 26 Linux AMD64 image and the approved lockfiles. The revision verification runs the current eight-case Task 2 API suite against both extracted ZIPs. The other six packages and the PostgreSQL layer remain in the original handoff with their original evidence. [Combined manifest](../../artifacts/aws/task2-s3-missing-candidates/deployment-manifest.json) · [Revised source archives](../../artifacts/aws/task2-s3-missing-source-final/deployment-manifest.json) · [Revision verification records](../../artifacts/aws/task2-s3-missing-candidates/evidence/)

**AWS deployment remains on hold.** The owner confirmed `nodejs26.x`, `x86_64` and `index.handler` for Report Request, Report Export, Report Failure, Notification Publisher, Notification Handler, and Photo Resize. The common local target is the pinned `linux/amd64` image with Node `v26.15.1`. Report Read and Photo Operations use this target for local packaging. Their AWS configurations still require deployment approval. [Function inventory and handler paths](task-2-local-verification.md#3-inventory-and-stage-the-eight-lambda-packages)

## Verified local candidates

The final directory contains eight deployment ZIPs and eight verification records, the approved manifests and lockfiles, and the original evidence logs. The owner approved AWS SDK `3.922.0` for local packaging only. Deployed versions remain to be compared. [Final manifest](../../artifacts/aws/task2-lambda-prep-owner-handoff/deployment-manifest.json) · [SHA256SUMS](../../artifacts/aws/task2-lambda-prep-owner-handoff/SHA256SUMS) · [Evidence](../../artifacts/aws/task2-lambda-prep-owner-handoff/evidence/)

All eight offline Linux installs, extracted handler probes, ZIP size gates and independent checksum checks passed. Both Linux photo packages produced a 96 × 48 WebP with Sharp 0.35.6 and libvips 8.18.8. The packaged mocks passed 34 tests and Report Request's dry run recorded zero writes and messages. Use the procedures below for future packaging in a fresh work directory. [Windows evidence and exit-code handling](task-2-local-verification.md#windows-evidence-handling)

## Windows handoff and regeneration

The three earlier output directories have protected ACLs owned by `CodexSandboxOffline`. The Windows Python version used by the sandbox applied a private ACL for `tempfile.mkdtemp()`, blocking inheritance from `artifacts/aws`. The replacement directories were created with normal parent inheritance. The original artifacts and their checksums remain in place. [Python Windows directory mode](https://docs.python.org/3/library/os.html#os.mkdir) · [Python temporary directory behavior](https://docs.python.org/3/library/tempfile.html#tempfile.mkdtemp)

From the repository root in the owner's regular PowerShell, check that the source-review ledger and final candidate manifest are accessible. The source ledger is separate from the final deployment ZIP ledger:

```powershell
$ErrorActionPreference = 'Stop'
$review = Join-Path (Get-Location).Path 'artifacts/aws/task2-lambda-sources-owner-handoff'
$work = Join-Path (Get-Location).Path 'artifacts/aws/task2-lambda-prep-owner-handoff'
foreach ($line in Get-Content -LiteralPath (Join-Path $review 'SHA256SUMS')) {
  $expected, $name = $line -split '  ', 2
  $actual = (Get-FileHash -LiteralPath (Join-Path $review $name) -Algorithm SHA256).Hash
  if ($actual -ne $expected) { throw "SHA-256 mismatch: $name" }
}
Get-Content -LiteralPath (Join-Path $work 'deployment-manifest.json') -Raw |
  ConvertFrom-Json | Select-Object status
```

If the handoff folders are absent from the owner's copy or its `artifacts/aws` still prevents access, use these commands from the same PowerShell. They create a fresh owner-owned output root next to the repository sources, outside the protected artifact folders. If the repository root itself is read-only for the owner, set `$outputRoot` to a fresh directory under an owner-writable location before running `New-Item`. The scripts require new output directories so reruns preserve previous releases.

```powershell
$ErrorActionPreference = 'Stop'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$outputRoot = Join-Path (Get-Location).Path ".dms-task2-lambda-$stamp"
New-Item -ItemType Directory -Path $outputRoot | Out-Null
$review = Join-Path $outputRoot 'source-review'
$work = Join-Path $outputRoot 'packaging-prep'
python -B scripts/deployment/prepare-task2-lambda-sources.py --output-dir "$review"
if ($LASTEXITCODE -ne 0) { throw 'Source archive generation failed' }
python -B scripts/deployment/stage-task2-lambda-packages.py --source-dir "$review" --output-dir "$work"
if ($LASTEXITCODE -ne 0) { throw 'Lambda staging failed' }
"Source review: $review"
"Packaging preparation: $work"
```

## 1. Set the verified image and staging inputs

For future packaging, continue in Bash from the isolated repository root on the owner’s Docker Desktop/WSL 2 machine. Assign `review` and `work` to the regenerated inputs and fresh work directory as seen in WSL. `wslpath -u 'D:\path\to\directory'` converts a Windows path from Bash.

```bash
set -euo pipefail
repo=$(pwd -P)
review="$repo/artifacts/aws/task2-lambda-sources-owner-handoff"
read -r -p 'Fresh packaging work directory in WSL: ' work
runtime=nodejs26.x
major=26
platform=linux/amd64
image='public.ecr.aws/lambda/nodejs:26@sha256:2d58cedb1f7e8006e034aafb31cc9321dedd3ebf8d9d35d47b0ace7a236a9136'
functions=(dms-report-request dms-report-export dms-report-failure dms-notification-publisher
           dms-notification-handler dms-photo-resize dms-report-read dms-photo-operations)
test -f "$work/packaging-preparation.json"
test ! -e "$work/deployment-manifest.json"
docker run --rm --pull=never --network none --platform "$platform" \
  --entrypoint /var/lang/bin/node "$image" -e '
  const a = require("node:assert/strict");
  a.equal(process.version, "v26.15.1");
  a.equal(process.platform, "linux");
  a.equal(process.arch, "x64");
  a.ok(process.report.getReport().header.glibcVersionRuntime);
  console.log("PASS pinned Node v26.15.1 Linux x64 glibc image");
'
```

If `--pull=never` cannot find the digest-qualified image, make the approved public image available to the same local Docker daemon. Keep the digest and platform fixed and rerun the probe.

## 2. Resolve locks and populate the target caches

Use the owner’s authorized public npm input environment for this step. The container mounts the eight reviewed dependency manifests and cache directories. It excludes the application source, layer, credentials and environment files. If registry access remains blocked, supply reviewed locks and populated caches from the approved dependency environment. Exact versions from verified previous packages take priority where the owner chooses to retain them. The lock review below requires public HTTPS tarballs with integrity hashes and excludes file and Git dependencies.

```bash
docker run --rm --pull=never --platform "$platform" --entrypoint /bin/bash \
  --mount "type=bind,src=$work/approved,dst=/inputs" \
  --mount "type=bind,src=$work/cache,dst=/cache" \
  "$image" -euc '
  : > /tmp/dms-npm-user.npmrc; : > /tmp/dms-npm-global.npmrc
  export npm_config_userconfig=/tmp/dms-npm-user.npmrc npm_config_globalconfig=/tmp/dms-npm-global.npmrc
  export npm_config_registry=https://registry.npmjs.org
  for fn; do
    cd "/inputs/$fn"
    if [ ! -f package-lock.json ]; then
      npm install --package-lock-only --ignore-scripts --include=optional \
        --no-audit --no-fund --cache "/cache/$fn"
    fi
    node -e '\''
      const lock = require("./package-lock.json");
      for (const [name, item] of Object.entries(lock.packages)) {
        if (name && (!item.resolved || new URL(item.resolved).origin !== "https://registry.npmjs.org" ||
            !item.integrity || item.link)) throw Error(name);
      }
    '\''
    npm ci --omit=dev --include=optional --ignore-scripts --no-audit --no-fund --cache "/cache/$fn"
  done
' _ "${functions[@]}"
```

Retain the resulting eight locks and preloaded caches. If a candidate SDK version fails to resolve, verify the owner’s approved exact version for that module before updating the affected manifest. Preserve passing locks and keep all changes in the new work directory.

## 3. Install dependencies offline in Linux

The command stages only each reviewed manifest and lock. The clean Lambda image installs optional native dependencies for Linux x64 and runs with Docker networking disabled. An offline cache miss requires the same lock’s cache to be populated before retrying.

```bash
for fn in "${functions[@]}"; do
  cp "$work/approved/$fn/package.json" "$work/approved/$fn/package-lock.json" "$work/staging/$fn/"
done
docker run --rm --pull=never --network none --platform "$platform" --entrypoint /bin/bash \
  --mount "type=bind,src=$work/staging,dst=/packages" \
  --mount "type=bind,src=$work/cache,dst=/cache,readonly" \
  "$image" -euc '
  : > /tmp/dms-npm-user.npmrc; : > /tmp/dms-npm-global.npmrc
  export npm_config_userconfig=/tmp/dms-npm-user.npmrc npm_config_globalconfig=/tmp/dms-npm-global.npmrc
  for fn; do
    cd "/packages/$fn"
    cp -a "/cache/$fn" "/tmp/npm-$fn"
    npm ci --omit=dev --include=optional --offline --no-audit --no-fund --cache "/tmp/npm-$fn"
    npm ls --omit=dev --depth=0
  done
  echo "PASS all eight offline dependency installs"
' _ "${functions[@]}" > "$work/evidence/linux-dependencies.log"
grep -Fx 'PASS all eight offline dependency installs' "$work/evidence/linux-dependencies.log"
```

## 4. Verify the supplied PostgreSQL layer from the extracted ZIPs

The original v1 ZIP is 178,107 bytes with SHA-256 `c28508328b2b913df83dcd0b182992473fbb8e3748dc66d16201cae3202f695d`. Its 141 files and 481,119 uncompressed bytes matched `aws/dms-postgres-layer/`. Both packaged workers initialized `pg` 8.23.1 and passed the synthetic strict TLS checks, including the incorrect-hostname rejection. The owner removed the temporary TLS fixture. [Original layer ZIP](../../artifacts/aws/task2-lambda-prep-owner-handoff/layers/dms-postgres-layer-v1.zip) · [Provenance log](../../artifacts/aws/task2-lambda-prep-owner-handoff/evidence/postgres-layer-provenance.log) · [TLS evidence](../../artifacts/aws/task2-lambda-prep-owner-handoff/evidence/postgres-tls-fixture.log)

Notification Handler's `dms-postgres-layer:1` attachment is confirmed. Report Export remains `local-candidate` pending AWS attachment confirmation. AWS checksum comparison and live RDS TLS verification remain open. [Notification Handler record](../../artifacts/aws/task2-lambda-prep-owner-handoff/evidence/dms-notification-handler.verified.json) · [Report Export record](../../artifacts/aws/task2-lambda-prep-owner-handoff/evidence/dms-report-export.verified.json)

First use [the packer and ZIP entry checks](task-2-local-verification.md#5-build-extract-and-load-each-function-zip) for each `fn` in `functions`. For both PostgreSQL workers set `layerdir="$repo/aws/dms-postgres-layer"`. For the other packages use an empty `/opt` staging directory unless the approved inventory lists a layer. Run this extra probe for the two extracted workers. It mounts the supplied tree read-only and never calls `connect` or invokes a DB-writing handler path.

```bash
layerdir="$repo/aws/dms-postgres-layer"
for fn in dms-report-export dms-notification-handler; do
  docker run --rm -i --pull=never --network none --platform "$platform" \
    --entrypoint /var/lang/bin/node -w /var/task \
    --mount "type=bind,src=$work/extracted/$fn,dst=/var/task,readonly" \
    --mount "type=bind,src=$layerdir,dst=/opt,readonly" \
    -e 'NODE_PATH=/opt/nodejs/node26/node_modules:/opt/nodejs/node_modules:/var/runtime/node_modules' \
    -e AWS_EC2_METADATA_DISABLED=true -e AWS_REGION=us-east-1 \
    -e LIVE=false -e ENABLE_WRITES=false \
    "$image" --input-type=module - "$fn" <<'JS' | tee "$work/evidence/$fn.pg-init.log"
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const fn = process.argv[2];
assert.equal(process.version, 'v26.15.1');
assert.match(import.meta.resolve('pg'), /^file:\/\/\/opt\/nodejs\/node_modules\/pg\//);
const installed = JSON.parse(readFileSync('/opt/nodejs/node_modules/pg/package.json', 'utf8'));
const lock = JSON.parse(readFileSync('/opt/nodejs/package-lock.json', 'utf8'));
assert.equal(installed.version, '8.23.1');
assert.equal(lock.packages['node_modules/pg'].version, installed.version);
const { default: pg } = await import('pg');
const { handler } = await import('./index.mjs');
assert.equal(typeof handler, 'function');
const options = { host: '127.0.0.1', port: 1, user: 'synthetic', database: 'synthetic',
  password: 'synthetic', ssl: { rejectUnauthorized: true } };
const client = new pg.Client(options);
const pool = new pg.Pool(options);
assert.equal(client.connectionParameters.host, options.host);
assert.equal(pool.totalCount, 0);
assert.equal(pool.idleCount, 0);
await pool.end();
console.log(`PASS ${fn} pg ${installed.version} resolved from /opt and initialized Client and Pool`);
JS
  grep -Fx "PASS $fn pg 8.23.1 resolved from /opt and initialized Client and Pool" "$work/evidence/$fn.pg-init.log"
done
```

For final size and artifact provenance, supply the original layer ZIP in the evidence directory and verify it before recording either worker. This preserves the extracted tree.

```bash
layerzip="$work/layers/dms-postgres-layer-v1.zip"
expected=c28508328b2b913df83dcd0b182992473fbb8e3748dc66d16201cae3202f695d
actual=$(sha256sum "$layerzip")
[[ "${actual%% *}" == "$expected" ]]
echo 'PASS original PostgreSQL layer ZIP checksum'
```

## 5. Complete candidate verification

1. Use the exact [ZIP and target-runtime probe commands](task-2-local-verification.md#5-build-extract-and-load-each-function-zip) with the fixed `runtime`, `platform` and `image` from step 1. Require handler loading and direct dependencies from each extracted ZIP. Report Request must return a seven-day dry run with zero writes and messages. For Photo Operations and Photo Resize, verify Sharp 0.35.6 and the actual synthetic WebP at 96 × 48. For each PostgreSQL worker, retain the extra constructor probe above and the guide’s read-only synthetic TLS probe when completing its layer compatibility record.
2. Run the exact [packaged mock commands](task-2-local-verification.md#6-exercise-the-extracted-handlers-with-repository-mocks) using `test_image="$image"` and `test_platform="$platform"`. Run `suite=task2-api`, `suite=photo-resize`, `suite=report-lambdas`, and `suite=notification-lambdas`. Expect 4, 9, 13 and 8 passing tests. Keep fixtures in the test mount outside the function ZIPs.
3. Run the [size, checksum and manifest commands](task-2-local-verification.md#7-measure-and-record-the-deployment-candidates) for all eight functions. Include actual dependency versions from the extracted locks, layer archive size and SHA-256 for the two workers, ZIP root verification, packaged mock results, and the successful target probes. Keep the Report Export layer association open until the approved inventory identifies it. The final manifest records local candidate verification and preserves the AWS deployment hold.

Keep the five processing functions deferred. The notification Streams SCP restriction remains deferred. No live demo, database migration or Elastic Beanstalk rebuild is needed for these steps.
