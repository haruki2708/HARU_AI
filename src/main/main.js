// HARU AI main process: window, thread storage, and the three engines (Claude Code, Codex, Antigravity).
const { app, BrowserWindow, ipcMain, dialog, shell, Notification, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { spawn, execFile } = require('node:child_process');
const Reduce = require('../shared/reduce');
const I18n = require('../shared/i18n');
const T = I18n.tr;
const { detect } = require('./paths');
const { ClaudeEngine, CLAUDE_FALLBACK_MODELS } = require('./engines/claude');
const { CodexHub, CodexEngine, CODEX_COMMANDS } = require('./engines/codex');
const { AgyHub, AgyEngine, AGY_FALLBACK_COMMANDS } = require('./engines/agy');
const Usage = require('./usage');
const Sessions = require('./sessions');
const Pane = require('./pane');
const Extras = require('./extras');
const Accounts = require('./accounts');
Pane.setup();
// The browser tools a thread's AI gets (src/mcp/browser.js, run from outside the app archive).
const BROWSER_MCP = path.join(__dirname, '..', 'mcp', 'browser.js').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
// Which thread each window shows, so the AI of a thread acts in the pane the owner is looking at.
const viewing = new Map(); // webContents id -> thread id
Pane.setResolver((threadId) => {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && viewing.get(w.webContents.id) === threadId) return w;
  return (win && !win.isDestroyed()) ? win : BrowserWindow.getAllWindows()[0];
});
const { JsonlProcess } = require('./engines/proc');

const IDLE_MS = 10 * 60 * 1000;
// Self-tests (developer only): --test-data=<folder> keeps their threads and settings apart from the owner's and lets them
// run while the owner's HARU AI is open.
const TEST_DATA = (process.argv.find((a) => a.startsWith('--test-data=')) || '').slice(12);
if (TEST_DATA) app.setPath('userData', TEST_DATA);
// The app was called AI Desk until 03/12/2026: a PC that already has that data folder (and none for HARU AI) keeps using it.
else if (!fs.existsSync(path.join(app.getPath('appData'), 'HARU AI')) && fs.existsSync(path.join(app.getPath('appData'), 'AI Desk'))) app.setPath('userData', path.join(app.getPath('appData'), 'AI Desk'));
const DATA = app.getPath('userData');
if (process.argv.includes('--where-data')) { console.log('DATA=' + DATA); process.exit(0); } // developer check
const THREADS = path.join(DATA, 'threads');
const PASTE = path.join(DATA, 'paste');
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const LEDGER = path.join(DATA, 'usage_ledger.jsonl');
const COST_CACHE = path.join(DATA, 'cost_cache.json');
fs.mkdirSync(THREADS, { recursive: true });
fs.mkdirSync(PASTE, { recursive: true });

let win = null;
const threads = new Map();      // id -> thread (full, with items)
const engines = new Map();      // id -> engine adapter
const saveTimers = new Map();
let settings = loadSettings();
I18n.setLang(settings.lang);
const shared = {
  models: settings.models || {}, commands: settings.commands || {}, accounts: {}, usage: {}, usageTimers: {},
  setModels(engine, list) { this.models[engine] = list; settings.models = this.models; saveSettings(); send('shared', publicShared()); },
  setCommands(engine, list) {
    if (JSON.stringify(this.commands[engine]) === JSON.stringify(list)) return;
    this.commands[engine] = list; settings.commands = this.commands; saveSettings(); send('shared', publicShared());
  },
  setAccount(engine, text) { this.accounts[engine] = text; send('shared', publicShared()); },
  // Usage in the shape of usage.js; a partial update (a rate-limit event) keeps the plan and notes it lacks.
  setUsageData(engine, data) {
    const old = this.usage[engine] || {};
    if (!data.error || !old.rows) this.usage[engine] = Object.assign({}, data, { plan: data.plan || old.plan || '', notes: data.notes && data.notes.length ? data.notes : (old.notes || []) });
    send('shared', publicShared());
    checkLimits(engine, data);
  },
  // Antigravity's token counts per turn (its own logs are not readable), for the cost page.
  recordUsage(engine, model, u) {
    if (!u) return;
    const line = { at: Date.now(), engine, model: model || '?', in: u.in || 0, out: u.out || 0, cr: u.cr || 0, cw5: u.cw5 || 0 };
    try { fs.appendFileSync(LEDGER, JSON.stringify(line) + '\n'); } catch {}
  },
  // A quiet refresh a few seconds after a turn (only Antigravity needs a separate process for it).
  browserSpec(threadId) { return Pane.toolSpec(threadId, BROWSER_MCP); },
  accountEnv(engine, id) { return Accounts.env(settings, engine, id); },
  // Read one account again shortly (Claude says during a turn that its usage moved).
  usageSoon(engine, account) {
    const k = Accounts.key(engine, account);
    clearTimeout(this.usageTimers[k]);
    this.usageTimers[k] = setTimeout(() => fetchUsage(engine, account).catch(() => {}), 5000);
  },
  refreshUsage(engine) {
    clearTimeout(this.usageTimers[engine]);
    this.usageTimers[engine] = setTimeout(() => fetchUsage(engine), 4000);
  },
};
const hubs = { codex: new CodexHub(settings, shared), agy: new AgyHub(settings, shared) };
// Codex for the other accounts: one app server per account folder, started when first needed.
const extraHubs = new Map(); // 'codex:<id>' -> CodexHub
function hubFor(engine, account) {
  if (engine !== 'codex' || !account || account === 'main') return hubs[engine];
  const k = Accounts.key(engine, account);
  const home = Accounts.homeOf(settings, engine, account);
  let h = extraHubs.get(k);
  if (h && h.home !== home) { try { h.stop(); } catch {} h = null; }
  if (!h) { h = new CodexHub(settings, shared, { account, env: Accounts.env(settings, engine, account) }); h.home = home; extraHubs.set(k, h); }
  return h;
}
const lastActive = { codex: 0, agy: 0 };

// ---------- settings and storage ----------
function loadSettings() {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch {}
  const found = detect();
  s.paths = Object.assign({}, found, Object.fromEntries(Object.entries(s.paths || {}).filter(([, v]) => v && fs.existsSync(v))));
  s.folders = s.folders || [];
  s.defaults = Object.assign({ engine: 'claude', mode: 'ask', models: { claude: 'opus', codex: '', agy: 'gemini-4-neon-high' }, efforts: { claude: 'medium', codex: 'medium' } }, s.defaults || {});
  s.lang = s.lang === 'en' ? 'en' : 'vi';
  s.bg = Object.assign({ mode: 'default', dim: 0.5 }, s.bg || {});
  s.ui = Object.assign({ hiddenNav: [] }, s.ui || {});
  return s;
}
function saveSettings() { try { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 1)); } catch {} }
function threadFile(id) { return path.join(THREADS, id + '.json'); }
function loadThreads() {
  for (const f of fs.readdirSync(THREADS)) {
    if (!f.endsWith('.json')) continue;
    try { const t = JSON.parse(fs.readFileSync(path.join(THREADS, f), 'utf8')); t.state = 'idle'; threads.set(t.id, t); } catch {}
  }
}
function saveThread(t, now) {
  clearTimeout(saveTimers.get(t.id));
  const write = () => { saveTimers.delete(t.id); try { fs.writeFileSync(threadFile(t.id) + '.tmp', JSON.stringify(t)); fs.renameSync(threadFile(t.id) + '.tmp', threadFile(t.id)); } catch {} };
  if (now) write(); else saveTimers.set(t.id, setTimeout(write, 800));
}
function summary(t) {
  return { id: t.id, title: t.title, engine: t.engine, model: t.model, effort: t.effort, mode: t.mode, cwd: t.cwd, pinned: !!t.pinned, chrome: !!t.chrome, browser: t.browser !== false,
    account: t.account || 'main', updatedAt: t.updatedAt, createdAt: t.createdAt, state: t.state || 'idle', attention: !!t.attention, count: (t.items || []).length };
}
function publicShared() {
  return { models: Object.assign({ claude: CLAUDE_FALLBACK_MODELS }, shared.models), commands: Object.assign({ claude: [], agy: AGY_FALLBACK_COMMANDS, codex: CODEX_COMMANDS }, shared.commands),
    accounts: shared.accounts, usage: shared.usage };
}
// ---------- usage kept current ----------
// The tools' own apps show their limits live; usage spent elsewhere (a terminal, the tools' apps, another session)
// shows here only when read again. Reading costs nothing (no model call), so every account is read again every minute
// while a HARU AI window is in front and every 5 minutes behind; Codex every 3 minutes in front and, behind, only
// while its server runs anyway (starting one is a process). Off with Settings > Appearance > live limits.
const USAGE_EVERY = { front: 60 * 1000, back: 5 * 60 * 1000, codexFront: 3 * 60 * 1000 };
const usageAt = {}; // account key -> last read
let usageBusy = false;
async function usageTick() {
  if (usageBusy || (settings.ui || {}).liveUsage === false) return;
  usageBusy = true;
  try {
    const front = !!BrowserWindow.getFocusedWindow() || !!(TEST_DATA && process.env.HARU_USAGE_FRONT); // test runs never have focus
    for (const engine of ['claude', 'agy', 'codex']) {
      if (!settings.paths[engine]) continue;
      for (const a of Accounts.list(settings, engine)) {
        const k = Accounts.key(engine, a.id);
        let every = front ? USAGE_EVERY.front : USAGE_EVERY.back;
        if (engine === 'codex') {
          const h = hubFor('codex', a.id); const running = !!(h.rpc && !h.rpc.io.exited);
          if (!front && !running) continue;
          if (front && !running) every = USAGE_EVERY.codexFront;
        }
        if (Date.now() - (usageAt[k] || 0) < every) continue;
        try { await fetchUsage(engine, a.id); } catch {}
      }
    }
  } finally { usageBusy = false; }
}
// Every account of the tool, or only `account`. Each account's figures are kept under Accounts.key (claude, claude:<id>).
async function fetchUsage(engine, account) {
  const accs = Accounts.list(settings, engine).filter((a) => !account || a.id === account);
  await Promise.all(accs.map(async (a) => {
    let data;
    usageAt[Accounts.key(engine, a.id)] = Date.now();
    if (TEST_DATA && process.env.HARU_USAGE_LOG) try { fs.appendFileSync(process.env.HARU_USAGE_LOG, new Date().toISOString().slice(11, 19) + ' ' + Accounts.key(engine, a.id) + '\n'); } catch {}
    if (engine === 'claude') data = await Usage.claudeUsage(settings.paths.claude, DATA, Accounts.env(settings, 'claude', a.id));
    else if (engine === 'codex') {
      const h = hubFor('codex', a.id); const wasRunning = !!(h.rpc && !h.rpc.io.exited);
      data = await Usage.codexUsage(h);
      // Started only to read the limits: stop it again (a Codex server per account would otherwise stay in memory).
      if (!wasRunning && h.idle()) { try { h.stop(); } catch {} }
    }
    else data = await Usage.agyUsage(settings.paths.agy);
    shared.setUsageData(Accounts.key(engine, a.id), data);
  }));
  return shared.usage[engine];
}
// Every HARU AI window gets every update (a thread can be open in its own window, side by side with the main one).
function send(channel, ...args) { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, ...args); }

