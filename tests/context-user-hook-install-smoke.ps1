$ErrorActionPreference = 'Stop'
$testRoot = Join-Path $env:TEMP ('context-continuity-user-install-test-' + [guid]::NewGuid().ToString('N'))
$codexHome = Join-Path $testRoot 'codex-home'
$workspace = Join-Path $testRoot 'workspace'
$installer = Join-Path (Split-Path -Parent $PSScriptRoot) 'scripts\context-continuity.ps1'
$originalCodexHome = $env:CODEX_HOME

try {
    New-Item -ItemType Directory -Path $workspace -Force | Out-Null
    New-Item -ItemType Directory -Path $codexHome -Force | Out-Null
    $existing = @{
        hooks = @{
            UserPromptSubmit = @(@{
                hooks = @(@{ type = 'command'; command = 'node preserve-this-user-hook.mjs' })
            })
        }
    } | ConvertTo-Json -Depth 20
    Set-Content -LiteralPath (Join-Path $codexHome 'hooks.json') -Value $existing -Encoding utf8
    $env:CODEX_HOME = $codexHome

    & $installer Install -InstallUserHook
    if (-not $?) { throw 'User Hook installation failed.' }

    $configPath = Join-Path $codexHome 'hooks.json'
    $config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json -AsHashtable -Depth 100
    foreach ($eventName in @('PreCompact', 'SessionStart', 'UserPromptSubmit')) {
        if (-not $config.hooks.ContainsKey($eventName)) { throw "Missing user Hook event $eventName" }
    }
    if (($config.hooks.UserPromptSubmit | ConvertTo-Json -Depth 30) -notmatch 'preserve-this-user-hook\.mjs') {
        throw 'Existing unrelated user Hook was not preserved.'
    }
    if (($config.hooks.PreCompact | ConvertTo-Json -Depth 30) -notmatch 'context-continuity-hook\.mjs') {
        throw 'PreCompact was not registered at user scope.'
    }
    if (Test-Path -LiteralPath (Join-Path $workspace '.codex\hooks.json')) {
        throw 'User-only installation unexpectedly modified a project Hook file.'
    }
    if (-not (Test-Path -LiteralPath (Join-Path $codexHome 'hook-backups') -PathType Container)) {
        throw 'Original user Hook config backup was not created.'
    }

    # Exercise the installed files. Verifying registration alone misses missing
    # imports when the Hook and the shared core are copied separately.
    $installedHook = Join-Path $codexHome 'skills/context-continuity/hooks/context-continuity-hook.mjs'
    $inputEvent = @{ hook_event_name = 'SessionStart'; source = 'startup'; cwd = $workspace } | ConvertTo-Json -Compress
    $startup = $inputEvent | & node $installedHook | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or $startup.hookSpecificOutput.additionalContext -notmatch 'Codex session') {
        throw 'Installed user Hook did not return the Codex startup context.'
    }
    Write-Output 'User Hook install smoke passed.'
} finally {
    if ($null -eq $originalCodexHome) { Remove-Item Env:\CODEX_HOME -ErrorAction SilentlyContinue }
    else { $env:CODEX_HOME = $originalCodexHome }
    if (Test-Path -LiteralPath $testRoot) { Remove-Item -LiteralPath $testRoot -Recurse -Force }
}
