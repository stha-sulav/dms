# Task 2 local release verification

For the S3 missing-object revision, select only `dms-report-read` and `dms-photo-operations` with repeated `--function` arguments in both source preparation and staging. Reuse their previously approved locks and the pinned Linux AMD64 image. The revision records eight passing tests for the combined extracted Task 2 API suite. The original eight-package procedure below documents the original verification inputs and baseline test counts. [Revision handoff](task-2-lambda-node26-packaging.md#s3-missing-object-revision)

**Keep the AWS deployment hold in place.** Use a fresh owner-designated build copy with synthetic fixtures. Keep credentials and production configuration outside the build and test environments. Retain the verified migration 0010 baseline, migration ZIP, source ZIPs and earlier Beanstalk releases. This procedure needs no migration rehearsal, live email test, IAM change or feature activation. [Current release evidence](task-2-release-readiness.md)

The owner completed the full Beanstalk build and verified all eight local Lambda candidates. Reuse the saved candidates, manifest, and checksum ledger for this release. The steps below document future verification runs. [Final manifest](../../artifacts/aws/task2-lambda-prep-owner-handoff/deployment-manifest.json) · [SHA256SUMS](../../artifacts/aws/task2-lambda-prep-owner-handoff/SHA256SUMS)

## Windows evidence handling

Run multiline Bash examples in WSL Bash or save them as `.sh` files. From Windows PowerShell, pass Docker flags as an argument array and mount saved probe scripts instead of passing Bash heredocs, pipes or `printf` newline escapes through PowerShell. Redirect the native command output to the evidence log, check `$LASTEXITCODE` immediately, and require the exact expected success marker. In Bash use `set -euo pipefail` before the listed commands. A log file or isolated `PASS` fragment alone is insufficient.

```powershell
# Populate $dockerArgs with the arguments for the chosen saved probe.
& docker @dockerArgs > $log
if ($LASTEXITCODE -ne 0) { throw "Docker probe failed. See $log" }
if ((Get-Content -LiteralPath $log) -cnotcontains $expectedMarker) {
  throw "Expected verification marker is missing from $log"
}
```

Windows PowerShell can write UTF-16 LE evidence logs with CRLF line endings. The final record generator reads bytes, decodes UTF-16 when it sees a BOM or UTF-8 with optional BOM otherwise, and normalizes CRLF and CR to LF in memory. Keep the original logs as written. [Owner's final record generator](../../artifacts/aws/task2-lambda-prep-owner-handoff/generate-verification-records.py)

## 1. Prepare the Windows build machine

On the owner’s interactive Windows account, verify the Windows edition and build, hardware virtualization and WSL before installing Docker Desktop. The earlier restricted account could not access WSL. If the owner account also reports `E_ACCESSDENIED`, have the Windows administrator check WSL access, virtualization and enterprise policy before continuing.

```powershell
Get-ComputerInfo -Property WindowsProductName,WindowsVersion,OsBuildNumber,CsSystemType,CsTotalPhysicalMemory
Get-CimInstance Win32_Processor | Select-Object Name,NumberOfLogicalProcessors,VirtualizationFirmwareEnabled,SecondLevelAddressTranslationExtensions
Get-PSDrive -PSProvider FileSystem
wsl --version
wsl --status
wsl --list --verbose
```

Install the official Docker Desktop installer for the host CPU and a supported Windows build. Docker lists 8 GB of host RAM and WSL 2.1.5 or later for its WSL backend. Enable hardware virtualization in firmware and install or update WSL through the approved Windows process. When WSL is missing, the owner can run `wsl --install` from an elevated terminal, restart if prompted, then run `wsl --update`. In Docker Desktop, select **Use the WSL 2 based engine** and use Linux containers. For the Bash commands below, enable Docker integration for the owner’s WSL 2 distro under **Resources → WSL integration**. Avoid exposing the Docker daemon over TCP or attaching a remote builder. [Docker Desktop Windows requirements](https://docs.docker.com/desktop/setup/install/windows-install/) · [Docker Desktop WSL setup](https://docs.docker.com/desktop/features/wsl/)

For this multi-stage build, start with a 16 GB host, four logical CPUs available to WSL, an 8 GB WSL memory budget and at least 30 GB free on the volume holding Docker’s Linux disk. Keep additional free space on the repository/artifact volume for working copies, extracted packages and logs. These are suggested starting resources for this repository. The build scripts enforce archive size limits and leave the machine sizing to the owner. On WSL, set resource caps through the supported `.wslconfig` settings when needed. Restart WSL and Docker Desktop after an owner-approved change. [WSL resource guidance](https://docs.docker.com/desktop/features/wsl/best-practices/)

```powershell
docker context show
docker version
docker info --format 'Engine={{.OSType}}/{{.Architecture}} CPUs={{.NCPU}} MemoryBytes={{.MemTotal}}'
docker buildx version
docker buildx inspect --bootstrap
docker system df
docker run --rm --platform linux/amd64 amazonlinux:2023 uname -m
node --version
npm.cmd --version
```

Expect a running local Linux daemon, Buildx with `linux/amd64`, `x86_64` from the AL2023 probe and host Node.js 26. The probe pulls a public image if needed. On an ARM Windows host, proceed only if Buildx advertises amd64 and the probe succeeds under emulation. An owner-managed x64 machine is the fallback if emulation is unavailable, unstable or too slow. For Lambda, run the matching architecture probe for each approved target independently of Beanstalk.

## 2. Run the full Elastic Beanstalk gate

Run in **PowerShell** from the root of the owner-designated isolated build copy. Use the existing application builder. The builder stages an allowlisted context, targets `linux/amd64` and exports from the Dockerfile’s `artifact` stage. It uses AL2023 and Node `26.14.0`. [Repository build procedure](aws-elastic-beanstalk.md#build-from-windows)

```powershell
$ErrorActionPreference = 'Stop'
$run = Join-Path (Get-Location) ('artifacts/task2-eb-verify-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
New-Item -ItemType Directory -Path $run | Out-Null
npm.cmd run build:aws 2>&1 | Tee-Object -FilePath (Join-Path $run 'build-aws.log')
if ($LASTEXITCODE -ne 0) { throw 'The Elastic Beanstalk build gate failed' }
```

The existing Dockerfile needs approved public inputs from the container registry, AL2023 package repositories, the public npm registry, Google Fonts and the public RDS CA trust store. Use the owner’s approved build environment with access to those inputs or a populated trusted BuildKit cache. The dependency execution, Next.js build and artifact verification stages disable Docker networking. Keep those boundaries and the staging allowlist intact. A `--prepare-only` run can diagnose staging but produces no verified release ZIP. [Dockerfile.aws](../../Dockerfile.aws) · [Build inputs](../../scripts/deployment/aws-build-inputs.mjs)

| Gate | Expected evidence |
| --- | --- |
| Build and dependency integrity | Type generation, scoped Biome, mocked application tests, Next.js route generation and standalone packaging pass. The RDS CA parses, the packaged AL2023 x64 Sharp and libvips encode a resized WebP, and the signed-out and synthetic authenticated checks succeed. |
| Host bootstrap | Independent digest, archive allowlist, protected extraction and idempotence checks pass. The app Procfile dispatches through `/etc/dms-aws-isolation/start-web`. Missing launcher or denied credential startup closes the gate. |
| HTTPS | `Elastic Beanstalk HTTPS, proxy buffers, HTTP fallback and certificate-check unit checks passed.` Recovery tests cover valid backup restore, refusal on unsafe or denied recovery, and restoring the previous target when activation fails. These are local Nginx and synthetic certificate checks. |
| AWS credential isolation | Three SDK credential-process tests pass. The Linux broker and installer suites verify mocked IMDSv2/STS, credential refresh, fail-closed startup, ownership and cache protections, packaged systemd units and existing session-policy restrictions. These checks use mocks and local fixtures. |
| Publication | The command prints the paths, sizes and SHA-256 digests of `dms-app.zip` and `dms-host-bootstrap.tar.gz` in one new `artifacts/aws/dms-release-*` directory, with separate checksum files. The build verifies the app ZIP is at most `500000000` bytes and the bootstrap archive at most `67108864` bytes. |

Use the exact new directory printed by the successful invocation. Recompute the hashes rather than selecting a directory by date.

```powershell
$release = Read-Host 'Exact new dms-release directory printed by build:aws'
foreach ($name in 'dms-app.zip','dms-host-bootstrap.tar.gz') {
  $file = Join-Path $release $name
  $expected = ((Get-Content -LiteralPath "$file.sha256" -Raw).Trim() -split '\s+')[0]
  $actual = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($expected -notmatch '^[a-f0-9]{64}$' -or $actual -ne $expected) { throw "Checksum failed for $name" }
  "$name $((Get-Item -LiteralPath $file).Length) bytes SHA-256 $actual"
}
```

If Docker cannot connect, check the local Linux context and restart Docker Desktop under the owner account. For exit 137 or an out-of-memory report, check Docker metrics, free host RAM and increase the WSL budget within host capacity. For disk exhaustion, check Docker’s storage volume as well as the artifact volume. Preserve earlier releases and avoid blanket cache or volume removal. For missing npm/font/CA inputs, fix the approved public-input path or cache. For any failed build verification step, retain the log and diagnose the failing test before rerunning the same command. [Repository troubleshooting](aws-elastic-beanstalk.md#troubleshooting-and-cleanup)

## 3. Inventory and stage the eight Lambda packages

The existing `.source.zip` files are reproducible source-review archives. A deployable ZIP candidate needs the approved dependency tree, target runtime and architecture evidence, valid root entries and passing tests on its extracted bytes. Use the Windows handoff instructions if your account cannot access an earlier source directory. [Accessible source manifest](../../artifacts/aws/task2-lambda-sources-owner-handoff/deployment-manifest.json) · [PowerShell regeneration](task-2-lambda-node26-packaging.md#windows-handoff-and-regeneration)

The owner confirmed `nodejs26.x`, `x86_64` and `index.handler` for all six existing functions. Use the same Linux package target for the two new functions, whose AWS runtime and CPU settings remain proposed. The owner verified the pinned target image with Node `v26.15.1`. Begin with the [Node.js 26 handoff](task-2-lambda-node26-packaging.md) for exact inputs and bulk installation commands. Record each existing function's previous code digest and each attached layer's version ARN and archive digest from the owner’s approved inventory. [Release runbook](task-2-release.md#lambda-packaging-and-evidence)

| Function | Source directory | Target Node.js runtime | Target CPU | Handler | Dependencies and lockfile | Required layer | Native requirements |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `dms-report-read` | `aws/dms-report-read/` | Proposed `nodejs26.x` | Proposed `x86_64` | `dms-report-read/index.handler` | `@aws-sdk/client-dynamodb`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` | None identified | None identified |
| `dms-photo-operations` | `aws/dms-photo-operations/` | Proposed `nodejs26.x` | Proposed `x86_64` | `dms-photo-operations/index.handler` | `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `sharp@0.35.6` | None identified | Sharp and libvips for Linux x64 glibc |
| `dms-photo-resize` | `aws/dms-photo-resize/` | Confirmed `nodejs26.x` | Confirmed `x86_64` | `index.handler` | `@aws-sdk/client-s3`, `sharp@0.35.6` | None identified in the source package manifest | Sharp and libvips for Linux x64 glibc |
| `dms-report-request` | `aws/dms-report-request/` | Confirmed `nodejs26.x` | Confirmed `x86_64` | `index.handler` | `@aws-sdk/client-dynamodb`, `@aws-sdk/client-sqs` | None identified | None identified |
| `dms-report-export` | `aws/dms-report-export/` | Confirmed `nodejs26.x` | Confirmed `x86_64` | `index.handler` | `@aws-sdk/client-dynamodb`, `@aws-sdk/client-s3` | `pg` required. `dms-postgres-layer` v1 verified locally, AWS association unconfirmed. | Layer passed on the local target. |
| `dms-report-failure` | `aws/dms-report-failure/` | Confirmed `nodejs26.x` | Confirmed `x86_64` | `index.handler` | `@aws-sdk/client-dynamodb` | None identified | None identified |
| `dms-notification-publisher` | `aws/dms-notification-publisher/` | Confirmed `nodejs26.x` | Confirmed `x86_64` | `index.handler` | `@aws-sdk/client-dynamodb`, `@aws-sdk/client-sns` | None identified | None identified |
| `dms-notification-handler` | `aws/dms-notification-handler/` | Confirmed `nodejs26.x` | Confirmed `x86_64` | `index.handler` | `@aws-sdk/client-dynamodb` | `pg` required. `dms-postgres-layer` v1 association confirmed. | Layer passed on the local target. |

Report Request, Export, Failure, Notification Publisher and Notification Handler remain deferred for live processing. The two nested handlers require their function directory and `task2-shared/` at the ZIP root. The six flat handlers require ZIP-root `index.mjs`. The current local candidates have approved manifests and individual lockfiles with AWS SDK `3.922.0`. The approval covers local packaging. For a new candidate set, retain the reviewed dependency versions unless the owner approves a change. [Final manifest](../../artifacts/aws/task2-lambda-prep-owner-handoff/deployment-manifest.json)

Use **Bash** in WSL 2 from the isolated repository root. The following needs `docker`, Python 3.9 or newer, `sha256sum`, `openssl` and `unzip`. Prepare these tools before entering the no-network verification environment.

```bash
set -euo pipefail
repo=$(pwd -P)
review="$repo/artifacts/aws/task2-lambda-sources-owner-handoff"
work=$(mktemp -d "$repo/artifacts/task2-lambda-verify-XXXXXXXX")
mkdir "$work"/{staging,approved,cache,zips,extracted,evidence,layers}
(cd "$review" && sha256sum -c SHA256SUMS)
python3 -B - "$review" "$work" <<'PY'
import hashlib, json, pathlib, sys, zipfile
review, work = map(pathlib.Path, sys.argv[1:])
for item in json.loads((review / 'deployment-manifest.json').read_text())['functions']:
    archive = review / item['sourceZip']
    assert hashlib.sha256(archive.read_bytes()).hexdigest() == item['sha256']
    with zipfile.ZipFile(archive) as z:
        assert z.testzip() is None and set(z.namelist()) == set(item['entries'])
        assert all(not p.startswith('/') and '\\' not in p and '..' not in pathlib.PurePosixPath(p).parts
                   for p in z.namelist())
        dest = work / 'staging' / item['function']
        dest.mkdir()
        z.extractall(dest)
print('Verified and staged all eight source archives')
PY
```

For **each** function, enter its confirmed values in the same Bash session. Wait for owner confirmation before using a proposed target. AWS `x86_64` maps to `linux/amd64`, and `arm64` maps to `linux/arm64`. The selector reports which repository mock suite to run after the target-runtime probe. The cache-preparation commands may fetch public dependencies in an owner-authorized public-dependency environment. At that point mount only the approved manifest, lock and cache. Use empty npm user and global config. Transfer only reviewed lockfiles and the populated cache to the build copy. The pinned Lambda image must already be present for offline steps.

```bash
read -r -p 'Exact function name from the table: ' fn
read -r -p 'Owner-confirmed Lambda runtime: ' runtime
read -r -p 'Owner-confirmed CPU (x86_64 or arm64): ' cpu
read -r -p 'Approved official Lambda Node image reference with digest: ' image
[[ "$runtime" =~ ^nodejs([0-9]+)\.x$ ]] || exit 1
major=${BASH_REMATCH[1]}
[[ "$image" =~ ^public\.ecr\.aws/lambda/nodejs(:[a-zA-Z0-9._-]+)?@sha256:[0-9a-f]{64}$ ]] || exit 1

case "$cpu" in
  x86_64) platform=linux/amd64 ;;
  arm64) platform=linux/arm64 ;;
  *) printf 'Unknown Lambda CPU: %s\n' "$cpu" >&2; exit 1 ;;
esac
case "$fn" in
  dms-report-read|dms-photo-operations) suite=task2-api ;;
  dms-photo-resize) suite=photo-resize ;;
  dms-report-export|dms-report-failure) suite=report-lambdas ;;
  dms-notification-publisher|dms-notification-handler) suite=notification-lambdas ;;
  dms-report-request) suite=DRY_RUN ;; # The section 5 runtime probe runs this case.
  *) printf 'Unknown Task 2 function: %s\n' "$fn" >&2; exit 1 ;;
esac
printf '%s %s %s verification=%s\n' "$fn" "$runtime" "$platform" "$suite"
```

Use the exact install commands below, then follow the [layer preparation and check](#4-obtain-or-rebuild-the-postgresql-layer) for the two PostgreSQL workers, [ZIP creation and target-runtime probes](#5-build-extract-and-load-each-function-zip) for all eight functions, the [offline mock commands](#6-exercise-the-extracted-handlers-with-repository-mocks) for the selected suites, and the [size, checksum and manifest commands](#7-measure-and-record-the-deployment-candidates).

```bash
# Once per target, fetch the approved image in the public-input environment.
docker pull --platform "$platform" "$image"
docker run --rm --pull=never --network none --platform "$platform" \
  --entrypoint /var/lang/bin/node "$image" \
  -p 'JSON.stringify({node:process.version,platform:process.platform,arch:process.arch,glibc:process.report.getReport().header.glibcVersionRuntime})'

lockdir="$work/approved/$fn"       # Contains the owner-approved package.json
stage="$work/staging/$fn"
cache="$work/cache/$fn"
mkdir -p "$cache"
# Public-input environment only. Run lock generation once for newly approved inputs.
docker run --rm --pull=never --platform "$platform" --entrypoint /bin/bash \
  --mount "type=bind,src=$lockdir,dst=/inputs" \
  --mount "type=bind,src=$cache,dst=/npm-cache" -w /inputs "$image" -ec '
  : > /tmp/dms-npm-user.npmrc; : > /tmp/dms-npm-global.npmrc
  export npm_config_userconfig=/tmp/dms-npm-user.npmrc npm_config_globalconfig=/tmp/dms-npm-global.npmrc
  npm install --package-lock-only --ignore-scripts --include=optional --no-audit --no-fund \
    --registry=https://registry.npmjs.org --cache /npm-cache
  node -e '\''for (const [name, item] of Object.entries(require("./package-lock.json").packages)) {
    if (name && (!item.resolved || new URL(item.resolved).origin !== "https://registry.npmjs.org" || !item.integrity || item.link)) throw Error(name);
  }'\''
  npm ci --omit=dev --include=optional --ignore-scripts --no-audit --no-fund \
    --registry=https://registry.npmjs.org --cache /npm-cache
'

# Offline build copy. Stage only the approved manifest and lock from the dependency step.
cp "$lockdir/package.json" "$lockdir/package-lock.json" "$stage/"
docker run --rm --pull=never --network none --platform "$platform" --entrypoint /bin/bash \
  --mount "type=bind,src=$stage,dst=/var/task" \
  --mount "type=bind,src=$cache,dst=/npm-cache,readonly" -w /var/task "$image" -ec '
  : > /tmp/dms-npm-user.npmrc; : > /tmp/dms-npm-global.npmrc
  export npm_config_userconfig=/tmp/dms-npm-user.npmrc npm_config_globalconfig=/tmp/dms-npm-global.npmrc
  cp -a /npm-cache /tmp/release-npm-cache
  npm ci --omit=dev --include=optional --offline --no-audit --no-fund --cache /tmp/release-npm-cache
  npm ls --omit=dev
'
```

Check the image probe against the recorded Node major, CPU, Linux and glibc. The new photo packages require a supported native Sharp target. The lock and cache preparation should start without an installed tree on another platform so npm records the appropriate optional dependencies. If `npm ci` reports an offline cache miss, populate the cache from the same reviewed lock under the matching target. Review the new lock before using it if the approved input changes. Keep the approved lockfiles and hashes with the release. On reused lockfiles, skip lock generation and keep the cache prefetch `npm ci` step.

## 4. Obtain or rebuild the PostgreSQL layer

The owner supplies the exact already-attached version ZIP for each worker and its approved version ARN, runtime and architecture metadata, and AWS `CodeSha256`. The authorized owner can obtain the archive through the Lambda console or the read-only `get-layer-version-by-arn` operation in the separate owner AWS environment. Use only that operation’s short-lived `Content.Location` to retrieve the exact version. Keep the signed URL out of logs and out of the local build copy. Verify the archive digest against `Content.CodeSha256` before trusting or extracting it. If the scope stays entirely offline, use an existing verified copy provided by the owner. [AWS CLI layer retrieval](https://docs.aws.amazon.com/cli/latest/reference/lambda/get-layer-version-by-arn.html)

For an approved **rebuild**, create `"$layerroot/nodejs"` and give it its own `package.json` and reviewed lock with the exact approved `pg` version. The `pg` version in the RDS migration bundle is a separate dependency record. Use the lock/cache and offline `npm ci` procedure above with `stage="$layerroot/nodejs"` and the matching Lambda image. Retain `nodejs/package-lock.json` in the archive. Record the digest and identify it in the manifest as a **local candidate** with no assigned version ARN. Keep production layer selection unchanged while the hold is active.

Save this packer in the new work directory. It gives function and layer ZIPs a stable ordering and timestamp, preserves executable bits and refuses targets outside the staging tree. Identical staging content and the same Python/zlib toolchain yield identical ZIP bytes.

```bash
cat > "$work/zip-tree.py" <<'PY'
import pathlib, sys, zipfile
root, output, *entries = sys.argv[1:]
root = pathlib.Path(root).resolve(strict=True)
paths = []
for name in entries:
    source = root / name
    assert source.exists(), name
    paths.extend(source.rglob('*') if source.is_dir() else [source])
with zipfile.ZipFile(output, 'x') as archive:
    for path in sorted(paths):
        target = path.resolve(strict=True)
        assert target.is_relative_to(root), path
        if path.is_dir():
            assert not path.is_symlink(), path
            continue
        assert target.is_file(), path
        info = zipfile.ZipInfo(path.relative_to(root).as_posix(), (1980, 1, 1, 0, 0, 0))
        info.create_system = 3
        info.external_attr = (0o100755 if target.stat().st_mode & 0o111 else 0o100644) << 16
        archive.writestr(info, target.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
PY
```

The Lambda Node image has no Python. The owner used a separate pinned Python image for ZIP assembly. Set `PYTHON_IMAGE` to the owner-approved Python image reference with its digest and load it into the local Docker daemon in advance. Use the Python container for ZIP assembly and the pinned Lambda image for installs and runtime probes. The retained record identifies the Lambda image digest. It gives no Python image digest.

```bash
[[ "${PYTHON_IMAGE:-}" =~ @sha256:[a-f0-9]{64}$ ]] || exit 1
zip_tree() {
  local input=$1 output=$2
  shift 2
  docker run --rm --pull=never --network none --platform linux/amd64 --entrypoint python \
    --mount "type=bind,src=$work/zip-tree.py,dst=/zip-tree.py,readonly" \
    --mount "type=bind,src=$input,dst=/input,readonly" \
    --mount "type=bind,src=$(dirname -- "$output"),dst=/output" \
    "$PYTHON_IMAGE" -B /zip-tree.py /input "/output/$(basename -- "$output")" "$@"
}
```

```bash
# From the same Bash session. Set layerroot to a fresh layer staging directory in $work/layers.
zip_tree "$layerroot" "$work/layers/pg-layer.candidate.zip" nodejs
unzip -tq "$work/layers/pg-layer.candidate.zip"
sha256sum "$work/layers/pg-layer.candidate.zip"
# Verify base64 SHA-256 against the owner-supplied AWS digest for a retrieved layer.
openssl dgst -sha256 -binary "$layerzip" | openssl base64 -A
echo
```

Set `layerzip` to the verified archive for the recorded worker and `major` to its confirmed Node major. Validate and extract to a fresh layer directory before mounting at `/opt`.

```bash
layerdir=$(mktemp -d "$work/layers/opt-XXXXXXXX")
python3 -B - "$layerzip" "$layerdir" "$major" <<'PY'
import pathlib, stat, sys, zipfile
archive, dest, major = sys.argv[1:]
assert major.isdecimal()
with zipfile.ZipFile(archive) as z:
    names = z.namelist()
    assert len(set(names)) == len(names) and z.testzip() is None
    for entry in z.infolist():
        path = pathlib.PurePosixPath(entry.filename)
        assert path.parts and path.parts[0] == 'nodejs' and '..' not in path.parts
        assert '\\' not in entry.filename and ':' not in entry.filename
        assert stat.S_IFMT(entry.external_attr >> 16) in (0, stat.S_IFREG, stat.S_IFDIR)
    assert ('nodejs/node_modules/pg/package.json' in names or
            f'nodejs/node{major}/node_modules/pg/package.json' in names)
    z.extractall(dest)
print('PASS pg layer ZIP integrity and runtime layout')
PY
```

Verify the function and layer sizes together in section 7. Require a `pg` ESM import resolving `/opt/nodejs/...`, without a copy in the function ZIP. Run the packaged worker mocks and, separately, a read-only `SELECT 1` through that layer against an owner-provisioned synthetic TLS PostgreSQL server on a Docker `--internal` network, using the fixture CA and a matching DNS name. Require the wrong hostname to fail. The layer test uses no RDS endpoint and needs no schema or migration. [Node.js layer paths](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-layers.html) · [Lambda base-image module resolution](https://docs.aws.amazon.com/lambda/latest/dg/cmr-base-images.html)

## 5. Build, extract and load each function ZIP

Run the following for each `fn`, keeping its `platform`, `image`, `runtime` and `stage` set. Save the ZIP under the new `$work` directory. Use a Linux staging filesystem if needed to preserve executable bits. ZIP only the allowlisted source entries and installed dependencies. Preserve the function lock at the root. Set `layerdir` to the verified extracted layer tree for the two `pg` workers. When the approved inventory lists no layer, use `layerdir=$(mktemp -d "$work/layers/empty-opt-XXXXXXXX")`. When multiple layers are attached, reproduce their inventory order in the local merged `/opt` tree and retain each original layer ZIP for size and digest review.

```bash
artifact="$work/zips/$fn.zip"
extract="$work/extracted/$fn"
test ! -e "$artifact" && mkdir "$extract"
roots=(index.mjs)
case "$fn" in
  dms-report-read|dms-photo-operations) roots=("$fn" task2-shared) ;;
esac
zip_tree "$stage" "$artifact" "${roots[@]}" package.json package-lock.json node_modules
unzip -tq "$artifact"
python3 -B - "$artifact" "$review/deployment-manifest.json" "$fn" "$extract" <<'PY'
import json, pathlib, stat, sys, zipfile
archive, manifest, fn, extract = sys.argv[1:]
item = next(i for i in json.loads(pathlib.Path(manifest).read_text())['functions'] if i['function'] == fn)
required = set(item['entries']) | {'package.json', 'package-lock.json'}
seen = set()
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    for entry in z.infolist():
        name = entry.filename
        path = pathlib.PurePosixPath(name)
        mode = stat.S_IFMT(entry.external_attr >> 16)
        assert name and not name.startswith('/') and '\\' not in name and ':' not in name
        assert '..' not in path.parts and name not in seen and mode in (0, stat.S_IFREG, stat.S_IFDIR), name
        dependency_source = (path.parts[0] == 'node_modules' and not entry.is_dir()
                             and path.name.lower() in ('credentials.js', 'credentials.mjs',
                                 'credentials.cjs', 'credentials.d.ts',
                                 'credentials.js.map', 'credentials.d.ts.map'))
        assert all(p.lower() not in ('.git', '.aws', '.npmrc', 'credentials', 'id_ed25519', 'id_rsa')
                   and not p.lower().startswith('.env')
                   and (not p.lower().startswith('credentials.')
                        or (dependency_source and i == len(path.parts) - 1))
                   for i, p in enumerate(path.parts)), name
        assert path.suffix.lower() not in ('.pem', '.key', '.p12', '.pfx'), name
        if not entry.is_dir():
            assert name in required or name.startswith('node_modules/'), name
        seen.add(name)
    assert required <= seen and any(n.startswith('node_modules/') for n in seen)
    z.extractall(extract)
print('PASS ZIP integrity and entry allowlist', fn)
PY
```

The `credentials.*` exception is restricted to the six listed dependency source or source-map filenames at the final path component inside `node_modules/`. Credential directories, root credential files, environment files, key extensions, unsafe paths, duplicate entries, and symlinks remain excluded. [Owner's final ZIP verifier](../../artifacts/aws/task2-lambda-prep-owner-handoff/verify-zip.py)

Run the target-runtime checks on the extracted bytes. For Sharp this must actually encode a resized image. For workers using `pg`, require the Lambda image’s native ESM lookup from `/opt`; a local npm fallback can mask a missing or incompatible layer. The AWS runtime-provided SDK also must not mask missing function dependencies, so the probe requires each declared direct dependency to resolve from the package. [Lambda dependency resolution](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-package.html)

```bash
docker run --rm -i --pull=never --network none --platform "$platform" \
  --entrypoint /var/lang/bin/node -w /var/task \
  --mount "type=bind,src=$extract,dst=/var/task,readonly" \
  --mount "type=bind,src=$layerdir,dst=/opt,readonly" \
  -e "NODE_PATH=/opt/nodejs/node$major/node_modules:/opt/nodejs/node_modules:/var/runtime/node_modules" \
  -e AWS_EC2_METADATA_DISABLED=true -e AWS_REGION=us-east-1 \
  -e LIVE=false -e ENABLE_WRITES=false -e TASK2_API_ENABLED=false \
  "$image" --input-type=module - "$fn" "$runtime" "$platform" <<'JS' | tee "$work/evidence/$fn.runtime.log"
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const [fn, runtime, platform] = process.argv.slice(2);
const major = /^nodejs(\d+)\.x$/.exec(runtime)?.[1];
assert.ok(major);
assert.equal(process.versions.node.split('.')[0], major);
assert.equal(process.platform, 'linux');
assert.ok(['linux/amd64', 'linux/arm64'].includes(platform));
assert.equal(process.arch, platform === 'linux/amd64' ? 'x64' : 'arm64');
const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8'));
for (const specifier of Object.keys(dependencies)) {
  assert.ok(import.meta.resolve(specifier).startsWith('file:///var/task/node_modules/'), specifier);
  await import(specifier);
}
const nested = ['dms-report-read', 'dms-photo-operations'].includes(fn);
const { handler } = await import(nested ? `./${fn}/index.mjs` : './index.mjs');
assert.equal(typeof handler, 'function');
if (['dms-report-export', 'dms-notification-handler'].includes(fn)) {
  assert.ok(import.meta.resolve('pg').startsWith('file:///opt/nodejs/'));
  assert.equal(typeof (await import('pg')).default.Client, 'function');
}
if (['dms-photo-operations', 'dms-photo-resize'].includes(fn)) {
  const { default: sharp } = await import('sharp');
  assert.equal(sharp.versions.sharp, '0.35.6');
  const png = await sharp({ create: { width: 640, height: 320, channels: 3, background: '#c0e0f0' } }).png().toBuffer();
  const webp = await sharp(png).resize({ width: 96 }).webp().toBuffer();
  const { width, height, format } = await sharp(webp).metadata();
  assert.deepEqual({ width, height, format }, { width: 96, height: 48, format: 'webp' });
  console.log(`PASS Sharp ${sharp.versions.sharp} libvips ${sharp.versions.vips} ${width}x${height} ${format}`);
}
if (fn === 'dms-report-request') {
  const res = await handler({ routeKey: 'POST /reports', body: JSON.stringify({
    patientId: '10000000-0000-4000-8000-000000000001', reportId: '10000000-0000-4000-8000-000000000002',
  }) });
  assert.equal(res.statusCode, 200);
  const { mode, writes, messages, rangeStart, rangeEnd } = JSON.parse(res.body);
  assert.deepEqual({ mode, writes, messages }, { mode: 'DRY_RUN', writes: 0, messages: 0 });
  assert.equal(Date.parse(rangeEnd) - Date.parse(rangeStart), 7 * 86400000);
  console.log('PASS report request DRY_RUN with zero writes and messages');
}
console.log(`PASS target handler ${fn} ${process.version} ${platform}`);
JS
grep -Fx "PASS target handler $fn v26.15.1 $platform" "$work/evidence/$fn.runtime.log"
```

When native loading fails, inspect `node_modules/@img` in the extraction. On AL2023 glibc expect `sharp-linux-x64` plus `sharp-libvips-linux-x64` for x64, or the corresponding `linux-arm64` packages for ARM. If `readelf` and `ldd` are available in a matching Linux diagnostic image, check the addon and libvips ELF machine fields and unresolved libraries. This is supplemental to the successful WebP smoke. An `ERR_MODULE_NOT_FOUND` for `pg` means the `/opt` layout, pinned layer, or Lambda runtime compatibility still needs attention. A package import from the runtime SDK means the function’s install or lock is incomplete.

For the worker TLS layer checkpoint from section 4, set `fixture_network` to the synthetic internal network, `fixture_host` to the DNS name in the synthetic database certificate, `fixture_wrong_name` to a second alias on that server, and `fixture_ca` to the **public** fixture CA file. The fixture uses database, role and password `synthetic` on port 5432. Verify that the target environment contains no external connection settings.

```bash
test "$(docker network inspect --format '{{.Internal}}' "$fixture_network")" = true
docker run --rm -i --pull=never --network "$fixture_network" --platform "$platform" \
  --entrypoint /var/lang/bin/node -w /var/task \
  --mount "type=bind,src=$extract,dst=/var/task,readonly" \
  --mount "type=bind,src=$layerdir,dst=/opt,readonly" \
  --mount "type=bind,src=$fixture_ca,dst=/tmp/fixture-ca.crt,readonly" \
  -e "NODE_PATH=/opt/nodejs/node$major/node_modules:/opt/nodejs/node_modules:/var/runtime/node_modules" \
  "$image" --input-type=module - "$fixture_host" "$fixture_wrong_name" <<'JS' | tee "$work/evidence/$fn.pg-tls.log"
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
assert.ok(import.meta.resolve('pg').startsWith('file:///opt/nodejs/'));
const [host, wrongName] = process.argv.slice(2);
assert.ok(host && wrongName && host !== wrongName);
const run = async (hostname) => {
  const client = new pg.Client({ host: hostname, port: 5432, database: 'synthetic', user: 'synthetic',
    password: 'synthetic', connectionTimeoutMillis: 3000,
    ssl: { ca: readFileSync('/tmp/fixture-ca.crt'), rejectUnauthorized: true, servername: hostname } });
  try {
    await client.connect();
    await client.query('BEGIN READ ONLY');
    assert.equal((await client.query('SELECT 1 AS ok')).rows[0].ok, 1);
  } finally { await client.end(); }
};
await run(host);
await assert.rejects(() => run(wrongName), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' });
console.log('PASS pg layer TLS read and negative hostname check');
JS
grep -Fx 'PASS pg layer TLS read and negative hostname check' "$work/evidence/$fn.pg-tls.log"
```

## 6. Exercise the extracted handlers with repository mocks

Run these after extracting and verifying all eight ZIPs. The test runner mounts only the extracted packages and the four reviewed test files, plus their three fixture files. It uses real function bytes and mock AWS/DB clients. The test files stay outside the ZIPs. Select the approved compatible image and platform for the suite under test. For a suite covering functions with different targets, run it on each relevant image/platform and keep the independent target-runtime checks in section 5 for each function. The hooks require the test runtime to support `node:module.registerHooks`. If a retained target lacks it, run the existing mocks in a compatible test runtime and record that distinction. Keep the exact-target unmocked import and Sharp checks mandatory. [Repository mock suite](../../aws/fixtures/report-lambda-mocks.mjs)

```bash
mocks="$work/mock-inputs"
mkdir -p "$mocks/fixtures"
cp "$repo/aws/"{task2-api,photo-resize,report-lambdas,notification-lambdas}.test.mjs "$mocks/"
cp "$repo/aws/fixtures/"{report-lambda-mocks.mjs,report-export-demo.json,report-failure-demo.json} "$mocks/fixtures/"

# Set suite to one of task2-api, photo-resize, report-lambdas, notification-lambdas.
# Set test_image and test_platform to the approved test image digest and platform.
docker run --rm --pull=never --network none --platform "$test_platform" \
  --entrypoint /bin/bash -e AWS_EC2_METADATA_DISABLED=true \
  --mount "type=bind,src=$mocks,dst=/fixtures,readonly" \
  --mount "type=bind,src=$work/extracted,dst=/packages,readonly" \
  "$test_image" -ec '
  cd "$(mktemp -d)"
  suite=$1
  cp -a /fixtures/. .
  mkdir node_modules
  for folder in /packages/dms-*; do
    name=${folder##*/}
    if [ -d "$folder/$name" ]; then ln -s "$folder/$name" "$name"; else ln -s "$folder" "$name"; fi
  done
  ln -s /packages/dms-photo-operations/task2-shared task2-shared
  if [ "$suite" = photo-resize ]; then sharp=photo-resize; else sharp=photo-operations; fi
  ln -s "/packages/dms-$sharp/node_modules/sharp" node_modules/sharp
  node --test --test-reporter=tap "$suite.test.mjs"
' _ "$suite" > "$work/evidence/$suite.${test_platform//\//-}.mock.log"
case "$suite" in
  task2-api) count=4 ;;
  photo-resize) count=9 ;;
  report-lambdas) count=13 ;;
  notification-lambdas) count=8 ;;
  *) exit 1 ;;
esac
mock_log="$work/evidence/$suite.${test_platform//\//-}.mock.log"
for marker in "# tests $count" "# pass $count" '# fail 0' '# skipped 0' '# cancelled 0' '# todo 0'; do
  grep -Fx "$marker" "$mock_log"
done
```

Expected counts for the checked-in suites are 4 API, 9 resize, 13 report worker and 8 notification tests, with zero failures or skips. Report Request gets its own packaged dry-run invocation in section 5. If a mock suite fails only when switching architectures, check that the Sharp packages mounted for that suite match its test platform. Use the photo staging/extraction prepared for that platform for the API or resize tests. Keep each verified target ZIP and log distinct.

## 7. Measure and record the deployment candidates

AWS lists a 50 MB compressed direct upload limit and a 250 MB uncompressed limit for the function plus all layers. This guide uses conservative local gates of 50,000,000 compressed bytes and 250,000,000 combined uncompressed bytes. If a candidate exceeds either gate, stop and review the dependencies and package contents. Record all measured sizes and preserve the hold. [AWS Lambda quotas](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html)

Repeat for each function after its checks pass. Set `layer_refs=()` for no layers, or list each attached layer in the approved order as `'/absolute/path/to/archive.zip=arn:aws:lambda:…:layer:…:version'`. Use `'/absolute/path/to/archive.zip=local-candidate'` for a rebuilt or unconfirmed attachment. Before recording a worker, save its successful TLS probe output as `$work/evidence/$fn.pg-tls.log` and its Node.js 26 constructor test as `$work/evidence/$fn.pg-init.log`. Set `mock_log` to the exact suite log relevant to that function, or to `$work/evidence/$fn.runtime.log` for Report Request. Record the suite’s test image and platform in `mock_image` and `mock_platform`; use the target values for Report Request. Repeat the record only in a fresh work directory if any artifact or runtime input changes.

```bash
python3 -B - "$work" "$review" "$fn" "$runtime" "$platform" "$image" \
  "$mock_log" "$mock_image" "$mock_platform" "${layer_refs[@]}" <<'PY'
import base64, hashlib, json, pathlib, re, sys, zipfile
work, review, fn, runtime, platform, image, mock, mock_image, mock_platform, *layers = sys.argv[1:]
work, review, mock = pathlib.Path(work), pathlib.Path(review), pathlib.Path(mock)

def read_log(path):
    raw = path.read_bytes()
    encoding = 'utf-16' if raw.startswith((b'\xff\xfe', b'\xfe\xff')) else 'utf-8-sig'
    return raw.decode(encoding).replace('\r\n', '\n').replace('\r', '\n')

source = next(item for item in json.loads((review / 'deployment-manifest.json').read_text())['functions']
              if item['function'] == fn)
runtime_log = work / 'evidence' / (fn + '.runtime.log')
assert '@sha256:' in image and '@sha256:' in mock_image
runtime_output = read_log(runtime_log)
assert re.search(rf'^PASS target handler {re.escape(fn)} v\d+\.\d+\.\d+ {re.escape(platform)}$',
                 runtime_output, re.M)
mock_output = read_log(mock)
if fn == 'dms-report-request':
    assert 'PASS report request DRY_RUN with zero writes and messages' in mock_output
else:
    counts = {'dms-report-read': 4, 'dms-photo-operations': 4, 'dms-photo-resize': 9,
              'dms-report-export': 13, 'dms-report-failure': 13,
              'dms-notification-handler': 8, 'dms-notification-publisher': 8}
    count = counts[fn]
    assert {f'# tests {count}', f'# pass {count}', '# fail 0', '# skipped 0',
            '# cancelled 0', '# todo 0'} <= set(mock_output.splitlines())
pg = bool(source['existingLayerDependenciesToVerify'])
tls_log = work / 'evidence' / (fn + '.pg-tls.log')
init_log = work / 'evidence' / (fn + '.pg-init.log')
if pg:
    assert layers and 'PASS pg layer TLS read and negative hostname check' in read_log(tls_log)
    assert f'PASS {fn} pg 8.23.1 resolved from /opt and initialized Client and Pool' in read_log(init_log)
sharp = 'sharp' in source['dependenciesToLock']
if sharp:
    assert re.search(r'^PASS Sharp 0\.35\.6 libvips 8\.18\.8 96x48 webp$', runtime_output, re.M)

def describe(path):
    raw = path.read_bytes()
    digest = hashlib.sha256(raw).digest()
    with zipfile.ZipFile(path) as z:
        assert z.testzip() is None, path.name
        unpacked = sum(entry.file_size for entry in z.infolist())
    return dict(archive=path.name, zipBytes=len(raw), uncompressedBytes=unpacked,
                sha256=digest.hex(), codeSha256=base64.b64encode(digest).decode())

archive = work / 'zips' / (fn + '.zip')
package = describe(archive)
attached = []
for ref in layers:
    path, identity = ref.rsplit('=', 1)
    assert identity == 'local-candidate' or re.fullmatch(r'arn:aws:lambda:[^:]+:\d{12}:layer:[^:]+:\d+', identity)
    attached.append({**describe(pathlib.Path(path)), 'version': identity})
total = package['uncompressedBytes'] + sum(layer['uncompressedBytes'] for layer in attached)
assert package['zipBytes'] <= 50_000_000 and total <= 250_000_000, (fn, package['zipBytes'], total)
lock = work / 'extracted' / fn / 'package-lock.json'
tree = json.loads(lock.read_text())['packages']
assert set(tree['']['dependencies']) == set(source['dependenciesToLock'])
versions = {name: tree[f'node_modules/{name}']['version'] for name in source['dependenciesToLock']}
native = {}
if sharp:
    cpu = {'linux/amd64': 'x64', 'linux/arm64': 'arm64'}[platform]
    for name in (f'@img/sharp-linux-{cpu}', f'@img/sharp-libvips-linux-{cpu}'):
        native[name] = tree[f'node_modules/{name}']['version']
record = dict(function=fn, rollout=source['rollout'], handler=source['handler'],
              sourceZip=source['sourceZip'], sourceSha256=source['sha256'], runtime=runtime,
              platform=platform, runtimeImage=image, package=package, layers=attached,
              combinedUncompressedBytes=total, lockSha256=hashlib.sha256(lock.read_bytes()).hexdigest(),
              directDependencyVersions=versions, nativeDependencyVersions=native,
              targetLog=runtime_log.name, mockLog=mock.name, mockImage=mock_image, mockPlatform=mock_platform,
              pgLayerVersion='8.23.1' if pg else None, pgInitLog=init_log.name if pg else None,
              pgTlsLog=tls_log.name if pg else None)
with (work / 'evidence' / (fn + '.verified.json')).open('x') as out:
    json.dump(record, out, indent=2)
    out.write('\n')
print(fn, package['zipBytes'], total, package['sha256'])
PY
```

After all eight records exist, generate the candidate manifest and checksums. Preserve the artifacts, locks and logs as one verification set. AWS deployment status remains on hold even when the candidate checks pass.

```bash
python3 -B - "$work" "$review" <<'PY'
import hashlib, json, pathlib, sys
work, review = map(pathlib.Path, sys.argv[1:])
source = json.loads((review / 'deployment-manifest.json').read_text())['functions']
records = []
for item in source:
    fn = item['function']
    record = json.loads((work / 'evidence' / (fn + '.verified.json')).read_text())
    package = record['package']
    assert fn == record['function'] and record['sourceSha256'] == item['sha256']
    assert hashlib.sha256((work / 'zips' / package['archive']).read_bytes()).hexdigest() == package['sha256']
    records.append(record)
assert len(records) == 8
with (work / 'deployment-manifest.json').open('x') as out:
    json.dump({'status': 'LOCALLY VERIFIED CANDIDATES - AWS DEPLOYMENT HOLD', 'functions': records}, out, indent=2)
    out.write('\n')
with (work / 'SHA256SUMS').open('x') as out:
    for record in records:
        package = record['package']
        out.write(f"{package['sha256']}  zips/{package['archive']}\n")
PY
(cd "$work" && sha256sum -c SHA256SUMS)
```

Retain the verified Beanstalk pair and checksum sidecars. The Lambda handoff consists of the candidate ZIPs, approved locks, runtime and mock logs, layer evidence, and the candidate manifest with matching checksums. Leave any incomplete check open with the failing command and environment details. Keep the migration 0010 evidence and previous artifacts as issued. [Existing AWS rollout and rollback runbook](task-2-release.md)
