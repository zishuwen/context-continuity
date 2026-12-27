[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateSet('Install', 'Doctor', 'Status', 'Backup', 'Restore', 'PurgeReview', 'UpgradeCheck', 'SyncIndex')]
    [string] $Action = 'Status',

    [string] $Workspace,
    [string] $SkillName = 'context-continuity',
    [string] $ReportDirectory,
    [string] $BackupDirectory,
    [string] $IndexDirectory,
    [string] $DataRoot,
    [string] $RestoreSource,
    [switch] $RestoreApply,
    [string] $PurgeSource,
    [string] $PurgeSession,
    [switch] $ConfirmPurge,
    [int] $UpgradeCheckCacheMinutes = 1440,
    [switch] $ForceUpgradeCheck,
    [switch] $WhatIfInstall,
    [switch] $InstallProjectHook,
    [switch] $InstallUserHook
)

$ErrorActionPreference = 'Stop'
$script:PackageRoot = Split-Path -Parent $PSScriptRoot

function Get-CodexHomeDirectory {
    if ($env:CODEX_HOME) { return [IO.Path]::GetFullPath($env:CODEX_HOME) }
    return Join-Path $HOME '.codex'
}

function Get-ContextModeCliPath {
    $root = Join-Path (Get-CodexHomeDirectory) 'plugins\cache\context-mode\context-mode'
    if (-not (Test-Path -LiteralPath $root -PathType Container)) { return $null }
    $versions = Get-ChildItem -LiteralPath $root -Directory | Sort-Object {
        try { [version]$_.Name } catch { [version]'0.0.0' }
    } -Descending
    foreach ($versionDirectory in $versions) {
        $candidate = Join-Path $versionDirectory.FullName 'cli.mjs'
        if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
    }
    return $null
}

function Get-ContextModeInstalledVersion {
    $cli = Get-ContextModeCliPath
    if (-not $cli) { return $null }
    $versionName = Split-Path -Leaf (Split-Path -Parent $cli)
    try { return [version]$versionName } catch { return $null }
}

function Get-UpgradeStatusPath {
    $directory = Join-Path (Get-CodexHomeDirectory) 'context-continuity'
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
    return Join-Path $directory 'context-mode-upgrade-status.json'
}

function Invoke-LatestContextModeVersionLookup {
    $npm = Get-Command npm -ErrorAction SilentlyContinue
    if (-not $npm) { throw 'PATH 中未找到 npm，无法查询 Context Mode 最新版本。' }
    $output = & $npm.Source view context-mode version --json --fetch-timeout=5000 --fetch-retries=0 2>$null
    $exitCode = $LASTEXITCODE
    if ($exitCode -ne 0) { throw "npm view context-mode 退出码为 $exitCode。" }
    $value = (($output | Out-String).Trim()).Trim('"')
    if (-not $value) { throw 'npm 没有返回 Context Mode 版本。' }
    try { return [version]$value } catch { throw "npm 返回的版本不是有效的 SemVer：$value" }
}

function Get-ContextModeUpgradeStatus {
    $installed = Get-ContextModeInstalledVersion
    if (-not $installed) {
        return [pscustomobject]@{
            Status = 'missing'
            InstalledVersion = $null
            LatestVersion = $null
            CheckedAt = (Get-Date).ToString('o')
            FromCache = $false
            Error = '未找到已安装的 Context Mode。'
        }
    }

    $statusPath = Get-UpgradeStatusPath
    if (-not $ForceUpgradeCheck -and (Test-Path -LiteralPath $statusPath -PathType Leaf)) {
        try {
            $cached = Get-Content -LiteralPath $statusPath -Raw -Encoding utf8 | ConvertFrom-Json
            $checkedAt = [datetime]$cached.CheckedAt
            if (((Get-Date) - $checkedAt).TotalMinutes -lt $UpgradeCheckCacheMinutes -and
                ([version][string]$cached.InstalledVersion) -eq $installed) {
                return [pscustomobject]@{
                    Status = [string]$cached.Status
                    InstalledVersion = $installed
                    LatestVersion = if ($cached.LatestVersion) { [version][string]$cached.LatestVersion } else { $null }
                    CheckedAt = $checkedAt.ToString('o')
                    FromCache = $true
                    Error = [string]$cached.Error
                }
            }
        } catch {
            # Ignore an invalid or stale cache and query again.
        }
    }

    $checkedAt = Get-Date
    try {
        $latest = Invoke-LatestContextModeVersionLookup
        $status = if ($latest -gt $installed) { 'upgrade-available' } else { 'up-to-date' }
        $result = [pscustomobject]@{
            Status = $status
            InstalledVersion = $installed
            LatestVersion = $latest
            CheckedAt = $checkedAt.ToString('o')
            FromCache = $false
            Error = $null
        }
    } catch {
        $result = [pscustomobject]@{
            Status = 'unknown'
            InstalledVersion = $installed
            LatestVersion = $null
            CheckedAt = $checkedAt.ToString('o')
            FromCache = $false
            Error = $_.Exception.Message
        }
    }
    try {
        [ordered]@{
            Status = $result.Status
            InstalledVersion = if ($result.InstalledVersion) { $result.InstalledVersion.ToString() } else { $null }
            LatestVersion = if ($result.LatestVersion) { $result.LatestVersion.ToString() } else { $null }
            CheckedAt = $result.CheckedAt
            FromCache = $false
            Error = $result.Error
        } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $statusPath -Encoding utf8
    } catch { }
    return $result
}

