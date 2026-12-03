// Codex, driven through `codex app-server` (JSON-RPC over stdio; the protocol of Codex's own app).
// One server process serves every Codex thread; it is started on demand and stopped when idle.
const path = require('node:path');
const { JsonlProcess, RpcPeer } = require('./proc');
const C = require('./common');
const T = require('../../shared/i18n').tr;
const U = require('../usage');

// auto: Codex's auto review (approvalsReviewer auto_review) answers approval requests instead of the user.
const POLICY = {
  ask: { approvalPolicy: 'on-request', sandbox: 'workspace-write', approvalsReviewer: 'user' },
  edits: { approvalPolicy: 'on-request', sandbox: 'workspace-write', approvalsReviewer: 'user' },
  plan: { approvalPolicy: 'on-request', sandbox: 'read-only', approvalsReviewer: 'user' },
  auto: { approvalPolicy: 'on-request', sandbox: 'workspace-write', approvalsReviewer: 'auto_review' },
  all: { approvalPolicy: 'never', sandbox: 'danger-full-access', approvalsReviewer: 'user' },
};
// turn/start takes the approval fields but not `sandbox` (that one is per thread).
function turnPolicy(mode) { const p = POLICY[mode] || POLICY.ask; return { approvalPolicy: p.approvalPolicy, approvalsReviewer: p.approvalsReviewer }; }

// The app server has no slash commands of its own: HARU AI turns these into the matching requests, like Codex's
// terminal does. Skills from skills/list are added after them.
const CODEX_COMMANDS = [
  { name: 'review', hint: '[điều cần xem]', description: 'Codex xem lại các thay đổi chưa commit (hoặc theo yêu cầu bạn ghi thêm) và báo lỗi' },
  { name: 'compact', description: 'Tóm gọn cuộc trò chuyện để giải phóng ngữ cảnh' },
  { name: 'init', description: 'Tạo file AGENTS.md: hướng dẫn cho Codex về dự án này' },
  { name: 'diff', description: 'Xem thay đổi git trong thư mục (git diff, kể cả file mới)' },
];
const INIT_PROMPT = 'Generate a file named AGENTS.md that serves as a contributor guide for this repository. Look at the project first ' +
  '(structure, build and test commands, code style, naming, tests, commit and pull request conventions) and write concise, ' +
  'specific instructions for an AI coding agent working here. Keep it under about 400 words, use Markdown headings, and do not ' +
  'invent commands that the project does not have. If AGENTS.md already exists, improve it instead of replacing what is still right.';

