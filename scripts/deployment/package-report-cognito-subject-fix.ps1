[CmdletBinding()]
param(
    [string]$PythonPath,
    [ValidatePattern('^task2-report-cognito-subject-fix(?:-[a-z0-9]+)?$')]
    [string]$OutputName = 'task2-report-cognito-subject-fix'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$artifacts = Join-Path $repo 'artifacts/aws'
$baseline = Join-Path $artifacts 'task2-report-ownership-final'
$diagnostics = Join-Path $artifacts 'task2-report-request-diagnostics'
$helpers = Join-Path $artifacts 'task2-lambda-prep-owner-handoff'
$out = Join-Path $artifacts $OutputName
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

function Get-Sha256 {
    param([string]$Path)
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

$approved = Get-Content -LiteralPath "$baseline/deployment-manifest.json" -Raw | ConvertFrom-Json
$requestRollback = Get-Content -LiteralPath "$diagnostics/deployment-manifest.json" -Raw | ConvertFrom-Json
$image = 'public.ecr.aws/lambda/nodejs:26@sha256:2d58cedb1f7e8006e034aafb31cc9321dedd3ebf8d9d35d47b0ace7a236a9136'
if ($approved.image -cne $image -or $requestRollback.image -cne $image) { throw 'The verified image pin differs.' }
$engine = @('--host', 'npipe:////./pipe/dockerDesktopLinuxEngine')
Invoke-Checked $docker ($engine + @('image', 'inspect', '--format', '{{.Os}}/{{.Architecture}}', $image))
$offline = $engine + @('run', '--rm', '--pull=never', '--platform', 'linux/amd64',
    '--network', 'none', '--entrypoint', '/bin/bash')

$cache = Join-Path $baseline 'packaging/cache'
$layerZip = Join-Path $helpers 'layers/dms-postgres-layer-v1.zip'
if (!(Test-Path -LiteralPath "$cache/_cacache" -PathType Container)) { throw 'The verified offline npm cache is missing.' }
if ((Get-Sha256 $layerZip) -ne $approved.postgresLayerV1Sha256) { throw 'The retained layer digest differs.' }

$entryManifest = Join-Path $baseline 'source-review/deployment-manifest.json'
$entries = (Get-Content -LiteralPath $entryManifest -Raw | ConvertFrom-Json).functions
$null = New-Item -ItemType Directory -Path $out
$stage = Join-Path $out 'staging'
$extracted = Join-Path $out 'extracted'
$tests = Join-Path $out 'test-inputs'
$layer = Join-Path $out 'layer'
$null = New-Item -ItemType Directory -Path $stage, "$tests/fixtures", "$tests/dms-report-failure"
Expand-Archive -LiteralPath $layerZip -DestinationPath $layer
Add-Type -AssemblyName System.IO.Compression.FileSystem
$functions = @('dms-report-request', 'dms-report-export')
$rollbacks = @{}

foreach ($name in $functions) {
    $record = $approved.functions | Where-Object function -eq $name
    $rollback = Join-Path $baseline $record.path
    $expected = $record.sha256
    $rollbackCode = $record.codeSha256
    $lock = Join-Path $baseline $record.lockfile
    if ($name -eq 'dms-report-request') {
        $rollback = Join-Path $diagnostics "$name.zip"
        $expected = $requestRollback.sha256
        $rollbackCode = $requestRollback.codeSha256
        if ($requestRollback.lockfileSha256 -ne $record.lockfileSha256) { throw 'The Request dependency lock pin differs.' }
    }
    if ((Get-Sha256 $rollback) -ne $expected -or (Get-Sha256 $lock) -ne $record.lockfileSha256) {
        throw "The verified $name rollback ZIP or lockfile digest differs."
    }
    $rollbacks[$name] = @{ path = $rollback; sha256 = $expected; codeSha256 = $rollbackCode }
    $root = Join-Path $stage $name
    $null = New-Item -ItemType Directory -Path "$root/$name"
    $zip = [IO.Compression.ZipFile]::OpenRead($rollback)
    try {
        foreach ($entry in @('index.mjs', 'package.json')) {
            [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry($entry), (Join-Path $root $entry))
        }
    } finally { $zip.Dispose() }
    Copy-Item -LiteralPath $lock -Destination "$root/package-lock.json"
    $item = $entries | Where-Object function -eq $name
    foreach ($entry in $item.entries | Where-Object { $_ -ne 'index.mjs' }) {
        Copy-Item -LiteralPath "$repo/aws/$entry" -Destination "$root/$entry"
    }
}

foreach ($entry in @('report-lambdas.test.mjs', 'report-job.mjs', 'report-ownership.mjs',
        'fixtures/report-lambda-mocks.mjs', 'dms-report-failure/index.mjs')) {
    Copy-Item -LiteralPath "$repo/aws/$entry" -Destination "$tests/$entry"
}
Copy-Item -LiteralPath "$baseline/test-inputs/extracted-hooks.mjs" -Destination $tests

$runner = Join-Path $out 'run-offline.sh'
$shell = @'
set -euo pipefail
node -e 'const a = require("node:assert/strict"); a.equal(process.version,"v26.15.1"); a.equal(process.arch,"x64"); a.equal(process.platform,"linux");'
if [[ "$1" == install ]]; then
  export npm_config_userconfig=/dev/null npm_config_globalconfig=/tmp/report-npm-global npm_config_cache=/tmp/report-npm
  mkdir /tmp/report-npm
  cp -R /cache/_cacache /tmp/report-npm/
  for name in dms-report-request dms-report-export; do
    cd "/packages/$name"
    npm ci --offline --omit=dev --ignore-scripts --no-bin-links --no-audit --no-fund --no-update-notifier
  done
else
  node --input-type=module -e 'import assert from "node:assert/strict"; for (const name of ["dms-report-request","dms-report-export"]) { const {handler} = await import(`file:///packages/${name}/index.mjs`); assert.equal(typeof handler,"function"); }'
  mkdir /tmp/report-suite
  cp -R /test-inputs/. /tmp/report-suite/
  cd /tmp/report-suite
  ln -s /packages/dms-report-request/node_modules node_modules
  node --import ./extracted-hooks.mjs --test --test-reporter=tap \
    --test-name-pattern='^(accepts a signed non-RFC Cognito subject|rejects malformed Cognito subjects|rejects missing, expired|Export performs only the parameterized ownership SELECT|Export rejects invalid or mixed ownership events)' \
    ./report-lambdas.test.mjs | tee /tmp/report-tests.tap
  grep -Fxq '# pass 5' /tmp/report-tests.tap
fi
'@
[IO.File]::WriteAllText($runner, $shell.Replace("`r`n", "`n"), [Text.UTF8Encoding]::new($false))
$container = $offline + @('--mount', "type=bind,src=$runner,dst=/run-offline.sh,readonly",
    '--env', 'AWS_REGION=us-east-1', '--env', 'AWS_EC2_METADATA_DISABLED=true')
Invoke-Checked $docker ($container + @('--mount', "type=bind,src=$stage,dst=/packages",
    '--mount', "type=bind,src=$cache,dst=/cache,readonly", $image, '/run-offline.sh', 'install'))

foreach ($name in $functions) {
    $item = $entries | Where-Object function -eq $name
    $record = $approved.functions | Where-Object function -eq $name
    $pending = Join-Path $out "$name.pending.zip"
    $roots = @($item.entries) + @('package.json', 'package-lock.json', 'node_modules')
    Invoke-Checked $PythonPath (@('-B', "$helpers/zip-tree.py", "$stage/$name", $pending) + $roots)
    Invoke-Checked $PythonPath @('-B', "$helpers/verify-zip.py", $pending, $entryManifest, $name, "$extracted/$name")
    if ((Get-Sha256 "$extracted/$name/package-lock.json") -ne $record.lockfileSha256) {
        throw "The extracted $name lockfile differs."
    }
}

Invoke-Checked $docker ($container + @('--mount', "type=bind,src=$extracted,dst=/packages,readonly",
    '--mount', "type=bind,src=$layer,dst=/opt,readonly", '--mount', "type=bind,src=$tests,dst=/test-inputs,readonly",
    '--env', 'NODE_PATH=/opt/nodejs/node26/node_modules:/opt/nodejs/node_modules', $image, '/run-offline.sh', 'verify'))

$results = foreach ($name in $functions) {
    $zipPath = Join-Path $out "$name.zip"
    Move-Item -LiteralPath "$out/$name.pending.zip" -Destination $zipPath
    $hash = Get-Sha256 $zipPath
    $digest = [byte[]]@(for ($i = 0; $i -lt $hash.Length; $i += 2) {
        [Convert]::ToByte($hash.Substring($i, 2), 16)
    })
    [ordered]@{
        function = $name
        path = $zipPath
        zipBytes = (Get-Item -LiteralPath $zipPath).Length
        sha256 = $hash
        codeSha256 = [Convert]::ToBase64String($digest)
        rollback = $rollbacks[$name]
    }
}
$json = ConvertTo-Json -InputObject ([ordered]@{
    image = $image
    extractedTestsPassed = 5
    functions = $results
}) -Depth 5
[IO.File]::WriteAllText((Join-Path $out 'deployment-manifest.json'), $json + "`n", [Text.UTF8Encoding]::new($false))
Write-Output $json