function Get-ContextModeDatabaseRoot {
    if ($DataRoot) { return [IO.Path]::GetFullPath($DataRoot) }
    return Join-Path $HOME '.context-mode'
}

function Get-ReportDirectoryPath {
    if ($ReportDirectory) { return [IO.Path]::GetFullPath($ReportDirectory) }
    if ($Workspace) { return Join-Path ([IO.Path]::GetFullPath($Workspace)) 'outputs' }
    return Join-Path $script:PackageRoot 'reports'
}

function Get-ContextModeMcpSummary {
    $codex = Get-Command codex -ErrorAction SilentlyContinue
    if (-not $codex) { return '未运行：PATH 中未找到 codex。' }

    $output = & $codex.Source mcp list 2>&1
    $exitCode = $LASTEXITCODE
    if ($exitCode -ne 0) { return "codex mcp list 退出码为 $exitCode。未保存含环境变量的原始输出。" }

    $entries = [System.Collections.Generic.List[string]]::new()
    foreach ($line in $output) {
        $trimmed = ([string]$line).Trim()
        if (-not $trimmed -or $trimmed -match '^Name\s{2,}Command' -or $trimmed -match '^-{3,}') { continue }
        $name = ($trimmed -split '\s{2,}', 2)[0]
        if ($name -notmatch '^[\p{L}\p{N}_.-]+$') { continue }
        $statusMatch = [regex]::Match($trimmed, '\s+(enabled|disabled)\s+\S+\s*$')
        $status = if ($statusMatch.Success) { $statusMatch.Groups[1].Value } else { '状态未识别' }
        $entries.Add("$name — $status")
    }
    if ($entries.Count -eq 0) { return '命令成功，但没有提取到 MCP 名称和状态。' }
    return @($entries) -join "`n"
}

function Invoke-ContextModeDoctor {
    $cli = Get-ContextModeCliPath
    if (-not $cli) { throw '未找到 Context Mode cli.mjs。请先安装或在另一台电脑安装 Context Mode 插件。' }
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) { throw 'PATH 中未找到 node。' }

    $output = & $node.Source $cli doctor --agents codex 2>&1
    $exitCode = $LASTEXITCODE
    $text = ($output | Out-String).TrimEnd()
    if ($exitCode -ne 0) { throw "context-mode doctor 退出码为 $exitCode`n$text" }
    return [pscustomobject]@{ Cli = $cli; Text = $text; ExitCode = $exitCode }
}

