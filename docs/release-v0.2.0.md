# Context Continuity v0.2.0

Released 2026-12-29.

## Highlights

- Adds a native DeepSeek Harness (DSH) Cordis plugin and keeps Codex, Claude Code, and DSH in one host-aware repository.
- Supports DSH 0.3.0-rc.5 and 0.4.0-rc.1 exactly.
- Keeps project recovery context through a transient request retry. It clears recovery only after a matching runtime snapshot is followed by a non-interrupted assistant response.
- Skips the DSH deployment fallback directory if a session has not selected a project, while recovering when a session later reopens a distinct local project.
- Includes standalone plugin and source ZIP assets below.

## Validation

The final plugin bundle was exercised against both supported DSH runtimes. Real DeepSeek V4 Pro tests sent the newly stored values from local project records in every recovery request. **17 of 18** responses exactly reproduced all three synthetic values, and **53 of 54** fields matched. The single mismatch was one omitted character after automatic compaction on DSH 0.3.0-rc.5 with reasoning disabled. Compare output with the source files whenever an exact value matters. See the [full validation report](dsh-v0.2.0-validation.md) and [per-run results](dsh-v0.2.0-live-results.json).

Offline coverage includes Windows and WSL test suites, Codex installation and maintenance tests, Claude validation, DSH bundle and Web installs, retry tests, and isolated Desktop-profile loading for both versions. The user's actual Electron Desktop installation was not tested. No user configuration was modified.

The final bundle generated 48 successful real API responses. Development and failure-reproduction tests generated another 58. Two 503 failures were simulated locally. The API account's itemized billing was not checked. All model prompts used synthetic data.

## Install

### DSH Desktop

Download the plugin bundle ZIP from the GitHub Release. Extract the directory to a stable local path. Open Desktop once to initialize its profile, then use the command installed with that Desktop build:

\`\`\`sh
dsh plugin --profile desktop add ./dsh-context-continuity
\`\`\`

Restart Desktop and verify the bundle under Plugins. The global npm CLI cannot administer the reserved Desktop profile.

### DSH local Web

Use the matching Web launcher:

\`\`\`sh
dsh plugin --profile web add ./dsh-context-continuity
\`\`\`

Restart the Web host. Desktop and Web profile installations are independent.

### All hosts

The source ZIP contains the Codex and Claude Code installers and the DSH build source. See [README.md](../README.md) for the matching host-specific installation steps. After pulling the source, check out the release tag for reproducible v0.2.0 files.

## SHA-256

Checksums for Release assets are listed in the GitHub release description.
