[CmdletBinding()]
param(
    [string]$FontInputs,
    [string]$NpmCache,
    [string]$PythonPath,
    [string]$RpmInputs,
    [ValidatePattern('^task2-[a-z0-9-]+$')]
    [string]$OutputName = 'task2-report-reads-standard'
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
$final = Join-Path $artifacts $OutputName
$pending = Join-Path $artifacts ('task2-dynamic-report-standard-pending-' + [Guid]::NewGuid().ToString('N'))
if (Test-Path -LiteralPath $final) { throw "Final release already exists at $final." }
if (!$NpmCache) {
    throw 'Supply the verified application npm cache with -NpmCache. Use prepare-standard-report-npm-cache.ps1 on the connected Windows host to populate it.'
}
$npmCachePath = (Resolve-Path -LiteralPath $NpmCache).Path
if (!$FontInputs) { $FontInputs = Join-Path $repo '.dms-aws-build-Y6ntJk/context/.build-inputs' }
$fonts = (Resolve-Path -LiteralPath $FontInputs).Path
$docker = (Get-Command docker.exe -CommandType Application).Source
$node = (Get-Command node.exe -CommandType Application).Source
$endpoint = @('--host', 'npipe:////./pipe/dockerDesktopLinuxEngine')
$verifier = Join-Path $PSScriptRoot 'verify-standard-report-package.py'
$baseArgs = @(
    '--build-arg', 'DMS_AL2023_IMAGE=amazonlinux:2023@sha256:420626b3a88df1e5f87b9edb925aabe5ba35d1637b7ada340221f84895b61586'
)
$rpmArgs = @()
if ($RpmInputs) {
    $rpmRoot = (Resolve-Path -LiteralPath $RpmInputs).Path
    $repoPrefix = $repo.TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
    if (!$rpmRoot.StartsWith($repoPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Put the retained RPM bundle in a directory inside the workspace.'
    }
    for ($directory = Get-Item -LiteralPath $rpmRoot -Force; $directory.FullName -ne $repo; $directory = $directory.Parent) {
        if ($directory -isnot [IO.DirectoryInfo] -or ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Expected an unlinked RPM input directory at $($directory.FullName)."
        }
    }

    $groups = @('runtime', 'bundle', 'verify')
    $entries = @(Get-ChildItem -LiteralPath $rpmRoot -Force)
    if ($entries.Count -ne $groups.Count -or (Compare-Object $groups @($entries.Name))) {
        throw 'The RPM bundle must contain exactly the runtime, bundle, and verify directories.'
    }
    foreach ($entry in $entries) {
        if (!$entry.PSIsContainer -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Expected an unlinked RPM group directory at $($entry.FullName)."
        }
        $packages = @(Get-ChildItem -LiteralPath $entry.FullName -Force)
        if (!$packages.Count) { throw "RPM group '$($entry.Name)' is empty." }
        foreach ($package in $packages) {
            if ($package.PSIsContainer -or $package.Extension -ne '.rpm' -or
                ($package.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw "Expected a regular RPM file at $($package.FullName)."
            }
        }
    }
    $rpmArgs = @('--build-context', "dms-rpm-inputs=$rpmRoot")
}

function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program exited with code $LASTEXITCODE." }
}

if ((Invoke-Checked $docker ($endpoint + @('info', '--format', '{{.OSType}}'))) -ne 'linux') {
    throw 'Docker Desktop must be running its Linux engine.'
}
$null = New-Item -ItemType Directory -Path $pending
$context = (Invoke-Checked $node @((Join-Path $PSScriptRoot 'build-aws-app.mjs'), '--prepare-only')).Trim()
Invoke-Checked $python @('-B', $verifier, 'prepare', $context, $fonts, '--npm-cache', $npmCachePath)
Invoke-Checked $node @((Join-Path $PSScriptRoot 'standard-report-npm-cache.mjs'), 'verify',
    (Join-Path $context 'package-lock.json'), (Join-Path $context 'report-release-npm-cache'))

$export = Join-Path $pending 'export'
$null = New-Item -ItemType Directory -Path $export
$buildArgs = $endpoint + @(
    'buildx', 'build', '--platform', 'linux/amd64', '--pull=false', '--network', 'none',
    '--progress', 'plain', '--target', 'artifact-standard-report',
    '--build-arg', 'DMS_APP_BUILD_STAGE=build-standard-report',
    '--build-arg', 'DMS_PUBLIC_INPUT_STAGE=retained-public-inputs',
    '--build-arg', 'DMS_NPM_INPUT_STAGE=retained-npm-cache',
    '--output', "type=local,dest=$export", '--file', (Join-Path $context 'Dockerfile.aws')
) + $baseArgs + $rpmArgs + @($context)
$buildLog = Join-Path $pending 'linux-build-and-smoke.log'
try {
    # Buildx writes progress to stderr, including for a successful build.
    $ErrorActionPreference = 'Continue'
    & $docker @buildArgs 2>&1 | ForEach-Object { $_.ToString() } |
        Tee-Object -FilePath $buildLog
    $buildStatus = $LASTEXITCODE
} finally {
    $ErrorActionPreference = 'Stop'
}
if ($buildStatus -ne 0) {
    if (Select-String -LiteralPath $buildLog -Pattern 'process .+dnf install.+did not complete successfully' -Quiet) {
        throw "Offline Linux build failed during DNF package installation. Supply the verified Amazon Linux RPM bundle with -RpmInputs or use a builder with the required cached layers. See $buildLog."
    }
    if (Select-String -LiteralPath $buildLog -SimpleMatch 'ENOTCACHED' -Quiet) {
        throw "Offline npm install failed because a package was missing from the cache. Supply the verified application npm cache with -NpmCache. See $buildLog."
    }
    throw "Offline Linux build failed with Docker exit code $buildStatus. See $buildLog."
}
Invoke-Checked $python @('-B', $verifier, 'verify', (Join-Path $export 'dms-app.zip'))
foreach ($filename in @('dms-app.zip', 'dms-app.zip.sha256')) {
    Move-Item -LiteralPath (Join-Path $export $filename) -Destination (Join-Path $pending $filename)
}
$zip = Get-Item -LiteralPath (Join-Path $pending 'dms-app.zip')
$sha256 = (Get-FileHash -LiteralPath $zip.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
$manifest = [ordered]@{
    status = 'Verified local simple Elastic Beanstalk application. AWS activation held.'
    artifact = 'dms-app.zip'
    zipBytes = $zip.Length
    sha256 = $sha256
    runtime = 'Node v26.14.0 on Amazon Linux 2023 linux/amd64'
    sourceBaseline = 'Repository standard package target and scripts/deployment/standard-https/.platform'
    rollback = @{
        artifact = '../task2-dynamic-report-standard-final/dms-app.zip'
        sha256 = 'b304d1d1ba8a48e0e410970ee99624f3dbab6ba1954de2abc4c3c33bd3f9026a'
    }
    verification = @{
        patientReportSessionTests = 'Focused My Reports session and download tests'
        extractedZip = 'Integrity, exact HTTPS baseline files, server-only report header, health, assets, signed-out report pages and download'
        log = 'linux-build-and-smoke.log'
    }
    reusedEvidence = @(
        '../task2-dynamic-report-packaging/deployment-manifest.json',
        '../task2-dynamic-report-eb/runtime-verification.log',
        '../standard-https-release/dms-app.zip.sha256'
    )
    retainedArtifacts = @{
        reportFailure = '../task2-dynamic-report-packaging/zips/dms-report-failure.zip'
        reportRequest = '../task2-report-cognito-subject-fix/dms-report-request.zip'
        reportExport = '../task2-report-cognito-subject-fix/dms-report-export.zip'
    }
    environmentVariableNames = @(
        'AWS_REGION', 'REPORT_API_URL', 'COGNITO_USER_POOL_ID', 'COGNITO_CLIENT_ID',
        'COGNITO_CLIENT_SECRET', 'AUTH_SESSION_SECRET', 'DATABASE_URL', 'AWS_STORAGE_BUCKET',
        'DMS_RDS_CA_FILE', 'HOSTNAME', 'PORT', 'TASK2_REPORT_READS_ENABLED',
        'TASK2_PHOTO_STATE_ENABLED', 'TASK2_ASYNC_PHOTOS_ENABLED'
    )
    deployment = @(
        'After separate owner approval, verify the digest and deploy this ZIP as a new application version on the existing simple Node.js 26 AL2023 environment.',
        'Retain the existing instance profile, HTTPS secret, RDS TLS settings, Cognito and report API configuration. Keep deferred features disabled.',
        'Confirm HTTPS, HTTP redirect and health behavior. Verify My Reports on the configured routes with fictional accounts.',
        'For rollback, redeploy the recorded simple HTTPS application version and restore its saved environment properties.'
    )
    authorization = 'Shared LabRole effective permissions are unchanged. Use the controlled academic environment with fictional data only.'
}
$manifest | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $pending 'deployment-manifest.json') -Encoding UTF8
$prefix = $artifacts.TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
if (!(Resolve-Path -LiteralPath $pending).Path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -or
    ![IO.Path]::GetFullPath($final).StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Release directories must remain inside artifacts/aws.'
}
[IO.Directory]::Move($pending, $final)
Write-Host 'PASS simple Elastic Beanstalk report package verified. AWS activation held.'
Write-Host "$final\dms-app.zip ($($zip.Length) bytes)"
Write-Host "SHA-256 $sha256"