// ---------- engines ----------
function engineFor(t) {
  let e = engines.get(t.id);
  if (e && e.kind === t.engine && e.account === (t.account || 'main')) return e;
  if (e) { try { e.dispose(); } catch {} }
  const emit = (ev) => onEvent(t, ev);
  if (t.engine === 'claude') e = new ClaudeEngine(t, emit, settings, shared);
  else if (t.engine === 'codex') e = new CodexEngine(t, emit, settings, shared, hubFor('codex', t.account));
  else e = new AgyEngine(t, emit, settings, shared, hubs.agy);
  e.kind = t.engine;
  e.account = t.account || 'main';
  engines.set(t.id, e);
  return e;
}
function onEvent(t, ev) {
  t.updatedAt = Date.now();
  if (t.engine !== 'claude') lastActive[t.engine] = Date.now();
  if (t.engine === 'codex' && t.account && t.account !== 'main') hubFor('codex', t.account).lastActive = Date.now();
  if (ev.t === 'mode') { t.mode = ev.mode; saveThread(t, true); send('thread:meta', summary(t)); return; }
  if (ev.t === 'session') { t.engineSession = ev.id; t.sessionAccount = Object.assign({}, t.sessionAccount, { [t.engine]: t.account || 'main' }); delete t.forkNext; saveThread(t, true); return; }
  if (ev.t === 'title') { if (!t.titleSet) { t.title = ev.text; send('thread:meta', summary(t)); saveThread(t); } return; }
  if (ev.t === 'status') {
    t.state = ev.state;
    send('thread:meta', summary(t));
    return;
  }
  if (ev.t === 'permission') { t.attention = true; notify(t, T('Đang chờ bạn cho phép: {0}', ev.title)); }
  if (ev.t === 'permission_done') t.attention = (t.items || []).some((i) => i.k === 'perm' && !i.choice && i.reqId !== ev.reqId);
  const before = (t.items || []).length;
  Reduce.apply(t, ev);
  if (t.items.length > before) t.items[t.items.length - 1].eng = t.engine;
  if (ev.t === 'turn_done' && t.synced) t.synced[t.engine] = t.items.length;
  send('thread:event', t.id, ev);
  if (onEventHook) onEventHook(t, ev);
  if (ev.t === 'turn_done') { t.attention = false; notify(t, ev.error ? T('Dừng: {0}', ev.error.slice(0, 120)) : T('Xong.')); saveThread(t, true); }
  else saveThread(t);
  if (ev.t === 'permission' || ev.t === 'permission_done' || ev.t === 'turn_done') send('thread:meta', summary(t));
  if (ev.t === 'turn_done') lastTurnThread[Accounts.key(t.engine, t.account)] = t.id;
  if (ev.t === 'turn_done' && t.switchAfterTurn) { const to = t.switchAfterTurn; delete t.switchAfterTurn; setTimeout(() => finishHandoffSwitch(t, to), 200); }
}
function notify(t, body) {
  if (BrowserWindow.getFocusedWindow()) return;
  try { const n = new Notification({ title: t.title || 'HARU AI', body, silent: false }); n.on('failed', (_e, err) => console.error('notification failed:', err)); n.show(); } catch {}
  win.flashFrame(true);
}
function sweep() {
  const now = Date.now();
  for (const [id, e] of engines) {
    const t = threads.get(id);
    if (e.kind === 'claude' && !e.busy && e.io && t && now - (t.updatedAt || 0) > IDLE_MS) e.dispose();
  }
  for (const k of ['codex', 'agy']) if (hubs[k].rpc && hubs[k].idle() && now - lastActive[k] > IDLE_MS) hubs[k].stop();
  for (const h of extraHubs.values()) if (h.rpc && h.idle() && now - (h.lastActive || 0) > IDLE_MS) h.stop();
}

