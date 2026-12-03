// Sessions started outside HARU AI (terminal, SpaceVibe Deck, the tools' own apps) for a folder, and their history
// rebuilt as HARU AI items so they can be opened and continued here.
//   Claude Code: ~/.claude/projects/<folder with every non-alphanumeric char as '-'>/<session id>.jsonl
//   Codex: app-server thread/list (cwd) and thread/turns/list.
//   Antigravity: ACP session/list (filtered by cwd here); history comes from session/load (agy.js loadHistory).
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Reduce = require('../shared/reduce');
const C = require('./engines/common');
const T = require('../shared/i18n').tr;

const LIST_LIMIT = 40;
// A Claude session written to this recently may still be open in a terminal (an integrator or lane session).
const RECENT = 30 * 60 * 1000;
const TAIL = 24 * 1024 * 1024; // long sessions (the integrator's reach 250 MB): rebuild only from their last 24 MB

function sameDir(a, b) {
  const norm = (p) => String(p || '').replace(/^\/([A-Za-z]:)/, '$1').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

// ---------- Claude Code ----------
function claudeDir(cwd) { return path.join(os.homedir(), '.claude', 'projects', String(cwd).replace(/[^A-Za-z0-9]/g, '-')); }
function userText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n');
  return '';
}
// Slash commands are stored as <command-name>/x</command-name><command-args>…; caveats and command output are not
// something the owner typed.
function cleanUser(text) {
  if (!text || /^\s*<local-command-(caveat|stdout|stderr)>/.test(text) || /^\s*<system-reminder>/.test(text)) return '';
  const cmd = /<command-name>([^<]*)<\/command-name>/.exec(text);
  if (cmd) { const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text); return (cmd[1].trim() + ' ' + (args ? args[1].trim() : '')).trim(); }
  return text.trim();
}
// The first line with words in it (pasted text arrives wrapped in <pasted_content> tags after blank lines).
function firstLine(text) { return (String(text || '').replace(/<[^>]{1,80}>/g, ' ').split('\n').map((l) => l.trim()).find(Boolean) || '').slice(0, 120); }
function readHead(file, bytes) {
  const fd = fs.openSync(file, 'r');
  try { const buf = Buffer.alloc(bytes); const n = fs.readSync(fd, buf, 0, bytes, 0); return buf.slice(0, n).toString('utf8'); } finally { fs.closeSync(fd); }
}
function listClaude(cwd) {
  const dir = claudeDir(cwd);
  let files;
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')); } catch { return []; }
  const stats = files.map((f) => { const p = path.join(dir, f); const s = fs.statSync(p); return { p, id: f.slice(0, -6), mtime: s.mtimeMs, size: s.size }; })
    .sort((a, b) => b.mtime - a.mtime);
  const out = [];
  for (const f of stats) {
    if (out.length >= LIST_LIMIT) break;
    let title = '', named = '';
    for (const line of readHead(f.p, 512 * 1024).split('\n')) {
      let m; try { m = JSON.parse(line); } catch { continue; }
      if ((m.type === 'custom-title' || m.type === 'ai-title') && (m.title || m.customTitle)) named = named || m.title || m.customTitle;
      if (m.type === 'summary' && m.summary) named = named || m.summary;
      // Title: the first real message, not a slash command such as /model or /clear.
      if (!title && m.type === 'user' && !m.isMeta && !m.isSidechain) { const u = cleanUser(userText(m.message && m.message.content)); if (u && !u.startsWith('/')) title = firstLine(u); }
      if (title && named) break;
    }
    if (!title) continue; // nothing the owner asked (an empty or command-only session)
    out.push({ engine: 'claude', id: f.id, title: (named || title).slice(0, 120), updatedAt: f.mtime });
  }
  return out;
}
function claudeModelAlias(model) {
  const m = String(model || '');
  for (const a of ['fable', 'opus', 'sonnet', 'haiku', 'mythos']) if (m.includes(a)) return a === 'mythos' ? m : a;
  return '';
}
function importClaude(cwd, id) {
  const file = path.join(claudeDir(cwd), id + '.jsonl');
  const st = fs.statSync(file);
  let text;
  if (st.size > TAIL) {
    const fd = fs.openSync(file, 'r');
    try { const buf = Buffer.alloc(TAIL); fs.readSync(fd, buf, 0, TAIL, st.size - TAIL); text = buf.toString('utf8'); } finally { fs.closeSync(fd); }
    text = text.slice(text.indexOf('\n') + 1); // the first line is cut
  } else text = fs.readFileSync(file, 'utf8');
  const thread = { items: [] }; let model = '';
  const apply = (ev) => Reduce.apply(thread, ev);
  if (st.size > TAIL) apply({ t: 'notice', message: T('Phiên rất dài ({0} MB): chỉ hiện phần cuối. Claude Code vẫn nhớ cả phiên.', Math.round(st.size / 1048576)) });
  for (const line of text.split('\n')) {
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.isSidechain) continue; // subagents' own transcripts
    if (m.type === 'user' && m.message) {
      const content = m.message.content;
      if (Array.isArray(content)) for (const b of content) if (b && b.type === 'tool_result') {
        const out = Array.isArray(b.content) ? b.content.map((c) => c.type === 'text' ? c.text : '[' + c.type + ']').join('\n') : String(b.content || '');
        apply({ t: 'tool_update', id: b.tool_use_id, status: b.is_error ? 'error' : 'done', output: out });
      }
      if (m.isMeta) continue;
      const text = cleanUser(userText(content));
      if (text) apply({ t: 'user', text, files: [], at: Date.parse(m.timestamp) || 0, uuid: text.startsWith('/') ? undefined : m.uuid });
    } else if (m.type === 'assistant' && m.message) {
      if (m.message.model && m.message.model !== '<synthetic>') model = m.message.model;
      for (const b of m.message.content || []) {
        if (b.type === 'text' && b.text) apply({ t: 'text_done', id: (m.uuid || m.message.id) + ':' + Math.random().toString(36).slice(2, 6), text: b.text });
        if (b.type === 'tool_use') { const { kind, title } = C.toolTitle(b.name, b.input); apply({ t: 'tool', id: b.id, kind, title, detail: kind === 'cmd' ? (b.input && b.input.command) || '' : C.shortJson(b.input), diff: C.editDiff(b.name, b.input) }); }
      }
    }
  }
  for (const it of thread.items) if (it.k === 'tool' && it.status === 'running') it.status = 'done';
  return { items: thread.items, model: claudeModelAlias(model), recentlyUsed: Date.now() - st.mtimeMs < RECENT };
}

