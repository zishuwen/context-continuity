[CmdletBinding()]
param([string]$Workspace,[string]$SkillName='context-continuity',[switch]$WhatIfInstall,[switch]$InstallProjectHook,[switch]$InstallUserHook)
$entry = Join-Path $PSScriptRoot 'context-continuity.ps1'
& $entry -Action Install @PSBoundParameters
exit $LASTEXITCODE