class CodexHub {
  // opts.account / opts.env: another account (its own CODEX_HOME); its figures go under usageKey ('codex:<id>').
  constructor(settings, shared, opts) { opts = opts || {}; this.account = opts.account || 'main'; this.extraEnv = opts.env || {}; this.usageKey = this.account === 'main' ? 'codex' : 'codex:' + this.account; this.settings = settings; this.shared = shared; this.rpc = null; this.ready = null; this.threads = new Map(); this.loaded = new Set(); }
  _launch() {
    const p = this.settings.paths.codex;
    // The npm install is a JS launcher (codex.js) that runs the native binary; run it with our own Node-free path:
    // Electron's binary can act as Node (ELECTRON_RUN_AS_NODE) so no separate Node install is needed.
    // Another account: its own folder (CODEX_HOME) with the sign-in kept in a file there, as the lanes do.
    const more = this.extraEnv.CODEX_HOME ? ['-c', 'cli_auth_credentials_store=file'] : [];
    if (/\.js$/i.test(p)) return { exe: process.execPath, args: [p, 'app-server', ...more], env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }, this.extraEnv) };
    return { exe: p, args: ['app-server', ...more], env: Object.assign({}, process.env, this.extraEnv) };
  }
  ensure() {
    if (this.rpc && !this.rpc.io.exited) return this.ready;
    const { exe, args, env } = this._launch();
    const io = new JsonlProcess(exe, args, { cwd: process.cwd(), env });
    const rpc = this.rpc = new RpcPeer(io);
    this.loaded.clear();
    rpc.on('notification', (method, params) => this._notify(method, params));
    rpc.on('request', (method, params, id) => this._request(method, params, id));
    rpc.on('exit', (code, tail) => {
      if (this.rpc !== rpc) return;
      this.rpc = null;
      for (const eng of this.threads.values()) eng._serverGone(code, tail);
    });
    this.ready = (async () => {
      await rpc.request('initialize', { clientInfo: { name: 'haru_ai', title: 'HARU AI', version: '0.1.0' }, capabilities: null });
      rpc.notify('initialized', {});
      rpc.request('model/list', {}).then((r) => {
        const list = (r && r.data || []).filter((m) => !m.hidden).map((m) => ({ id: m.id, name: m.displayName || m.id, efforts: (m.supportedReasoningEfforts || []).map((e) => e.reasoningEffort), isDefault: m.isDefault }));
        if (list.length) this.shared.setModels('codex', list);
      }).catch(() => {});
      this.shared.setCommands('codex', CODEX_COMMANDS.concat(this.skills || []));
      rpc.request('account/read', {}).then((r) => {
        const a = r && (r.account || r);
        if (a) this.shared.setAccount(this.usageKey, [a.type || a.authMode, a.planType, a.email].filter(Boolean).join(' · ') || T('đã đăng nhập'));
        else this.shared.setAccount(this.usageKey, T('chưa đăng nhập'));
      }).catch(() => {});
    })();
    return this.ready;
  }
  _notify(method, params) {
    if (method === 'account/rateLimits/updated') { this.shared.setUsageData(this.usageKey, U.fromCodex({ rateLimits: params.rateLimits || params })); return; }
    if (method === 'account/updated' && params.authMode) { this.shared.setAccount(this.usageKey, [params.authMode, params.planType].filter(Boolean).join(' · ')); return; }
    const eng = params.threadId && this.threads.get(params.threadId);
    if (eng) eng._notify(method, params);
  }
  _request(method, params, id) {
    const eng = params.threadId && this.threads.get(params.threadId);
    if (eng && /requestApproval$/.test(method)) return eng._approval(method, params, id);
    if (method === 'item/tool/requestUserInput') return this.rpc.respond(id, { answers: {} });
    this.rpc.fail(id, -32601, 'HARU AI không hỗ trợ ' + method);
  }
  idle() { for (const e of this.threads.values()) if (e.busy) return false; return true; }
  stop() { if (this.rpc) { const r = this.rpc; this.rpc = null; r.io.kill(); } }
}

