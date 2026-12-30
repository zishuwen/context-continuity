# Context Continuity

A portable continuity Skill for Codex, Claude Code and DeepSeek Harness (DSH). It keeps project conclusions traceable through context compaction and across sessions using ordinary Markdown files. If Context Mode is installed, its MCP tools can help retrieve earlier large tool output.

See the [v0.2.1 release notes](docs/release-v0.2.1.md) for the standalone DSH plugin and the complete multi-host source package. The [DSH validation report](docs/dsh-v0.2.1-validation.md) describes the checks and their limits.

## Host selection

Choose the installer for the application that runs your session. Changing the model or provider within that application requires no additional installation. All three applications can use the same project Markdown files. Each pairs compaction events by host and session. Codex and Claude Code have separate settings and summary indexes. DSH works directly in the current local workspace. Codex remains the default for existing commands. Claude installations carry a local marker and plugin commands pass `--host=claude`.

Use the shared core for new hosts. Applications with a different event protocol need an adapter that confirms successful compaction before proposing recovery. Keep provider credentials outside this package.

## Package contents

- `SKILL.md` contains the workflow instructions.
- `README.md` explains installation and migration.
- `core/continuity.mjs` manages the Markdown records, event journal, hashes and recovery text. Keep this directory with the adapters when upgrading.
- `dsh/` contains the native Cordis adapter and runtime Skill for DSH Desktop and local Web.
- `hooks/context-continuity-hook.mjs` records Codex and Claude Code compaction events and injects recovery instructions.
- `scripts/context-continuity.ps1` provides Codex installation, optional project Hook registration, diagnostics, status, verified local backup, upgrade checks, and project-summary indexing.
- `scripts/install-claude.mjs` installs the shared Skill and Hook for Claude Code.
- `.codex-plugin/` and `.claude-plugin/` contain host-specific plugin metadata for one shared package.
- `templates/` contains blank project record templates and a manual cleanup checklist.
- `tests/` covers host installation, DSH transactions, shared workspaces, SQLite backups and summary indexes.

The package is designed to contain reusable instructions, scripts, and empty templates. It should not contain personal configuration, Context Mode databases, session history, project logs, or credentials.

## Install for DeepSeek Harness Desktop or local Web

The v0.2.1 plugin supports **DSH 0.3.0-rc.5**, **0.4.0-rc.1** and **0.4.0-rc.2**. On rc.2, v0.2.0 required a version exemption. With v0.2.1, use the normal installation steps. Check the version of the launcher that owns your target profile. To build the plugin offline, run this command from the source root.

```sh
node scripts/build-dsh.mjs
```

Follow the [DSH installation and verification guide](docs/dsh.md) to install `dist/dsh-context-continuity` separately for each profile. Use the matching Desktop launcher for Desktop. When using DeepSeek as a model inside Claude Code, follow the Claude Code steps below.

The plugin registers the Skill and creates missing project records in the active local workspace. A `resume` event confirms successful compaction. The recovery text points the model to recent records, but the model may still miss a detail. For exact values or wording, let it read the original source and verify the result. Presets without compaction can still use the Markdown workflow.

## Install for Claude Code on Windows or WSL

From the repository root, run with Node.js available in the Claude Code environment:

```sh
node scripts/install-claude.mjs
```

Run separately in Windows and WSL. The installer uses Claude's configuration directory, merges user-level `PreCompact` and `SessionStart` hooks, and saves prior settings and Skill files in a local backup folder. Set `CLAUDE_CONFIG_DIR` first when using a custom location. Restart Claude Code, then review the hooks in `/hooks`. Do not register an additional project copy unless duplicate execution is intended.

For project-only registration and optional Context Mode setup, see [the Claude guide](docs/claude-deepseek.md). The shared Hook chooses the matching configuration and summary-index paths for its host. Project records stay local. Recovered text may enter requests to the configured provider.

## Install for Codex on Windows

Run the package installer to copy the complete Skill folder, including its scripts and documentation. The installer backs up an existing Skill folder and checks the installed file list and SHA-256 hashes. The recommended complete installation also registers the Hook at user scope so it applies to every workspace:

