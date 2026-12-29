# Claude Code and DeepSeek

## Choose one scope

Use the [user installer](../README.md) for all projects. For a temporary plugin session use `claude --plugin-dir .` from the checkout. For a single project, copy `skills/context-continuity/SKILL.md`, the `templates/` folder and `hooks/context-continuity-hook.mjs` into `.claude/skills/context-continuity/`, preserving the subdirectories. Back up project settings first. Merge the following groups into `.claude/settings.json`, replacing the example with your absolute path (Windows accepts forward slashes). Keep unrelated hooks and settings. Absolute paths are machine-specific.

```json
{
  "hooks": {
    "PreCompact": [{"hooks":[{"type":"command","command":"node \"/absolute/path/hooks/context-continuity-hook.mjs\" --host=claude","timeout":10}]}],
    "SessionStart": [{"hooks":[{"type":"command","command":"node \"/absolute/path/hooks/context-continuity-hook.mjs\" --host=claude","timeout":10}]}]
  }
}
```

Keep provider configuration separate. The optional [DeepSeek example](../examples/claude-settings.deepseek.example.json) contains placeholders. Never commit tokens. Windows and WSL normally have separate configuration and data. If both access the same project, they share its outputs.

## Optional Context Mode

Before changing plugins, back up Claude settings and the plugin registry files under `plugins/` (`installed_plugins.json` and `known_marketplaces.json`) if present. Use a verified SQLite backup before database maintenance. Keep command approvals enabled. Context Mode executes commands with local user permissions.

```sh
claude plugin marketplace add mksglu/context-mode
claude plugin install context-mode@context-mode
claude plugin list
claude mcp list
```

If GitHub cloning is unavailable in WSL, the following uses the npm archive from the tested setup. Inspect the source and version before installing. Keep the local directory for future updates.

```sh
set -e
dest="$HOME/.local/share/context-mode-plugin"
mkdir -p "$HOME/.local/share"
mkdir "$dest"
cd "$dest"
archive=$(npm pack context-mode@2.2.25 --ignore-scripts --silent)
tar -xzf "$archive" --strip-components=1
test -f .claude-plugin/marketplace.json
claude plugin marketplace add "$dest"
claude plugin install context-mode@context-mode
```

For local updates, back up and refresh the local source first. For a Git marketplace, run `claude plugin marketplace update context-mode`. Then run `claude plugin update context-mode@context-mode` and restart. Check `claude plugin list`, `claude mcp list`, `/ctx-stats`, `ctx_resume` and `ctx_search`. Check `~/.context-mode/hook-errors.log` and the Claude configuration directory's `context-continuity/hook-errors.log`. Without Context Mode use the three local records directly.

## Verification

From the checkout, run these offline checks in both environments.

```sh
node --check hooks/context-continuity-hook.mjs
node tests/claude-install-smoke.mjs
node tests/claude-hook-command-smoke.mjs
node tests/claude-hook-smoke.mjs
node tests/context-hook-smoke.mjs
```

For a live test, start Claude Code in a disposable workspace, check the skill and `/hooks`, exchange a few non-sensitive messages and run `/compact`. This can incur model charges. Verify a successful compact boundary, a precompact and resume pair sharing an event ID, matching `followsPreCompact`, recovery text in SessionStart and updates in task state and evidence. A precompact event alone does not establish success. Check that unrelated hooks still work.

## Rollback

Close Claude Code. Move the installed user skill aside and restore the previous `context-continuity` folder from the printed backup if present. Restore the saved settings if unchanged since installation. Otherwise remove only the two matching commands and restore any prior entries. If settings did not exist before installation, keep unrelated entries. For project scope reverse the project edits instead. Restart and inspect `/hooks`.

Only if separately installed for this trial, remove Context Mode with `claude plugin uninstall context-mode@context-mode` and remove its unused marketplace with `claude plugin marketplace remove context-mode`. Keep existing databases and project records.
