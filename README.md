# Context Continuity for Claude Code

This branch (`lab/claude-deepseek`) keeps short project records across Claude Code sessions and compactions. It works with the provider configured in Claude Code, including DeepSeek. For the Codex version, use the main branch.

## User installation on Windows or WSL

From this branch's root, with Node.js available in the Claude Code shell, run

```sh
node scripts/install-claude.mjs
```

Run separately inside each environment you use. Windows uses `%USERPROFILE%\.claude` and WSL uses `~/.claude` unless `CLAUDE_CONFIG_DIR` is set. Use native Node on each side. The installer replaces the user skill under `skills/context-continuity/` with the skill, templates and hook. It backs up previous files under `context-continuity/backups/` in the configuration directory and prints the exact path. Keep backups private because settings may contain credentials.

It merges two 10-second command hooks into user `settings.json`, preserving other settings and hooks. Existing conflicting registrations or malformed JSON require manual review. Close settings editors before installing. Restart Claude Code and check `/hooks` for `PreCompact` and `SessionStart`. Use only one registration method per workspace. For a temporary plugin session instead, run `claude --plugin-dir .` without installing the user skill. For manual project scope see [the adapter guide](docs/claude-deepseek.md).

The PowerShell scripts and [legacy guide](docs/codex-legacy.md) target Codex. Do not run them to configure Claude Code.

## Project files and privacy

User hooks apply across projects. In a fresh workspace the hook initializes missing `outputs/task_state.md`, `outputs/decision_log.md` and `outputs/evidence_index.md` from templates. It preserves notes outside managed blocks. An existing local summary index can supply startup context before initialization. Compaction events and hashes go to `outputs/context_compaction_events.jsonl`. Review untracked files before committing. The installer does not edit Git exclusions.

The hook runs locally. Project excerpts enter Claude Code context and may reach the configured provider. Keep secrets out of project records. Context Mode is an optional separate plugin for indexed retrieval. See [setup, verification and rollback](docs/claude-deepseek.md).