// Reads Claude Code's model list from its initialize handshake (no model call, no usage).
function refreshClaudeModels() {
  if (!settings.paths.claude) return Promise.resolve();
  return new Promise((resolve) => {
    const io = new JsonlProcess(settings.paths.claude, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { cwd: DATA });
    const timer = setTimeout(() => { io.kill(); resolve(); }, 20000);
    io.on('message', (m) => {
      const r = m.type === 'control_response' && m.response && m.response.response;
      if (r && Array.isArray(r.models)) {
        shared.setModels('claude', r.models.map((x) => ({ id: x.value, name: x.displayName, efforts: x.supportedEffortLevels || [] })));
        if (r.account) shared.setAccount('claude', (r.account.subscriptionType || T('đã đăng nhập')) + (r.account.email ? ' · ' + r.account.email : ''));
        if (Array.isArray(r.commands)) shared.setCommands('claude', r.commands.filter((c) => c.name && !c.name.startsWith('__')).map((c) => ({ name: c.name, description: c.description || '', hint: c.argumentHint || '' })));
        clearTimeout(timer); io.kill(); resolve();
      }
    });
    io.on('exit', () => { clearTimeout(timer); resolve(); });
    io.write({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize', hooks: null } });
  });
}
async function refreshModels(engine) {
  try {
    if (engine === 'claude') return await refreshClaudeModels();
    if (engine === 'codex') { await hubs.codex.ensure(); lastActive.codex = Date.now(); return; }
    if (engine === 'agy') {
      // `agy models` prints "id<TAB>name" lines.
      const out = await new Promise((resolve) => { let s = ''; const p = spawn(settings.paths.agy, ['models'], { windowsHide: true }); p.stdout.on('data', (d) => s += d); p.on('exit', () => resolve(s)); p.on('error', () => resolve('')); });
      const list = out.split(/\r?\n/).map((l) => l.split('\t')).filter((x) => x.length >= 2 && x[0].trim()).map(([id, name]) => ({ id: id.trim(), name: name.trim() }));
      if (list.length) shared.setModels('agy', list);
      await hubs.agy.ensure(); lastActive.agy = Date.now();
    }
  } catch (e) { shared.setAccount(engine, T('lỗi: {0}', e.message)); }
}

// A real terminal window running a CLI's own command (login flows stay inside the CLI; we never see credentials).
function openTerminal(engine, kind, account) {
  const p = settings.paths[engine];
  if (!p) return false;
  const run = /\.js$/i.test(p) ? ['node', p] : [p];
  const args = { claude: { login: ['auth', 'login'], shell: [] }, codex: { login: ['login'], shell: [] }, agy: { login: ['acp', '--login'], shell: [] } }[engine][kind] || [];
  // Another account: its folder through the environment (the new window inherits it); Codex keeps that sign-in in a file.
  const accEnv = Accounts.env(settings, engine, account);
  const more = engine === 'codex' && accEnv.CODEX_HOME ? ['-c', 'cli_auth_credentials_store=file'] : [];
  const title = 'HARU AI - ' + engine + (account && account !== 'main' ? ' - ' + accountName(engine, account) : '');
  spawn('cmd.exe', ['/c', 'start', title, 'cmd.exe', '/k', ...run, ...args, ...more], { detached: true, windowsHide: false, cwd: settings.defaults.cwd || process.env.USERPROFILE, env: Object.assign({}, process.env, accEnv) }).unref();
  return true;
}


// ---------- "!" shell commands ----------
// Codex runs them itself (thread/shellCommand, so the output is in its context). For Claude and Antigravity HARU AI
// runs them in the thread's folder with PowerShell and hands the output to the model at the start of the next message.
const PWSH = ['C:/Program Files/PowerShell/7/pwsh.exe'].find((p) => fs.existsSync(p)) || 'powershell.exe';
const SHELL_TIMEOUT = 5 * 60 * 1000;
const shells = new Map(); // thread id -> child process
async function runShell(t, command) {
  const start = Date.now();
  onEvent(t, { t: 'user', text: '!' + command, files: [], at: start, shell: true });
  if (t.engine === 'codex') {
    engineFor(t).shell(command);
    return;
  }
  const id = 'sh-' + start;
  onEvent(t, { t: 'tool', id, kind: 'cmd', title: '!' + command, detail: command + '\n(trong ' + t.cwd + ')' });
  onEvent(t, { t: 'status', state: 'running' });
  // -EncodedCommand (UTF-16LE base64): no quoting, and Vietnamese survives.
  const script = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; $OutputEncoding = [Text.Encoding]::UTF8\n' + command;
  const child = spawn(PWSH, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { cwd: t.cwd, windowsHide: true });
  shells.set(t.id, child);
  let out = '';
  const add = (d) => { const s = d.toString('utf8'); out += s; onEvent(t, { t: 'tool_update', id, append: s }); };
  child.stdout.on('data', add); child.stderr.on('data', add);
  const timer = setTimeout(() => child.kill(), SHELL_TIMEOUT);
  child.on('error', (e) => add('\n' + e.message));
  child.on('close', (code) => {
    clearTimeout(timer); shells.delete(t.id);
    onEvent(t, { t: 'tool_update', id, status: code === 0 ? 'done' : 'error' });
    t.pendingShell = (t.pendingShell || []).concat([{ command, code, output: out.length > 8000 ? '…' + out.slice(-8000) : out }]);
    onEvent(t, { t: 'turn_done', ms: Date.now() - start, usage: T('mã thoát {0}', code) });
    onEvent(t, { t: 'status', state: 'idle' });
    saveThread(t, true);
  });
}
// Output of "!" commands not yet seen by the model, put in front of the next message.
function withShellContext(t, text) {
  if (!t.pendingShell || !t.pendingShell.length) return text;
  const block = t.pendingShell.map((s) => '$ ' + s.command + '\n' + (s.output || '').trim() + '\n(mã thoát ' + s.code + ')').join('\n\n');
  t.pendingShell = [];
  return '[Lệnh tôi vừa tự chạy trong thư mục làm việc, để bạn biết kết quả]\n' + block + '\n[Hết]\n\n' + text;
}

// ---------- "@" file mentions ----------
// git ls-files in a repository (fast, respects .gitignore); otherwise a capped walk that skips heavy folders.
const SKIP_DIRS = new Set(['.git', 'node_modules', 'build', 'dist', '.godot', '.cache', '.npm-cache', '__pycache__', '.venv', 'venv', '.next', 'out']);
const FILE_CAP = 30000;
const fileCache = new Map(); // cwd -> { at, list }
function gitFiles(cwd) {
  return new Promise((resolve) => {
    execFile('git', ['-C', cwd, 'ls-files', '-co', '--exclude-standard'], { windowsHide: true, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8', timeout: 20000 }, (err, stdout) => {
      if (err) return resolve(null);
      resolve(stdout.split(/\r?\n/).filter(Boolean).slice(0, FILE_CAP));
    });
  });
}
async function walkFiles(root) {
  const out = []; const queue = [['', 0]];
  while (queue.length && out.length < FILE_CAP) {
    const [rel, depth] = queue.shift();
    let entries; try { entries = await fs.promises.readdir(path.join(root, rel), { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.') && depth < 10) queue.push([r, depth + 1]); }
      else out.push(r);
      if (out.length >= FILE_CAP) break;
    }
  }
  return out;
}
async function listFiles(cwd) {
  const c = fileCache.get(cwd);
  if (c && Date.now() - c.at < 60000) return c.list;
  const g = await gitFiles(cwd); // empty when the folder is ignored by its repository
  const list = g && g.length ? g : await walkFiles(cwd);
  fileCache.set(cwd, { at: Date.now(), list });
  return list;
}

// ---------- IPC ----------
ipcMain.handle('init', () => ({ settings: publicSettings(), threads: [...threads.values()].map(summary), shared: publicShared() }));
function publicSettings() { return { paths: settings.paths, folders: settings.folders, defaults: settings.defaults, lang: settings.lang, bg: settings.bg, ui: settings.ui, planLabels: settings.planLabels || {}, accounts: Object.fromEntries(['claude', 'codex', 'agy'].map((e) => [e, Accounts.list(settings, e)])), prices: settings.prices || {}, currency: settings.currency || { code: 'USD', rate: 26000 } }; }
ipcMain.handle('thread:get', (_e, id) => threads.get(id) || null);
ipcMain.handle('thread:create', (_e, opts) => summary(createThread(opts)));
function createThread(opts) {
  const now = Date.now();
  const t = { id: crypto.randomUUID(), title: '', engine: opts.engine, model: opts.model || '', effort: opts.effort || '', mode: opts.mode || 'ask', cwd: opts.cwd, account: opts.account || 'main', chrome: !!opts.chrome && opts.engine === 'claude', browser: opts.browser !== false,
    createdAt: now, updatedAt: now, items: [], engineSession: null, state: 'idle' };
  threads.set(t.id, t);
  if (!settings.folders.includes(opts.cwd)) settings.folders.unshift(opts.cwd);
  if (!opts.keepDefaults) settings.defaults = Object.assign(settings.defaults, { engine: t.engine, mode: t.mode, cwd: t.cwd });
  if (!opts.keepDefaults) { settings.defaults.models[t.engine] = t.model; if (t.effort) settings.defaults.efforts[t.engine] = t.effort; }
  saveSettings(); saveThread(t, true);
  return t;
}
Extras.setup({ threads, settings: () => settings, saveSettings, send, summary, createThread, sendMessage, hubs });
ipcMain.handle('thread:update', (_e, id, patch) => {
  const t = threads.get(id); if (!t) return null;
  for (const k of ['title', 'model', 'effort', 'mode', 'pinned', 'chrome', 'browser']) if (patch[k] !== undefined) t[k] = patch[k];
  if (patch.title !== undefined) t.titleSet = true;
  if (patch.model !== undefined) settings.defaults.models[t.engine] = patch.model;
  if (patch.effort !== undefined && patch.effort) settings.defaults.efforts[t.engine] = patch.effort;
  if (patch.mode !== undefined) settings.defaults.mode = patch.mode;
  saveSettings(); saveThread(t, true);
  send('thread:meta', summary(t));
  return summary(t);
});
ipcMain.handle('thread:delete', (_e, id) => {
  const e = engines.get(id); if (e) { try { e.interrupt(); e.dispose(); } catch {} engines.delete(id); }
  threads.delete(id);
  try { fs.unlinkSync(threadFile(id)); } catch {}
  return true;
});
// A branch: a new thread with the same history and its own session in the tool (Claude: --fork-session on the first
// message; Codex: thread/fork; Antigravity: session/fork).
ipcMain.handle('thread:fork', async (_e, id) => forkThread(threads.get(id)));
async function forkThread(t) {
  if (!t) return null;
  if (!t.engineSession) throw new Error(T('Luồng chưa có gì để tách nhánh.'));
  let session = t.engineSession, forkNext = false;
  if (t.engine === 'claude') forkNext = true;
  else if (t.engine === 'codex') { const fh = hubFor('codex', t.account); await fh.ensure(); const r = await fh.rpc.request('thread/fork', { threadId: t.engineSession, cwd: t.cwd }); session = r.thread.id; }
  else { await hubs.agy.ensure(); const r = await hubs.agy.rpc.request('session/fork', { sessionId: t.engineSession, cwd: t.cwd, mcpServers: [] }); session = r.sessionId; }
  const now = Date.now();
  const nt = Object.assign(JSON.parse(JSON.stringify(t)), { id: crypto.randomUUID(), title: (t.title || T('Luồng')) + ' ' + T('(nhánh)'), titleSet: true, pinned: false, attention: false,
    state: 'idle', createdAt: now, updatedAt: now, engineSession: session, pendingShell: [] });
  if (forkNext) nt.forkNext = true; else delete nt.forkNext;
  for (const it of nt.items) { if (it.k === 'perm' && !it.choice) it.choice = 'expired'; if (it.k === 'tool' && it.status === 'running') it.status = 'error'; delete it.awaitId; }
  Reduce.apply(nt, { t: 'notice', message: T('Tách nhánh từ luồng "{0}". Từ đây hai luồng đi riêng; luồng gốc không đổi.', t.title || '') });
  threads.set(nt.id, nt); saveThread(nt, true);
  return summary(nt);
}
// Claude: files back to how they were before a message. dry: only list what would change.
ipcMain.handle('rewind', async (_e, id, uuid, dry) => {
  const t = threads.get(id); if (!t || t.engine !== 'claude') return null;
  const e = engineFor(t);
  if (e.busy) throw new Error(T('Đợi Claude làm xong lượt này đã.'));
  const r = await e.rewind(uuid, dry);
  if (!dry && r && r.canRewind !== false) onEvent(t, { t: 'notice', message: T('Đã đưa file về như trước tin nhắn đã chọn ({0} file).', t.lastRewindCount || 0) });
  if (dry && r) t.lastRewindCount = (r.filesChanged || []).length;
  return r;
});
ipcMain.handle('send', (_e, id, msg) => sendMessage(threads.get(id), msg));
function sendMessage(t, msg) {
  if (!t) return false;
  const text = String(msg.text || '').trim(); const files = (msg.files || []).filter((f) => fs.existsSync(f));
  if (!text && !files.length) return false;
  if (!t.title) { t.title = text.split('\n')[0].slice(0, 70) || T('Luồng mới'); send('thread:meta', summary(t)); }
  const ho = handoffFor(t);
  onEvent(t, Object.assign({ t: 'user', text, files, at: Date.now(), awaitId: t.engine === 'claude' }, ho ? { handoff: ho.count } : {}));
  if (t.synced) t.synced[t.engine] = t.items.length;
  let toModel = withShellContext(t, text);
  if (ho) toModel = ho.text + toModel;
  Promise.resolve().then(() => engineFor(t).send({ text: toModel, files })).catch((err) => onEvent(t, { t: 'error', message: String(err && err.message || err) }));
  return true;
}
// ---------- usage limits of Antigravity and Codex ----------
// Claude Code reports its own limit during a turn (engines/claude.js). Antigravity and Codex have their usage read after
// each turn; past LIMIT_WARN % of a window, the thread whose turn just ended shows the same bar (warning, or used up at
// 100 %). Antigravity counts per model group, so only the group of the thread's model counts.
// Self-tests (--test-data) may lower the threshold with --limit-warn=<percent>.
const LIMIT_WARN = (TEST_DATA && Number((process.argv.find((a) => a.startsWith('--limit-warn=')) || '').split('=')[1])) || 90;
const lastTurnThread = {}; // engine -> id of the thread whose turn ended last
function checkLimits(ukey, data) {
  const [engine, account = 'main'] = String(ukey).split(':');
  if (engine === 'claude' || !data || !data.rows) return;
  const t = threads.get(lastTurnThread[ukey]);
  if (!t || t.engine !== engine || (t.account || 'main') !== account) return;
  const gemini = /gemini|orchestrator/i.test(t.model || '');
  let worst = null;
  for (const r of data.rows) {
    if (typeof r.used !== 'number' || !r.window) continue;
    if (engine === 'agy' && r.group && (r.group === 'gemini') !== gemini) continue;
    if (r.used >= LIMIT_WARN && (!worst || r.used > worst.used)) worst = r;
  }
  if (!worst) return;
  const status = worst.used >= 100 ? 'rejected' : 'allowed_warning';
  const resetsAt = worst.resetsAt ? Math.round(new Date(worst.resetsAt).getTime() / 1000) : 0;
  // Once per thread, state, window and reset (rounded to 6 hours: a rolling window's reset time drifts).
  const key = engine + '|' + account + '|' + status + '|' + worst.window + '|' + (worst.group || '') + '|' + Math.round(resetsAt / 21600);
  if (t.limitShown === key) return;
  t.limitShown = key;
  onEvent(t, { t: 'limit', engine, account, status, window: worst.window, resetsAt, used: worst.used / 100, group: worst.groupName || '' });
}

// ---------- switching a thread to another tool (when one runs out of usage) ----------
// The thread keeps its items; each tool keeps its own session (t.sessions). t.synced[engine] counts the items that tool
// has seen, so the first message after a switch carries the part it missed (handoffFor), built from the items without
// any model call.
const ENGINE_TITLE = { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity' };
const HANDOFF_BUDGET = 120000; // characters of earlier conversation sent along
function handoffFor(t) {
  if (!t.synced) return null;
  const from = t.synced[t.engine] || 0;
  const missed = t.items.slice(from).filter((it) => ['user', 'text', 'tool', 'err', 'question'].includes(it.k));
  if (!missed.length) return null;
  const who = (it) => ENGINE_TITLE[it.eng || t.firstEngine] || T('Trợ lý');
  const blocks = missed.map((it) => {
    // The note request is HARU AI's, not the user's: the new tool must not take its 'do no more work' as an order.
    if (it.k === 'user' && /^\[HARU AI\]/.test(it.text || '')) return '(' + T('HARU AI đã nhờ {0} viết bản bàn giao bên dưới; yêu cầu đó không dành cho bạn.', who(it)) + ')';
    if (it.k === 'user') return '### ' + T('Người dùng') + '\n' + (it.shell ? '! ' : '') + (it.text || '') + (it.files && it.files.length ? '\n(' + T('kèm file: {0}', it.files.join(', ')) + ')' : '');
    if (it.k === 'text') return '### ' + who(it) + '\n' + (it.text || '');
    if (it.k === 'err') return '(' + T('Lỗi: {0}', String(it.text || it.message || '').slice(0, 300)) + ')';
    if (it.k === 'question') return '(' + who(it) + ' ' + T('hỏi người dùng') + ': ' + (it.questions || []).map((q) => q.question).join(' / ') + ')';
    const files = (it.diff || []).map((f) => f.path).filter(Boolean);
    const out = String(it.output || '').trim();
    return '- [' + who(it) + '] ' + (it.title || it.kind || '') + (it.status === 'error' ? ' (' + T('lỗi') + ')' : '') + (files.length ? ' — ' + files.join(', ') : '')
      + (out && !files.length ? '\n  ' + out.slice(0, 300).replace(/\n/g, '\n  ') + (out.length > 300 ? ' …' : '') : '');
  });
  // Over budget: the first message (the task) and as much of the end as fits.
  let body = blocks.join('\n\n');
  if (body.length > HANDOFF_BUDGET) {
    const head = blocks[0].slice(0, 8000); const tail = []; let size = head.length;
    for (let i = blocks.length - 1; i > 0 && size + blocks[i].length < HANDOFF_BUDGET; i--) { tail.unshift(blocks[i]); size += blocks[i].length + 2; }
    body = head + '\n\n(' + T('… lược bớt {0} mục ở giữa …', blocks.length - 1 - tail.length) + ')\n\n' + tail.join('\n\n');
  }
  const before = [...new Set(missed.map((it) => ENGINE_TITLE[it.eng || t.firstEngine]).filter((x) => x && x !== ENGINE_TITLE[t.engine]))].join(', ') || T('công cụ khác');
  const text = T('[HARU AI · bàn giao] Phần trước của cuộc trò chuyện này do {0} làm, trong cùng thư mục làm việc. Người dùng đã chuyển sang bạn ({1}) để làm tiếp. Dưới đây là phần bạn chưa thấy. Các file đã tạo hoặc sửa vẫn nằm trên đĩa: hãy xem lại trạng thái hiện tại của file (ví dụ git status, git diff) trước khi sửa tiếp, vì lượt cuối có thể đã dừng giữa chừng. Trả lời bằng ngôn ngữ của người dùng.', before, ENGINE_TITLE[t.engine]) + projectNotes(t)
    + '\n<previous_conversation>\n' + body + '\n</previous_conversation>\n\n' + T('Tin nhắn mới của người dùng:') + '\n';
  return { text, count: missed.length };
}
// What the new tool should read that it does not load by itself: the folder's instruction files for the other tools,
// and, for Codex and Antigravity, Claude Code's own memory for this project (it lives outside the folder).
const AUTO_LOADS = { claude: ['CLAUDE.md', 'CLAUDE.local.md'], codex: ['AGENTS.md'], agy: ['AGENTS.md', 'GEMINI.md'] };
function projectNotes(t) {
  let out = '';
  const own = AUTO_LOADS[t.engine] || [];
  const files = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'GEMINI.md'].filter((f) => !own.includes(f) && fs.existsSync(path.join(t.cwd || '', f)));
  if (files.length) out += ' ' + T('Thư mục có file hướng dẫn mà bạn không tự đọc: {0}. Hãy đọc trước khi làm.', files.join(', '));
  if (t.engine !== 'claude' && t.cwd) {
    const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    const dir = path.join(home, 'projects', t.cwd.replace(/[^a-zA-Z0-9]/g, '-'), 'memory');
    let index = '';
    try { index = fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8').trim(); } catch {}
    if (index) {
      out += ' ' + T('Claude Code có ghi nhớ riêng cho dự án này, nằm ngoài thư mục làm việc. Mục lục ở dưới; từng ghi nhớ là một file trong {0}, đọc file nào liên quan tới việc đang làm.', dir);
      out += '\n<claude_memory_index>\n' + index.slice(0, 8000) + (index.length > 8000 ? '\n…' : '') + '\n</claude_memory_index>';
    }
  }
  return out;
}
// 'Write a handoff, then switch': the current tool (still under its limit) writes a short status note as a normal turn;
// when that turn ends the thread switches, and the note travels with the conversation.
function handoffSwitch(t, engine, account) {
  if (!t || !ENGINE_TITLE[engine] || engine === t.engine) return { error: 'bad request' };
  const e = engines.get(t.id);
  if (t.state === 'running' || (e && e.busy)) return { error: T('Đợi lượt đang chạy xong (hoặc bấm dừng) rồi hãy đổi công cụ.') };
  t.switchAfterTurn = { engine, account: account || '' };
  sendMessage(t, { text: T('[HARU AI] Bạn sắp hết hạn mức nên luồng này sẽ được chuyển sang {0}. Đừng làm thêm việc gì và đừng dùng công cụ. Viết một bản bàn giao ngắn (khoảng 300 từ) cho {0}: 1) mục tiêu của người dùng; 2) những gì đã xong; 3) việc còn lại, theo thứ tự; 4) các quyết định và ràng buộc quan trọng; 5) file đang sửa dở hoặc cần chú ý; 6) điều cần tránh, lỗi đã gặp.', ENGINE_TITLE[engine]), files: [] });
  return { ok: true };
}
async function finishHandoffSwitch(t, target) {
  const to = typeof target === 'string' ? { engine: target } : target; const engine = to.engine;
  // The engine reports itself idle a moment after the turn ends.
  for (let i = 0; i < 40; i++) {
    const r = switchThreadEngine(t.id, engine, to.account || undefined);
    if (!r.error) return;
    await new Promise((res) => setTimeout(res, 250));
  }
  onEvent(t, { t: 'notice', message: T('Chưa chuyển được sang {0}. Hãy đổi ô công cụ bên dưới.', ENGINE_TITLE[engine]) });
}
ipcMain.handle('thread:handoffSwitch', (_e, id, engine, account) => handoffSwitch(threads.get(id), engine, account));
function switchThreadEngine(id, engine, account) {
  const t = threads.get(id);
  if (!t || !ENGINE_TITLE[engine]) return { error: 'bad request' };
  if (engine === t.engine) return account && account !== (t.account || 'main') ? switchThreadAccount(id, account) : { summary: summary(t) };
  const e = engines.get(id);
  if (t.state === 'running' || (e && e.busy)) return { error: T('Đợi lượt đang chạy xong (hoặc bấm dừng) rồi hãy đổi công cụ.') };
  if (e) { try { e.dispose(); } catch {} engines.delete(id); }
  const old = t.engine;
  t.sessions = t.sessions || {}; t.engineOpts = t.engineOpts || {};
  if (!t.synced) { t.synced = {}; t.firstEngine = old; }
  if (t.title) t.titleSet = true; // the new tool would otherwise name the thread after the handoff text
  t.sessions[old] = t.engineSession || null;
  t.engineOpts[old] = { model: t.model, effort: t.effort, account: t.account || 'main' };
  t.synced[old] = t.items.length;
  t.engine = engine;
  t.engineSession = t.sessions[engine] || null;
  t.account = account || (t.engineOpts[engine] || {}).account || 'main';
  if (!Accounts.list(settings, engine).some((a) => a.id === t.account)) t.account = 'main';
  // The tool's own session sits in the account folder it last ran in: make it available in this one.
  if (t.engineSession) {
    const was = (t.sessionAccount || {})[engine] || 'main';
    let ok = was === t.account;
    if (!ok) { try { ok = Accounts.bringSession(engine, Accounts.homeOf(settings, engine, was), Accounts.homeOf(settings, engine, t.account), t.engineSession, t.cwd); } catch { ok = false; } }
    if (ok) t.sessionAccount = Object.assign({}, t.sessionAccount, { [engine]: t.account });
    else { t.engineSession = null; t.synced[engine] = 0; }
  }
  delete t.forkNext;
  const o = t.engineOpts[engine] || {};
  t.model = o.model || (settings.defaults.models || {})[engine] || '';
  t.effort = o.effort || (settings.defaults.efforts || {})[engine] || '';
  if (engine === 'agy' && t.mode === 'auto') t.mode = 'edits';
  if (engine !== 'claude') t.chrome = false;
  onEvent(t, { t: 'notice', message: T('Đã chuyển luồng này từ {0} sang {1}.', ENGINE_TITLE[old], ENGINE_TITLE[engine]) + ' '
    + (t.engineSession ? T('{0} mở lại phiên cũ của nó trong luồng này; tin nhắn tới sẽ gửi kèm phần nó chưa thấy.', ENGINE_TITLE[engine]) : T('Tin nhắn tới sẽ gửi kèm cuộc trò chuyện từ đầu để {0} làm tiếp.', ENGINE_TITLE[engine]))
    });
  saveThread(t, true);
  send('thread:meta', summary(t));
  return { summary: summary(t) };
}
ipcMain.handle('thread:switchEngine', (_e, id, engine, account) => switchThreadEngine(id, engine, account));
// Another account of the same tool: the tool's session goes along (shared folder, or copied), so the conversation
// carries on whole; if it cannot be found there, the next message carries the conversation instead.
function switchThreadAccount(id, account) {
  const t = threads.get(id);
  if (!t || !Accounts.list(settings, t.engine).some((a) => a.id === account)) return { error: 'bad request' };
  const cur = t.account || 'main';
  if (account === cur) return { summary: summary(t) };
  const e = engines.get(id);
  if (t.state === 'running' || (e && e.busy)) return { error: T('Đợi lượt đang chạy xong (hoặc bấm dừng) rồi hãy đổi tài khoản.') };
  if (e) { try { e.dispose(); } catch {} engines.delete(id); }
  if (t.title) t.titleSet = true;
  let ok = true;
  if (t.engineSession) { try { ok = Accounts.bringSession(t.engine, Accounts.homeOf(settings, t.engine, cur), Accounts.homeOf(settings, t.engine, account), t.engineSession, t.cwd); } catch { ok = false; } }
  t.account = account;
  const name = accountName(t.engine, account);
  if (ok) {
    if (t.engineSession) t.sessionAccount = Object.assign({}, t.sessionAccount, { [t.engine]: account });
    onEvent(t, { t: 'notice', message: T('Đã chuyển luồng này sang tài khoản {0} của {1}. Phiên làm việc đi theo nguyên vẹn.', name, ENGINE_TITLE[t.engine]) });
  } else {
    t.engineSession = null;
    if (!t.synced) { t.synced = {}; t.firstEngine = t.engine; }
    t.synced[t.engine] = 0;
    onEvent(t, { t: 'notice', message: T('Đã chuyển luồng này sang tài khoản {0} của {1}. Không chép được phiên cũ sang tài khoản này, nên tin nhắn tới sẽ gửi kèm cuộc trò chuyện từ đầu.', name, ENGINE_TITLE[t.engine]) });
  }
  saveThread(t, true);
  send('thread:meta', summary(t));
  return { summary: summary(t) };
}
function accountName(engine, id) {
  const list = Accounts.list(settings, engine); const i = Math.max(0, list.findIndex((a) => a.id === (id || 'main')));
  return (list[i] && list[i].name) || (i === 0 ? T('chính') : T('số {0}', i + 1));
}
ipcMain.handle('thread:switchAccount', (_e, id, account) => switchThreadAccount(id, account));
ipcMain.handle('stop', (_e, id) => { const st = threads.get(id); if (st) delete st.switchAfterTurn; const sh = shells.get(id); if (sh) sh.kill(); const e = engines.get(id); if (e) e.interrupt(); return true; });
ipcMain.handle('shell', (_e, id, command) => { const t = threads.get(id); if (!t || !String(command || '').trim()) return false; runShell(t, String(command).trim()); return true; });
// Sessions of this folder started outside HARU AI, newest first; inDesk names the HARU AI thread that already has one.
ipcMain.handle('sessions:list', async (_e, cwd) => {
  const safe = (p) => Promise.resolve().then(p).catch(() => []);
  const lists = await Promise.all([safe(() => Sessions.listClaude(cwd)), safe(() => Sessions.listCodex(hubs.codex, cwd)), safe(() => Sessions.listAgy(hubs.agy, cwd))]);
  const owned = new Map([...threads.values()].filter((t) => t.engineSession).map((t) => [t.engine + ':' + t.engineSession, t.id]));
  return lists.flat().map((s) => Object.assign(s, { inDesk: owned.get(s.engine + ':' + s.id) || null })).sort((a, b) => b.updatedAt - a.updatedAt);
});
ipcMain.handle('sessions:import', async (_e, s, cwd) => {
  for (const t of threads.values()) if (t.engine === s.engine && t.engineSession === s.id) return summary(t);
  const d = settings.defaults; const now = Date.now();
  const t = { id: crypto.randomUUID(), title: s.title || T('Phiên cũ'), titleSet: true, engine: s.engine, model: (d.models && d.models[s.engine]) || '', effort: (d.efforts && d.efforts[s.engine]) || '',
    mode: 'ask', cwd, createdAt: now, updatedAt: s.updatedAt || now, items: [], engineSession: s.id, state: 'idle' };
  let busyElsewhere = false;
  if (s.engine === 'claude') { const r = Sessions.importClaude(cwd, s.id); t.items = r.items; if (r.model) t.model = r.model; if (r.recentlyUsed) { t.forkNext = true; busyElsewhere = true; } }
  else if (s.engine === 'codex') { const r = await Sessions.importCodex(hubs.codex, s.id); t.items = r.items; if (s.model) t.model = s.model; }
  else { threads.set(t.id, t); await engineFor(t).loadHistory(); }
  for (const it of t.items) if (it.k === 'tool' && it.status === 'running') it.status = 'done';
  // Very long sessions: keep the end so the window stays fast (the tool itself still has the whole history).
  const KEEP = 600, cut = t.items.length - KEEP;
  if (cut > 0) t.items = [{ k: 'notice', text: T('Phiên dài: chỉ hiện {0} mục cuối (bỏ {1} mục đầu). Công cụ vẫn nhớ toàn bộ phiên.', KEEP, cut) }].concat(t.items.slice(cut));
  // Two programs writing one session could tangle its history, so a Claude session used in the last 30 minutes is
  // continued on a branch (--fork-session): the terminal's session stays as it is.
  Reduce.apply(t, { t: 'notice', message: T('Mở từ phiên đã làm ngoài HARU AI ({0}).', { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity' }[s.engine]) + ' ' +
    (busyElsewhere ? T('Phiên này vừa được dùng trong 30 phút qua, có thể còn mở ở terminal: hỏi tiếp ở đây sẽ làm trên một nhánh riêng, phiên ở terminal giữ nguyên.')
      : T('Hỏi tiếp để làm tiếp phiên này. Nếu nó còn mở ở terminal hay SpaceVibe Deck, hãy đóng ở đó trước (hai nơi cùng ghi một phiên có thể làm rối lịch sử).')) });
  t.updatedAt = Date.now();
  threads.set(t.id, t);
  if (!settings.folders.includes(cwd)) { settings.folders.unshift(cwd); saveSettings(); }
  saveThread(t, true);
  return summary(t);
});
ipcMain.handle('files:list', (_e, cwd) => (cwd && fs.existsSync(cwd) ? listFiles(cwd) : []));
ipcMain.handle('answer', (_e, id, reqId, optionId) => { const e = engines.get(id); if (e) e.answer(reqId, optionId); return true; });
ipcMain.handle('folder:pick', async (_e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(_e.sender) || win, { properties: ['openDirectory'], title: T('Chọn thư mục dự án') });
  if (r.canceled || !r.filePaths[0]) return null;
  const dir = r.filePaths[0];
  if (!settings.folders.includes(dir)) { settings.folders.unshift(dir); saveSettings(); }
  return dir;
});
ipcMain.handle('folder:remove', (_e, dir) => { settings.folders = settings.folders.filter((f) => f !== dir); saveSettings(); return settings.folders; });
ipcMain.handle('files:pick', async (_e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(_e.sender) || win, { properties: ['openFile', 'multiSelections'], title: T('Đính kèm tệp') });
  return r.canceled ? [] : r.filePaths;
});
// Settings → Appearance and language: { lang, bg: {mode, path, dim}, ui: {hiddenNav} } (each merged into what is saved).
// ---------- accounts (Settings → Accounts) ----------
ipcMain.handle('accounts:add', async (_e, engine, existing) => {
  if (!Accounts.MULTI.includes(engine)) return { error: T('{0} chỉ đăng nhập được một tài khoản trên mỗi máy.', ENGINE_TITLE[engine]) };
  const all = Accounts.list(settings, engine);
  if (all.length >= Accounts.MAX) return { error: T('Tối đa {0} tài khoản cho mỗi công cụ.', Accounts.MAX) };
  let home;
  if (existing) {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(_e.sender) || win, { properties: ['openDirectory'], title: T('Chọn thư mục tài khoản có sẵn của {0}', ENGINE_TITLE[engine]) });
    if (r.canceled || !r.filePaths.length) return { cancelled: true };
    home = r.filePaths[0];
    if (all.some((a) => path.resolve(a.home || Accounts.defaultHome(engine)).toLowerCase() === path.resolve(home).toLowerCase())) return { error: T('Thư mục này đã là một tài khoản trong danh sách.') };
  } else {
    let n = all.length + 1; while (fs.existsSync(path.join(DATA, 'accounts', engine + '-' + n))) n++;
    home = Accounts.createHome(engine, path.join(DATA, 'accounts', engine + '-' + n));
  }
  const id = 'a' + crypto.randomBytes(3).toString('hex');
  settings.accountList = settings.accountList || {};
  settings.accountList[engine] = (settings.accountList[engine] || []).concat([{ id, name: '', home, created: !existing }]);
  saveSettings();
  fetchUsage(engine, id).catch(() => {});
  return { settings: publicSettings(), id };
});
ipcMain.handle('accounts:rename', (_e, engine, id, name) => {
  name = String(name || '').trim();
  if (id === 'main') settings.accountNames = Object.assign({}, settings.accountNames, { [engine]: name });
  else { const a = ((settings.accountList || {})[engine] || []).find((x) => x.id === id); if (a) a.name = name; }
  saveSettings(); return publicSettings();
});
ipcMain.handle('accounts:remove', (_e, engine, id) => {
  if (id === 'main' || !settings.accountList || !settings.accountList[engine]) return publicSettings();
  // Threads on it go back to the main account first (their sessions come along); the folder itself is kept.
  for (const t of threads.values()) if (t.engine === engine && t.account === id) { const r = switchThreadAccount(t.id, 'main'); if (r.error) return { error: r.error }; }
  settings.accountList[engine] = settings.accountList[engine].filter((x) => x.id !== id);
  const k = Accounts.key(engine, id);
  const h = extraHubs.get(k); if (h) { try { h.stop(); } catch {} extraHubs.delete(k); }
  delete shared.usage[k];
  saveSettings(); send('shared', publicShared()); return publicSettings();
});
ipcMain.handle('settings:ui', (_e, patch) => {
  if (patch.lang) { settings.lang = patch.lang === 'en' ? 'en' : 'vi'; I18n.setLang(settings.lang); }
  if (patch.bg) settings.bg = Object.assign({}, settings.bg, patch.bg);
  if (patch.ui) settings.ui = Object.assign({}, settings.ui, patch.ui);
  if (patch.planLabels) settings.planLabels = Object.assign({}, settings.planLabels, patch.planLabels);
  saveSettings();
  return publicSettings();
});
ipcMain.handle('bg:pick', async (_e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(_e.sender) || win, { properties: ['openFile'], title: T('Chọn ảnh nền'), filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp'] }] });
  return r.canceled ? null : r.filePaths[0];
});
// Search: titles first, then words in the messages (the owner's and the AI's text).
ipcMain.handle('threads:search', (_e, q) => {
  const query = String(q || '').toLowerCase().trim(); if (!query) return [];
  const hits = [];
  for (const t of [...threads.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))) {
    if ((t.title || '').toLowerCase().includes(query)) { hits.push({ id: t.id, snippet: '', rank: 0 }); continue; }
    for (const it of t.items || []) {
      if (it.k !== 'user' && it.k !== 'text') continue;
      const s = String(it.text || ''); const i = s.toLowerCase().indexOf(query);
      if (i >= 0) { hits.push({ id: t.id, snippet: (i > 40 ? '…' : '') + s.slice(Math.max(0, i - 40), i + 80).replace(/\s+/g, ' '), rank: 1 }); break; }
    }
    if (hits.length >= 60) break;
  }
  return hits.sort((a, b) => a.rank - b.rank);
});
// Export: the conversation as Markdown (messages, tool steps as one line each).
ipcMain.handle('thread:export', async (_e, id) => {
  const t = threads.get(id); if (!t) return null;
  const name = (t.title || 'HARU AI').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'HARU AI';
  const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(_e.sender) || win, { title: T('Xuất ra file Markdown'), defaultPath: path.join(t.cwd || app.getPath('documents'), name + '.md'), filters: [{ name: 'Markdown', extensions: ['md'] }] });
  if (r.canceled || !r.filePath) return null;
  const out = ['# ' + (t.title || 'HARU AI'), '', '_' + { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity' }[t.engine] + ' · ' + (t.model || '') + ' · ' + (t.cwd || '') + '_', ''];
  for (const it of t.items || []) {
    if (it.k === 'user') out.push('## ' + T('Bạn'), '', it.text || '', '');
    else if (it.k === 'text') out.push(it.text || '', '');
    else if (it.k === 'tool') out.push('- `' + (it.title || it.kind) + '`');
    else if (it.k === 'notice' || it.k === 'err') out.push('> ' + String(it.text || '').replace(/\n/g, '\n> '), '');
  }
  fs.writeFileSync(r.filePath, out.join('\n'), 'utf8');
  return r.filePath;
});
ipcMain.handle('paste:image', (_e, base64, ext) => {
  const file = path.join(PASTE, 'anh_dan_' + new Date().toISOString().replace(/[:.]/g, '-') + '.' + (ext || 'png'));
  fs.writeFileSync(file, Buffer.from(base64, 'base64'));
  return file;
});
ipcMain.handle('open', (_e, target) => {
  if (/^https?:\/\//i.test(target)) return shell.openExternal(target);
  let p = target.replace(/^file:\/\/\/?/i, '');
  try { p = decodeURIComponent(p); } catch {}
  if (fs.existsSync(p)) return fs.statSync(p).isDirectory() ? shell.openPath(p) : shell.showItemInFolder(p);
  return false;
});
ipcMain.handle('file:saveCopy', async (_e, f) => {
  if (!fs.existsSync(f)) return null;
  const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(_e.sender) || win, { title: T('Lưu một bản sao…'), defaultPath: path.join(app.getPath('downloads'), path.basename(f)) });
  if (r.canceled || !r.filePath) return null;
  fs.copyFileSync(f, r.filePath);
  return r.filePath;
});
// ---------- tokens and cost ----------
// Claude Code and Codex: their session logs, read by costscan.js in its own process (incremental). Antigravity: the
// ledger HARU AI writes after each turn. Answer: {days: {date: {'engine|model|tier': {in,out,cr,cw5,cw1h,n}}}, at, scanning}.
let costScan = null;
function costDays() {
  let days = {}, at = 0;
  try { const c = JSON.parse(fs.readFileSync(COST_CACHE, 'utf8')); days = c.days || {}; at = c.at || 0; } catch {}
  try {
    for (const line of fs.readFileSync(LEDGER, 'utf8').split('\n')) {
      if (!line) continue; let u; try { u = JSON.parse(line); } catch { continue; }
      const d = new Date(u.at); const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      const k = u.engine + '|' + u.model + '|std';
      const day = days[key] || (days[key] = {}); const a = day[k] || (day[k] = { in: 0, out: 0, cr: 0, cw5: 0, cw1h: 0, n: 0 });
      a.in += u.in; a.out += u.out; a.cr += u.cr; a.cw5 += u.cw5 || 0; a.n += 1;
    }
  } catch {}
  return { days, at, scanning: !!costScan };
}
function runCostScan() {
  if (costScan) return costScan;
  const script = path.join(__dirname, 'costscan.js').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
  costScan = new Promise((resolve) => {
    const child = spawn(process.execPath, [script, COST_CACHE], { env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1', COSTSCAN_ROOTS: JSON.stringify(Accounts.logRoots(settings)) }), windowsHide: true });
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d.toString('utf8'); let i;
      while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); if (m.progress !== undefined) send('cost:progress', m.progress); } catch {} }
    });
    child.on('close', () => { costScan = null; send('cost:data', costDays()); resolve(); });
    child.on('error', () => { costScan = null; resolve(); });
  });
  return costScan;
}
ipcMain.handle('cost:get', (_e, refresh) => {
  const data = costDays();
  if (refresh || Date.now() - data.at > 60000) { runCostScan(); data.scanning = true; }
  return data;
});
ipcMain.handle('prices:set', (_e, prices) => { settings.prices = prices || {}; saveSettings(); return publicSettings(); });
ipcMain.handle('settings:currency', (_e, cur) => { settings.currency = cur; saveSettings(); return publicSettings(); });
ipcMain.handle('models:refresh', (_e, engine) => refreshModels(engine));
ipcMain.handle('usage:get', (_e, engine, account) => fetchUsage(engine, account));
ipcMain.handle('terminal', (_e, engine, kind, account) => openTerminal(engine, kind, account));
ipcMain.handle('settings:paths', (_e, paths) => {
  for (const k of ['claude', 'codex', 'agy']) if (paths[k] !== undefined) settings.paths[k] = paths[k];
  saveSettings(); hubs.codex.stop(); hubs.agy.stop(); for (const h of extraHubs.values()) { try { h.stop(); } catch {} }
  return publicSettings();
});
ipcMain.handle('settings:detect', () => { settings.paths = detect(); saveSettings(); return publicSettings(); });

// ---------- window ----------
// One thread in a window of its own (snap two windows side by side with Win+Left / Win+Right).
function openThreadWindow(id) {
  const w = new BrowserWindow({
    width: 960, height: 900, minWidth: 600, minHeight: 500, backgroundColor: '#1d1d1b', title: 'HARU AI', autoHideMenuBar: true,
    icon: nativeImage.createFromPath(path.join(__dirname, '..', 'renderer', 'icon.png')),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: false },
  });
  w.removeMenu();
  w.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), { query: { open: id, solo: '1' } });
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  w.webContents.on('before-input-event', (e, input) => { if (input.type === 'keyDown' && input.key === 'F12') w.webContents.toggleDevTools(); });
  return w;
}
ipcMain.handle('thread:viewing', (_e, id) => { viewing.set(_e.sender.id, id); return true; });
ipcMain.handle('window:open', (_e, id) => { if (threads.has(id)) openThreadWindow(id); return true; });
function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 900, minHeight: 600, backgroundColor: '#1d1d1b', title: 'HARU AI', autoHideMenuBar: true,
    icon: nativeImage.createFromPath(path.join(__dirname, '..', 'renderer', 'icon.png')),
    // backgroundThrottling off: keep the chat and the thread list current while the window is behind others.
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: false },
    // A developer test run (--test-data) must not take the owner's keyboard focus or catch their clicks.
    show: !TEST_DATA, focusable: !TEST_DATA,
  });
  if (TEST_DATA) { win.showInactive(); win.setIgnoreMouseEvents(true); }
  win.removeMenu();
  const openArg = process.argv.find((x) => x.startsWith('--open='));
  const paneArg = process.argv.find((x) => x.startsWith('--pane='));
  const query = Object.assign({}, openArg ? { open: openArg.slice(7) } : {}, paneArg ? { pane: paneArg.slice(7) } : {});
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), Object.keys(query).length ? { query } : undefined);
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('focus', () => win.flashFrame(false));
  // Developer shortcut: F12 opens the inspector.
  win.webContents.on('before-input-event', (e, input) => { if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools(); });
  const shot = process.argv.find((a) => a.startsWith('--shot='));
  if (shot) win.webContents.once('did-finish-load', () => setTimeout(async () => {
    try { fs.writeFileSync(shot.slice(7), await capturePng(win.webContents)); } catch (e) { console.error('shot failed:', e.message); }
    const p = Pane.panes.get(win.id);
    if (p && p.attached) { try { fs.writeFileSync(shot.slice(7).replace(/\.png$/i, '_pane.png'), await capturePng(p.view.webContents)); } catch (e) { console.error('pane shot failed:', e.message); } }
    app.quit();
  }, Number((process.argv.find((a) => a.startsWith('--shot-delay=')) || '=2500').split('=')[1])));
}

