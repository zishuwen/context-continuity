import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const START = '<!-- context-continuity-hook:auto:start -->';
const END = '<!-- context-continuity-hook:auto:end -->';
export const STATE_NAMES = ['task_state.md', 'decision_log.md', 'evidence_index.md'];

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

const DEFAULT_TEMPLATES = {
  'task_state.md': '# Current task state\n\nUpdated: YYYY-MM-DD HH:mm zzz\nTask:\n\n## Goal and scope\n-\n\n## Confirmed facts and current conclusion\n-\n\n## Rejected assumptions\n-\n\n## Completed and verified\n| Item | Evidence path | Status |\n|---|---|---|\n\n## Completed with partial verification\n| Item | Verified scope | Remaining coverage |\n|---|---|---|\n\n## Open work and blockers\n| Item | Reason | Next step |\n|---|---|---|\n\n## Next step\n1.\n',
  'decision_log.md': '# Decision log\n\n## YYYY-MM-DD Decision title\n\n- Decision:\n- Evidence and rationale:\n- Impact:\n- Reopen when:\n',
  'evidence_index.md': '# Evidence index\n\nKeep evidence locations and verification status here. Do not paste full logs.\n\n| Date | Evidence path | What it supports | Verification status |\n|---|---|---|---|\n',
};

function initializeProject(root) {
  const outputs = path.join(root, 'outputs');
  fs.mkdirSync(outputs, { recursive: true });
  for (const name of STATE_NAMES) {
    const target = path.join(outputs, name);
    if (fs.existsSync(target)) continue;
    const template = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates', name);
    const content = fs.existsSync(template) ? fs.readFileSync(template, 'utf8') : DEFAULT_TEMPLATES[name];
    fs.writeFileSync(target, content, { encoding: 'utf8', flag: 'wx' });
  }
}

