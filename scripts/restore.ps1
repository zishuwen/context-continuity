[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$RestoreSource,
  [switch]$RestoreApply
)
$ErrorActionPreference = 'Stop'
$manifestPath = Join-Path ([IO.Path]::GetFullPath($RestoreSource)) 'backup-manifest.json'
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) { throw "备份清单不存在：$manifestPath" }
$manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding utf8 | ConvertFrom-Json
$entries = @($manifest.databases)
if ($entries.Count -eq 0) { throw '备份清单没有数据库条目。' }
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw '需要 Node.js 才能验证 SQLite。' }
$checkScript = "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.argv[1], { readOnly: true }); const row = db.prepare('PRAGMA integrity_check').get(); db.close(); if (Object.values(row)[0] !== 'ok') process.exit(1);"
foreach ($entry in $entries) {
  if (-not (Test-Path -LiteralPath $entry.destination -PathType Leaf)) { throw "备份文件不存在：$($entry.destination)" }
  & $node.Source -e $checkScript -- $entry.destination
  if ($LASTEXITCODE -ne 0) { throw "备份完整性检查失败：$($entry.destination)" }
}
if (-not $RestoreApply) {
  Write-Output '隔离恢复验证通过，未替换活动数据库。'
  exit 0
}
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$rollbackRoot = Join-Path ([IO.Path]::GetTempPath()) ('context-continuity-pre-restore-' + $stamp)
New-Item -ItemType Directory -Path $rollbackRoot -Force | Out-Null
$backups = @()
try {
  foreach ($entry in $entries) {
    $source = [IO.Path]::GetFullPath([string]$entry.source)
    if (Test-Path -LiteralPath $source -PathType Leaf) {
      $rollback = Join-Path $rollbackRoot (([guid]::NewGuid()).ToString() + '.db')
      Copy-Item -LiteralPath $source -Destination $rollback -Force
      $backups += [pscustomobject]@{ Source = $source; Backup = $rollback }
    }
  }
  foreach ($entry in $entries) {
    $source = [IO.Path]::GetFullPath([string]$entry.source)
    New-Item -ItemType Directory -Path (Split-Path -Parent $source) -Force | Out-Null
    Copy-Item -LiteralPath $entry.destination -Destination $source -Force
    & $node.Source -e $checkScript -- $source
    if ($LASTEXITCODE -ne 0) { throw "恢复后完整性检查失败：$source" }
  }
  Write-Output "活动数据库替换恢复完成：$($manifest.sourceRoot)"
  Write-Output "替换前文件备份：$rollbackRoot"
} catch {
  foreach ($item in $backups) { Copy-Item -LiteralPath $item.Backup -Destination $item.Source -Force }
  throw "活动数据库替换失败，已尝试回滚：$($_.Exception.Message)"
}
