[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Workspace,
  [string]$PurgeSource,
  [string]$PurgeSession,
  [switch]$ConfirmPurge
)
$ErrorActionPreference = 'Stop'
if (-not $PurgeSource -and -not $PurgeSession) { throw '需要 -PurgeSource 或 -PurgeSession。' }
$root = [IO.Path]::GetFullPath($Workspace)
foreach ($name in @('task_state.md','decision_log.md','evidence_index.md')) {
  $path = Join-Path $root (Join-Path 'outputs' $name)
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "缺少状态文件，禁止清理：$path" }
}
$codexRoot = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$backupRoot = Join-Path $codexRoot 'context-continuity\database-backups'
$latest = Get-ChildItem -LiteralPath $backupRoot -Directory -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $latest) { throw "未找到数据库备份，禁止清理：$backupRoot" }
$target = if ($PurgeSource) { "source=$PurgeSource" } else { "session=$PurgeSession" }
if ($ConfirmPurge) {
  Write-Output "清理前置检查通过：$target"
  Write-Output '请在 Context Mode MCP 中执行对应的 ctx_purge。此脚本不直接删除数据库内容。'
} else {
  Write-Output "清理审查通过但未确认执行：$target"
}
Write-Output "最近备份：$($latest.FullName)"