function Get-LocalContextModeStats {
    $root = Get-ContextModeDatabaseRoot
    $databaseFiles = @(Get-ChildItem -LiteralPath $root -Filter 'context.db' -File -Recurse -ErrorAction SilentlyContinue)
    $databaseBytes = [long](($databaseFiles | Measure-Object -Property Length -Sum).Sum)
    $projectCount = $databaseFiles.Count
    $sessionCount = $null
    $readErrors = [System.Collections.Generic.List[string]]::new()
    $node = Get-Command node -ErrorAction SilentlyContinue

    if ($node -and $databaseFiles.Count -gt 0) {
        $nodeScript = @'
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const paths = JSON.parse(fs.readFileSync(0, 'utf8'));
const sessions = new Map();
const worktrees = new Set();
const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
let errors = [];
for (const file of paths) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const exists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='events'").get();
    if (!exists) throw new Error('events table missing');
    const rows = db.prepare('SELECT session_id, MAX(created_at) AS latest FROM events WHERE session_id IS NOT NULL GROUP BY session_id').all();
    for (const row of rows) {
      const id = String(row.session_id);
      const latest = Number(row.latest);
      const previous = sessions.get(id);
      if (previous === undefined || latest > previous) sessions.set(id, latest);
    }
    const projects = db.prepare('SELECT DISTINCT worktree FROM events WHERE worktree IS NOT NULL').all();
    for (const row of projects) worktrees.add(String(row.worktree));
  } catch (error) {
    errors.push(file + ': ' + error.message);
  } finally {
    if (db) db.close();
  }
}
const recentSessions = [...sessions.values()].filter(value => value >= cutoff).length;
process.stdout.write(JSON.stringify({ sessions: sessions.size, recentSessions, projects: worktrees.size, errors }));
'@
        try {
            $json = ConvertTo-Json -InputObject @($databaseFiles.FullName) -Compress
            $raw = $json | & $node.Source -e $nodeScript 2>&1
            if ($LASTEXITCODE -eq 0) {
                $parsed = ($raw | Out-String) | ConvertFrom-Json
                $sessionCount = [int]$parsed.sessions
                $recentSessionCount = [int]$parsed.recentSessions
                $projectCount = [int]$parsed.projects
                foreach ($message in $parsed.errors) { $readErrors.Add([string]$message) }
            } else {
                $readErrors.Add(($raw | Out-String).Trim())
            }
        } catch {
            $readErrors.Add($_.Exception.Message)
        }
    }

    $hookLog = Join-Path $HOME '.context-mode\hook-errors.log'
    $hookCount = 0
    $hookLastWrite = $null
    if (Test-Path -LiteralPath $hookLog -PathType Leaf) {
        $hookCount = (Get-Content -LiteralPath $hookLog | Measure-Object -Line).Lines
        $hookLastWrite = (Get-Item -LiteralPath $hookLog).LastWriteTime
    }

    [pscustomobject]@{
        DatabaseRoot = $root
        ProjectCount = $projectCount
        DatabaseCount = $databaseFiles.Count
        DatabaseBytes = $databaseBytes
        SessionCount = $sessionCount
        RecentSessionCount = $recentSessionCount
        HookErrorLog = $hookLog
        HookErrorCount = $hookCount
        HookErrorLastWrite = $hookLastWrite
        ReadErrors = @($readErrors)
        Databases = $databaseFiles
    }
}

function Write-BaselineReport {
    $doctor = Invoke-ContextModeDoctor
    $stats = Get-LocalContextModeStats
    $cli = Get-ContextModeCliPath
    $upgrade = Get-ContextModeUpgradeStatus
    $workspaceRoot = if ($Workspace) { [IO.Path]::GetFullPath($Workspace) } else { '(未指定)' }
    $reportPath = Join-Path (Get-ReportDirectoryPath) 'context-mode-baseline.md'
    $versionDirectory = Split-Path -Parent $cli | Split-Path -Leaf
    $lines = [System.Collections.Generic.List[string]]::new()
    $lines.Add('# Context Mode 本地基线')
    $lines.Add('')
    $lines.Add("检查时间：$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz')")
    $lines.Add("CLI 版本目录：$versionDirectory")
    $lines.Add("工作区：$workspaceRoot")
    $lines.Add('')
    $lines.Add('## Doctor 结果')
    $lines.Add('')
    $lines.Add('```text')
    foreach ($line in ($doctor.Text -split "`r?`n")) { $lines.Add($line) }
    $lines.Add('```')
    $lines.Add('')
    $lines.Add('## 本地数据库与 Hook 统计')
    $lines.Add('')
    $lines.Add("- 当前项目数量：$($stats.ProjectCount)")
    $lines.Add("- 项目数据库文件数量：$($stats.DatabaseCount)")
    $lines.Add("- 数据库总大小：$($stats.DatabaseBytes) bytes")
    $lines.Add("- 数据库中的 distinct session_id 数量：$(if ($null -eq $stats.SessionCount) { '读取失败或没有数据库' } else { $stats.SessionCount })")
    $lines.Add("- 最近 30 天会话数量：$(if ($null -eq $stats.RecentSessionCount) { '读取失败或没有数据库' } else { $stats.RecentSessionCount })")
    $lines.Add("- Hook 错误日志行数：$($stats.HookErrorCount)")
    $lines.Add("- Hook 错误日志最后写入：$(if ($stats.HookErrorLastWrite) { $stats.HookErrorLastWrite.ToString('yyyy-MM-dd HH:mm:ss zzz') } else { '文件不存在' })")
    if ($stats.ReadErrors.Count) {
        $lines.Add('')
        $lines.Add('只读统计错误：')
        foreach ($message in $stats.ReadErrors) { $lines.Add("- $message") }
    }
    $lines.Add('')
    $lines.Add('## Codex MCP 清单摘要')
    $lines.Add('')
    $lines.Add('```text')
    foreach ($line in (Get-ContextModeMcpSummary -split "`r?`n")) { $lines.Add($line) }
    $lines.Add('```')
    $lines.Add('')
    $lines.Add('## Context Mode 升级检测')
    $lines.Add('')
    switch ($upgrade.Status) {
        'upgrade-available' {
            $lines.Add("- 状态：发现可用升级，当前 $($upgrade.InstalledVersion)，最新 $($upgrade.LatestVersion)")
            $lines.Add('- 执行升级：`codex plugin marketplace upgrade context-mode`，然后重新运行 Doctor。')
        }
        'up-to-date' { $lines.Add("- 状态：已是最新版本 $($upgrade.InstalledVersion)") }
        'missing' { $lines.Add('- 状态：未安装 Context Mode。') }
        default { $lines.Add("- 状态：无法确认最新版本。$($upgrade.Error)") }
    }
    $lines.Add("- 检查时间：$($upgrade.CheckedAt)")
    $lines.Add("- 数据来源：$(if ($upgrade.FromCache) { '本地缓存' } else { 'npm registry' })")
    $lines.Add('')
    $lines.Add('## 解释')
    $lines.Add('')
    $lines.Add('Doctor 检查的是配置、Hook round-trip、MCP 和数据库健康。它本身不证明真实大输出一定被压缩，也不证明独立新聊天会读取项目状态文件。请在独立新聊天中按验收流程验证跨会话恢复。')

    $directory = Split-Path -Parent $reportPath
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
    Set-Content -LiteralPath $reportPath -Value $lines -Encoding utf8
    return [pscustomobject]@{ ReportPath = $reportPath; Doctor = $doctor; Stats = $stats; Upgrade = $upgrade }
}

