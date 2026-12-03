// Codex, driven through `codex app-server` (JSON-RPC over stdio; the protocol of Codex's own app).
// One server process serves every Codex thread; it is started on demand and stopped when idle.
const path = require('node:path');
const { JsonlProcess, RpcPeer } = require('./proc');
const C = require('./common');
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

class CodexHub {
  constructor(settings, shared) { this.settings = settings; this.shared = shared; this.rpc = null; this.ready = null; this.threads = new Map(); this.loaded = new Set(); }
  _launch() {
    const p = this.settings.paths.codex;
    // The npm install is a JS launcher (codex.js) that runs the native binary; run it with our own Node-free path:
    // Electron's binary can act as Node (ELECTRON_RUN_AS_NODE) so no separate Node install is needed.
    if (/\.js$/i.test(p)) return { exe: process.execPath, args: [p, 'app-server'], env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }) };
    return { exe: p, args: ['app-server'], env: process.env };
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
      await rpc.request('initialize', { clientInfo: { name: 'ai_desk', title: 'AI Desk', version: '0.1.0' }, capabilities: null });
      rpc.notify('initialized', {});
      rpc.request('model/list', {}).then((r) => {
        const list = (r && r.data || []).filter((m) => !m.hidden).map((m) => ({ id: m.id, name: m.displayName || m.id, efforts: (m.supportedReasoningEfforts || []).map((e) => e.reasoningEffort), isDefault: m.isDefault }));
        if (list.length) this.shared.setModels('codex', list);
      }).catch(() => {});
      rpc.request('account/read', {}).then((r) => {
        const a = r && (r.account || r);
        if (a) this.shared.setAccount('codex', [a.type || a.authMode, a.planType, a.email].filter(Boolean).join(' · ') || 'đã đăng nhập');
        else this.shared.setAccount('codex', 'chưa đăng nhập');
      }).catch(() => {});
    })();
    return this.ready;
  }
  _notify(method, params) {
    if (method === 'account/rateLimits/updated') { this.shared.setUsageData('codex', U.fromCodex({ rateLimits: params.rateLimits || params })); return; }
    if (method === 'account/updated' && params.authMode) { this.shared.setAccount('codex', [params.authMode, params.planType].filter(Boolean).join(' · ')); return; }
    const eng = params.threadId && this.threads.get(params.threadId);
    if (eng) eng._notify(method, params);
  }
  _request(method, params, id) {
    const eng = params.threadId && this.threads.get(params.threadId);
    if (eng && /requestApproval$/.test(method)) return eng._approval(method, params, id);
    if (method === 'item/tool/requestUserInput') return this.rpc.respond(id, { answers: {} });
    this.rpc.fail(id, -32601, 'AI Desk không hỗ trợ ' + method);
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
    if (t.engineSession && this.hub.loaded.has(t.engineSession)) return t.engineSession;
    let id = t.engineSession;
    if (id) {
      try { await this.hub.rpc.request('thread/resume', Object.assign({ threadId: id }, opts)); }
      catch (e) { this.emit({ t: 'notice', message: 'Không mở lại được luồng Codex cũ (' + e.message + '). Bắt đầu luồng mới.' }); id = null; }
    }
    if (!id) {
      const r = await this.hub.rpc.request('thread/start', opts);
      id = r.thread.id;
      this.emit({ t: 'session', id });
    }
    this.hub.loaded.add(id);
    this.hub.threads.set(id, this);
    return id;
  }
  _input(text, files) {
    const { images, others } = C.splitFiles(files);
    const input = [{ type: 'text', text: C.withFileList(text, others) || '(xem ảnh)', text_elements: [] }];
    for (const im of images) input.push({ type: 'localImage', path: im.path });
    return input;
  }
  async send({ text, files }) {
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
  // A "!" command: Codex runs it in the thread and keeps the output in its context.
  async shell(command) {
    const threadId = await this._thread();
    await this.hub.rpc.request('thread/shellCommand', { threadId, command, timeoutMs: 5 * 60 * 1000 });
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
    this.emit({ t: 'turn_done', ms: C.ms(this.turnStart), error: 'Codex đã dừng (mã ' + code + '). ' + (tail || '').trim().slice(-400) });
    this.emit({ t: 'status', state: 'idle' });
  }
  _approval(method, p, id) {
    const reqId = 'cx' + id;
    this.permissions.set(reqId, id);
    if (this.thread.mode === 'all') return this.answer(reqId, 'accept');
    let title = 'Codex xin phép', detail = p.reason || '';
    if (/commandExecution/.test(method)) { title = 'Chạy lệnh: ' + String(C.prettyCommand(p.command) || '').slice(0, 120); detail = (p.command || '') + (p.cwd ? '\n(trong ' + p.cwd + ')' : '') + (p.reason ? '\n' + p.reason : ''); }
    else if (/fileChange/.test(method)) title = 'Sửa file' + (p.grantRoot ? ' (cho phép ghi trong ' + p.grantRoot + ')' : '');
    else if (/permissions/.test(method)) title = 'Codex xin thêm quyền';
    const diff = /fileChange/.test(method) ? this.changes.get(p.itemId) || null : null;
    this.emit({ t: 'permission', reqId, title, detail, diff, options: [
      { id: 'accept', label: 'Cho phép', kind: 'allow' }, { id: 'acceptForSession', label: 'Cho phép trong cả phiên', kind: 'allow_always' }, { id: 'decline', label: 'Từ chối', kind: 'reject' }] });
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
      case 'error': if (!p.willRetry) this.emit({ t: 'error', message: 'Codex: ' + (p.error && p.error.message || 'lỗi') }); return;
      case 'turn/completed': {
        const turn = p.turn || {};
        this.busy = false; this.turnId = null;
        if (this.hub.rpc) this.hub.rpc.request('account/rateLimits/read', {}).then((r) => this.shared.setUsageData('codex', U.fromCodex(r))).catch(() => {});
        this.emit({ t: 'turn_done', ms: turn.durationMs || C.ms(this.turnStart), error: turn.status === 'failed' ? (turn.error && turn.error.message || 'lỗi') : (turn.status === 'interrupted' ? 'Đã dừng.' : '') });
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
        if (!done) { this.changes.set(item.id, diff); return this.emit({ t: 'tool', id: item.id, kind: 'edit', title: 'Sửa ' + title, diff }); }
        this.changes.delete(item.id);
        return this.emit({ t: 'tool_update', id: item.id, status: item.status === 'completed' ? 'done' : (item.status === 'inProgress' ? 'running' : 'error'), diff });
      }
      case 'mcpToolCall':
        if (!done) return this.emit({ t: 'tool', id: item.id, kind: 'other', title: item.server + ' · ' + item.tool, detail: C.shortJson(item.arguments) });
        return this.emit({ t: 'tool_update', id: item.id, status: item.status === 'failed' ? 'error' : 'done', output: C.shortJson(item.result || item.error || '') });
      case 'webSearch':
        if (!done) return this.emit({ t: 'tool', id: item.id, kind: 'web', title: 'Tìm trên web: ' + (item.query || '') });
        return this.emit({ t: 'tool_update', id: item.id, status: 'done', title: 'Tìm trên web: ' + (item.query || '') });
      case 'plan': if (done && item.text) this.emit({ t: 'plan', entries: item.text.split('\n').filter(Boolean).map((x) => ({ text: x, status: '' })) }); return;
      case 'userMessage': case 'contextCompaction': return;
      default:
        if (!done) return this.emit({ t: 'tool', id: item.id, kind: 'other', title: item.type });
        return this.emit({ t: 'tool_update', id: item.id, status: 'done' });
    }
  }
}

module.exports = { CodexHub, CodexEngine };
