// Pages beyond the chat: scheduled tasks, artifacts (files the AI made), plugins, connections (MCP servers), and a
// project's instruction files. setup(ctx) gets what it needs from main.js.
const { ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { JsonlProcess } = require('./engines/proc');
const T = require('../shared/i18n').tr;

// The instruction files each tool reads from a project folder.
const INSTRUCTION_FILES = [
  { name: 'CLAUDE.md', tools: 'Claude Code' },
  { name: 'AGENTS.md', tools: 'Codex, Antigravity' },
  { name: 'GEMINI.md', tools: 'Antigravity' },
];
const ARTIFACT = /\.(html?|pdf|png|jpe?g|gif|webp|svg|md|txt|docx?|xlsx?|pptx?|csv|json|mp4|mp3|wav|zip)$/i;

function run(exe, args, timeout = 60000) {
  return new Promise((resolve) => execFile(exe, args, { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
    (err, stdout, stderr) => resolve({ ok: !err, out: stdout || '', err: (stderr || (err && err.message) || '').trim() })));
}
function dayStr(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

function setup(ctx) {
  const { threads, settings, saveSettings, send, summary, createThread, sendMessage, hubs } = ctx;

  // ---------- scheduled tasks ----------
  // {id, name, engine, model, effort, mode, cwd, prompt, schedule: {type: 'daily'|'weekly'|'once', time: 'HH:MM', days: [0-6], date: 'YYYY-MM-DD'},
  //  enabled, lastRun, lastThread}. Each run opens a new thread and sends the prompt. They run while AI Desk is open; one
  // missed earlier today runs when AI Desk opens.
  const tasks = () => (settings().tasks = settings().tasks || []);
  function dueAt(task, now) {
    const s = task.schedule || {}; const [h, m] = String(s.time || '09:00').split(':').map(Number);
    const at = new Date(now); at.setHours(h || 0, m || 0, 0, 0);
    if (s.type === 'once') { if (!s.date) return null; const d = new Date(s.date + 'T00:00:00'); d.setHours(h || 0, m || 0, 0, 0); return d.getTime(); }
    if (s.type === 'weekly' && !(s.days || []).includes(at.getDay())) return null;
    return at.getTime();
  }
  function runTask(task) {
    const name = task.name || T('Việc hẹn giờ');
    const t = createThread({ engine: task.engine, model: task.model, effort: task.effort, mode: task.mode || 'ask', cwd: task.cwd, browser: task.browser !== false, keepDefaults: true });
    const d = new Date(), two = (n) => String(n).padStart(2, '0');
    t.title = '⏰ ' + name + ' · ' + two(d.getDate()) + '/' + two(d.getMonth() + 1) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes());
    t.titleSet = true;
    task.lastRun = Date.now(); task.lastThread = t.id;
    if (task.schedule && task.schedule.type === 'once') task.enabled = false;
    saveSettings();
    send('thread:meta', summary(t));
    sendMessage(t, { text: task.prompt || '', files: [] });
    send('tasks:changed', tasks());
    return t.id;
  }
  setInterval(() => {
    const now = Date.now();
    for (const task of tasks()) {
      if (!task.enabled || !task.prompt || !task.cwd) continue;
      const at = dueAt(task, now);
      if (at && now >= at && (task.lastRun || 0) < at && now - at < 18 * 3600 * 1000) { try { runTask(task); } catch {} }
    }
  }, 30000);
  ipcMain.handle('tasks:list', () => tasks());
  ipcMain.handle('tasks:save', (_e, task) => {
    const list = tasks();
    if (!task.id) task.id = crypto.randomUUID();
    const i = list.findIndex((x) => x.id === task.id);
    // A new, rescheduled or re-enabled task must not fire for a time already passed today.
    const changed = i < 0 || JSON.stringify(list[i].schedule) !== JSON.stringify(task.schedule) || !!list[i].enabled !== !!task.enabled;
    task.lastRun = changed ? Date.now() : list[i].lastRun;
    if (i >= 0) list[i] = task; else list.push(task);
    saveSettings(); return list;
  });
  ipcMain.handle('tasks:delete', (_e, id) => { settings().tasks = tasks().filter((x) => x.id !== id); saveSettings(); return tasks(); });
  ipcMain.handle('tasks:run', (_e, id) => { const task = tasks().find((x) => x.id === id); return task ? runTask(task) : null; });

  // ---------- artifacts: files the AI created or changed, from every thread ----------
  ipcMain.handle('artifacts:list', () => {
    const out = new Map();
    for (const t of threads.values()) {
      let at = t.updatedAt;
      for (const it of t.items || []) {
        if (it.k === 'user') at = it.at || at;
        if (it.k !== 'tool' || !it.diff || it.status === 'error') continue;
        for (const f of it.diff) {
          if (!f.path || f.kind === 'delete') continue;
          let p = String(f.path).replace(/^\/([a-z]:)/i, '$1').replace(/\//g, '\\');
          if (!/^[a-z]:\\/i.test(p) && !p.startsWith('\\\\')) p = path.join(t.cwd || '', p);
          if (!ARTIFACT.test(p)) continue;
          const k = p.toLowerCase();
          const prev = out.get(k);
          if (!prev || (at || 0) > prev.at) out.set(k, { path: p, at: at || 0, thread: t.id, title: t.title || '', engine: t.engine, created: f.kind === 'add' || (f.old === '' && !!f.new) });
        }
      }
    }
    return [...out.values()].map((a) => { try { const s = fs.statSync(a.path); return Object.assign(a, { size: s.size, mtime: s.mtimeMs }); } catch { return Object.assign(a, { gone: true }); } })
      .sort((a, b) => (b.mtime || b.at) - (a.mtime || a.at));
  });

  // ---------- plugins ----------
  ipcMain.handle('plugins:list', async () => {
    const p = settings().paths; const out = { claude: null, agy: null, codex: null };
    const jobs = [];
    if (p.claude) jobs.push(run(p.claude, ['plugin', 'list', '--json']).then((r) => { try { out.claude = JSON.parse(r.out).map((x) => ({ id: x.id, name: x.id.split('@')[0], version: x.version, enabled: x.enabled, scope: x.scope, source: x.readFromFolder || x.installPath })); } catch { out.claude = { error: r.err || r.out.slice(0, 300) }; } }));
    if (p.agy) jobs.push(run(p.agy, ['plugin', 'list', '--json']).then((r) => { try { out.agy = JSON.parse(r.out || '[]').map((x) => ({ id: x.name || x.id, name: x.name || x.id, version: x.version, enabled: x.enabled !== false, source: x.source || x.path || '' })); } catch { out.agy = { error: r.err || r.out.slice(0, 300) }; } }));
    jobs.push(hubs.codex.ensure().then(() => hubs.codex.rpc.request('plugin/installed', {})).then((r) => {
      const list = [];
      for (const m of (r && r.marketplaces) || []) for (const x of m.plugins || []) if (x.installed) list.push({ id: x.id, name: x.name, version: x.localVersion || x.version, enabled: x.enabled, source: m.name || '' });
      out.codex = list;
    }).catch((e) => { out.codex = { error: e.message }; }));
    await Promise.all(jobs);
    return out;
  });
  ipcMain.handle('plugins:action', async (_e, engine, action, id) => {
    const p = settings().paths;
    if (!['enable', 'disable', 'install', 'uninstall'].includes(action) || !id) return { ok: false, err: 'bad request' };
    if (engine === 'claude') return run(p.claude, ['plugin', action, id], 180000);
    if (engine === 'agy') return run(p.agy, ['plugin', action, id], 180000);
    return { ok: false, err: T('Codex: quản lý plugin trong app hoặc terminal của Codex.') };
  });

  // ---------- connections: MCP servers of each tool ----------
  function claudeMcp(exe, cwd) {
    return new Promise((resolve) => {
      if (!exe) return resolve({ error: T('Chưa tìm thấy {0}', 'Claude Code') });
      const io = new JsonlProcess(exe, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { cwd });
      let done = false;
      const finish = (v) => { if (done) return; done = true; clearTimeout(timer); try { io.kill(); } catch {} resolve(v); };
      const timer = setTimeout(() => finish({ error: T('Claude Code không trả lời') }), 45000);
      io.on('message', (m) => {
        if (m.type !== 'control_response') return;
        if (m.response.request_id === 'init') io.write({ type: 'control_request', request_id: 'mcp', request: { subtype: 'mcp_status' } });
        if (m.response.request_id === 'mcp') finish(m.response.subtype === 'success' ? (m.response.response.mcpServers || []).map((s) => ({ name: s.name, status: s.status, info: (s.serverInfo && s.serverInfo.name) || s.scope || '' })) : { error: m.response.error });
      });
      io.on('exit', () => finish({ error: T('Claude Code đã dừng') }));
      io.write({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize', hooks: null } });
    });
  }
  ipcMain.handle('connections:list', async (_e, cwd) => {
    const p = settings().paths; const out = {};
    await Promise.all([
      claudeMcp(p.claude, cwd || process.cwd()).then((r) => { out.claude = r; }),
      hubs.codex.ensure().then(() => hubs.codex.rpc.request('mcpServerStatus/list', {})).then((r) => { out.codex = (r.data || []).map((s) => ({ name: s.name, status: (s.runtimeStatus && (s.runtimeStatus.type || s.runtimeStatus)) || (s.toolsError ? 'error' : 'configured'), info: Object.keys(s.tools || {}).length + ' tools' })); }).catch((e) => { out.codex = { error: e.message }; }),
      p.agy ? run(p.agy, ['mcp', 'list']).then((r) => { out.agy = { text: (r.out || r.err).trim() }; }) : Promise.resolve(),
    ]);
    return out;
  });

  // ---------- a project's instruction files ----------
  ipcMain.handle('project:files', (_e, cwd) => INSTRUCTION_FILES.map((f) => {
    const p = path.join(cwd, f.name);
    try { const s = fs.statSync(p); return { name: f.name, tools: f.tools, path: p, exists: true, content: s.size < 400000 ? fs.readFileSync(p, 'utf8') : null, size: s.size }; }
    catch { return { name: f.name, tools: f.tools, path: p, exists: false, content: '' }; }
  }));
  ipcMain.handle('project:writeFile', (_e, cwd, name, content) => {
    if (!INSTRUCTION_FILES.some((f) => f.name === name)) return false; // only these files, only in the project folder
    fs.writeFileSync(path.join(cwd, name), String(content), 'utf8');
    return true;
  });
}

module.exports = { setup, dayStr };
