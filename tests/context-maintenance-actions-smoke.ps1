[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$packageRoot = Split-Path -Parent $PSScriptRoot
$entry = Join-Path $packageRoot 'scripts\context-continuity.ps1'
$node = Get-Command node -ErrorAction Stop
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ('context-continuity-actions-' + [guid]::NewGuid().ToString('N'))
$oldHome = $env:HOME
$oldUserProfile = $env:USERPROFILE
$oldCodexHome = $env:CODEX_HOME
$rollbackBefore = @(Get-ChildItem ([IO.Path]::GetTempPath()) -Directory -Filter 'context-continuity-pre-restore-*' -ErrorAction SilentlyContinue | ForEach-Object FullName)

function Invoke-NodeSqliteFixture {
    param([string] $DatabasePath, [string] $Value)
    $code = "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(process.argv[1]); db.exec('CREATE TABLE IF NOT EXISTS sample (value TEXT); DELETE FROM sample;'); db.prepare('INSERT INTO sample(value) VALUES (?)').run(process.argv[2]); db.close();"
    & $node.Source -e $code -- $DatabasePath $Value
    if ($LASTEXITCODE -ne 0) { throw "Failed to initialize SQLite fixture $DatabasePath" }
}

function Read-NodeSqliteFixture {
    param([string] $DatabasePath)
    $code = "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(process.argv[1],{readOnly:true}); const value=db.prepare('SELECT value FROM sample').get()?.value; const check=db.prepare('PRAGMA integrity_check').get(); db.close(); if(Object.values(check)[0]!=='ok')process.exit(2); process.stdout.write(value);"
    $result = & $node.Source -e $code -- $DatabasePath
    if ($LASTEXITCODE -ne 0) { throw "Failed to read or check SQLite fixture $DatabasePath" }
    return [string]$result
}

try {
    $homePath = Join-Path $testRoot 'home'
    $workspace = Join-Path $testRoot 'workspace'
    $backupDirectory = Join-Path $homePath '.codex\context-continuity\database-backups\fixture'
    New-Item -ItemType Directory -Path $workspace, $backupDirectory -Force | Out-Null
    $env:HOME = $homePath
    $env:USERPROFILE = $homePath
    $env:CODEX_HOME = Join-Path $homePath '.codex'

    $outputs = Join-Path $workspace 'outputs'
    New-Item -ItemType Directory -Path $outputs -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $outputs 'task_state.md') -Value '# state' -Encoding utf8
    Set-Content -LiteralPath (Join-Path $outputs 'decision_log.md') -Value '# decisions' -Encoding utf8
    Set-Content -LiteralPath (Join-Path $outputs 'evidence_index.md') -Value '# evidence' -Encoding utf8

    $sourceDb = Join-Path $testRoot 'active.db'
    $backupDb = Join-Path $backupDirectory 'snapshot.db'
    Invoke-NodeSqliteFixture -DatabasePath $sourceDb -Value 'before-restore'
    Invoke-NodeSqliteFixture -DatabasePath $backupDb -Value 'snapshot-value'
    $manifest = [ordered]@{
        createdAt = (Get-Date).ToString('o')
        sourceRoot = $testRoot
        backupRoot = $backupDirectory
        databases = @(@{ source = $sourceDb; destination = $backupDb; result = 1 })
    }
    $manifest | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $backupDirectory 'backup-manifest.json') -Encoding utf8

    & $entry -Action Restore -RestoreSource $backupDirectory
    if ($LASTEXITCODE -ne 0) { throw 'Restore isolation check returned a non-zero exit code.' }
    if ((Read-NodeSqliteFixture -DatabasePath $sourceDb) -ne 'before-restore') { throw 'Restore isolation changed the active fixture.' }

    & $entry -Action Restore -RestoreSource $backupDirectory -RestoreApply
    if ($LASTEXITCODE -ne 0) { throw 'Restore apply check returned a non-zero exit code.' }
    if ((Read-NodeSqliteFixture -DatabasePath $sourceDb) -ne 'snapshot-value') { throw 'Restore apply did not install the snapshot fixture.' }

    & $entry -Action PurgeReview -Workspace $workspace -PurgeSource 'fixture-source'
    if ($LASTEXITCODE -ne 0) { throw 'PurgeReview dry-run returned a non-zero exit code.' }
    & $entry -Action PurgeReview -Workspace $workspace -PurgeSession 'fixture-session' -ConfirmPurge
    if ($LASTEXITCODE -ne 0) { throw 'PurgeReview confirmed preflight returned a non-zero exit code.' }

    $emptyWorkspace = Join-Path $testRoot 'empty-workspace'
    New-Item -ItemType Directory -Path $emptyWorkspace -Force | Out-Null
    $missingStateRejected = $false
    try { & $entry -Action PurgeReview -Workspace $emptyWorkspace -PurgeSource 'fixture-source' }
    catch { $missingStateRejected = $true }
    if (-not $missingStateRejected) { throw 'PurgeReview accepted a workspace with missing state records.' }

    $missingRestoreRejected = $false
    try { & $entry -Action Restore }
    catch { $missingRestoreRejected = $true }
    if (-not $missingRestoreRejected) { throw 'Restore accepted a missing backup path.' }

    Write-Output 'Context Continuity maintenance actions smoke test: PASS'
}
finally {
    if ($null -eq $oldHome) { Remove-Item Env:\HOME -ErrorAction SilentlyContinue } else { $env:HOME = $oldHome }
    if ($null -eq $oldUserProfile) { Remove-Item Env:\USERPROFILE -ErrorAction SilentlyContinue } else { $env:USERPROFILE = $oldUserProfile }
    if ($null -eq $oldCodexHome) { Remove-Item Env:\CODEX_HOME -ErrorAction SilentlyContinue } else { $env:CODEX_HOME = $oldCodexHome }

    $tempFull = [IO.Path]::GetFullPath($testRoot)
    $tempParent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    if ($tempFull.StartsWith($tempParent, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $tempFull).StartsWith('context-continuity-actions-', [StringComparison]::Ordinal)) {
        Remove-Item -LiteralPath $tempFull -Recurse -Force -ErrorAction SilentlyContinue
    }

    $rollbackAfter = @(Get-ChildItem ([IO.Path]::GetTempPath()) -Directory -Filter 'context-continuity-pre-restore-*' -ErrorAction SilentlyContinue | ForEach-Object FullName)
    foreach ($path in $rollbackAfter) {
        if ($path -notin $rollbackBefore) {
            $full = [IO.Path]::GetFullPath($path)
            $leaf = Split-Path -Leaf $full
            if ($full.StartsWith($tempParent, [StringComparison]::OrdinalIgnoreCase) -and $leaf.StartsWith('context-continuity-pre-restore-', [StringComparison]::Ordinal)) {
                Remove-Item -LiteralPath $full -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
    }
}
