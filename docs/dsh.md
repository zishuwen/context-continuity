# DeepSeek Harness for Desktop and local Web

Use this host plugin with DeepSeek Harness (DSH) **0.3.0-rc.5** or **0.4.0-rc.1**. If you run a DeepSeek model inside Claude Code, use the Claude Code installer. The DSH plugin listens to native compaction events. It needs no Claude or Codex bridge, separate API key, browser extension or external npm dependency. The [v0.2.0 validation report](./dsh-v0.2.0-validation.md) documents the supported versions, test scope, live-model results and known limits.

## Build offline

From the Context Continuity source root, run the following with Node.js.

```sh
node tests/dsh-hook-smoke.mjs
node tests/dsh-bundle-smoke.mjs
node scripts/build-dsh.mjs
```

The script prints the path to the installable directory, `dist/dsh-context-continuity`. Install this directory as a whole. The source `dsh/` directory alone lacks the shared core and templates. If you already have the built directory, skip the build and use its path in the commands below. To build elsewhere, pass an output parent directory to the script.

## Install per profile

Check the **target runtime** with `dsh --version`. Desktop and a standalone CLI on the same machine can use different versions. The manifest lists two exact DSH versions. Use the matching launcher and review the plugin before installation. It runs with the permissions of the local DSH host. The offline build leaves your profiles untouched. Installation uses the host's package manager.

### Local Web

Run the following from the source root with the Web CLI. The npm CLI uses pnpm for profile package operations.

```sh
dsh plugin --profile web add ./dist/dsh-context-continuity
dsh --profile web --dump-config
```

Check the configuration locally for an enabled `context-continuity` entry under `dsh-context-continuity`. Keep the config dump private. Restart the Web host to reload it. A browser visiting a remote deployment cannot install this plugin on the server.

### Desktop

Open Desktop once to initialize its profile. Use the **Desktop-installed command** for the next step. The standalone npm CLI rejects requests to manage the reserved Desktop profile.

```sh
dsh plugin --profile desktop add ./dist/dsh-context-continuity
```

Restart the application and check that the bundle is enabled in **Plugins**. Installing for one profile leaves the other profile unchanged. With a local link, keep the built directory in place. Rebuild and restart all linked hosts when upgrading.

## What the adapter records

On a local agent start the plugin creates missing project records in the selected workspace. It does not search parent directories. It skips remote execution hosts, linked output directories and redirected record files. An empty new workspace receives no initial template snapshot. For a session without an initial workspace, the plugin skips the deployment default directory. It can resume a later project selection when DSH restores a distinct local directory.

The plugin observes committed DSH events. It cannot block compaction. At `compaction/start` it captures hashes before writing the managed blocks. The journal stores `host: "dsh"`, `sessionId` and the DSH `compactionId`. A matching summary and a successful end are required for the `resume` row. The adapter keeps pending transactions in memory. On host restart, project records remain available but the plugin does not replay interrupted transactions.

DSH can commit a context snapshot before the model request succeeds. Recovery stays active through retries until the matching snapshot is followed by an uninterrupted assistant message. Later requests may still include the earlier snapshot in the conversation history. Check the most recent snapshot when troubleshooting. The excerpts cover recent lines only. Verify the original source when a task depends on exact wording.

## Verify in a disposable local project

1. Check that the `context-continuity` skill is available. Use a non-sensitive local project. Opening a local project can create missing `outputs/task_state.md`, `outputs/decision_log.md` and `outputs/evidence_index.md`. Record a distinctive test decision before compacting. The files stay local, but recovery text can enter requests to your model provider.
2. For a live test, check the active agent preset. In DSH 0.4.0-rc.1, the Web profile can show disabled root entries for `compaction-basic` and `command-compact` while its presets supply their own instances. Check for a working compaction backend, plus the compact command for manual testing. This bundle leaves those choices intact. With no backend, use the skill and Markdown records directly. Model requests can incur charges.
3. Trigger a successful compaction and send a follow-up. Check `outputs/context_compaction_events.jsonl` for the `dsh` host, matching event IDs and a matching `followsPreCompact` reference. Verify the recovery instructions reach the model and your decision survives outside the managed blocks. A start event by itself does not establish success.
4. Verify automatic compaction separately. Failed or incomplete transactions must not produce a successful recovery. Check that later steps do not continually repeat the recovery prompt.

For a short conversation DSH can decline compaction when the framed summary is at least as long as the history it would replace. A lone `precompact` row is expected for that failed attempt. Test again with a longer conversation.

## Optional runtime checks from source

Use a separate npm project for each runtime, with `@deepseek-ai/dsh@0.3.0-rc.5` or `@deepseek-ai/dsh@0.4.0-rc.1` and the Node.js version required by that runtime. Replace `../dsh-lab` with the project directory. The checks below do not use a live model or your saved profiles.

```sh
node tests/dsh-bundle-smoke.mjs ../dsh-lab
node tests/dsh-web-bundle-smoke.mjs ../dsh-lab
node tests/dsh-runtime-smoke.mjs ../dsh-lab dist/dsh-context-continuity/dsh/index.mjs
```

- The bundle test checks the packaged files and imports in temporary Desktop and Web profile fixtures. The optional project argument also exercises the DSH profile loader on both patch layers. It does not launch Electron.
- The Web test requires pnpm. It installs the bundle offline in a temporary Web profile, starts the actual Web host on a loopback port with telemetry and browser launch disabled, retrieves the skill and shuts down.
- The runtime test exercises Cordis, the DSH agent loop, the `/compact` command and the basic compactor with a simulated model. It also checks that a transient failure on the first request after compaction or in a new session leaves the recovery snapshot active during the retry. Omit the final entry path to test the source adapter. Use the live checks above to verify your own preset and provider.

## Remove

Use the matching launcher for each installed profile.

```sh
dsh plugin --profile web remove dsh-context-continuity
dsh plugin --profile desktop remove dsh-context-continuity
```

Restart the affected app. Removal leaves your project records in place. If both profiles link the same directory, keep it until both have been removed.
