[CmdletBinding()]
param(
    [string]$PythonPath,
    [ValidatePattern('^task2-report-request-diagnostics(?:-[a-z0-9]+)?$')]
    [string]$OutputName = 'task2-report-request-diagnostics'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$artifacts = Join-Path $repo 'artifacts/aws'
$baseline = Join-Path $artifacts 'task2-report-ownership-final'
$helpers = Join-Path $artifacts 'task2-lambda-prep-owner-handoff'
$output = Join-Path $artifacts $OutputName
$name = 'dms-report-request'
$image = 'public.ecr.aws/lambda/nodejs:26@sha256:2d58cedb1f7e8006e034aafb31cc9321dedd3ebf8d9d35d47b0ace7a236a9136'
$docker = (Get-Command docker.exe -CommandType Application).Source
if (!$PythonPath) {
    $PythonPath = Get-Command python.exe -CommandType Application -All |
        Where-Object { $_.Source -notmatch '\\Microsoft\\WindowsApps\\' } |
        Select-Object -First 1 -ExpandProperty Source
}
if (!$PythonPath) { throw 'Pass the full path to an installed python.exe with -PythonPath.' }

function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program exited with code $LASTEXITCODE." }
}

function Get-Digest {
    param([string]$Path)
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

$engine = @('--host', 'npipe:////./pipe/dockerDesktopLinuxEngine')
Invoke-Checked $docker ($engine + @('image', 'inspect', '--format', '{{.Os}}/{{.Architecture}}', $image))
$offline = $engine + @('run', '--rm', '--pull=never', '--platform', 'linux/amd64',
    '--network', 'none', '--entrypoint', '/bin/bash')

$record = (Get-Content -LiteralPath "$baseline/deployment-manifest.json" -Raw | ConvertFrom-Json).functions |
    Where-Object function -eq $name
$rollback = Join-Path $baseline $record.path
$lock = Join-Path $baseline $record.lockfile
$cache = Join-Path $baseline 'packaging/cache'
if ((Get-Digest $rollback) -ne $record.sha256 -or (Get-Digest $lock) -ne $record.lockfileSha256) {
    throw 'The verified Request ZIP or dependency lockfile digest differs.'
}
if (!(Test-Path -LiteralPath "$cache/_cacache" -PathType Container)) { throw 'The verified offline npm cache is missing.' }

$null = New-Item -ItemType Directory -Path $output
$stage = Join-Path $output 'staging'
$null = New-Item -ItemType Directory -Path "$stage/$name"
$archive = Join-Path $output "$name.pending.zip"
$extracted = Join-Path $output 'extracted'
$entryManifest = Join-Path $baseline 'source-review/deployment-manifest.json'
$verify = Join-Path $helpers 'verify-zip.py'

Add-Type -AssemblyName System.IO.Compression.FileSystem
$previousZip = [IO.Compression.ZipFile]::OpenRead($rollback)
try {
    foreach ($entry in @('index.mjs', 'package.json')) {
        [IO.Compression.ZipFileExtensions]::ExtractToFile($previousZip.GetEntry($entry), (Join-Path $stage $entry))
    }
} finally { $previousZip.Dispose() }
Copy-Item -LiteralPath $lock -Destination "$stage/package-lock.json"
foreach ($entry in @('report-job.mjs', 'report-ownership.mjs', "$name/index.mjs", "$name/patient-authorization.mjs")) {
    Copy-Item -LiteralPath "$repo/aws/$entry" -Destination "$stage/$entry"
}

$runner = Join-Path $output 'run-offline.sh'
$script = @'
set -euo pipefail
node -e 'const a = require("node:assert/strict"); a.equal(process.version, "v26.15.1"); a.equal(process.platform, "linux"); a.equal(process.arch, "x64");'
cd /request
if [[ "$1" == install ]]; then
  export npm_config_userconfig=/dev/null npm_config_globalconfig=/tmp/request-npm-global npm_config_cache=/tmp/request-npm
  mkdir /tmp/request-npm
  cp -R /cache/_cacache /tmp/request-npm/
  npm ci --offline --omit=dev --ignore-scripts --no-bin-links --no-audit --no-fund --no-update-notifier
else
  node --input-type=module -e 'import assert from "node:assert/strict"; import { handler } from "./index.mjs"; import { handler as request } from "./dms-report-request/index.mjs"; assert.equal(typeof handler, "function"); assert.equal(handler, request);'
  node --test ./dms-report-request/diagnostics.test.mjs
fi
'@
[IO.File]::WriteAllText($runner, $script.Replace("`r`n", "`n"), [Text.UTF8Encoding]::new($false))
$container = $offline + @('--mount', "type=bind,src=$runner,dst=/run-offline.sh,readonly")
Invoke-Checked $docker ($container + @(
    '--mount', "type=bind,src=$stage,dst=/request",
    '--mount', "type=bind,src=$cache,dst=/cache,readonly",
    $image, '/run-offline.sh', 'install'))
if ((Get-Digest "$stage/package-lock.json") -ne $record.lockfileSha256) { throw 'The staged lockfile changed.' }

$packRoots = @($name, 'index.mjs', 'report-job.mjs', 'report-ownership.mjs', 'package.json', 'package-lock.json', 'node_modules')
Invoke-Checked $PythonPath (@('-B', "$helpers/zip-tree.py", $stage, $archive) + $packRoots)
Invoke-Checked $PythonPath @('-B', $verify, $archive, $entryManifest, $name, $extracted)
if ((Get-Digest "$extracted/package-lock.json") -ne $record.lockfileSha256) { throw 'The extracted lockfile differs.' }
Copy-Item -LiteralPath "$repo/aws/$name/diagnostics.test.mjs" -Destination "$extracted/$name"
$null = New-Item -ItemType Directory -Path "$extracted/fixtures"
Copy-Item -LiteralPath "$repo/aws/fixtures/report-lambda-mocks.mjs" -Destination "$extracted/fixtures"
Invoke-Checked $docker ($container + @('--mount', "type=bind,src=$extracted,dst=/request,readonly",
    $image, '/run-offline.sh', 'verify'))

$destination = Join-Path $output "$name.zip"
Move-Item -LiteralPath $archive -Destination $destination
$hash = Get-Digest $destination
$digest = [byte[]]@(for ($i = 0; $i -lt $hash.Length; $i += 2) {
    [Convert]::ToByte($hash.Substring($i, 2), 16)
})
$manifest = [ordered]@{
    path = $destination
    zipBytes = (Get-Item -LiteralPath $destination).Length
    sha256 = $hash
    codeSha256 = [Convert]::ToBase64String($digest)
    image = $image
    lockfileSha256 = $record.lockfileSha256
    rollbackPath = $rollback
    rollbackCodeSha256 = $record.codeSha256
}
$json = ConvertTo-Json -InputObject $manifest
[IO.File]::WriteAllText((Join-Path $output 'deployment-manifest.json'), $json + "`n", [Text.UTF8Encoding]::new($false))
Write-Output $json
