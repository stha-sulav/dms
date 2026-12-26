[CmdletBinding()]
param(
    [string]$PythonPath,
    [ValidatePattern('^ro-[0-9a-f]{12}$')]
    [string]$ResumeFrom
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$windowsAppsPattern = '\\Microsoft\\WindowsApps\\'
[string]$python = if ($PSBoundParameters.ContainsKey('PythonPath')) {
    $executable = if (![string]::IsNullOrWhiteSpace($PythonPath)) {
        Get-Item -LiteralPath $PythonPath -ErrorAction SilentlyContinue
    }
    if ($executable -isnot [IO.FileInfo] -or $executable.Extension -ne '.exe' -or
        $executable.FullName -match $windowsAppsPattern) {
        throw "Invalid Python executable path '$PythonPath'. Pass the path to an installed Python executable with -PythonPath."
    }
    $executable.FullName
} else {
    Get-Command python.exe -CommandType Application -All -ErrorAction SilentlyContinue |
        Where-Object { $_.Source -notmatch $windowsAppsPattern } |
        Select-Object -First 1 -ExpandProperty Source
}
if (!$python) {
    throw 'No installed python.exe was found. Pass the full path to Python with -PythonPath.'
}

$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$artifacts = (Resolve-Path -LiteralPath (Join-Path $repo 'artifacts/aws')).Path
$previous = Join-Path $artifacts 'task2-dynamic-report-packaging'
$handoff = Join-Path $artifacts 'task2-lambda-prep-owner-handoff'
$synthetic = Join-Path $artifacts 'task2-synthetic-report-candidates'
$final = Join-Path $artifacts 'task2-report-ownership-final'
$pending = if ($ResumeFrom) {
    Join-Path $artifacts $ResumeFrom
} else {
    Join-Path $artifacts ('ro-' + [Guid]::NewGuid().ToString('N').Substring(0, 12))
}
$image = 'public.ecr.aws/lambda/nodejs:26@sha256:2d58cedb1f7e8006e034aafb31cc9321dedd3ebf8d9d35d47b0ace7a236a9136'
$functions = @('dms-report-request', 'dms-report-export')
$docker = (Get-Command docker.exe -CommandType Application).Source
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments, [string]$Log)
    $output = @(& $Program @Arguments)
    $exitCode = $LASTEXITCODE
    if ($Log) { [IO.File]::WriteAllLines($Log, [string[]]$output, $utf8) }
    $output | ForEach-Object { Write-Host $_ }
    if ($exitCode -ne 0) { throw "$Program exited with code $exitCode." }
}

function Write-Lf {
    param([string]$Path, [string]$Content)
    [IO.File]::WriteAllText($Path, ($Content.Replace("`r`n", "`n") + "`n"), $utf8)
}