// ---------- Codex ----------
async function listCodex(hub, cwd) {
  await hub.ensure();
  const r = await hub.rpc.request('thread/list', { cwd, limit: LIST_LIMIT, sortKey: 'updated_at', sortDirection: 'desc' });
  return (r.data || []).filter((t) => !t.ephemeral && t.preview).map((t) => ({ engine: 'codex', id: t.id, title: (t.name || t.preview || '').split('\n')[0].slice(0, 120), updatedAt: (t.updatedAt || t.createdAt || 0) * 1000, model: t.model || '' }));
}
function codexItemEvents(item, apply) {
  switch (item.type) {
    case 'userMessage': { const text = (item.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n'); if (text) apply({ t: 'user', text, files: [] }); return; }
    case 'agentMessage': if (item.text) apply({ t: 'text_done', id: item.id, text: item.text }); return;
    case 'commandExecution':
      apply({ t: 'tool', id: item.id, kind: 'cmd', title: C.prettyCommand(item.command), detail: item.command });
      apply({ t: 'tool_update', id: item.id, status: item.exitCode ? 'error' : 'done', output: item.aggregatedOutput || '' }); return;
    case 'fileChange': {
      const diff = (item.changes || []).map((c) => ({ path: c.path, unified: c.diff, kind: c.kind && c.kind.type }));
      apply({ t: 'tool', id: item.id, kind: 'edit', title: T('Sửa {0}', (item.changes || []).map((c) => path.basename(c.path)).join(', ')), diff });
      apply({ t: 'tool_update', id: item.id, status: item.status === 'completed' ? 'done' : 'error' }); return;
    }
    case 'mcpToolCall': apply({ t: 'tool', id: item.id, kind: 'other', title: item.server + ' · ' + item.tool, detail: C.shortJson(item.arguments) }); apply({ t: 'tool_update', id: item.id, status: item.status === 'failed' ? 'error' : 'done' }); return;
    case 'webSearch': apply({ t: 'tool', id: item.id, kind: 'web', title: T('Tìm trên web: {0}', item.query || '') }); apply({ t: 'tool_update', id: item.id, status: 'done' }); return;
    case 'plan': if (item.text) apply({ t: 'plan', entries: item.text.split('\n').filter(Boolean).map((x) => ({ text: x, status: '' })) }); return;
  }
}
async function importCodex(hub, id) {
  await hub.ensure();
  const thread = { items: [] }; const apply = (ev) => Reduce.apply(thread, ev);
  let cursor = null;
  for (let page = 0; page < 20; page++) {
    const r = await hub.rpc.request('thread/turns/list', { threadId: id, itemsView: 'full', sortDirection: 'asc', limit: 100, cursor });
    for (const turn of r.data || []) {
      for (const item of turn.items || []) codexItemEvents(item, apply);
      if (turn.error && turn.error.message) apply({ t: 'error', message: 'Codex: ' + turn.error.message });
    }
    if (!r.nextCursor) break;
    cursor = r.nextCursor;
  }
  return { items: thread.items };
}

// ---------- Antigravity ----------
async function listAgy(hub, cwd) {
  await hub.ensure();
  const out = []; let cursor;
  for (let page = 0; page < 5; page++) {
    const r = await hub.rpc.request('session/list', cursor ? { cursor } : {});
    for (const s of r.sessions || []) if (sameDir(s.cwd, cwd)) out.push({ engine: 'agy', id: s.sessionId, title: (s.title || T('(không tên)')).slice(0, 120), updatedAt: Date.parse(s.updatedAt) || 0 });
    if (!r.nextCursor || out.length >= LIST_LIMIT) break;
    cursor = r.nextCursor;
  }
  return out;
}

module.exports = { listClaude, importClaude, listCodex, importCodex, listAgy };
