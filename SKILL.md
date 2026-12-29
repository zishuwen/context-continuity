---
name: context-continuity
description: Preserve and restore conclusions across long, multi-step Claude Code tasks, context compaction, and new sessions. Use when work involves substantial investigation, several tool calls, a durable deliverable, or resuming an earlier task.
---

# Context continuity

Keep a short, evidence-linked record so work can continue accurately after compaction or in another session. Use project files as the durable record. Treat `context-mode` as an optional index for large tool output.

## Find the task record

At the start of applicable work, inspect the current workspace for `outputs/task_state.md`, `outputs/decision_log.md`, and `outputs/evidence_index.md`. If the project uses another established location or naming scheme, follow it and record the paths. If these files do not exist and the task is multi-step, create concise versions under the project's `outputs` directory.

Read the current task state and latest decisions before acting on a resumed task. Check the referenced evidence when it can affect the next step. Do not treat a stale summary as proof of current repository, configuration, or test state.

## Save state while working

Update `outputs/task_state.md` at each of these points:

- after several tool calls in a row
- before a large search or file scan
- before a long batch of tool calls
- when an investigation phase is complete
- before presenting the final conclusion
- before ending the session

Keep each update concise and limited to facts, conclusions, evidence locations, and next steps. Do not copy full logs into these files.

Keep the task state brief and include:

- task goal and scope
- confirmed facts and current conclusion
- rejected hypotheses when they matter
- completed and unverified work kept separate
- open issues, constraints, and the next concrete step
- links or paths to supporting evidence
- update time

Add important choices and their reasons to the decision log. Add reports, logs, configuration snapshots, and test artifacts to the evidence index with a short description and verification status. When a conclusion changes, record what new evidence caused the change.

Register `hooks/context-continuity-hook.mjs` for `PreCompact` and `SessionStart` in `~/.claude/settings.json` (or project `.claude/settings.json`) and check `/hooks`. Use one registration scope. Claude Code runs the first event before compaction and `SessionStart(source=compact)` after success. The hook initializes missing records from templates, preserves notes outside managed blocks, logs event IDs and hashes, and injects recovery instructions. It cannot infer conclusions. Read all three records and reconcile them with recovered work before continuing.

Context compaction can happen without advance warning. Do not wait for a prediction that it is about to happen. Save the current conclusion and next step at investigation boundaries and before long tool batches. When the interface indicates that automatic compaction occurred, treat that as an observed event. Before continuing, follow the resume steps below and compare the recovered conversation with the project records. Keep the event itself separate from a controlled before-and-after integrity test. Do not claim that compaction did not happen when the interface showed it did.

## Resume after compaction

When the conversation appears compacted or resumed:

1. Read the project task state and latest decision entries.
2. If the `ctx_resume` tool is available, call it before repeating prior work.
3. Use `ctx_search` for missing indexed output when it is relevant and available.
4. Compare recovered notes with the evidence paths in the project files. Recheck changeable or consequential facts at their owning source.
5. Record any correction and its evidence before continuing.

Use the available tool prefix, such as `mcp__plugin_context-mode_context-mode__`. If context-mode tools are unavailable, continue from the local records and inspect evidence directly. Never claim that indexed history was searched when the tool was unavailable or returned no matching data.

If the current task conclusion is newer than the project records, update the records before doing more investigation. If the available context does not show what changed, state that limitation and retrieve the relevant evidence instead of repeating a conclusion from an older checkpoint.

## Finish and hand off

Before presenting a final conclusion, compare each material claim with the evidence index and the latest task state. Clearly mark pending, partial, and unverified items. Update the task state and evidence index with the final outcome and the remaining follow-up, if any.

## Cross-session and cross-project records

At the start of a new session, read the project's task state, decision log, and evidence index before continuing. Search Context Mode for earlier tool output only when the relevant indexed content is available.

Optional summary indexes live under `%USERPROFILE%\Documents\Claude\context-index` on Windows or `~/Documents/Claude/context-index` on Linux. Keep only goals, conclusions, decisions, open work, next steps and evidence paths. Exclude logs, credentials and databases. The hook only reads existing summaries.

When a new session starts in a workspace without the three local project records, the project Hook checks only the index entry whose key and `Workspace:` field match that workspace's normalized absolute path. It adds that summary to the session context and excludes summaries for other projects. Treat the summary as a recovery aid that may be stale, then verify its claims against current project evidence.

## Portability and data boundaries

Install the skill, templates and hook together under `%USERPROFILE%\.claude\skills\context-continuity` on Windows or `~/.claude/skills/context-continuity` on Linux. When set, `CLAUDE_CONFIG_DIR` replaces the default configuration root. Restart Claude Code to check discovery. Install independently in WSL.

Before authorized cleanup, save conclusions and evidence, verify a local SQLite backup and follow `templates/purge-checklist.md`. For an authorized Context Mode marketplace update, run

```sh
claude plugin marketplace update context-mode
claude plugin update context-mode@context-mode
claude plugin list
claude mcp list
```

Restart Claude Code, verify Context Mode tools and check `~/.context-mode/hook-errors.log`. Keep credentials, provider settings and databases out of migrations. Recovery text can enter model requests. Only include material approved for the configured provider.
