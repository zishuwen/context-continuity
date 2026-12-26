# Claude Code and DeepSeek adapter

This package can run as a Claude Code plugin. The lifecycle hook stays local and writes only to the selected project's `outputs` records. DeepSeek is a model provider for Claude Code, so it uses the same Claude Code hook adapter.

## Isolated local validation

Run the smoke test from this repository checkout. It sends fixed JSON to the hook process and does not call Claude, DeepSeek, or any network service.

```powershell
node .\tests\claude-hook-smoke.mjs
```

## Claude Code plugin loading

For one isolated session, load this checkout without installing it globally:

```powershell
claude --plugin-dir .
```

The plugin uses `${CLAUDE_PLUGIN_ROOT}` so the command does not depend on a user-specific path.

## DeepSeek backend

Configure the Claude Code provider separately using the user's existing local settings or environment. Do not commit credentials. The repository contains only a placeholder example under `examples/`.

The continuity hook does not send project files to DeepSeek. It adds the local recovery text to the Claude Code hook response, and Claude Code decides what to include in a model request.