// A PNG of a page even when its window is behind others (test windows open inactive): the normal capture, or else
// Chromium's own screenshot through the DevTools protocol.
async function capturePng(wc) {
  try { const img = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true }); if (!img.isEmpty()) return img.toPNG(); } catch {}
  const attached = wc.debugger.isAttached();
  if (!attached) wc.debugger.attach('1.3');
  try { const r = await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png' }); return Buffer.from(r.data, 'base64'); }
  finally { if (!attached) try { wc.debugger.detach(); } catch {} }
}

// Self-test (developer only): --autosend=<json file> {engine, model, effort, mode, cwd, text} creates a thread, sends the
// text, screenshots the first permission prompt (then allows it) and the finished turn, then quits.
async function autosend(file) {
  const job = JSON.parse(fs.readFileSync(file, 'utf8'));
  const now = Date.now();
  // job.thread: continue an existing thread (tests resuming a session after a restart).
  const t = job.thread ? threads.get(job.thread) : { id: 'selftest-' + now, title: '', account: job.account || 'main', engine: job.engine, model: job.model || '', effort: job.effort || '', mode: job.mode || 'ask', cwd: job.cwd, createdAt: now, updatedAt: now, items: [], engineSession: null, state: 'idle' };
  threads.set(t.id, t); saveThread(t, true);
  // job.switchTo: switch the thread to another tool first (job.model then picks its model).
  // job.switchAccount: move the thread to another account of the same tool first.
  if (job.switchAccount) { const r = switchThreadAccount(t.id, job.switchAccount); if (r.error) console.error(r.error); }
  if (job.switchTo) { const r = switchThreadEngine(t.id, job.switchTo); if (r.error) console.error(r.error); if (job.model) t.model = job.model; if (job.effort !== undefined) t.effort = job.effort; }
  send('debug:open', t.id);
  await new Promise((r) => setTimeout(r, 800));
  const outDir = path.dirname(file);
  const shoot = async (name) => {
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 900));
      try { fs.writeFileSync(path.join(outDir, name), await capturePng(win.webContents)); return; } catch {}
    }
  };
  let shotPerm = false;
  const orig = onEventHook;
  onEventHook = async (th, ev) => {
    if (th.id !== t.id) return;
    if (ev.t === 'permission') {
      if (!shotPerm) { shotPerm = true; await shoot('selftest_perm.png'); }
      const o = ev.options.find((x) => x.kind === 'allow' || x.kind === 'allow_once') || ev.options[0];
      setTimeout(() => engines.get(t.id).answer(ev.reqId, o.id), 300);
    }
    if (ev.t === 'turn_done') {
      if (job.waitAfter) await new Promise((r) => setTimeout(r, job.waitAfter)); // e.g. for the usage read after a turn
      await shoot('selftest_done.png');
      const report = {};
      // job.rewind: file rewind to before the first message (dry run, then real); job.checkFile: does it exist after.
      if (job.rewind) {
        const u = t.items.find((x) => x.k === 'user' && x.uuid);
        report.uuid = u && u.uuid; report.fileBefore = job.checkFile ? fs.existsSync(job.checkFile) : null;
        try { report.dry = await engines.get(t.id).rewind(u.uuid, true); report.real = await engines.get(t.id).rewind(u.uuid, false); } catch (e) { report.rewindError = e.message; }
        report.fileAfter = job.checkFile ? fs.existsSync(job.checkFile) : null;
      }
      // job.fork: branch the thread, ask the branch job.fork, record its answer and both session ids.
      if (job.fork) {
        onEventHook = null;
        const sum = await forkThread(t); const nt = threads.get(sum.id);
        report.forkId = nt.id; report.origSession = t.engineSession;
        await new Promise((resolve) => { onEventHook = (th, e2) => { if (th.id === nt.id && e2.t === 'turn_done') resolve(); }; sendMessage(nt, { text: job.fork, files: [] }); setTimeout(resolve, 120000); });
        report.forkSession = nt.engineSession; report.forkNextLeft = !!nt.forkNext;
        report.forkAnswer = (nt.items.filter((x) => x.k === 'text').pop() || {}).text;
        send('debug:open', nt.id); await shoot('selftest_fork.png');
      }
      // job.window: open the thread in its own window, send job.window, check that the reply reaches that window.
      if (job.window) {
        onEventHook = null;
        const w = openThreadWindow(t.id);
        await new Promise((r) => setTimeout(r, 3000));
        await new Promise((resolve) => { onEventHook = (th, e2) => { if (th.id === t.id && e2.t === 'turn_done') resolve(); }; sendMessage(t, { text: job.window, files: [] }); setTimeout(resolve, 120000); });
        await new Promise((r) => setTimeout(r, 1500));
        report.windowTexts = await w.webContents.executeJavaScript('[...document.querySelectorAll(".it .text")].map((x) => x.textContent.trim())');
        report.windowSolo = await w.webContents.executeJavaScript('document.body.classList.contains("solo")');
        try { fs.writeFileSync(path.join(outDir, 'selftest_window.png'), await capturePng(w.webContents)); } catch {}
      }
      if (job.handoffTo) {
        onEventHook = null;
        for (let i = 0; i < 60 && t.engine !== job.handoffTo; i++) await new Promise((r) => setTimeout(r, 250));
        report.switched = t.engine;
        if (job.model2) t.model = job.model2;
        if (job.after) await new Promise((resolve) => { onEventHook = (th, e2) => { if (th.id === t.id && e2.t === 'turn_done') resolve(); }; sendMessage(t, { text: job.after, files: [] }); setTimeout(resolve, 240000); });
        report.sent = (t.items.filter((x) => x.k === 'user').pop() || {}).handoff;
      }
      if (job.rewind || job.fork || job.window || job.handoffTo) fs.writeFileSync(path.join(outDir, 'selftest_report.json'), JSON.stringify(report, null, 1));
      onEventHook = orig; setTimeout(() => app.quit(), 500);
    }
  };
  if (job.handoffTo) handoffSwitch(t, job.handoffTo); else sendMessage(t, { text: job.text, files: job.files || [] });
  // job.stopAfter: press Stop after this many ms (tests interrupting a running turn).
  if (job.stopAfter) setTimeout(() => engines.get(t.id).interrupt(), job.stopAfter);
}
let onEventHook = null;

