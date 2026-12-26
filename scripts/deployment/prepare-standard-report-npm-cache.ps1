[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$Lockfile,
    [Parameter(Mandatory)]
    [string]$OutputDirectory,
    [string]$NpmRoot
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Run acquisition on the connected owner-managed Windows host.
$node = Get-Command node.exe -CommandType Application -All |
    Select-Object -First 1 -ExpandProperty Source
$lockPath = (Resolve-Path -LiteralPath $Lockfile).Path
$cachePath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
$arguments = @((Join-Path $PSScriptRoot 'standard-report-npm-cache.mjs'), 'collect', $lockPath, $cachePath)
if ($NpmRoot) { $arguments += (Resolve-Path -LiteralPath $NpmRoot).Path }
& $node @arguments
if ($LASTEXITCODE -ne 0) { throw "npm cache acquisition failed. Use the same output directory to resume." }
