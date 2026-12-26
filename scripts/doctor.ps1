[CmdletBinding()]
param([string]$Workspace,[string]$ReportDirectory,[int]$UpgradeCheckCacheMinutes=1440,[switch]$ForceUpgradeCheck)
$entry = Join-Path $PSScriptRoot 'context-continuity.ps1'
& $entry -Action Doctor @PSBoundParameters
exit $LASTEXITCODE
