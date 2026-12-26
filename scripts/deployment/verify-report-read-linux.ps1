[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$release = Join-Path $repo 'artifacts/aws/task2-report-reads-final'
$zip = Join-Path $release 'dms-report-read.zip'
$expectedSha256 = 'c31d6211fe2865b94a8cbe53fed8afb84ef5b22f94f6554a7b7959e8c5af4370'
$image = 'public.ecr.aws/lambda/nodejs:26@sha256:2d58cedb1f7e8006e034aafb31cc9321dedd3ebf8d9d35d47b0ace7a236a9136'
$python = Get-Command python.exe -CommandType Application -All |
    Where-Object { $_.Source -notmatch '\\Microsoft\\WindowsApps\\' } |
    Select-Object -First 1 -ExpandProperty Source
if (!$python) { throw 'An installed python.exe is required.' }

$verifyArchive = @'
import base64
import hashlib
import stat
import sys
from io import BytesIO
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

root, archive_path = map(Path, sys.argv[1:3])
if archive_path.resolve() != archive_path or not archive_path.is_relative_to(root):
    raise ValueError("Expected a regular ZIP inside the workspace")
stage = Path(sys.argv[4])
if stage.resolve() != stage or stage.parent != root or not stage.name.startswith(".rr-"):
    raise ValueError("Expected a new Report Read staging directory inside the workspace")
payload = archive_path.read_bytes()
digest = hashlib.sha256(payload).digest()
if digest.hex() != sys.argv[3]:
    raise ValueError("Report Read ZIP SHA-256 differs from the verified candidate")
with ZipFile(BytesIO(payload)) as archive:
    names = archive.namelist()
    if len(set(names)) != len(names):
        raise ValueError("Duplicate ZIP entries")
    for entry in archive.infolist():
        path = PurePosixPath(entry.filename)
        if (path.is_absolute() or ".." in path.parts or "\\" in entry.filename
                or ":" in entry.filename or stat.S_ISLNK(entry.external_attr >> 16)):
            raise ValueError(f"Unsafe ZIP member: {entry.filename}")
    if archive.testzip() is not None:
        raise ValueError("ZIP CRC or decompression check failed")
    if ("dms-report-read/index.mjs" not in names or "index.mjs" in names
            or "dms-report-read/index.test.mjs" in names):
        raise ValueError("ZIP does not have the expected Lambda handler layout")
    package = stage / "package"
    package.mkdir()
    archive.extractall(package)
print(f"PASS ZIP CRC and handler layout ({len(names)} entries)")
print(f"ZIP bytes: {len(payload)}")
print(f"SHA-256: {digest.hex()}")
print(f"CodeSha256: {base64.b64encode(digest).decode('ascii')}")
'@
$docker = (Get-Command docker.exe -CommandType Application -ErrorAction Stop).Source
$engine = @('--host', 'npipe:////./pipe/dockerDesktopLinuxEngine')
$platform = & $docker @engine image inspect --format '{{.Os}}/{{.Architecture}}' $image
if ($LASTEXITCODE -ne 0 -or $platform -cne 'linux/amd64') {
    throw 'The pinned Linux/amd64 Lambda image must already be available locally.'
}

$probe = @'
set -euo pipefail
cd /verify/package
node --input-type=module <<'NODE'
import assert from "node:assert/strict";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { handler, signReportObject } from "./dms-report-read/index.mjs";

assert.equal(process.version, "v26.15.1");
assert.equal(process.platform, "linux");
assert.equal(process.arch, "x64");
assert.equal(typeof handler, "function");
assert.equal((await handler({})).statusCode, 404);
console.log("PASS extracted dms-report-read/index.handler on Node v26.15.1 Linux/amd64");

const store = new S3Client({
  region: "us-east-1",
  credentials: {
    accessKeyId: "SYNTHETIC_KEY",
    secretAccessKey: "synthetic-signing-fixture",
  },
});
const key = "task2/reports/550e8400-e29b-41d4-a716-446655440001/550e8400-e29b-81d4-a716-446655440004.csv";
const signed = await signReportObject(store, GetObjectCommand, getSignedUrl, {
  Bucket: "dms-app-storage",
  Key: key,
});
const url = new URL(signed.url);
assert.equal(url.origin, "https://dms-app-storage.s3.us-east-1.amazonaws.com");
assert.equal(url.pathname, "/" + key);
assert.equal(url.searchParams.get("X-Amz-Expires"), "60");
assert.equal(url.searchParams.get("response-cache-control"), "private, no-store");
assert.equal(url.searchParams.get("response-content-disposition"), "attachment; filename=glucose-report.csv");
assert.match(url.searchParams.get("X-Amz-Signature"), /^[a-f0-9]{64}$/);
const date = url.searchParams.get("X-Amz-Date");
assert.match(date, /^\d{8}T\d{6}Z$/);
const isoDate = date.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, "$1-$2-$3T$4:$5:$6Z");
assert.equal(Date.parse(signed.expiresAt) - Date.parse(isoDate), 60_000);
console.log("PASS offline S3 presigning for a private CSV with 60-second expiry");
NODE
node --test --test-reporter=tap dms-report-read/index.test.mjs | tee /tmp/report-read.tap
grep -Fxq '# pass 5' /tmp/report-read.tap
'@

# Keep the staging root short for the deepest AWS SDK ZIP entries.
$runId = [Guid]::NewGuid().ToString('N').Substring(0, 12)
$stage = Join-Path $repo ".rr-$runId"
$log = Join-Path $release "linux-verification-$runId.log"
$null = New-Item -ItemType Directory -Path $stage
try {
    $verifyArchive | & $python -B - $repo $zip $expectedSha256 $stage
    if ($LASTEXITCODE -ne 0) { throw 'Report Read ZIP verification or extraction failed.' }

    $focusedTest = Join-Path $repo 'aws/dms-report-read/index.test.mjs'
    Copy-Item -LiteralPath $focusedTest -Destination (Join-Path $stage 'package/dms-report-read/index.test.mjs')
    $shell = $probe.Replace([string]([char]13), '')
    [IO.File]::WriteAllText((Join-Path $stage 'verify.sh'), $shell, [Text.UTF8Encoding]::new($false))

    $dockerArgs = $engine + @(
        'run', '--rm', '--pull=never', '--platform', 'linux/amd64', '--network', 'none',
        '--mount', "type=bind,src=$stage,dst=/verify,readonly",
        '--env', 'AWS_REGION=us-east-1', '--env', 'AWS_EC2_METADATA_DISABLED=true',
        '--entrypoint', '/bin/bash', $image, '/verify/verify.sh'
    )
    & $docker @dockerArgs | Tee-Object -FilePath $log
    if ($LASTEXITCODE -ne 0) { throw "Pinned Linux verification failed. See $log." }
    Write-Output "PASS Report Read Linux verification. Log $log"
} finally {
    if (Test-Path -LiteralPath $stage) {
        $directory = Get-Item -LiteralPath $stage -Force
        if ($directory -isnot [IO.DirectoryInfo] -or $directory.FullName -ne $stage -or
            $directory.Parent.FullName -ne $repo -or $directory.Name -cne ".rr-$runId" -or
            ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Refusing to remove an unexpected staging path: $stage"
        }
        Remove-Item -LiteralPath $directory.FullName -Recurse -Force
    }
}
