[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$OutputDirectory
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Run this script in the separate owner-managed public dependency environment.
$docker = Get-Command docker.exe -CommandType Application -All |
    Select-Object -First 1 -ExpandProperty Source
$endpoint = @('--host', 'npipe:////./pipe/dockerDesktopLinuxEngine')
$image = 'amazonlinux:2023@sha256:420626b3a88df1e5f87b9edb925aabe5ba35d1637b7ada340221f84895b61586'
& $docker @endpoint image inspect --format '{{.Os}}/{{.Architecture}}' $image
if ($LASTEXITCODE -ne 0) { throw "Load the pinned Linux image in Docker Desktop first: $image" }

if (Test-Path -LiteralPath $OutputDirectory) { throw "Output directory already exists: $OutputDirectory" }
$output = New-Item -ItemType Directory -Path $OutputDirectory
$run = @('run', '--rm', '-i', '--pull=never', '--platform', 'linux/amd64', '--entrypoint', '/bin/sh')
$shell = @('-c', 'tr -d ''\r'' | /bin/sh -s -- $@', 'sh')

$download = @'
set -eu
collect() {
    group=$1
    shift
    mkdir -p "/tmp/rpms/$group" "/rpms/$group"
    dnf install -y --setopt=install_weak_deps=False --downloadonly --downloaddir="/tmp/rpms/$group" "$@"
    cp "/tmp/rpms/$group/"*.rpm "/rpms/$group/"
}
# The pinned base already contains libstdc++, libgcc, and ca-certificates.
rpm -q libstdc++ libgcc ca-certificates
collect runtime libatomic
rpm --import /etc/pki/rpm-gpg/RPM-GPG-KEY-amazon-linux-2023
dnf --disablerepo='*' --setopt=localpkg_gpgcheck=1 install -y /rpms/runtime/*.rpm
rpm -q libstdc++ libgcc libatomic ca-certificates
collect bundle zip
collect verify unzip
'@
$download | & $docker @endpoint @run --network bridge --mount "type=bind,src=$($output.FullName),dst=/rpms" $image @shell
if ($LASTEXITCODE -ne 0) { throw "RPM collection failed. Use a fresh output directory when retrying." }

$verify = @'
set -eu
rpm --import /etc/pki/rpm-gpg/RPM-GPG-KEY-amazon-linux-2023
dnf --disablerepo='*' --setopt=localpkg_gpgcheck=1 install -y /rpms/runtime/*.rpm
dnf --disablerepo='*' --setopt=localpkg_gpgcheck=1 install -y "/rpms/$1/"*.rpm
rpm -q libstdc++ libgcc libatomic ca-certificates "$2"
'@
foreach ($group in @('bundle', 'verify')) {
    $package = if ($group -eq 'bundle') { 'zip' } else { 'unzip' }
    $verify | & $docker @endpoint @run --network none --mount "type=bind,src=$($output.FullName),dst=/rpms,readonly" $image @shell $group $package
    if ($LASTEXITCODE -ne 0) { throw "Offline $group RPM verification failed for $($output.FullName)." }
}

Write-Host "Verified RPM bundle at $($output.FullName)"