function Install-PortableSkill {
    if (-not (Test-Path -LiteralPath $script:PackageRoot -PathType Container)) { throw "技能包目录不存在：$script:PackageRoot" }
    if ($InstallProjectHook -and -not $Workspace) { throw '安装项目 Hook 需要 -Workspace 指向项目根目录。' }
    $skillRoot = Join-Path (Get-CodexHomeDirectory) 'skills'
    $target = Join-Path $skillRoot $SkillName
    if ($WhatIfInstall) {
        Write-Output "模拟安装：$script:PackageRoot -> $target"
        if ($InstallProjectHook) {
            if (-not $Workspace) { throw '模拟安装项目 Hook 需要 -Workspace 指向项目根目录。' }
            Write-Output "模拟注册项目 Hook：$([IO.Path]::GetFullPath($Workspace))\.codex\hooks.json"
        }
        if ($InstallUserHook) {
            Write-Output "模拟注册用户级 Hook：$(Join-Path (Get-CodexHomeDirectory) 'hooks.json')"
        }
        return
    }
    New-Item -ItemType Directory -Path $skillRoot -Force | Out-Null
    $previousTarget = $null
    $targetCreatedByThisRun = $false
    if (Test-Path -LiteralPath $target) {
        $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
        $backupRoot = Join-Path (Get-CodexHomeDirectory) 'skill-backups\context-continuity'
        New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
        $backup = Join-Path $backupRoot "context-continuity.backup-$stamp"
        Move-Item -LiteralPath $target -Destination $backup
        $previousTarget = $backup
        Write-Output "已备份现有 Skill：$backup"
    }
    try {
        New-Item -ItemType Directory -Path $target -Force | Out-Null
        $targetCreatedByThisRun = $true
        Get-ChildItem -LiteralPath $script:PackageRoot -Force | Where-Object { $_.Name -ne '.git' } | ForEach-Object {
            Copy-Item -LiteralPath $_.FullName -Destination $target -Recurse -Force
        }
        $sourceFiles = @(Get-ChildItem -LiteralPath $script:PackageRoot -Recurse -File | ForEach-Object {
            $_.FullName.Substring($script:PackageRoot.Length).TrimStart('\')
        } | Where-Object { $_ -notmatch '^\.git[\\/]' } | Sort-Object)
        $targetFiles = @(Get-ChildItem -LiteralPath $target -Recurse -File | ForEach-Object {
            $_.FullName.Substring($target.Length).TrimStart('\')
        } | Where-Object { $_ -notmatch '^\.git[\\/]' } | Sort-Object)
        if ((Compare-Object -ReferenceObject $sourceFiles -DifferenceObject $targetFiles)) { throw '安装后的 Skill 文件清单与包内不一致。' }
        foreach ($relative in $sourceFiles) {
            $sourceFile = Join-Path $script:PackageRoot $relative
            $targetFile = Join-Path $target $relative
            if ((Get-FileHash -LiteralPath $sourceFile -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $targetFile -Algorithm SHA256).Hash) {
                throw "安装后的文件校验值不同：$relative"
            }
        }
        Write-Output "Skill 安装并校验成功：$target"
        if ($InstallProjectHook) {
            Install-ProjectHooks -WorkspaceRoot ([IO.Path]::GetFullPath($Workspace)) -HookScript (Join-Path $target 'hooks\context-continuity-hook.mjs')
        }
        if ($InstallUserHook) {
            Install-UserHooks -HookScript (Join-Path $target 'hooks\context-continuity-hook.mjs')
        }
    } catch {
        if ($targetCreatedByThisRun -and (Test-Path -LiteralPath $target)) { Remove-Item -LiteralPath $target -Recurse -Force }
        if ($previousTarget -and (Test-Path -LiteralPath $previousTarget)) { Move-Item -LiteralPath $previousTarget -Destination $target }
        throw
    }
}

function Install-UserHooks {
    param(
        [Parameter(Mandatory = $true)][string] $HookScript
    )

    if (-not (Test-Path -LiteralPath $HookScript -PathType Leaf)) {
        throw "Hook 脚本不存在：$HookScript"
    }

    $codexDirectory = Get-CodexHomeDirectory
    $configPath = Join-Path $codexDirectory 'hooks.json'
    New-Item -ItemType Directory -Path $codexDirectory -Force | Out-Null

    $config = @{ hooks = @{} }
    if (Test-Path -LiteralPath $configPath -PathType Leaf) {
        $raw = Get-Content -LiteralPath $configPath -Raw
        if ($raw.Trim()) {
            try { $config = $raw | ConvertFrom-Json -AsHashtable -Depth 100 }
            catch { throw "无法解析现有用户级 Hook 配置：$configPath`n$($_.Exception.Message)" }
        }
    }
    if ($config -isnot [System.Collections.IDictionary]) {
        throw "用户级 Hook 配置顶层必须是 JSON 对象：$configPath"
    }
    if (-not $config.ContainsKey('hooks') -or $null -eq $config.hooks) { $config.hooks = @{} }
    if ($config.hooks -isnot [System.Collections.IDictionary]) {
        throw "用户级 Hook 配置的 hooks 字段必须是 JSON 对象：$configPath"
    }

    $command = 'node "' + $HookScript.Replace('"', '\"') + '"'
    foreach ($eventName in @('PreCompact', 'SessionStart')) {
        if (-not $config.hooks.ContainsKey($eventName) -or $null -eq $config.hooks[$eventName]) {
            $config.hooks[$eventName] = @()
        }
        $entries = @($config.hooks[$eventName])
        $alreadyPresent = $false
        foreach ($entry in $entries) {
            if ($null -eq $entry) { continue }
            foreach ($child in @($entry.hooks)) {
                if ($child -and [string]$child.command -eq $command) { $alreadyPresent = $true; break }
            }
            if ($alreadyPresent) { break }
        }
        if (-not $alreadyPresent) {
            $entries += @{ hooks = @(@{ type = 'command'; command = $command; timeout = 5 }) }
            $config.hooks[$eventName] = $entries
        }
    }

    $backupPath = $null
    if (Test-Path -LiteralPath $configPath -PathType Leaf) {
        $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
        $backupDirectory = Join-Path $codexDirectory 'hook-backups'
        New-Item -ItemType Directory -Path $backupDirectory -Force | Out-Null
        $backupPath = Join-Path $backupDirectory "hooks.$stamp.json"
        Copy-Item -LiteralPath $configPath -Destination $backupPath -Force
    }
    $json = $config | ConvertTo-Json -Depth 100
    $temporary = "$configPath.$PID.tmp"
    Set-Content -LiteralPath $temporary -Value $json -Encoding utf8
    Move-Item -LiteralPath $temporary -Destination $configPath -Force
    Write-Output "用户级 Hook 已注册：$configPath"
    if ($backupPath) { Write-Output "原用户级 Hook 配置已备份：$backupPath" }
}

function Install-ProjectHooks {
    param(
        [Parameter(Mandatory = $true)][string] $WorkspaceRoot,
        [Parameter(Mandatory = $true)][string] $HookScript
    )

    if (-not (Test-Path -LiteralPath $WorkspaceRoot -PathType Container)) {
        throw "项目目录不存在：$WorkspaceRoot"
    }
    if (-not (Test-Path -LiteralPath $HookScript -PathType Leaf)) {
        throw "Hook 脚本不存在：$HookScript"
    }

    $codexDirectory = Join-Path $WorkspaceRoot '.codex'
    $configPath = Join-Path $codexDirectory 'hooks.json'
    New-Item -ItemType Directory -Path $codexDirectory -Force | Out-Null

    $config = @{ hooks = @{} }
    if (Test-Path -LiteralPath $configPath -PathType Leaf) {
        $raw = Get-Content -LiteralPath $configPath -Raw
        if ($raw.Trim()) {
            try { $config = $raw | ConvertFrom-Json -AsHashtable -Depth 100 }
            catch { throw "无法解析现有项目 Hook 配置：$configPath`n$($_.Exception.Message)" }
        }
    }
    if ($config -isnot [System.Collections.IDictionary]) {
        throw "项目 Hook 配置顶层必须是 JSON 对象：$configPath"
    }
    if (-not $config.ContainsKey('hooks') -or $null -eq $config.hooks) { $config.hooks = @{} }
    if ($config.hooks -isnot [System.Collections.IDictionary]) {
        throw "项目 Hook 配置的 hooks 字段必须是 JSON 对象：$configPath"
    }

    $command = 'node "' + $HookScript.Replace('"', '\"') + '"'
    foreach ($eventName in @('PreCompact', 'SessionStart')) {
        if (-not $config.hooks.ContainsKey($eventName) -or $null -eq $config.hooks[$eventName]) {
            $config.hooks[$eventName] = @()
        }
        $entries = @($config.hooks[$eventName])
        $alreadyPresent = $false
        foreach ($entry in $entries) {
            if ($null -eq $entry) { continue }
            foreach ($child in @($entry.hooks)) {
                if ($child -and [string]$child.command -eq $command) { $alreadyPresent = $true; break }
            }
            if ($alreadyPresent) { break }
        }
        if (-not $alreadyPresent) {
            $entries += @{ hooks = @(@{ type = 'command'; command = $command; timeout = 5 }) }
            $config.hooks[$eventName] = $entries
        }
    }

    $backupPath = $null
    if (Test-Path -LiteralPath $configPath -PathType Leaf) {
        $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
        $backupDirectory = Join-Path $codexDirectory 'hook-backups'
        New-Item -ItemType Directory -Path $backupDirectory -Force | Out-Null
        $backupPath = Join-Path $backupDirectory "hooks.$stamp.json"
        Copy-Item -LiteralPath $configPath -Destination $backupPath -Force
    }

    $json = $config | ConvertTo-Json -Depth 100
    $temporary = "$configPath.$PID.tmp"
    Set-Content -LiteralPath $temporary -Value $json -Encoding utf8
    Move-Item -LiteralPath $temporary -Destination $configPath -Force
    Write-Output "项目 Hook 已注册：$configPath"
    if ($backupPath) { Write-Output "原项目 Hook 配置已备份：$backupPath" }
}

function Backup-ContextModeDatabases {
    $root = Get-ContextModeDatabaseRoot
    $backupsRoot = Join-Path $root 'backups'
    $databases = @(Get-ChildItem -LiteralPath $root -Filter 'context.db' -File -Recurse -ErrorAction SilentlyContinue | Where-Object {
        -not $_.FullName.StartsWith(($backupsRoot.TrimEnd('\') + '\'), [StringComparison]::OrdinalIgnoreCase)
    })
    if ($databases.Count -eq 0) { throw "未找到 context.db：$root" }
    $destinationRoot = if ($BackupDirectory) {
        [IO.Path]::GetFullPath($BackupDirectory)
    } else {
        Join-Path (Get-CodexHomeDirectory) ('context-continuity\database-backups\' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
    }
    New-Item -ItemType Directory -Path $destinationRoot -Force | Out-Null

    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) { throw '需要 node 和内置 node:sqlite 的 backup API。未执行文件复制。' }
    $nodeScript = @'
const { DatabaseSync, backup } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const results = [];
  for (const entry of input) {
    const source = new DatabaseSync(entry.source, { readOnly: true });
    try {
      const result = await backup(source, entry.destination);
      const check = new DatabaseSync(entry.destination, { readOnly: true });
      try {
        const integrity = check.prepare('PRAGMA integrity_check').all().map(row => Object.values(row).join(' '));
        if (integrity.length !== 1 || integrity[0] !== 'ok') throw new Error('backup integrity_check failed: ' + integrity.join('; '));
      } finally { check.close(); }
      results.push({ source: entry.source, destination: entry.destination, result });
    } finally { source.close(); }
  }
  process.stdout.write(JSON.stringify({ results }));
})().catch(error => { process.stderr.write(error.stack || String(error)); process.exitCode = 1; });
'@
    $mapping = foreach ($database in $databases) {
        $rootUri = [Uri]::new(($root.TrimEnd('\') + '\'))
        $sourceUri = [Uri]::new($database.FullName)
        $relative = [Uri]::UnescapeDataString($rootUri.MakeRelativeUri($sourceUri).ToString()).Replace('/', [IO.Path]::DirectorySeparatorChar)
        $destination = Join-Path $destinationRoot $relative
        New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
        [pscustomobject]@{ source = $database.FullName; destination = $destination }
    }
    $json = ConvertTo-Json -InputObject @($mapping) -Compress
    $raw = $json | & $node.Source -e $nodeScript 2>&1
    if ($LASTEXITCODE -ne 0) { throw "SQLite 在线备份失败。未报告备份成功。`n$($raw | Out-String)" }
    $result = ($raw | Out-String) | ConvertFrom-Json
    $manifest = Join-Path $destinationRoot 'backup-manifest.json'
    [ordered]@{
        createdAt = (Get-Date).ToString('o')
        sourceRoot = $root
        backupRoot = $destinationRoot
        databases = @($result.results)
    } | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $manifest -Encoding utf8
    Write-Output "SQLite 在线备份和完整性检查通过：$destinationRoot"
    Write-Output "清单：$manifest"
}

function Invoke-UpgradeCheck {
    $result = Write-BaselineReport
    Write-Output "升级后检查报告已保存：$($result.ReportPath)"
    switch ($result.Upgrade.Status) {
        'upgrade-available' { Write-Output "检测到 Context Mode 可升级：$($result.Upgrade.InstalledVersion) -> $($result.Upgrade.LatestVersion)" }
        'up-to-date' { Write-Output "Context Mode 已是最新版本：$($result.Upgrade.InstalledVersion)" }
        'missing' { Write-Output '未检测到 Context Mode 安装。' }
        default { Write-Output "无法确认 Context Mode 最新版本：$($result.Upgrade.Error)" }
    }
    Write-Output '本脚本只检测版本，不自动修改插件。需要升级时运行 codex plugin marketplace upgrade context-mode。'
}

function Get-MarkdownSection {
    param([string] $Content, [string] $Heading)
    $pattern = '(?ms)^##\s+' + [regex]::Escape($Heading) + '\s*\r?\n(.*?)(?=^##\s+|\z)'
    $match = [regex]::Match($Content, $pattern)
    if (-not $match.Success) { return '' }
    return $match.Groups[1].Value.Trim()
}

function Sync-ProjectSummaryToLocalIndex {
    if (-not $Workspace) { throw 'SyncIndex 需要 -Workspace 指向项目根目录。' }
    $workspaceRoot = [IO.Path]::GetFullPath($Workspace)
    $outputs = Join-Path $workspaceRoot 'outputs'
    $statePath = Join-Path $outputs 'task_state.md'
    $decisionPath = Join-Path $outputs 'decision_log.md'
    if (-not (Test-Path -LiteralPath $statePath -PathType Leaf)) { throw "找不到项目状态文件：$statePath" }
    if (-not (Test-Path -LiteralPath $decisionPath -PathType Leaf)) { throw "找不到决定日志：$decisionPath" }

    $state = Get-Content -LiteralPath $statePath -Raw -Encoding utf8
    $decisions = Get-Content -LiteralPath $decisionPath -Raw -Encoding utf8
    $goal = Get-MarkdownSection -Content $state -Heading '目标和范围'
    if (-not $goal) { $goal = Get-MarkdownSection -Content $state -Heading '目标与范围' }
    if (-not $goal) { $goal = Get-MarkdownSection -Content $state -Heading 'Goal and scope' }
    $conclusions = Get-MarkdownSection -Content $state -Heading '当前固定结论'
    if (-not $conclusions) { $conclusions = Get-MarkdownSection -Content $state -Heading '当前结论' }
    if (-not $conclusions) { $conclusions = Get-MarkdownSection -Content $state -Heading '已确认事实和当前结论' }
    if (-not $conclusions) { $conclusions = Get-MarkdownSection -Content $state -Heading '已验证' }
    if (-not $conclusions) { $conclusions = Get-MarkdownSection -Content $state -Heading 'Confirmed facts and current conclusion' }
    if (-not $conclusions) { $conclusions = Get-MarkdownSection -Content $state -Heading 'Current conclusions' }
    $openWork = Get-MarkdownSection -Content $state -Heading '未完成或受阻'
    if (-not $openWork) { $openWork = Get-MarkdownSection -Content $state -Heading 'Open work and blockers' }
    $next = Get-MarkdownSection -Content $state -Heading '下一步'
    if (-not $next) { $next = Get-MarkdownSection -Content $state -Heading 'Next step' }
    if (-not $goal -or -not $conclusions) { throw '状态文件需要包含“目标和范围”以及“当前固定结论”或“已确认事实和当前结论”二级标题。' }
    $decisionMatches = [regex]::Matches($decisions, '(?ms)^##\s+.+?\r?\n.*?(?=^##\s+|\z)')
    $latestDecision = if ($decisionMatches.Count -gt 0) { $decisionMatches[$decisionMatches.Count - 1].Value.Trim() } else { '' }

    $indexRoot = if ($IndexDirectory) { [IO.Path]::GetFullPath($IndexDirectory) } else { Join-Path $HOME 'Documents\Codex\context-index' }
    New-Item -ItemType Directory -Path $indexRoot -Force | Out-Null
    $projectName = Split-Path -Leaf $workspaceRoot
    $safeName = ($projectName -replace '[^\p{L}\p{N}_.-]+', '-').Trim('-')
    if (-not $safeName) { $safeName = 'project' }
    $pathHash = [Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($workspaceRoot.ToLowerInvariant()))
    $hashText = [BitConverter]::ToString($pathHash).Replace('-', '').Substring(0, 8).ToLowerInvariant()
    $destination = Join-Path $indexRoot "$safeName-$hashText"
    New-Item -ItemType Directory -Path $destination -Force | Out-Null
    $indexedStatePath = Join-Path $destination 'task_state.md'
    Copy-Item -LiteralPath $statePath -Destination $indexedStatePath -Force
    $lines = [System.Collections.Generic.List[string]]::new()
    $lines.Add("# $projectName task summary")
    $lines.Add('')
    $lines.Add("Updated: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz')")
    $lines.Add("Workspace: $workspaceRoot")
    $lines.Add('')
    $lines.Add('## Goal and scope')
    $lines.Add('')
    $lines.Add($goal)
    $lines.Add('')
    $lines.Add('## Current conclusions')
    $lines.Add('')
    $lines.Add($conclusions)
    $lines.Add('')
    if ($openWork) { $lines.Add('## Open work'); $lines.Add(''); $lines.Add($openWork); $lines.Add('') }
    if ($next) { $lines.Add('## Next step'); $lines.Add(''); $lines.Add($next); $lines.Add('') }
    if ($latestDecision) { $lines.Add('## Latest decision'); $lines.Add(''); $lines.Add($latestDecision); $lines.Add('') }
    $lines.Add('Source files: outputs/task_state.md and outputs/decision_log.md. Full tool output and raw logs are intentionally excluded.')
    $summaryPath = Join-Path $destination 'summary.md'
    Set-Content -LiteralPath $summaryPath -Value $lines -Encoding utf8
    Write-Output "项目状态和精简结论已同步到本地索引：$destination"
}

switch ($Action) {
    'Install' { Install-PortableSkill }
    'Doctor' {
        $result = Write-BaselineReport
        Write-Output $result.Doctor.Text
        Write-Output "报告：$($result.ReportPath)"
    }
    'Status' {
        $result = Write-BaselineReport
        Write-Output "报告：$($result.ReportPath)"
        Write-Output "数据库：$($result.Stats.ProjectCount) 项目，$($result.Stats.DatabaseBytes) bytes"
        Write-Output "会话：$(if ($null -eq $result.Stats.SessionCount) { '未知' } else { $result.Stats.SessionCount })"
        Write-Output "Hook 错误：$($result.Stats.HookErrorCount)"
    }
    'Backup' { Backup-ContextModeDatabases }
    'Restore' {
        if (-not $RestoreSource) { throw 'Restore 需要 -RestoreSource 指向备份目录。' }
        $restoreWrapper = Join-Path $script:PackageRoot 'scripts\restore.ps1'
        $restoreArgs = @{ RestoreSource = $RestoreSource }
        if ($RestoreApply) { $restoreArgs.RestoreApply = $true }
        & $restoreWrapper @restoreArgs
    }
    'PurgeReview' {
        if (-not $Workspace) { throw 'PurgeReview 需要 -Workspace 指向项目根目录。' }
        if (-not $PurgeSource -and -not $PurgeSession) { throw 'PurgeReview 需要 -PurgeSource 或 -PurgeSession。' }
        $purgeWrapper = Join-Path $script:PackageRoot 'scripts\purge-review.ps1'
        $purgeArgs = @{ Workspace = $Workspace }
        if ($PurgeSource) { $purgeArgs.PurgeSource = $PurgeSource }
        if ($PurgeSession) { $purgeArgs.PurgeSession = $PurgeSession }
        if ($ConfirmPurge) { $purgeArgs.ConfirmPurge = $true }
        & $purgeWrapper @purgeArgs
    }
    'UpgradeCheck' { Invoke-UpgradeCheck }
    'SyncIndex' { Sync-ProjectSummaryToLocalIndex }
}
