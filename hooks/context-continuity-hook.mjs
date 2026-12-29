import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  appendEvent, contextForProject, createEvent, locateProject, readRecentPreCompact,
  updateProjectMarkdown,
} from '../core/continuity.mjs';

// Legacy Codex commands have no arguments. Environment variables may coexist.
const hosts = {
  codex: { label: 'Codex', config: 'CODEX_HOME', folder: '.codex', index: 'Codex' },
  claude: { label: 'Claude Code', config: 'CLAUDE_CONFIG_DIR', folder: '.claude', index: 'Claude' },
};
const home = os.homedir();
const installation = readInstallation();
const hostId = process.argv.find(arg => arg.startsWith('--host='))?.slice(7) || installation.host || 'codex';
const host = hosts[hostId];

function readInstallation() {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.context-continuity-host.json');
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return {}; }
}

function hostConfigurationDirectory() {
  const installed = installation.host === hostId && installation.configDirectory;
  return path.resolve(installed || process.env[host.config] || path.join(home, host.folder));
}

function readUpgradeNotice() {
  try {
    const home = hostConfigurationDirectory();
    if (!home) return '';
    const file = path.join(home, 'context-continuity', 'context-mode-upgrade-status.json');
    if (!fs.existsSync(file)) return '';
    const status = JSON.parse(fs.readFileSync(file, 'utf8'));
    const checkedAt = Date.parse(String(status.CheckedAt ?? ''));
    if (!Number.isFinite(checkedAt) || Date.now() - checkedAt > 24 * 60 * 60 * 1000) return '';
    if (status.Status === 'upgrade-available') {
      return `Context Mode 有可用升级：${status.InstalledVersion} -> ${status.LatestVersion}。当前只提示，升级前先备份并运行 Doctor。`;
    }
    if (status.Status === 'unknown') return `Context Mode 最新版本检查失败，当前安装 ${status.InstalledVersion} 保持不变。`;
    return '';
  } catch { return ''; }
}

function contextIndexRoot() {
  return path.join(home, 'Documents', host.index, 'context-index');
}

function normalizedWorkspacePath(value) {
  try { return path.resolve(value).replace(/[\\/]+$/, '').toLowerCase(); }
  catch { return ''; }
}

function summaryPathForWorkspace(workspaceRoot) {
  const indexRoot = contextIndexRoot();
  if (!indexRoot || !workspaceRoot) return null;
  const root = path.resolve(workspaceRoot);
  const name = path.basename(root).replace(/[^\p{L}\p{N}_.-]+/gu, '-').replace(/^-+|-+$/g, '') || 'project';
  const hash = crypto.createHash('sha256').update(root.toLowerCase(), 'utf8').digest('hex').slice(0, 8);
  return path.join(indexRoot, `${name}-${hash}`, 'summary.md');
}

function readMatchingProjectSummary(workspaceRoot) {
  const file = summaryPathForWorkspace(workspaceRoot);
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  try {
    const content = fs.readFileSync(file, 'utf8');
    const recordedWorkspace = /^Workspace:\s*(.+?)\s*$/m.exec(content)?.[1];
    if (!recordedWorkspace || normalizedWorkspacePath(recordedWorkspace) !== normalizedWorkspacePath(workspaceRoot)) return null;
    const boundedContent = content.length > 6000 ? `${content.slice(0, 6000)}\n[摘要已截短]` : content;
    return { file, content: boundedContent };
  } catch { return null; }
}

function contextForIndexedSummary(workspaceRoot, summary) {
  return [
    'Context Continuity found a local summary for this exact workspace.',
    `Workspace: ${path.resolve(workspaceRoot)}`,
    `Summary file: ${summary.file}`,
    'This summary may be stale. Use it to recover the task direction, then verify claims against project files and evidence before acting.',
    `Project summary:\n${summary.content}`,
  ].join('\n\n');
}

function appendHookError(error, input = {}) {
  try {
    const home = hostConfigurationDirectory();
    const dataRoot = process.env.PLUGIN_DATA || (home ? path.join(home, 'context-continuity') : null);
    if (!dataRoot) return;
    fs.mkdirSync(dataRoot, { recursive: true });
    const log = path.join(dataRoot, 'hook-errors.log');
    try {
      if (fs.existsSync(log) && fs.statSync(log).size > 1024 * 1024) {
        fs.copyFileSync(log, `${log}.1`);
        fs.writeFileSync(log, '', 'utf8');
      }
    } catch {}
    const entry = { timestamp: new Date().toISOString(), hook: String(input.hook_event_name ?? 'unknown'), cwd: String(input.cwd ?? ''), error: String(error?.stack ?? error) };
    fs.appendFileSync(log, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch {}
}

function emit(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

async function main() {
  if (!Object.hasOwn(hosts, hostId)) { emit({ continue: true }); return; }
  let inputText = '';
  for await (const chunk of process.stdin) inputText += chunk;
  const input = JSON.parse(inputText || '{}');
  const eventName = String(input.hook_event_name ?? '');
  const phase = eventName === 'PreCompact' ? 'precompact' : eventName === 'SessionStart' && input.source === 'compact' ? 'resume' : null;
  if (!phase) {
    if (eventName === 'SessionStart') {
      const project = locateProject(input.cwd, false);
      if (project) { emit({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: contextForProject(host, project, 'startup', null, readUpgradeNotice()) } }); return; }
      const summary = readMatchingProjectSummary(input.cwd);
      if (summary) {
        emit({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: contextForIndexedSummary(input.cwd, summary) } });
        return;
      }
      const indexedSummary = summaryPathForWorkspace(input.cwd);
      if (indexedSummary && fs.existsSync(indexedSummary)) { emit({ continue: true }); return; }
      const initialized = locateProject(input.cwd, true);
      if (initialized) { emit({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: contextForProject(host, initialized, 'startup', null, readUpgradeNotice()) } }); return; }
    }
    emit({ continue: true });
    return;
  }
  const project = locateProject(input.cwd, true);
  if (!project) { emit({ continue: true }); return; }

  const eventsFile = path.join(project.outputs, 'context_compaction_events.jsonl');
  const matchingPreEvent = phase === 'resume' ? readRecentPreCompact(hostId, eventsFile, String(input.session_id ?? 'unknown')) : null;
  const event = createEvent(hostId, input, phase, project, matchingPreEvent);
  appendEvent(eventsFile, event);
  updateProjectMarkdown(project, event);
  if (phase === 'precompact') { emit({ continue: true }); return; }

  if (phase === 'resume') {
    emit({
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: contextForProject(host, project, 'resume', event, readUpgradeNotice()),
      },
    });
  } else {
    emit({ continue: true });
  }
}

main().catch((error) => {
  appendHookError(error);
  process.stderr.write(`context-continuity hook failed open: ${error?.stack ?? String(error)}\n`);
  emit({ continue: true });
});