export function locateProject(cwd, initialize = false, { searchParents = true } = {}) {
  if (!cwd || typeof cwd !== 'string') return null;
  let current = path.resolve(cwd);
  for (let depth = 0; depth < 16; depth += 1) {
    const outputs = path.join(current, 'outputs');
    const files = Object.fromEntries(STATE_NAMES.map((name) => [name, path.join(outputs, name)]));
    if (STATE_NAMES.every((name) => fs.existsSync(files[name]) && fs.statSync(files[name]).isFile())) {
      return { root: current, outputs, files };
    }
    if (initialize && fs.existsSync(outputs) && fs.statSync(outputs).isDirectory()) {
      initializeProject(current);
      return { root: current, outputs, files };
    }
    if (!searchParents) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  if (initialize) {
    const root = path.resolve(cwd);
    initializeProject(root);
    const outputs = path.join(root, 'outputs');
    return { root, outputs, files: Object.fromEntries(STATE_NAMES.map((name) => [name, path.join(outputs, name)])) };
  }
  return null;
}

function replaceManagedBlock(content, body) {
  const block = `${START}\n${body.trim()}\n${END}`;
  const start = content.indexOf(START);
  const end = content.indexOf(END);
  if (start >= 0 && end >= start) return content.slice(0, start) + block + content.slice(end + END.length);
  const separator = content.endsWith('\n\n') ? '' : content.endsWith('\n') ? '\n' : '\n\n';
  return `${content}${separator}${block}\n`;
}

function atomicWrite(file, content) {
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(5).toString('hex')}.tmp`;
  fs.writeFileSync(temporary, content, 'utf8');
  fs.renameSync(temporary, file);
}

function compactTime(value) {
  return String(value ?? '').replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 100) || 'unknown';
}

export function createEvent(hostId, input, phase, project, preEvent = null, transactionId = null) {
  const now = new Date().toISOString();
  const sessionId = String(input.session_id ?? 'unknown');
  const trigger = String(input.trigger ?? (phase === 'resume' ? 'compact' : 'unknown'));
  const turnId = String(input.turn_id ?? '');
  const identity = transactionId === null
    ? `${hostId}\n${sessionId}\n${turnId}\n${trigger}\n${now}`
    : JSON.stringify([hostId, sessionId, transactionId]);
  const eventId = preEvent?.eventId ?? crypto.createHash('sha256').update(identity).digest('hex').slice(0, 20);
  const hashes = Object.fromEntries(STATE_NAMES.map((name) => [name, sha256(project.files[name])]));
  return {
    eventId,
    host: hostId,
    phase,
    timestamp: now,
    trigger,
    sessionId,
    turnId: turnId || null,
    cwd: path.resolve(input.cwd),
    workspace: project.root,
    stateHashesBeforeHookWrite: hashes,
    followsPreCompact: preEvent ? preEvent.eventId : null,
  };
}

export function readRecentPreCompact(hostId, eventsFile, sessionId) {
  if (!fs.existsSync(eventsFile)) return null;
  const lines = fs.readFileSync(eventsFile, 'utf8').split(/\r?\n/).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const entry = JSON.parse(lines[index]);
      if ((entry.host ?? 'codex') === hostId && entry.phase === 'precompact' && entry.sessionId === sessionId) return entry;
    } catch {}
  }
  return null;
}

export function appendEvent(eventsFile, event) {
  let duplicate = false;
  if (fs.existsSync(eventsFile)) {
    const lines = fs.readFileSync(eventsFile, 'utf8').split(/\r?\n/).filter(Boolean);
    duplicate = lines.some((line) => {
      try {
        const row = JSON.parse(line);
        return (row.host ?? 'codex') === event.host && row.eventId === event.eventId && row.phase === event.phase;
      } catch { return false; }
    });
  }
  if (duplicate) return false;
  fs.appendFileSync(eventsFile, `${JSON.stringify(event)}\n`, 'utf8');
  return true;
}

export function updateProjectMarkdown(project, event) {
  const stateText = [
    '## 最近一次自动压缩状态记录',
    '',
    `- 阶段：${event.phase === 'resume' ? '压缩后恢复 Hook 已运行' : '压缩前 Hook 已运行'}`,
    `- Hook 事件 ID：${event.eventId}`,
    `- 触发方式：${event.trigger}`,
    `- 时间：${event.timestamp}`,
    `- 会话：${compactTime(event.sessionId)}`,
    `- 压缩前状态文件哈希：task_state.md ${event.stateHashesBeforeHookWrite['task_state.md']}；decision_log.md ${event.stateHashesBeforeHookWrite['decision_log.md']}；evidence_index.md ${event.stateHashesBeforeHookWrite['evidence_index.md']}`,
    `- 事件日志：${path.relative(project.root, path.join(project.outputs, 'context_compaction_events.jsonl'))}`,
    event.phase === 'resume'
      ? '- 恢复后动作：模型需核对当前对话、此文件、最近决定和证据，在继续任务前把新确认结论及未完成事项写回项目 Markdown。'
      : event.host === 'dsh'
        ? '- 恢复后动作：仅在 DSH 确认压缩成功后注入恢复指令。'
        : '- 恢复后动作：等待压缩后的 SessionStart Hook 注入项目状态恢复指令。',
  ].join('\n');
  const currentState = fs.readFileSync(project.files['task_state.md'], 'utf8');
  atomicWrite(project.files['task_state.md'], replaceManagedBlock(currentState, stateText));

  const evidenceText = [
    '## 自动压缩事件记录',
    '',
    `- 最新事件：${event.eventId}（${event.phase}，${event.trigger}，${event.timestamp}）`,
    `- 事件明细：${path.relative(project.root, path.join(project.outputs, 'context_compaction_events.jsonl'))}`,
    '- 状态文件在 Hook 写入前的 SHA-256 记录在事件 JSONL 中。',
  ].join('\n');
  const currentEvidence = fs.readFileSync(project.files['evidence_index.md'], 'utf8');
  atomicWrite(project.files['evidence_index.md'], replaceManagedBlock(currentEvidence, evidenceText));
}

function contextForResume(event, project, host) {
  return [
    `Context Continuity detected a completed ${host.label} compaction for this project.`,
    `Compaction event: ${event.eventId} (${event.trigger}, ${event.timestamp}).`,
    `Project records: ${path.relative(project.root, project.files['task_state.md'])}, ${path.relative(project.root, project.files['decision_log.md'])}, and ${path.relative(project.root, project.files['evidence_index.md'])}.`,
    'Before the next substantive task action, read all three Markdown records.' +
      (host.useContextMode === false ? '' : ' Call ctx_resume when available and use ctx_search only for missing indexed evidence.') +
      ' Compare the recovered conversation with the records. Update task_state.md with the latest user goal, confirmed facts, current conclusion, completed and unverified work, blockers, and next action. Update decision_log.md and evidence_index.md when the new turn changes a decision or evidence location. Preserve the project plan wording and distinguish passed, failed, blocked, and unverified results. Do not claim a result that the records or artifacts do not support.',
  ].join('\n');
}

function recentText(file, maxLines = 18, maxChars = 1800) {
  try {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    const text = lines.slice(-maxLines).join('\n').trim();
    return text.length > maxChars ? `${text.slice(-maxChars)}\n[内容已截短]` : text;
  } catch { return ''; }
}

export function contextForProject(host, project, phase, event = null, upgrade = '') {
  const sections = [];
  if (phase === 'resume' && event) sections.push(contextForResume(event, project, host));
  else sections.push(`Context Continuity found project records for this ${host.label} session.`);
  sections.push(`Project records: ${STATE_NAMES.map((name) => path.relative(project.root, project.files[name])).join(', ')}.`);
  sections.push(`Current task state (recent lines):\n${recentText(project.files['task_state.md'], 20, 2200)}`);
  sections.push(`Recent decisions:\n${recentText(project.files['decision_log.md'], 12, 1400)}`);
  sections.push(`Recent evidence locations:\n${recentText(project.files['evidence_index.md'], 12, 1400)}`);
  if (upgrade) sections.push(upgrade);
  sections.push('Before continuing, reconcile these records with the latest user request and available evidence. Update task_state.md after a completed investigation stage and before giving a final conclusion.');
  return sections.join('\n\n');
}