function Get-Sha256 {
    param([string]$Path)
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Copy-NpmCacheTree {
    param([string]$Source, [string]$Destination)

    # Robocopy uses nonzero exit codes for successful copies and merges.
    $PSNativeCommandUseErrorActionPreference = $false
    & robocopy.exe $Source $Destination /E /R:2 /W:1 /IS /IT /IM /XJ /NP /NDL /NFL
    $exitCode = $LASTEXITCODE
    if ($exitCode -ge 8) {
        throw "Robocopy failed to stage npm cache from '$Source' to '$Destination' (exit $exitCode)."
    }
}

if (Test-Path -LiteralPath $final) { throw "Final output already exists at $final." }
$layerZip = Join-Path $handoff 'layers/dms-postgres-layer-v1.zip'
$layerHash = 'c28508328b2b913df83dcd0b182992473fbb8e3748dc66d16201cae3202f695d'
if ((Get-Sha256 $layerZip) -ne $layerHash) { throw 'PostgreSQL layer v1 input digest differs.' }

# Require the local Docker Desktop Linux endpoint. Every container uses --pull=never.
$dockerEndpoint = @('--host', 'npipe:////./pipe/dockerDesktopLinuxEngine')
Invoke-Checked $docker ($dockerEndpoint + @('image', 'inspect', '--format', '{{.Os}}/{{.Architecture}}', $image))
$run = $dockerEndpoint + @('run', '--rm', '--pull=never', '--platform', 'linux/amd64')
$offline = $run + @('--network', 'none')
$source = Join-Path $pending 'source-review'
$work = Join-Path $pending 'packaging'
$tools = Join-Path $pending 'tools'
$testInputs = Join-Path $pending 'test-inputs'
$approved = Join-Path $work 'approved'
$staging = Join-Path $work 'staging'
$extracted = Join-Path $work 'extracted'
$cache = Join-Path $work 'cache'
$evidence = Join-Path $work 'evidence'
$layer = Join-Path $work 'layers/opt'
$containerTools = @('--entrypoint', '/bin/bash', '--mount', "type=bind,src=$tools,dst=/tools,readonly")
if ($ResumeFrom) {
    $resumeDirectory = Get-Item -LiteralPath $pending
    if (!$resumeDirectory.PSIsContainer -or ($resumeDirectory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Expected an unlinked staging directory at $pending."
    }
} else {
    $null = New-Item -ItemType Directory -Path $pending
}
$artifactsPrefix = $artifacts.TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
if (!(Resolve-Path -LiteralPath $pending).Path.StartsWith($artifactsPrefix, [StringComparison]::OrdinalIgnoreCase) -or
    ![IO.Path]::GetFullPath($final).StartsWith($artifactsPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Release paths must be inside artifacts/aws.'
}

if (!$ResumeFrom) {
    $selectors = @('--function', $functions[0], '--function', $functions[1])
    $null = New-Item -ItemType Directory -Path $tools, "$testInputs/fixtures", "$testInputs/dms-report-failure"
    Invoke-Checked $python (@('-B', (Join-Path $PSScriptRoot 'prepare-task2-lambda-sources.py'), '--output-dir', $source) + $selectors)
    Invoke-Checked $python (@('-B', (Join-Path $PSScriptRoot 'stage-task2-lambda-packages.py'), '--source-dir', $source, '--output-dir', $work) + $selectors)
    $baseline = Get-Content -LiteralPath "$previous/deployment-manifest.json" -Raw | ConvertFrom-Json

    Expand-Archive -LiteralPath $layerZip -DestinationPath $layer
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    foreach ($name in $functions) {
        $oldLock = Join-Path $previous "approved/$name/package-lock.json"
        $oldZip = Join-Path $previous "zips/$name.zip"
        $expected = ($baseline.functions | Where-Object function -eq $name).sha256
        if ((Get-Sha256 $oldZip) -ne $expected) { throw "Prior $name ZIP digest differs." }
        # Authenticate the retained lock against the verified ZIP.
        $archive = [IO.Compression.ZipFile]::OpenRead($oldZip)
        try {
            $entry = $archive.GetEntry('package-lock.json')
            if (!$entry) { throw "Prior $name lockfile is missing." }
            $stream = $entry.Open()
            $sha = [Security.Cryptography.SHA256]::Create()
            try {
                $expectedLock = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant()
            } finally {
                $stream.Dispose()
                $sha.Dispose()
            }
        } finally { $archive.Dispose() }
        if ((Get-Sha256 $oldLock) -ne $expectedLock) { throw "Prior $name lockfile digest differs." }
        Copy-Item -LiteralPath $oldLock -Destination "$approved/$name/package-lock.json"
        Copy-Item -LiteralPath $oldLock -Destination "$approved/$name/previous-lock.json"
    }

    # Copy only cache data. Reuse both report caches, including content shared across functions.
    $newCache = Join-Path $cache '_cacache'
    $null = New-Item -ItemType Directory -Path $newCache
    foreach ($root in @($handoff, $synthetic, $previous)) {
        foreach ($name in $functions) {
            foreach ($part in @('content-v2', 'index-v5')) {
                $inputCache = Join-Path $root "cache/$name/_cacache/$part"
                if (Test-Path -LiteralPath $inputCache -PathType Container) {
                    Copy-NpmCacheTree -Source $inputCache -Destination (Join-Path $newCache $part)
                }
            }
        }
    }

    Write-Lf "$tools/acquire.sh" @'
set -euo pipefail
export npm_config_userconfig=/dev/null npm_config_globalconfig=/tmp/dms-npm-global
export npm_config_registry=https://registry.npmjs.org npm_config_cache=/cache
export AWS_EC2_METADATA_DISABLED=true
export DMS_NPM_ROOT="$(npm root --global)/npm"
cd /inputs/dms-report-request
npm install --package-lock-only --prefer-offline --ignore-scripts --no-audit --no-fund --no-update-notifier --fetch-retries=0 --fetch-timeout=30000
node /inputs/acquire.mjs
'@
    Write-Lf "$approved/acquire.mjs" @'
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";

const require = createRequire(process.env.DMS_NPM_ROOT + "/package.json");
const cacache = require("cacache");
const pacote = require("pacote");
const cache = "/cache/_cacache";
const registry = "https://registry.npmjs.org";
const read = (fn, file) => JSON.parse(readFileSync(`/inputs/${fn}/${file}`, "utf8"));
const previousExport = read("dms-report-export", "previous-lock.json");
const previousRequest = read("dms-report-request", "previous-lock.json");
const locks = {
  "dms-report-request": read("dms-report-request", "package-lock.json"),
  "dms-report-export": read("dms-report-export", "package-lock.json"),
};
const oldRequestDeps = previousRequest.packages[""].dependencies;
const requiredDeps = {
  "dms-report-request": { ...oldRequestDeps, "@aws-sdk/client-lambda": "3.922.0" },
  "dms-report-export": previousExport.packages[""].dependencies,
};
assert.deepEqual(locks["dms-report-export"], previousExport);

const tarballs = new Map();
for (const [fn, lock] of Object.entries(locks)) {
  const manifest = read(fn, "package.json");
  assert.equal(lock.lockfileVersion, 3);
  assert.equal(lock.name, manifest.name);
  assert.deepEqual(manifest.dependencies, requiredDeps[fn]);
  assert.deepEqual(lock.packages[""].dependencies, manifest.dependencies);
  for (const [name, pin] of Object.entries(manifest.dependencies)) {
    assert.match(pin, /^\d+\.\d+\.\d+$/);
    assert.equal(lock.packages[`node_modules/${name}`].version, pin);
  }
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (!path) continue;
    const pkg = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
    const basename = pkg.split("/").at(-1);
    assert.match(path, /^(?:node_modules\/(?:@[\w.-]+\/)?[\w.-]+\/)*node_modules\/(?:@[\w.-]+\/)?[\w.-]+$/);
    assert.match(entry.version, /^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/);
    assert.equal(entry.resolved, `${registry}/${pkg}/-/${basename}-${entry.version}.tgz`);
    assert.match(entry.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
    assert.ok(!entry.link && !entry.inBundle && !entry.hasInstallScript, path);
    if (fn === "dms-report-request") {
      const previous = previousRequest.packages[path];
      if (previous) {
        for (const field of ["version", "resolved", "integrity"])
          assert.equal(entry[field], previous[field], `Prior lock changed: ${path} ${field}`);
      }
    }
    if (tarballs.has(entry.resolved)) assert.equal(tarballs.get(entry.resolved), entry.integrity);
    tarballs.set(entry.resolved, entry.integrity);
  }
}
for (const path of Object.keys(previousRequest.packages)) {
  assert.ok(Object.hasOwn(locks["dms-report-request"].packages, path), `Prior lock entry missing: ${path}`);
}

const evidence = [];
for (const [url, integrity] of tarballs) {
  const reused = Boolean(await cacache.get.hasContent(cache, integrity));
  if (!reused) {
    const tarball = await pacote.tarball(url, {
      cache, registry, integrity, preferOffline: true, fetchRetries: 0, fetchTimeout: 30_000,
    });
    await cacache.put(cache, `dms-approved:${url}`, tarball, { integrity, algorithms: ["sha512"] });
  }
  // Read by digest to detect corrupted content before invoking offline npm ci.
  await cacache.get.byDigest(cache, integrity);
  evidence.push({ url, integrity, source: reused ? "reused-cache" : "registry" });
}
writeFileSync("/inputs/dependency-inputs.json", JSON.stringify(evidence, null, 2) + "\n", { flag: "wx" });
console.log(`PASS locks and SHA-512 integrity, ${evidence.filter((item) => item.source === "registry").length} missing tarballs acquired`);
'@

    Write-Lf "$tools/install.sh" @'
set -euo pipefail
export npm_config_userconfig=/dev/null npm_config_globalconfig=/tmp/dms-npm-global
export npm_config_registry=https://registry.npmjs.org npm_config_cache=/tmp/dms-cache
node -e 'const a = require("node:assert/strict"); a.equal(process.version,"v26.15.1"); a.equal(process.arch,"x64"); a.equal(process.platform,"linux"); a.ok(process.report.getReport().header.glibcVersionRuntime); console.log("PASS pinned Node v26.15.1 Linux x64 glibc");'
mkdir /tmp/dms-cache
cp -R /cache/_cacache /tmp/dms-cache/
for fn in dms-report-request dms-report-export; do
  cd "/packages/$fn"
  npm ci --offline --omit=dev --ignore-scripts --no-bin-links --no-audit --no-fund --no-update-notifier
  npm ls --offline --omit=dev --all --json > "/evidence/$fn.dependencies.json"
done
echo 'PASS both offline dependency installs'
'@

    Write-Lf "$testInputs/extracted-hooks.mjs" @'
import { registerHooks } from "node:module";
const replacements = new Map([
  ["./dms-report-request/index.mjs", "dms-report-request/index.mjs"],
  ["./dms-report-export/index.mjs", "dms-report-export/index.mjs"],
]);
registerHooks({
  resolve(specifier, context, next) {
    const target = replacements.get(specifier);
    if (target && context.parentURL === "file:///tmp/report-suite/report-lambdas.test.mjs") {
      return { url: "file:///packages/" + target, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
'@
    Write-Lf "$tools/tests.sh" @'
set -euo pipefail
mkdir /tmp/report-suite
cp -R /test-inputs/. /tmp/report-suite/
cd /tmp/report-suite
ln -s /packages/dms-report-request/node_modules node_modules
node --import ./extracted-hooks.mjs --test --test-reporter=tap ./report-lambdas.test.mjs | tee /tmp/report-tests.tap
for line in '# tests 31' '# pass 31' '# fail 0' '# skipped 0' '# cancelled 0' '# todo 0'; do
  grep -Fxq "$line" /tmp/report-tests.tap
done
echo 'PASS 31 focused tests with both extracted report handlers'
'@

    foreach ($file in @('report-lambdas.test.mjs', 'report-job.mjs', 'report-ownership.mjs',
        'fixtures/report-lambda-mocks.mjs', 'fixtures/report-export-demo.json', 'fixtures/report-failure-demo.json',
        'dms-report-failure/index.mjs')) {
        Copy-Item -LiteralPath (Join-Path $repo "aws/$file") -Destination (Join-Path $testInputs $file)
    }

    # Check the exact runtime offline before giving the acquisition container registry access.
    Write-Lf "$tools/image.sh" @'
set -euo pipefail
node -e 'const a = require("node:assert/strict"); a.equal(process.version,"v26.15.1"); a.equal(process.platform,"linux"); a.equal(process.arch,"x64"); a.ok(process.report.getReport().header.glibcVersionRuntime); console.log("PASS pinned Node v26.15.1 Linux x64 glibc");'
'@
    Invoke-Checked $docker ($offline + $containerTools + @($image, '/tools/image.sh')) "$evidence/image.log"
    # This is the only network-enabled container. It receives package inputs and cache only.
    Copy-Item -LiteralPath "$tools/acquire.sh" -Destination "$approved/acquire.sh"
    Invoke-Checked $docker ($run + @('--entrypoint', '/bin/bash',
        '--mount', "type=bind,src=$approved,dst=/inputs", '--mount', "type=bind,src=$cache,dst=/cache",
        $image, '/inputs/acquire.sh')) "$evidence/dependency-acquisition.log"

    foreach ($name in $functions) {
        Copy-Item -LiteralPath "$approved/$name/package.json", "$approved/$name/package-lock.json" -Destination "$staging/$name"
    }
    Invoke-Checked $docker ($offline + $containerTools + @(
        '--mount', "type=bind,src=$staging,dst=/packages",
        '--mount', "type=bind,src=$cache,dst=/cache,readonly",
        '--mount', "type=bind,src=$evidence,dst=/evidence",
        $image, '/tools/install.sh')) "$evidence/offline-install.log"
} else {
    if (!(Select-String -LiteralPath "$evidence/dependency-acquisition.log" -SimpleMatch 'PASS locks and SHA-512 integrity' -Quiet) -or
        !(Select-String -LiteralPath "$evidence/offline-install.log" -SimpleMatch 'PASS both offline dependency installs' -Quiet)) {
        throw "Cannot resume without successful dependency verification and offline installs in $pending."
    }
}

Write-Lf "$tools/runtime.mjs" @'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

assert.equal(process.version, "v26.15.1");
assert.equal(process.platform, "linux");
assert.equal(process.arch, "x64");
assert.ok(process.report.getReport().header.glibcVersionRuntime);
const packageRoot = "/var/task";
const require = createRequire(join(packageRoot, "index.mjs"));
const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8"));
const lock = JSON.parse(readFileSync(join(packageRoot, "package-lock.json"), "utf8"));
for (const [name, version] of Object.entries(manifest.dependencies)) {
  assert.match(import.meta.resolve(name), /^file:\/\/\/var\/task\/node_modules\//);
  const packageDir = join(packageRoot, "node_modules", name);
  const metadata = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
  const lockedVersion = lock.packages[`node_modules/${name}`].version;
  assert.equal(lockedVersion, version, `Manifest and approved lock disagree for ${name}`);
  assert.equal(metadata.version, lockedVersion, `Installed version differs for ${name}`);
  await import(name);
}
const { handler } = await import("./index.mjs");
assert.equal(typeof handler, "function");
if (manifest.name === "dms-report-request-lambda") {
  const { CognitoJwtVerifier } = await import("aws-jwt-verify");
  assert.equal(typeof CognitoJwtVerifier.create, "function");
  const { LambdaClient, InvokeCommand } = await import("@aws-sdk/client-lambda");
  const sdk = new LambdaClient({ region: "us-east-1" });
  assert.equal(typeof sdk.send, "function");
  assert.equal(new InvokeCommand({ InvocationType: "RequestResponse" }).input.InvocationType, "RequestResponse");
  sdk.destroy();
  const result = await handler({
    routeKey: "POST /reports",
    body: JSON.stringify({
      patientId: "10000000-0000-4000-8000-000000000001",
      reportId: "10000000-0000-4000-8000-000000000002",
    }),
  });
  assert.equal(result.statusCode, 200);
  const { mode, writes, messages } = JSON.parse(result.body);
  assert.deepEqual({ mode, writes, messages }, { mode: "DRY_RUN", writes: 0, messages: 0 });
} else {
  assert.equal(manifest.name, "dms-report-export-lambda");
  assert.match(import.meta.resolve("pg"), /^file:\/\/\/opt\/nodejs\/node_modules\/pg\//);
  assert.equal(require("pg/package.json").version, "8.23.1");
  assert.equal(typeof (await import("pg")).default.Client, "function");
  await assert.rejects(handler({ operation: "verify-report-ownership.v1" }), {
    message: "Invalid report ownership event",
  });
}
console.log(`PASS ${manifest.name} extracted handler and actual dependency imports`);
'@
Write-Lf "$tools/runtime.sh" @'
set -euo pipefail
cd /var/task
node --input-type=module < /tools/runtime.mjs
'@

$review = Get-Content -LiteralPath "$source/deployment-manifest.json" -Raw | ConvertFrom-Json
$guardEnv = @('--env', 'AWS_EC2_METADATA_DISABLED=true', '--env', 'AWS_REGION=us-east-1',
    '--env', 'LIVE=false', '--env', 'REPORT_DLQ_TERMINAL_ENABLED=false')
$zipRecords = @()
foreach ($name in $functions) {
    $item = $review.functions | Where-Object function -eq $name
    $archivePath = Join-Path $work "zips/$name.zip"
    if ($ResumeFrom -and (Test-Path -LiteralPath $archivePath -PathType Leaf)) {
        $zipEvidence = Get-Content -LiteralPath "$evidence/$name.zip.log"
        if ($zipEvidence -notcontains "PASS ZIP integrity and entry allowlist $name" -or
            $zipEvidence -notcontains "SHA-256: $(Get-Sha256 $archivePath)") {
            throw "Cannot resume with an unverified or changed $name ZIP at $archivePath."
        }
    } else {
        $packRoots = @($item.entries) + @('package.json', 'package-lock.json', 'node_modules')
        Invoke-Checked $python (@('-B', "$handoff/zip-tree.py", "$staging/$name", $archivePath) + $packRoots)
        Invoke-Checked $python @('-B', "$handoff/verify-zip.py", $archivePath,
            "$source/deployment-manifest.json", $name, "$extracted/$name") "$evidence/$name.zip.log"
    }
    if ((Get-Sha256 "$extracted/$name/package-lock.json") -ne (Get-Sha256 "$approved/$name/package-lock.json")) {
        throw "Extracted $name lockfile differs."
    }

    $layerArgs = @()
    $layerSize = 0
    $layerName = $null
    if ($name -eq 'dms-report-export') {
        $layerArgs = @('--mount', "type=bind,src=$layer,dst=/opt,readonly",
            '--env', 'NODE_PATH=/opt/nodejs/node26/node_modules:/opt/nodejs/node_modules')
        $layerSize = 481119
        $layerName = 'dms-postgres-layer:1'
    }
    $zip = [IO.Compression.ZipFile]::OpenRead($archivePath)
    try {
        $uncompressed = ($zip.Entries | Measure-Object -Property Length -Sum).Sum
        foreach ($entry in $zip.Entries) {
            if ($entry.FullName -match '(^|/)node_modules/pg/') { throw "Unexpected bundled pg in $name." }
        }
    } finally { $zip.Dispose() }
    if (($uncompressed + $layerSize) -gt 250000000) {
        throw "$name and its layer exceed the combined extracted size gate."
    }
    Invoke-Checked $docker ($offline + $containerTools + $guardEnv + $layerArgs + @(
        '--mount', "type=bind,src=$extracted/$name,dst=/var/task,readonly",
        $image, '/tools/runtime.sh')) "$evidence/$name.runtime.log"

    $sha256 = Get-Sha256 $archivePath
    $digest = [byte[]]@(for ($i = 0; $i -lt $sha256.Length; $i += 2) {
        [Convert]::ToByte($sha256.Substring($i, 2), 16)
    })
    $zipRecords += [ordered]@{
        function = $name
        path = "packaging/zips/$name.zip"
        zipBytes = (Get-Item -LiteralPath $archivePath).Length
        uncompressedBytes = $uncompressed
        uncompressedBytesWithLayer = $uncompressed + $layerSize
        sha256 = $sha256
        codeSha256 = [Convert]::ToBase64String($digest)
        handler = 'index.handler'
        postgresLayer = $layerName
        sourceSha256 = $item.sha256
        lockfile = "packaging/approved/$name/package-lock.json"
        lockfileSha256 = Get-Sha256 "$approved/$name/package-lock.json"
        dependencyTree = "packaging/evidence/$name.dependencies.json"
        zipVerification = "packaging/evidence/$name.zip.log"
        runtimeProbe = "packaging/evidence/$name.runtime.log"
    }
}

Invoke-Checked $docker ($offline + $containerTools + $guardEnv + @(
    '--mount', "type=bind,src=$testInputs,dst=/test-inputs,readonly",
    '--mount', "type=bind,src=$extracted,dst=/packages,readonly",
    $image, '/tools/tests.sh')) "$evidence/report-lambdas.extracted.tap"

# Publish the manifest and verification records together only after every gate passes.
$manifest = [ordered]@{
    status = 'Verified local candidates. AWS activation held.'
    image = $image
    nodeVersion = 'v26.15.1'
    platform = 'linux/amd64'
    functions = $zipRecords
    dependencyInputs = 'packaging/approved/dependency-inputs.json'
    offlineInstall = 'packaging/evidence/offline-install.log'
    extractedTests = @{ passed = 31; failed = 0; log = 'packaging/evidence/report-lambdas.extracted.tap' }
    postgresLayerV1Sha256 = $layerHash
    reusedReleaseManifest = '../task2-dynamic-report-packaging/deployment-manifest.json'
    reusedArtifacts = @(
        '../task2-dynamic-report-packaging/zips/dms-report-failure.zip',
        '../task2-dynamic-report-eb/dms-app.zip',
        '../task2-lambda-prep-owner-handoff/layers/dms-postgres-layer-v1.zip'
    )
    activation = @{ live = $false; exportMapping = $false; dlqMapping = $false; dlqTerminal = $false }
}
foreach ($record in $zipRecords) {
    Write-Lf "$evidence/$($record.function).verified.json" (ConvertTo-Json -InputObject $record -Depth 6)
}
Write-Lf "$pending/deployment-manifest.json" (ConvertTo-Json -InputObject $manifest -Depth 8)
Write-Lf "$pending/SHA256SUMS" (($zipRecords | ForEach-Object { "$($_.sha256)  $($_.path)" }) -join "`n")
[IO.Directory]::Move($pending, $final)
Write-Host 'PASS final report ownership candidates verified locally. AWS activation held.'
Write-Host "Manifest: $final\deployment-manifest.json"
foreach ($record in $zipRecords) {
    Write-Host ("{0}\{1} ({2} bytes)" -f $final, $record.path.Replace('/', '\'), $record.zipBytes)
    Write-Host "  SHA-256: $($record.sha256)"
    Write-Host "  CodeSha256: $($record.codeSha256)"
}
