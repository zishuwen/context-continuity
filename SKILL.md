---
name: context-continuity
description: Preserve and restore conclusions across long, multi-step Codex tasks, context compaction, and new sessions. Use when work involves substantial investigation, several tool calls, a durable deliverable, or resuming an earlier task.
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

When the package's project Hook is installed and its exact definitions have been reviewed and trusted, Codex runs `PreCompact` before compaction and `SessionStart(source=compact)` after compaction. On `SessionStart` or `PreCompact`, the Hook creates only missing files under the current project's `outputs` directory from the packaged templates. Existing files are never overwritten. It then records the event and state-file hashes, and injects a recovery instruction after compaction. It cannot infer new semantic conclusions from the conversation, so after resuming, read all three project records, compare them with recovered work, and write confirmed changes before continuing. Install it for a project with `scripts/context-continuity.ps1 Install -Workspace <project-root> -InstallProjectHook`, then review it in `/hooks` or the desktop Review hooks/Settings > Hooks view. Trusting the project does not automatically trust its hook definitions.

Context compaction can happen without advance warning. Do not wait for a prediction that it is about to happen. Save the current conclusion and next step at investigation boundaries and before long tool batches. When the interface indicates that automatic compaction occurred, treat that as an observed event. Before continuing, follow the resume steps below and compare the recovered conversation with the project records. Keep the event itself separate from a controlled before-and-after integrity test. Do not claim that compaction did not happen when the interface showed it did.

## Resume after compaction

When the conversation appears compacted or resumed:

1. Read the project task state and latest decision entries.
2. If the `mcp__context_mode__ctx_resume` tool is available, call it before repeating prior work.
3. Use `mcp__context_mode__ctx_search` for missing indexed output when it is relevant and available.
4. Compare recovered notes with the evidence paths in the project files. Recheck changeable or consequential facts at their owning source.
5. Record any correction and its evidence before continuing.

If context-mode tools are unavailable, continue from the local records and inspect evidence directly. Never claim that indexed history was searched when the tool was unavailable or returned no matching data.

If the current task conclusion is newer than the project records, update the records before doing more investigation. If the available context does not show what changed, state that limitation and retrieve the relevant evidence instead of repeating a conclusion from an older checkpoint.

### Automatically protect agreed content in pending deliverables

Apply this check without waiting for the user to say “verbatim,” “exactly,” or “check the original.” On every compaction recovery, inspect the latest request and recovered task context for a pending action to save, write, update, or implement a concrete plan, specification, decision, or other content the user has already settled. If the action depends on details established before compaction, treat those details as source-sensitive even when the user did not explicitly request exact wording.

Before the source-dependent action, retrieve the most complete available source. Prefer the complete conversation or thread record when it is available. Also inspect relevant project files and use indexed-output search for missing evidence when available. A summary is a navigation aid, not proof that it contains every settled detail. Compare concrete items such as fields, values, order, conditions, exclusions, and save behavior with the source.

If the complete source cannot be retrieved or the available sources conflict, pause only the write or implementation that depends on those details. Tell the user what source or details are missing. Do not silently reconstruct them from a summary or label a reconstruction as the agreed plan. Continue independent work that does not depend on the missing source. If the source is available, preserve the settled content and read back the resulting artifact to check it against that source before reporting completion.

## Finish and hand off

Before presenting a final conclusion, compare each material claim with the evidence index and the latest task state. Clearly mark pending, partial, and unverified items. Update the task state and evidence index with the final outcome and the remaining follow-up, if any.

## Cross-session and cross-project records

At the start of a new session, read the project's task state, decision log, and evidence index before continuing. Search Context Mode for earlier tool output only when the relevant indexed content is available.

For work spanning multiple projects, maintain a local summary index under `%USERPROFILE%\Documents\Codex\context-index` on Windows. Use the package `SyncIndex` command to update one Markdown summary per project. Keep only the goal, current conclusions, important open work, next step, latest decision, and source-file paths there. Do not copy complete logs, tool output, credentials, or project databases into this index. The index remains on the local computer.

When a new session starts in a workspace without the three local project records, the project Hook checks only the index entry whose key and `Workspace:` field match that workspace's normalized absolute path. It adds that summary to the session context and excludes summaries for other projects. Treat the summary as a recovery aid that may be stale, then verify its claims against current project evidence.

## Portability and data boundaries

This skill folder is portable. Install it separately on each computer in the user's Codex skills directory, normally `%USERPROFILE%\.codex\skills\context-continuity` on Windows or `~/.codex/skills/context-continuity` on Unix-like systems. Restart or reload Codex if the new skill is not discovered.

For Context Mode maintenance, run a local status/doctor check weekly. Review the reported database size, project count, sessions from the last 30 days, and hook-error count. Use a manual 30-day retention review initially. Before any cleanup, ensure the selected conclusions and evidence paths have been saved and create a verified local SQLite backup. The package does not automate cleanup. Follow the checklist in `templates/purge-checklist.md` only when manual cleanup has been authorized.

Codex may automatically attempt to refresh configured Git marketplaces when its app server starts. This is a startup refresh, not a guaranteed periodic check while Codex remains open. A failed refresh can leave the installed marketplace unchanged, so inspect startup warnings when an update matters. The Context Continuity Doctor, Status, and UpgradeCheck commands automatically compare the installed Context Mode version with the npm latest release. The result is cached for 24 hours in %USERPROFILE%\.codex\context-continuity\context-mode-upgrade-status.json and reported as up-to-date, upgrade-available, missing, or unknown.

If Doctor reports an update, or the startup marketplace refresh failed and you want to retry, use the installed `ctx-upgrade` skill or run the Codex marketplace update command:

```powershell
codex plugin marketplace upgrade context-mode
```

After a manual update, restart Codex. Then run Doctor, confirm `codex mcp list`, and inspect `%USERPROFILE%\.context-mode\hook-errors.log`. Run `setup --repair` only if Doctor reports a configuration or hook issue. The package `UpgradeCheck` command runs Doctor and writes a report. It does not install or upgrade plugins.

The skill does not install or configure `context-mode`. If that plugin is separately installed and connected, its indexed data stays local to that computer unless the user chooses another supported setup. Do not use a remote gateway for local-only materials. Do not copy account credentials, model/provider configuration, session databases, or unrelated raw logs as part of migrating this skill. Migrate only the project records and evidence the user intends to carry over.
