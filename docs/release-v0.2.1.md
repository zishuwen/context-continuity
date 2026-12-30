# Context Continuity v0.2.1

## DSH compatibility

The DSH plugin now declares support for `0.4.0-rc.2` alongside `0.3.0-rc.5` and `0.4.0-rc.1`. On rc.2, v0.2.0 could be installed only with a version exemption. With v0.2.1, use the normal installation command.

The DSH adapter, shared recovery code, Codex hooks and Claude Code hooks are unchanged. The standalone package also fixes a broken link from the historical validation report to the installation guide.

## Install

Extract the standalone plugin ZIP to a stable directory. If using the source package, run `node scripts/build-dsh.mjs` from the source root and use the resulting `dist/dsh-context-continuity` directory. Run the appropriate command from the parent of the plugin directory.

**Desktop** — Open Desktop once to initialize the profile. Use the launcher installed with Desktop.

```sh
dsh plugin --profile desktop add ./dsh-context-continuity
```

**Local Web** — Use the CLI that owns the Web profile.

```sh
dsh plugin --profile web add ./dsh-context-continuity
```

Restart the affected host and verify that the Skill loads. Each profile has its own installation. If the launcher still rejects the package, compare `dsh --version` with `engines.dsh` in the extracted `package.json` and check that the plugin version is `0.2.1`.

## Recovery checks

A paired `resume` event confirms a successful compaction. Check the corresponding runtime snapshot for the recovery text and compare any exact values in the answer against the source records. The model can miss a detail even when the excerpt contains it.

See the [DSH installation guide](./dsh.md), [validation report](./dsh-v0.2.1-validation.md) and [instructions for all hosts](../README.md).
