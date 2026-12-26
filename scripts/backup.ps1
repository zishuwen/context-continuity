[CmdletBinding()]
param([string]$BackupDirectory,[string]$DataRoot)
$entry = Join-Path $PSScriptRoot 'context-continuity.ps1'
& $entry -Action Backup @PSBoundParameters
exit $LASTEXITCODE
