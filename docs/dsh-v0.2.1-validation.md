# Context Continuity v0.2.1 validation

## Scope

The DSH manifest lists three exact versions. The regression checks used isolated local profiles and synthetic project records on Windows with Node.js `v24.22.3`. No version exemptions or model credentials were used.

## Results on 2026-12-30

| DSH runtime | Packaged adapter with scripted model | Desktop and Web profile loader | Local Web install and startup | Isolated desktop profile |
|---|---|---|---|---|
| `0.3.0-rc.5` | Pass | Pass | Pass | Pass |
| `0.4.0-rc.1` | Pass | Pass | Pass | Pass |
| `0.4.0-rc.2` | Pass | Pass | Pass | Pass |

- The real Cordis and AgentLoop services used a scripted model for manual and automatic compaction, failed compaction, transient request retries and a new session. These tests check the recovery text supplied to the model.
- The profile loader resolved the packaged plugin in temporary Desktop and Web profiles. The local Web test installed the bundle offline, started the host on loopback and retrieved the Skill.
- A separate desktop profile probe loaded the standard preset, verified that the compact command handled an empty history, and checked that it created three project records. This probe did not launch Electron or perform a real-model compaction.
- Eight offline JavaScript checks passed on both Windows and WSL. Four PowerShell checks passed on Windows. The Claude plugin validator passed with a missing catalog icon warning.

For the Codex and Claude Code tests, use a temporary directory outside any existing project with continuity records. Four Windows checks initially failed when the fixture inherited the enclosing project's records. All four passed with a separate temporary root and unchanged code.

Real Electron Desktop installation and compaction of v0.2.1, live-model answer accuracy and cloud-hosted Web deployments remain unverified.

## Interpreting recovery

Check the journal for a matching compaction transaction, then inspect the recovery section in the runtime snapshot. Finally compare the model's work with the original source. Each check establishes something different. The plugin stops offering the recovery section after a matching snapshot and an uninterrupted assistant message. It does not inspect whether the model read the files or copied their contents correctly.

## Earlier evidence

A user reported a successful manual `/compact` on Windows Electron Desktop with DSH `0.4.0-rc.2`, `deepseek-v4.1-flash` and **v0.2.0** installed under a version exemption. The reported snapshot contained all three synthetic values. The model read the project records and answered correctly when file access was allowed. In a separate trial with file reads prohibited, the model missed the values. The original Desktop logs were unavailable for independent review.

The [v0.2.0 validation report](./dsh-v0.2.0-validation.md) and [per-run results](./dsh-v0.2.0-live-results.json) cover prior live-model tests on two earlier DSH runtimes. They do not measure v0.2.1 accuracy.

See the [DSH guide](./dsh.md) for reproducible commands and manual checks.
