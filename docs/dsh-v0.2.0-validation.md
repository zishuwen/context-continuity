# Context Continuity v0.2.0 validation

This report describes the source at commit `08ff6bc28fcfdf8b50f1c5d47f853a82bd78640b` and its release bundle. Validation was completed on 2026-12-29 before publishing.

## Release contents

- Codex, Claude Code, and DeepSeek Harness use one repository and the shared project-record core.
- The native DSH Cordis adapter supports exactly `0.3.0-rc.5` and `0.4.0-rc.1`.
- Runtime recovery text remains available during transient LLM retries. It is withdrawn after DSH records the matching context snapshot and an uninterrupted assistant response.
- The adapter skips the host's default deployment directory when no project was selected. It restores context for a separately selected local project and excludes remote workspaces.
- The package does not configure model providers or credentials. DSH uses its own configured provider and the permissions of the local host.

## Offline validation

| Scope | Result |
|---|---|
| Windows Node tests | 8 passed |
| WSL Node tests | 8 passed |
| Codex PowerShell tests | 4 passed |
| Claude validator | Passed with the existing `ICON_MISSING` warning |
| DSH 0.3 and 0.4 Cordis and AgentLoop | Passed with source and release-archive entry |
| DSH Web | Both versions installed offline in isolated profiles, started on loopback, served the Skill, and were shut down |
| Desktop host loader | Both versions loaded the release package in isolated standard profiles. Skill permissions and startup records passed. Empty-history `/compact` reported no work and created no false event. Electron was not launched. |

The DSH integration test uses a simulated model. It covers manual `/compact`, automatic compaction, failed compaction, interrupted requests, retry behavior, a new session, and deduplication.

## Live model validation

The DSH Cordis adapter was loaded into the native DSH and AgentLoop services in isolated directories. Its SHA-256 matches the adapter entry in the release package. The configured DeepSeek credential provider made real requests to DeepSeek V4 Pro. Each run generated three random synthetic values and stored them in the project's task, decision, and evidence records. The values were not included in the question. Obsolete draft values and synthetic noise were present in the conversation to distinguish record recovery from copying the chat.

| DSH runtime | Inference and fault condition | After manual compaction | After automatic compaction | New session |
|---|---|---:|---:|---:|
| 0.3.0-rc.5 | Reasoning disabled | Exact | First field mismatch | Exact |
| 0.3.0-rc.5 | Reasoning disabled, local HTTP 503 injected once before retry | Exact | Exact | Exact |
| 0.3.0-rc.5 | Default reasoning enabled | Exact | Exact | Exact |
| 0.4.0-rc.1 | Reasoning disabled | Exact | Exact | Exact |
| 0.4.0-rc.1 | Reasoning disabled, local HTTP 503 injected once before retry | Exact | Exact | Exact |
| 0.4.0-rc.1 | Default reasoning enabled | Exact | Exact | Exact |

Across the six runs:

- All **18 of 18** recovery requests contained all three newly stored values.
- **17 of 18** responses reproduced the complete expected string.
- **53 of 54** individual fields matched.
- The only mismatch was the first field in the 0.3.0-rc.5, reasoning-disabled automatic-compaction run. The complete three-value prompt arrived at the model, while the reply omitted one character from the first value.
- Tests therefore demonstrate recovery delivery and generally correct model behavior. They do not establish guaranteed, lossless transcription of arbitrary conversation history. For exact work, compare output with the original project file.

The final bundle generated 48 successful API responses. An additional 58 successful responses occurred during development and failure reproduction. Two 503 responses were injected locally and never sent to DeepSeek. The account's itemized charge was not checked. Test materials were synthetic. No API key was written into source, logs, or release assets.

The detailed per-run machine-readable results are in [dsh-v0.2.0-live-results.json](./dsh-v0.2.0-live-results.json).

## Build and installation

The plugin archive is the simplest option for DSH. Download `dsh-context-continuity-v0.2.0.zip` from the GitHub Release, extract it to a stable local directory, check the target runtime version, and follow the [DSH installation guide](./dsh.md). Install separately for Desktop and local Web with the matching profile launcher, then restart the affected host.

The source archive includes the complete Codex, Claude Code, and DSH package. It can also build the standalone DSH bundle offline using Node.js:

```sh
node tests/dsh-hook-smoke.mjs
node tests/dsh-bundle-smoke.mjs
node scripts/build-dsh.mjs
```

Only the two DSH versions listed above are accepted by the manifest. Other versions, including the installed global CLI `0.2.2-alpha.2`, were not declared compatible.

## Known limitations

- The user's actual Electron Desktop installation and actual Desktop window were left unchanged and were not tested. Isolated desktop-profile loading is not the same as an Electron end-to-end test.
- DSH compaction can decline a short conversation when its summary would be larger than the history it replaces. Such a failed attempt records no successful resume event.
- Recovery excerpts contain recent lines from project Markdown. They are not a full archival store. This is also why application output must be checked against the source when exact wording or values matter.
- No prior DSH transactions are replayed after a host restart.

## Release assets

- `dsh-context-continuity-v0.2.0.zip` — standalone DSH plugin bundle.
- `context-continuity-v0.2.0-source.zip` — complete multi-host source archive.

Asset SHA-256 values are listed in the GitHub release description.
