import fs from 'node:fs';
import path from 'node:path';
import {
  STATE_NAMES, appendEvent, contextForProject, createEvent, locateProject, updateProjectMarkdown,
} from '../core/continuity.mjs';

export const name = 'context-continuity';
export const inject = ['skills', 'systemPrompt', 'workingDirectory'];
const host = { label: 'DeepSeek Harness', useContextMode: false };
const journal = 'context_compaction_events.jsonl';

// DSH's local workspace is the boundary. Do not climb into a parent project
// or follow a redirected outputs directory, journal or Markdown file.
function openProject(root) {
  const outputs = path.join(root, 'outputs');
  if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) return;
  const dir = fs.lstatSync(outputs, { throwIfNoEntry: false });
  if (dir && !dir.isDirectory()) return;
  for (const file of [...STATE_NAMES, journal]) {
    const stat = fs.lstatSync(path.join(outputs, file), { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink > 1)) return;
  }
  return locateProject(root, true, { searchParents: false });
}

function record(project, session, data, previous = null) {
  const phase = previous ? 'resume' : 'precompact';
  const input = {
    cwd: project.root,
    session_id: session.id,
    turn_id: data.turn,
    trigger: previous ? 'compact' : data.turn === null ? 'manual' : 'auto',
  };
  const event = createEvent('dsh', input, phase, project, previous, data.compactionId);
  event.compactionId = data.compactionId;
  if (!appendEvent(path.join(project.outputs, journal), event)) return;
  updateProjectMarkdown(project, event);
  return event;
}

function handleCompaction(state, session, { type, data }) {
  const id = data.compactionId;
  if (typeof id !== 'string' || !id.trim()) return;
  if (type === 'compaction/start') {
    if (state.active?.id === id) return;
    state.active = null;
    if (data.turn !== null && !Number.isSafeInteger(data.turn)) return;
    const project = openProject(state.root);
    if (!project) return;
    const pre = record(project, session, data);
    if (pre) state.active = { id, turn: data.turn, pre, summarized: false };
    return;
  }
  const active = state.active;
  if (!active || active.id !== id) return;
  if (type === 'compaction/summary') {
    active.summarized = true;
    return;
  }
  if (type !== 'compaction/end') return;
  state.active = null;
  // A summary may be followed by a failed surface replacement. Only end commits it.
  if (!active.summarized || data.turn !== active.turn || Object.hasOwn(data, 'error')) return;
  const project = openProject(state.root);
  if (!project) return;
  const resume = record(project, session, data, active.pre);
  if (resume) state.pending = contextForProject(host, project, 'resume', resume);
}

export function apply(ctx) {
  ctx.skills.register({
    name, source: 'runtime',
    description: 'Restore project decisions, evidence and next steps after compaction or across long tasks.',
    content: fs.readFileSync(new URL('./SKILL.md', import.meta.url), 'utf8'),
  });

  const sessions = new WeakMap();
  function localRoot(session, moved = false) {
    // Without a project DSH falls back to its deployment directory. Never write there.
    if (!moved && !session.header?.cwd && !sessions.has(session)) return;
    if (ctx.workingDirectory.host(session)) return;
    const root = ctx.workingDirectory.get(session);
    if (root && path.isAbsolute(root)) return path.resolve(root);
  }

  function initialize(session, moved = false) {
    const root = localRoot(session, moved);
    if (!root) return;
    const current = sessions.get(session);
    if (current?.root === root) return current;
    const existed = STATE_NAMES.some(file => fs.existsSync(path.join(root, 'outputs', file)));
    const project = openProject(root);
    if (!project) return;
    const state = {
      root, active: null,
      pending: existed ? contextForProject(host, project, 'startup') : '',
    };
    sessions.set(session, state);
    return state;
  }

  function report(error) {
    // Keep unrelated agent work running without logging user content or paths.
    console.warn('[context-continuity] DSH project records unavailable', error?.code || 'IO');
  }

  ctx.on('agent/created', ({ agent }) => {
    try { initialize(agent.session); } catch (error) { report(error); }
  });
  ctx.on('session/event', (session, event) => {
    try {
      if (event.type === 'workspace-root/change') {
        sessions.delete(session);
        if (!event.data.host) initialize(session, true);
        return;
      }
      if (event.type === 'user/message') {
        // DSH may assemble or retry a request several times. Only a committed
        // runtime-context snapshot acknowledges the exact text proposed below.
        const state = sessions.get(session);
        const source = event.data.source;
        if (state?.pending && source?.kind === 'runtime-context' && source.form === 'snapshot' &&
            source.sections?.some(section => section.name === name && section.text === state.pending)) {
          state.pending = '';
        }
        return;
      }
      if (!['compaction/start', 'compaction/summary', 'compaction/end'].includes(event.type)) return;
      const state = sessions.get(session) ?? initialize(session);
      if (state && localRoot(session) === state.root) handleCompaction(state, session, event);
    } catch (error) { report(error); }
  });

  ctx.systemPrompt.context({
    name, order: 500, interpolate: false, required: true,
    text({ session }) {
      const state = sessions.get(session);
      if (!state?.pending) return '';
      try { return localRoot(session) === state.root ? state.pending : ''; }
      catch (error) { report(error); return ''; }
    },
  });
}