// UI self-test (developer only): --uitest=<json file> {engine, model, cwd, text}: types into the composer, clicks Send,
// clicks the first Allow button that appears, waits for the turn to end, screenshots, writes the result next to the file.
async function uitest(file) {
  const job = JSON.parse(fs.readFileSync(file, 'utf8'));
  const script = '(' + (async (job) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const out = { canDrop: desk.canDrop };
    newDraft(job.cwd);
    await changeOption('engine', job.engine); await changeOption('model', job.model);
    if (job.effort) await changeOption('effort', job.effort);
    $('input').value = job.text; $('input').dispatchEvent(new Event('input'));
    $('sendBtn').click();
    if (job.steer) { await sleep(job.steerAfter || 2000); $('input').value = job.steer; $('input').dispatchEvent(new Event('input')); out.runningWhenSteered = $('sendBtn').title; $('sendBtn').click(); }
    const turns = job.steer ? 2 : 1;
    for (let i = 0; i < 240; i++) {
      const b = document.querySelector('.perm .btns button.allow');
      if (b && !b.disabled) { out.clicked = (out.clicked || 0) + 1; b.click(); }
      const sum = S.current && !S.current.draft && S.threads.get(S.current.id);
      if (sum && sum.state === 'running' && S.current.items.filter((x) => x.k === 'turn').length >= 1) out.runningBetweenTurns = true;
      if (sum && sum.state === 'idle' && S.current.items.filter((x) => x.k === 'turn').length >= turns) { out.done = true; break; }
      await sleep(500);
    }
    out.items = S.current.items.map((x) => x.k + (x.k === 'tool' ? ':' + x.status : '') + (x.k === 'perm' ? ':' + x.choice : ''));
    await sleep(400);
    out.sidebarRunning = !!document.querySelector('.dot.run');
    out.workingShown = !document.getElementById('working').classList.contains('hidden');
    return out;
  }).toString() + ')(' + JSON.stringify(job) + ')';
  const result = await win.webContents.executeJavaScript(script);
  await new Promise((r) => setTimeout(r, 800));
  try { fs.writeFileSync(file.replace(/\.json$/, '.png'), await capturePng(win.webContents)); } catch {}
  fs.writeFileSync(file.replace(/\.json$/, '.result.json'), JSON.stringify(result, null, 1));
  app.quit();
}

