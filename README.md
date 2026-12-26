# Context Continuity for Codex and Claude Code

A portable Codex Skill for keeping project conclusions traceable through context compaction and across sessions. The Skill uses ordinary project Markdown files as its durable record. If Context Mode is installed, its MCP tools can help retrieve earlier large tool output.

This checkout also contains an isolated Claude Code plugin adapter. Claude Code can use the same local lifecycle Hook, and DeepSeek can be selected as Claude Code's compatible model backend. The Hook itself remains provider-neutral and does not make model or network requests.

## Package contents

- `SKILL.md` contains the workflow instructions.
- `README.md` explains installation and migration.
- `hooks/context-continuity-hook.mjs` records Codex compaction events and injects recovery instructions after compaction.
- `scripts/context-continuity.ps1` provides installation, optional project Hook registration, diagnostics, status, verified local backup, upgrade checks, and local project-summary indexing.
- `templates/` contains blank project record templates and a manual cleanup checklist.
- `tests/` contains temporary-database and Hook smoke checks.
- `.claude-plugin/` and `hooks/hooks.json` provide the Claude Code plugin adapter.
- `docs/claude-deepseek.md` documents isolated Claude Code and DeepSeek setup.

The package is designed to contain reusable instructions, scripts, and empty templates. It should not contain personal configuration, Context Mode databases, session history, project logs, or credentials.

## Claude Code and DeepSeek

Run the adapter in one isolated Claude Code session with `claude --plugin-dir .`. Validate the plugin without starting a model request with `claude plugin validate .`, then run `node .\\tests\\claude-hook-smoke.mjs` for a local fixed-input Hook test. DeepSeek provider values belong in local settings or environment variables. Use `examples/claude-settings.deepseek.example.json` as a placeholder only and never commit credentials.

## Install on Windows

Run the package installer to copy the complete Skill folder, including its scripts and documentation. The installer backs up an existing Skill folder and checks the installed file list and SHA-256 hashes:

```powershell
pwsh -NoProfile -File .\context-continuity\scripts\context-continuity.ps1 Install -Workspace . -InstallProjectHook
```

The default destination is:

```text
%USERPROFILE%\.codex\skills\context-continuity
```

If `CODEX_HOME` is set and Codex uses it as its home directory, install under `%CODEX_HOME%\skills\context-continuity` instead. If a directory already exists at the destination, back it up before replacing files. Restart or reload Codex if the Skill does not appear.

`-InstallProjectHook` also merges `PreCompact` and `SessionStart` into the selected project's `.codex/hooks.json`. It backs up an existing Hook file before writing. Codex loads project hooks only from trusted project layers. It also requires a separate review and trust decision for each exact non-managed hook definition. After installation, use `/hooks` in the CLI or Review hooks in the desktop composer or Settings > Hooks. A trusted project alone does not trust a newly added hook. Changed hook definitions need review again. The package does not edit user-level `config.toml` or register a global Hook.

To preview the destination without copying files:

```powershell
pwsh -NoProfile -File .\context-continuity\scripts\context-continuity.ps1 Install -WhatIfInstall
```

When `CODEX_HOME` is set, the installer targets that home. To override the Skill folder name, pass `-SkillName`.

## Install on macOS or Linux

Copy the directory to `~/.codex/skills/context-continuity`. When `CODEX_HOME` points to a custom Codex home, use `$CODEX_HOME/skills/context-continuity`. Restart or reload Codex if discovery does not update.

## Use in a project

For a multi-step task, keep these concise files in the project when appropriate:

- `outputs/task_state.md` for current goals, conclusions, open work, and next step
- `outputs/decision_log.md` for important choices and their reasons
- `outputs/evidence_index.md` for evidence locations and verification status

The exact folder can follow the project's existing convention. Do not put full logs in the state files. Preserve paths to the logs and report what was verified.

When the project Hook is installed and all three state files exist, `PreCompact` appends an event with the trigger, session, workspace, and pre-write hashes to `outputs/context_compaction_events.jsonl`. It also updates a managed metadata block in `task_state.md` and `evidence_index.md`. After `SessionStart(source=compact)`, the Hook adds instructions to reread the project records, reconcile resumed work, and update the Markdown before continuing. The Hook records compaction metadata. It cannot independently infer newly confirmed semantic conclusions, so the restored model must write those conclusions. When one of the three state files is missing, the Hook leaves the project unchanged.

Run the Hook smoke check with:

```powershell
node .\context-continuity\tests\context-hook-smoke.mjs
```

## Context Mode relationship

