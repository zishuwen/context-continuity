$ErrorActionPreference = 'Stop'
$testRoot = Join-Path $env:TEMP ('context-continuity-install-test-' + [guid]::NewGuid().ToString('N'))
$workspace = Join-Path $testRoot 'workspace'
$codexHome = Join-Path $testRoot 'codex-home'
$installer = Join-Path (Split-Path -Parent $PSScriptRoot) 'scripts\context-continuity.ps1'
$originalCodexHome = $env:CODEX_HOME

try {
    New-Item -ItemType Directory -Path (Join-Path $workspace '.codex') -Force | Out-Null
    $existing = @{
        hooks = @{
            UserPromptSubmit = @(@{
                hooks = @(@{ type = 'command'; command = 'node preserve-this-hook.mjs' })
            })
        }
    } | ConvertTo-Json -Depth 20
    Set-Content -LiteralPath (Join-Path $workspace '.codex\hooks.json') -Value $existing -Encoding utf8
    $env:CODEX_HOME = $codexHome

    & $installer Install -Workspace $workspace -InstallProjectHook
    $installSucceeded = $?
    if (-not $installSucceeded) { throw 'Installer failed.' }
    if (Test-Path -LiteralPath (Join-Path $codexHome 'skills\context-continuity\.git')) {
        throw 'Repository metadata leaked into the installed skill.'
    }

    $configPath = Join-Path $workspace '.codex\hooks.json'
    $config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json -AsHashtable -Depth 100
    foreach ($eventName in @('PreCompact', 'SessionStart', 'UserPromptSubmit')) {
        if (-not $config.hooks.ContainsKey($eventName)) { throw "Missing Hook event $eventName" }
    }
    if (($config.hooks.UserPromptSubmit | ConvertTo-Json -Depth 30) -notmatch 'preserve-this-hook\.mjs') {
        throw 'Existing unrelated Hook was not preserved.'
    }
    if (-not (Test-Path -LiteralPath (Join-Path $workspace '.codex\hook-backups') -PathType Container)) {
        throw 'Original project Hook config backup was not created.'
    }

    Write-Output 'Hook install merge smoke passed.'
} finally {
    if ($null -eq $originalCodexHome) { Remove-Item Env:\CODEX_HOME -ErrorAction SilentlyContinue }
    else { $env:CODEX_HOME = $originalCodexHome }
    if (Test-Path -LiteralPath $testRoot) { Remove-Item -LiteralPath $testRoot -Recurse -Force }
}