app.setAppUserModelId('local.aidesk');
if (!TEST_DATA && !app.requestSingleInstanceLock() && !process.argv.some((a) => a.startsWith('--shot='))) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    loadThreads();
    if (app.isPackaged && !TEST_DATA) { // test runs must not touch the owner's shortcuts
      const lnk = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'HARU AI.lnk');
      try { shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'update' : 'create', { target: process.execPath, appUserModelId: 'local.aidesk', description: 'Claude Code, Codex, Antigravity' }); } catch {}
      // Old "AI Desk" shortcuts (Start menu, desktop) whose program is gone after the rename: replace them with HARU AI.
      for (const dir of [path.dirname(lnk), app.getPath('desktop')]) {
        const old = path.join(dir, 'AI Desk.lnk');
        try {
          if (!fs.existsSync(old) || fs.existsSync(shell.readShortcutLink(old).target)) continue;
          const neu = path.join(dir, 'HARU AI.lnk');
          if (!fs.existsSync(neu)) shell.writeShortcutLink(neu, 'create', { target: process.execPath, cwd: path.dirname(process.execPath), appUserModelId: 'local.aidesk', description: 'Claude Code, Codex, Antigravity' });
          fs.unlinkSync(old);
        } catch {}
      }
    }
    createWindow();
    setInterval(usageTick, 15000); setTimeout(usageTick, 3000);
    // The other accounts' limits once at start (no model call), so the limit bar knows which are signed in and free.
    setTimeout(() => { for (const e of Accounts.MULTI) for (const a of Accounts.list(settings, e).slice(1)) fetchUsage(e, a.id).catch(() => {}); }, 8000);
    setInterval(sweep, 60 * 1000);
    setTimeout(refreshClaudeModels, 2500); // model list and account from the CLI's handshake: no model call, no usage
    const auto = process.argv.find((x) => x.startsWith('--autosend='));
    if (auto) win.webContents.once('did-finish-load', () => setTimeout(() => autosend(auto.slice(11)), 1500));
    // Developer check: --notifytest=<file> shows one notification and writes whether Windows displayed it.
    const nt = process.argv.find((x) => x.startsWith('--notifytest='));
    if (nt) setTimeout(() => {
      const n = new Notification({ title: 'HARU AI', body: 'Test' });
      const done = (r) => { fs.writeFileSync(nt.slice(13), r); setTimeout(() => app.quit(), 500); };
      n.on('show', () => done('show')); n.on('failed', (_e, err) => done('failed: ' + err));
      n.show(); setTimeout(() => done('no event'), 8000);
    }, 2000);
    const ui = process.argv.find((x) => x.startsWith('--uitest='));
    if (ui) win.webContents.once('did-finish-load', () => setTimeout(() => uitest(ui.slice(9)), 2500));
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    for (const t of threads.values()) saveThread(t, true);
    for (const e of engines.values()) { try { e.dispose(); } catch {} }
    hubs.codex.stop(); hubs.agy.stop(); for (const h of extraHubs.values()) { try { h.stop(); } catch {} }
  });
}