The Skill works without Context Mode. If Context Mode is installed separately, its MCP tools can index and search large tool output. The Skill still uses project records as the durable source for task conclusions. Context Mode's local database is not part of this package and does not automatically migrate to another computer.

This package does not install plugins, edit `config.toml`, change models or providers, or remove data. The optional project Hook registration only updates the selected project's `.codex/hooks.json`, preserving existing event entries and backing up that file before changes. It does not call `ctx_purge` or enable automatic deletion.

## Local maintenance commands

All commands are explicit and run locally. `-Workspace` selects the project whose `outputs` directory receives a report.

```powershell
$script = '.\context-continuity\scripts\context-continuity.ps1'
pwsh -NoProfile -File $script Doctor -Workspace .
pwsh -NoProfile -File $script Status -Workspace .
pwsh -NoProfile -File $script Backup
pwsh -NoProfile -File $script UpgradeCheck -Workspace .
```

Doctor, Status, and UpgradeCheck discover the installed cli.mjs version and automatically compare it with the npm latest release. The result is cached under %USERPROFILE%\.codex\context-continuity\context-mode-upgrade-status.json for 24 hours to avoid repeated network requests. A detected update is reported in the local baseline report and on the command line. Status reads database metadata and counts, including sessions seen in the last 30 days, without changing the database. Backup uses Node's SQLite online backup API and runs PRAGMA integrity_check on each copied database. Backup output stays under the local Codex home by default. SyncIndex writes a compact project summary into %USERPROFILE%\Documents\Codex\context-index.

No command upgrades Context Mode or purges data. Detection is automatic, installation remains explicit. After an upgrade, manually run:

```powershell
$codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$pluginRoot = Join-Path $codexHome 'plugins\cache\context-mode\context-mode'
$cli = (Get-ChildItem $pluginRoot -Directory | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).FullName + '\cli.mjs'
codex plugin marketplace upgrade context-mode
codex plugin add context-mode@context-mode
node $cli setup --repair --yes --agents codex
node $cli doctor --agents codex
```

Then inspect `%USERPROFILE%\.context-mode\hook-errors.log` and run `UpgradeCheck`.

The intended maintenance cadence is weekly. Initially use a manual 30-day retention review. Before cleanup, save task conclusions and evidence paths, create a verified local backup, and follow `templates/purge-checklist.md`. Cleanup remains manual and requires authorization.

To create or refresh a project's summary in the local cross-project index:

```powershell
pwsh -NoProfile -File $script SyncIndex -Workspace .
```

This writes a per-project `summary.md` with the goal, conclusions, open work, next steps, the latest decision, and source-file paths. It does not copy full task files, tool output, project databases, credentials, or raw logs.

At `SessionStart`, when the current workspace has no local `outputs/task_state.md`, `outputs/decision_log.md`, and `outputs/evidence_index.md`, the Hook checks the local index entry for that exact workspace path. It validates the `Workspace:` field before adding the matching summary to session context. Other projects' summaries are not loaded. Treat an indexed summary as a recovery aid and verify its claims against current project evidence.

Run the cross-project startup integration check with:

```powershell
pwsh -NoProfile -File .\context-continuity\tests\cross-project-index-smoke.ps1
```

## Moving to another computer

1. Copy this package and install the Skill with `Install -Workspace <project-root> -InstallProjectHook` on the destination computer. The installer generates the Hook command using that computer's installed Skill path.
2. Install and configure Context Mode separately if its retrieval tools are wanted. Verify its connection on that computer.
3. Copy only the project's state, decision, evidence-index, and selected report files needed for the task.
4. Keep account credentials, model settings, local session databases, and unrelated raw logs out of the portable package.
5. On the next session, read the project records first. Use indexed output only if it exists on the destination computer.

The Skill and project Markdown files are portable. A Context Mode index is local to its installation and is not included here.

## Standalone maintenance wrappers
The portable package also provides these wrappers under `scripts/`.

- `setup.ps1` delegates to the installer.
- `doctor.ps1` runs diagnostics and cached upgrade detection.
- `backup.ps1` creates verified SQLite online backups.
- `restore.ps1` validates a backup in isolation by default. Add `-RestoreApply` only for an explicitly authorized replacement, with pre-restore rollback copies.
- `purge-review.ps1` checks state files and backup presence before a user runs `ctx_purge` through Context Mode.

The package does not silently upgrade, purge, or replace active data.


## Additional maintenance regression test

Run the action-level restore and purge-review test with:

```powershell
pwsh -NoProfile -File .\context-continuity\tests\context-maintenance-actions-smoke.ps1
```