class CodexEngine {
  constructor(thread, emit, settings, shared, hub) {
    this.changes = new Map(); // fileChange item id -> its diff, shown on the approval card
    this.thread = thread; this.emit = emit; this.shared = shared; this.hub = hub; this.busy = false; this.turnId = null; this.turnStart = 0; this.permissions = new Map();
  }
  async _thread() {
    await this.hub.ensure();
    const t = this.thread;
    const opts = Object.assign({ cwd: t.cwd, model: t.model || null }, POLICY[t.mode] || POLICY.ask);
    // HARU AI's browser pane as MCP tools, through the thread's config; turning them on or off reloads the thread.
    const browser = t.browser !== false && !!this.shared.browserSpec;
    if (browser) opts.config = { mcp_servers: { aidesk_browser: this.shared.browserSpec(t.id) } };
    if (t.engineSession && this.hub.loaded.has(t.engineSession) && this.loadedBrowser === browser) return t.engineSession;
    this.loadedBrowser = browser;
    let id = t.engineSession;
    if (id) {
      try { await this.hub.rpc.request('thread/resume', Object.assign({ threadId: id }, opts)); }
      catch (e) { this.emit({ t: 'notice', message: T('Không mở lại được luồng {0} cũ ({1}). Bắt đầu luồng mới.', 'Codex', e.message) }); id = null; }
    }
    if (!id) {
      const r = await this.hub.rpc.request('thread/start', opts);
      id = r.thread.id;
      this.emit({ t: 'session', id });
    }
    this.hub.loaded.add(id);
    this.hub.threads.set(id, this);
    this._loadSkills();
    return id;
  }
  // Skills of this folder become slash commands (sent as a `skill` input, as Codex's terminal does).
  _loadSkills() {
    const cwd = this.thread.cwd;
    if (this.hub.skillsCwd === cwd) return;
    this.hub.skillsCwd = cwd;
    this.hub.rpc.request('skills/list', { cwds: [cwd] }).then((r) => {
      const skills = [];
      for (const e of (r && r.data) || []) for (const s of e.skills || []) if (s.enabled) skills.push({ name: s.name, description: 'Skill: ' + (s.shortDescription || s.description || ''), path: s.path });
      this.hub.skills = skills;
      this.shared.setCommands('codex', CODEX_COMMANDS.concat(skills));
    }).catch(() => {});
  }
  _input(text, files) {
    const { images, others } = C.splitFiles(files);
    const input = [{ type: 'text', text: C.withFileList(text, others) || '(xem ảnh)', text_elements: [] }];
    for (const im of images) input.push({ type: 'localImage', path: im.path });
    return input;
  }
  async send({ text, files }) {
    const cmd = /^\/(\S+)\s*([\s\S]*)$/.exec(String(text || '').trim());
    if (cmd && !this.busy) {
      const name = cmd[1], args = cmd[2].trim();
      if (name === 'review') return this._run(async (threadId) => {
        const r = await this.hub.rpc.request('review/start', { threadId, target: args ? { type: 'custom', instructions: args } : { type: 'uncommittedChanges' }, delivery: 'inline' });
        this.turnId = r.turn && r.turn.id;
      });
      if (name === 'compact') return this._run(async (threadId) => { await this.hub.rpc.request('thread/compact/start', { threadId }); });
      if (name === 'diff') return this.shell('git --no-pager status --short; git --no-pager diff; git --no-pager diff --cached');
      if (name === 'init') return this.send({ text: INIT_PROMPT + (args ? '\n\n' + args : ''), files });
      const skill = (this.hub.skills || []).find((s) => s.name === name);
      if (skill) return this._run(async (threadId) => {
        const input = [{ type: 'skill', name: skill.name, path: skill.path }].concat(this._input(args || 'Dùng skill ' + skill.name + '.', files));
        const t = this.thread;
        const r = await this.hub.rpc.request('turn/start', Object.assign({ threadId, input, model: t.model || null, effort: t.effort || null, cwd: t.cwd }, turnPolicy(t.mode)));
        this.turnId = r.turn && r.turn.id;
      });
    }
    const input = this._input(text, files);
    try {
      const threadId = await this._thread();
      if (this.busy && this.turnId) { await this.hub.rpc.request('turn/steer', { threadId, input, expectedTurnId: this.turnId }); return; }
      this.busy = true; this.turnStart = Date.now(); this.emit({ t: 'status', state: 'running' });
      const t = this.thread;
      const params = Object.assign({ threadId, input, model: t.model || null, effort: t.effort || null, cwd: t.cwd }, turnPolicy(t.mode));
      const r = await this.hub.rpc.request('turn/start', params);
      this.turnId = r.turn && r.turn.id;
    } catch (e) {
      this.busy = false;
      this.emit({ t: 'turn_done', ms: C.ms(this.turnStart || Date.now()), error: 'Codex: ' + e.message });
      this.emit({ t: 'status', state: 'idle' });
    }
  }
  // Starts something that runs as a turn (review, compaction, a skill, a shell command): turn/started and
  // turn/completed then drive the status like a normal message.
  async _run(start) {
    try {
      const threadId = await this._thread();
      this.busy = true; this.turnStart = Date.now(); this.emit({ t: 'status', state: 'running' });
      await start(threadId);
    } catch (e) {
      this.busy = false;
      this.emit({ t: 'turn_done', ms: C.ms(this.turnStart || Date.now()), error: 'Codex: ' + e.message });
      this.emit({ t: 'status', state: 'idle' });
    }
  }
  // A "!" command: Codex runs it in the thread and keeps the output in its context.
  shell(command) {
    return this._run(async (threadId) => { await this.hub.rpc.request('thread/shellCommand', { threadId, command, timeoutMs: 5 * 60 * 1000 }); });
  }
  interrupt() { if (this.busy && this.turnId && this.hub.rpc) this.hub.rpc.request('turn/interrupt', { threadId: this.thread.engineSession, turnId: this.turnId }).catch(() => {}); }
  answer(reqId, optionId) {
    const id = this.permissions.get(reqId);
    if (id === undefined || !this.hub.rpc) return;
    this.permissions.delete(reqId);
    this.hub.rpc.respond(id, { decision: optionId });
    this.emit({ t: 'permission_done', reqId, choice: optionId });
  }
  dispose() { if (this.thread.engineSession) this.hub.threads.delete(this.thread.engineSession); }
  _serverGone(code, tail) {
    if (!this.busy) return;
    this.busy = false;
    this.emit({ t: 'turn_done', ms: C.ms(this.turnStart), error: T('{0} đã dừng (mã {1}).', 'Codex', code) + ' ' + (tail || '').trim().slice(-400) });
    this.emit({ t: 'status', state: 'idle' });
  }
  _approval(method, p, id) {
    const reqId = 'cx' + id;
    this.permissions.set(reqId, id);
    if (this.thread.mode === 'all') return this.answer(reqId, 'accept');
    let title = T('{0} xin phép', 'Codex'), detail = p.reason || '';
    if (/commandExecution/.test(method)) { title = T('Chạy lệnh: {0}', String(C.prettyCommand(p.command) || '').slice(0, 120)); detail = (p.command || '') + (p.cwd ? '\n' + T('(trong {0})', p.cwd) : '') + (p.reason ? '\n' + p.reason : ''); }
    else if (/fileChange/.test(method)) title = T('Sửa file') + (p.grantRoot ? ' ' + T('(cho phép ghi trong {0})', p.grantRoot) : '');
    else if (/permissions/.test(method)) title = T('Codex xin thêm quyền');
    const diff = /fileChange/.test(method) ? this.changes.get(p.itemId) || null : null;
    this.emit({ t: 'permission', reqId, title, detail, diff, options: [
      { id: 'accept', label: T('Cho phép'), kind: 'allow' }, { id: 'acceptForSession', label: T('Cho phép trong cả phiên'), kind: 'allow_always' }, { id: 'decline', label: T('Từ chối'), kind: 'reject' }] });
  }
  _notify(method, p) {
    const item = p.item;
    switch (method) {
      case 'item/started': return item && this._item(item, false);
      case 'item/completed': return item && this._item(item, true);
      case 'item/agentMessage/delta': return this.emit({ t: 'text', id: p.itemId, delta: p.delta || '' });
      case 'item/reasoning/summaryTextDelta': case 'item/reasoning/textDelta': return this.emit({ t: 'thinking', id: p.itemId, delta: p.delta || '' });
      case 'item/commandExecution/outputDelta': return this.emit({ t: 'tool_update', id: p.itemId, append: p.delta || '' });
      case 'thread/name/updated': return p.name && this.emit({ t: 'title', text: p.name });
      case 'error': if (!p.willRetry) this.emit({ t: 'error', message: 'Codex: ' + (p.error && p.error.message || T('lỗi')) }); return;
      case 'turn/started': if (p.turn && p.turn.id) this.turnId = p.turn.id; return;
      case 'turn/completed': {
        const turn = p.turn || {};
        this.busy = false; this.turnId = null;
        if (this.hub.rpc) this.hub.rpc.request('account/rateLimits/read', {}).then((r) => this.shared.setUsageData(this.hub.usageKey || 'codex', U.fromCodex(r))).catch(() => {});
        this.emit({ t: 'turn_done', ms: turn.durationMs || C.ms(this.turnStart), error: turn.status === 'failed' ? (turn.error && turn.error.message || T('lỗi')) : (turn.status === 'interrupted' ? T('Đã dừng.') : '') });
        return this.emit({ t: 'status', state: 'idle' });
      }
    }
  }
  _item(item, done) {
    switch (item.type) {
      case 'agentMessage': if (done) this.emit({ t: 'text_done', id: item.id, text: item.text || '' }); return;
      case 'reasoning': return;
      case 'commandExecution':
        if (!done) return this.emit({ t: 'tool', id: item.id, kind: 'cmd', title: C.prettyCommand(item.command), detail: item.command + (item.cwd ? '\n(trong ' + item.cwd + ')' : '') });
        return this.emit({ t: 'tool_update', id: item.id, status: item.exitCode && item.exitCode !== 0 || item.status === 'failed' || item.status === 'declined' ? 'error' : 'done', output: item.aggregatedOutput !== null ? item.aggregatedOutput : undefined });
      case 'fileChange': {
        const diff = (item.changes || []).map((c) => ({ path: c.path, unified: c.diff, kind: c.kind && c.kind.type }));
        const title = (item.changes || []).map((c) => path.basename(c.path)).join(', ');
        if (!done) { this.changes.set(item.id, diff); return this.emit({ t: 'tool', id: item.id, kind: 'edit', title: T('Sửa {0}', title), diff }); }
        this.changes.delete(item.id);
        return this.emit({ t: 'tool_update', id: item.id, status: item.status === 'completed' ? 'done' : (item.status === 'inProgress' ? 'running' : 'error'), diff });
      }
      case 'mcpToolCall': {
        const bt = C.browserTool(item.server + '__' + item.tool);
        const head = bt ? { kind: 'browser', title: C.BROWSER_TITLE[bt](item.arguments || {}) } : { kind: 'other', title: item.server + ' · ' + item.tool };
        if (!done) return this.emit({ t: 'tool', id: item.id, kind: head.kind, title: head.title, detail: C.shortJson(item.arguments) });
        const content = item.result && Array.isArray(item.result.content) ? item.result.content.map((c) => c.type === 'text' ? c.text : '[' + c.type + ']').join('\n') : C.shortJson(item.result || item.error || '');
        return this.emit({ t: 'tool_update', id: item.id, status: item.status === 'failed' ? 'error' : 'done', output: content });
      }
      case 'webSearch':
        if (!done) return this.emit({ t: 'tool', id: item.id, kind: 'web', title: T('Tìm trên web: {0}', item.query || '') });
        return this.emit({ t: 'tool_update', id: item.id, status: 'done', title: T('Tìm trên web: {0}', item.query || '') });
      case 'plan': if (done && item.text) this.emit({ t: 'plan', entries: item.text.split('\n').filter(Boolean).map((x) => ({ text: x, status: '' })) }); return;
      case 'userMessage': return;
      case 'contextCompaction': if (done) this.emit({ t: 'notice', message: T('Codex đã tóm gọn cuộc trò chuyện.') }); return;
      case 'enteredReviewMode': if (!done) this.emit({ t: 'notice', message: T('Codex đang xem lại thay đổi…') }); return;
      case 'exitedReviewMode': if (done && item.review) this.emit({ t: 'text_done', id: item.id, text: item.review }); return;
      default:
        if (!done) return this.emit({ t: 'tool', id: item.id, kind: 'other', title: item.type });
        return this.emit({ t: 'tool_update', id: item.id, status: 'done' });
    }
  }
}

module.exports = { CodexHub, CodexEngine, CODEX_COMMANDS };
