[CmdletBinding()]
param([string] $ReportPath)

$ErrorActionPreference = 'Stop'
$packageRoot = Split-Path -Parent $PSScriptRoot
$entry = Join-Path $packageRoot 'scripts\context-continuity.ps1'
$hook = Join-Path $packageRoot 'hooks\context-continuity-hook.mjs'
$tempRoot = Join-Path ([IO.Path]::GetTempPath()) ("context-continuity-cross-index-{0}" -f [guid]::NewGuid().ToString('N'))
$homePath = Join-Path $tempRoot 'home'
$projectA = Join-Path $tempRoot 'project-a'
$projectB = Join-Path $tempRoot 'project-b'
$indexRoot = Join-Path $homePath 'Documents\Claude\context-index'
$oldUserProfile = $env:USERPROFILE
$oldHome = $env:HOME

function Initialize-ProjectFixture {
    param([string] $WorkspaceRoot, [string] $Name, [string] $Sentinel)
    $outputs = Join-Path $WorkspaceRoot 'outputs'
    New-Item -ItemType Directory -Path $outputs -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $outputs 'task_state.md') -Encoding utf8 -Value @"
# $Name state

## 目标和范围
$Name continuation fixture.

## 当前固定结论
$Sentinel

## 下一步
Continue only in $Name.
"@
    Set-Content -LiteralPath (Join-Path $outputs 'decision_log.md') -Encoding utf8 -Value "# $Name decisions`n`n## 2026-12-26 fixture`nUse $Sentinel.`n"
    Set-Content -LiteralPath (Join-Path $outputs 'evidence_index.md') -Encoding utf8 -Value "# $Name evidence`n`nFixture evidence for $Sentinel.`n"
}

function Invoke-SessionStart {
    param([string] $WorkspaceRoot)
    $payload = @{
        hook_event_name = 'SessionStart'
        source = 'startup'
        cwd = $WorkspaceRoot
        session_id = 'cross-project-index-smoke'
    } | ConvertTo-Json -Compress
    $output = $payload | & node $hook
    if ($LASTEXITCODE -ne 0) { throw "SessionStart Hook exited with code $LASTEXITCODE" }
    return ($output | ConvertFrom-Json)
}

try {
    New-Item -ItemType Directory -Path $projectA, $projectB -Force | Out-Null
    Initialize-ProjectFixture -WorkspaceRoot $projectA -Name 'project-a' -Sentinel 'CROSS_PROJECT_A_SENTINEL'
    Initialize-ProjectFixture -WorkspaceRoot $projectB -Name 'project-b' -Sentinel 'CROSS_PROJECT_B_SENTINEL'
    $env:USERPROFILE = $homePath
    $env:HOME = $homePath

    & $entry -Action SyncIndex -Workspace $projectA -IndexDirectory $indexRoot | Out-Null
    & $entry -Action SyncIndex -Workspace $projectB -IndexDirectory $indexRoot | Out-Null

    Move-Item -LiteralPath (Join-Path $projectA 'outputs') -Destination (Join-Path $projectA 'outputs-hidden')
    Move-Item -LiteralPath (Join-Path $projectB 'outputs') -Destination (Join-Path $projectB 'outputs-hidden')

    $startA = Invoke-SessionStart -WorkspaceRoot $projectA
    $contextA = [string]$startA.hookSpecificOutput.additionalContext
    if ($contextA -notmatch 'CROSS_PROJECT_A_SENTINEL') { throw 'Project A summary was not injected into SessionStart.' }
    if ($contextA -match 'CROSS_PROJECT_B_SENTINEL') { throw 'Project A received Project B summary content.' }

    $startB = Invoke-SessionStart -WorkspaceRoot $projectB
    $contextB = [string]$startB.hookSpecificOutput.additionalContext
    if ($contextB -notmatch 'CROSS_PROJECT_B_SENTINEL') { throw 'Project B summary was not injected into SessionStart.' }
    if ($contextB -match 'CROSS_PROJECT_A_SENTINEL') { throw 'Project B received Project A summary content.' }

    $projectAName = Split-Path -Leaf $projectA
    $hash = [Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($projectA.ToLowerInvariant()))
    $hashText = [BitConverter]::ToString($hash).Replace('-', '').Substring(0, 8).ToLowerInvariant()
    $summaryPath = Join-Path (Join-Path $indexRoot "$projectAName-$hashText") 'summary.md'
    $summary = Get-Content -LiteralPath $summaryPath -Raw -Encoding utf8
    $summary = [regex]::Replace($summary, '(?m)^Workspace:.*$', "Workspace: $projectB")
    Set-Content -LiteralPath $summaryPath -Value $summary -Encoding utf8
    $mismatch = Invoke-SessionStart -WorkspaceRoot $projectA
    if ($null -ne $mismatch.hookSpecificOutput) { throw 'A summary with a mismatched Workspace field was accepted.' }
    if ($mismatch.continue -ne $true) { throw 'A mismatched summary did not fail open.' }

    $result = [ordered]@{
        ok = $true
        projectA = $projectA
        projectB = $projectB
        indexRoot = $indexRoot
        projectAIsolated = $true
        projectBIsolated = $true
        workspaceMismatchRejected = $true
    }
    $json = $result | ConvertTo-Json -Depth 5
    if ($ReportPath) {
        $reportFullPath = [IO.Path]::GetFullPath($ReportPath)
        New-Item -ItemType Directory -Path (Split-Path -Parent $reportFullPath) -Force | Out-Null
        Set-Content -LiteralPath $reportFullPath -Value $json -Encoding utf8
    }
    Write-Output $json
}
finally {
    $env:USERPROFILE = $oldUserProfile
    $env:HOME = $oldHome
    $tempFull = [IO.Path]::GetFullPath($tempRoot)
    $tempParent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    if ($tempFull.StartsWith($tempParent, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $tempFull).StartsWith('context-continuity-cross-index-', [StringComparison]::Ordinal)) {
        Remove-Item -LiteralPath $tempFull -Recurse -Force -ErrorAction SilentlyContinue
    }
}