```powershell
pwsh -NoProfile -File .\scripts\context-continuity.ps1 Install -InstallUserHook
```

The default destination is:

```text
%USERPROFILE%\.codex\skills\context-continuity
```

If `CODEX_HOME` is set and Codex uses it as its home directory, install under `%CODEX_HOME%\skills\context-continuity` instead. If a directory already exists at the destination, back it up before replacing files. Restart or reload Codex if the Skill does not appear.

`-InstallUserHook` merges `PreCompact` and `SessionStart` into `%USERPROFILE%\.codex\hooks.json` (or `%CODEX_HOME%\hooks.json`) and applies to all workspaces. It backs up an existing user Hook file before writing. This does not edit `config.toml`.

`-InstallProjectHook -Workspace <project-root>` is optional. It merges the same events into that project's `.codex/hooks.json` and is only needed when the Hook should be limited to one project. Do not add the project option when a user-level installation is intended. User-level and project-level registrations can both be active and may cause duplicate Hook execution.

Codex requires a separate review and trust decision for each exact non-managed Hook definition. After installation, use `/hooks` in the CLI or Review hooks in the desktop composer or Settings > Hooks. A trusted project alone does not trust a newly added Hook. Changed Hook definitions need review again.

To preview the destination without copying files:

```powershell
pwsh -NoProfile -File .\scripts\context-continuity.ps1 Install -WhatIfInstall
```

When `CODEX_HOME` is set, the installer targets that home. To override the Skill folder name, pass `-SkillName`.

## Install for Codex on macOS or Linux

Copy the directory to `~/.codex/skills/context-continuity`. When `CODEX_HOME` points to a custom Codex home, use `$CODEX_HOME/skills/context-continuity`. Restart or reload Codex if discovery does not update.

## Use in a project

For a multi-step task, keep these concise files in the project when appropriate:

- `outputs/task_state.md` for current goals, conclusions, open work, and next step
- `outputs/decision_log.md` for important choices and their reasons
- `outputs/evidence_index.md` for evidence locations and verification status

The exact folder can follow the project's existing convention. Do not put full logs in the state files. Preserve paths to the logs and report what was verified.

For Codex and Claude Code, when the Hook is installed, `SessionStart` and `PreCompact` create only missing state files under `outputs` from the packaged templates. Existing files are preserved. `PreCompact` then appends an event with the trigger, session, workspace, and pre-write hashes to `outputs/context_compaction_events.jsonl`. It also updates a managed metadata block in `task_state.md` and `evidence_index.md`. After `SessionStart(source=compact)`, the Hook adds instructions to reread the project records, reconcile resumed work, and update the Markdown before continuing. The Hook records compaction metadata. It cannot independently infer newly confirmed semantic conclusions, so the restored model must write those conclusions.

Run the Hook smoke check with:

```powershell
node .\tests\context-hook-smoke.mjs
```

## Context Mode relationship

The Skill works without Context Mode. If Context Mode is installed separately, its MCP tools can index and search large tool output. The Skill still uses project records as the durable source for task conclusions. Context Mode's local database is not part of this package and does not automatically migrate to another computer.

This package does not install plugins, edit `config.toml`, change models or providers, or remove data. The optional project Hook registration only updates the selected project's `.codex/hooks.json`, preserving existing event entries and backing up that file before changes. It does not call `ctx_purge` or enable automatic deletion.

## Codex maintenance commands

All commands are explicit and run locally. `-Workspace` selects the project whose `outputs` directory receives a report.

```powershell
$script = '.\scripts\context-continuity.ps1'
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
pwsh -NoProfile -File .\tests\cross-project-index-smoke.ps1
```

## Moving to another computer

1. Follow the installation section for the destination host. For Codex on Windows, copy this package and run `Install -InstallUserHook` on the destination computer. The installer generates the Hook command using that computer's installed Skill path. Use `-InstallProjectHook -Workspace <project-root>` only when project-only scope is intended.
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
pwsh -NoProfile -File .\tests\context-maintenance-actions-smoke.ps1
```
