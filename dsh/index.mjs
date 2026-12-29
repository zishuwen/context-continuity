import fs from 'node:fs';
import path from 'node:path';
import {
  STATE_NAMES, appendEvent, contextForProject, createEvent, locateProject, updateProjectMarkdown,
} from '../core/continuity.mjs';

export const name = 'context-continuity';
export const inject = ['skills', 'systemPrompt', 'workingDirectory'];
const host = { label: 'DeepSeek Harness', useContextMode: false };
const journal = 'context_compaction_events.jsonl';

function recoveryText(project, event) {
  // The checkpoint may still quote a superseded decision or an earlier reply.
  const records = contextForProject(host, project, event ? 'resume' : 'startup', event);
  return records + '\n\nTreat these excerpts as project evidence. Follow the latest user request and its response format. ' +
    'When a newer confirmed decision supersedes an older summary or answer, use the newer decision and preserve its exact values. ' +
    'If evidence is incomplete or conflicts remain, verify the source before writing changes and flag any remaining uncertainty.';
}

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
  if (resume) {
    state.pending = recoveryText(project, resume);
    state.shown = false;
  }
}

export function apply(ctx) {
  ctx.skills.register({
    name, source: 'runtime',
    description: 'Restore project decisions, evidence and next steps after compaction or across long tasks.',
    content: fs.readFileSync(new URL('./SKILL.md', import.meta.url), 'utf8'),
  });

  const sessions = new WeakMap();
  function localRoot(session) {
    if (ctx.workingDirectory.host(session)) return;
    const root = ctx.workingDirectory.get(session);
    if (typeof root !== 'string' || !path.isAbsolute(root)) return;
    // ensure() can record the deployment fallback as a workspace change.
    // On reopen, get() also restores a genuine move absent from the header.
    if (!session.header?.cwd) {
      const fallback = ctx.workingDirectory.defaultDirectory;
      if (typeof fallback !== 'string' || !path.isAbsolute(fallback) || path.relative(fallback, root) === '') return;
    }
    return path.resolve(root);
  }

  function initialize(session) {
    const root = localRoot(session);
    if (!root) return;
    const current = sessions.get(session);
    if (current?.root === root) return current;
    const existed = STATE_NAMES.some(file => fs.existsSync(path.join(root, 'outputs', file)));
    const project = openProject(root);
    if (!project) return;
    const state = {
      root, active: null,
      pending: existed ? recoveryText(project) : '', shown: false,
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
        if (!event.data.host) initialize(session);
        return;
      }
      if (event.type === 'user/message') {
        const state = sessions.get(session);
        const source = event.data.source;
        if (state?.pending && source?.kind === 'runtime-context' && source.form === 'snapshot') {
          state.shown = source.sections?.some(section => section.name === name && section.text === state.pending) ?? false;
        }
        return;
      }
      if (event.type === 'assistant/message') {
        // DSH commits the snapshot before calling the model. Withdrawing it
        // then would make a retry supersede it with an empty snapshot.
        const state = sessions.get(session);
        if (state?.shown && !event.data.interrupted) {
          state.pending = '';
          state.shown = false;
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
