// Antigravity, driven through `agy acp` (Agent Client Protocol, JSON-RPC over stdio).
// One server process hosts every Antigravity thread. Models carry their effort in the id (gemini-4-neon-high).
const { pathToFileURL } = require('node:url');
const { JsonlProcess, RpcPeer } = require('./proc');
const C = require('./common');
const T = require('../../shared/i18n').tr;

const MODE_ID = { ask: 'default', edits: 'accept-edits', plan: 'plan', all: 'accept-edits' };

// Antigravity lists its slash commands only inside a session (available_commands_update); until one has started,
// show the list it gave on 03/12/2026 (agy 1.5.23).
const AGY_FALLBACK_COMMANDS = [
  ['goal', 'Run until the specified goal is completely finished'], ['compact', 'Compact the conversation now (summarize history to free context)'],
  ['schedule', 'Run an instruction on a recurring schedule or as a one-off'], ['browser', 'Invoke a browser agent for web tasks.'],
  ['plan', 'Plan carefully before executing a task.'], ['grill-me', 'Interview me to align on a plan.'],
  ['teamwork', 'Invoke a team of agents to autonomously tackle large tasks'], ['learn', 'Reflect on recent successes or corrections to capture lessons'],
  ['boost', 'Invoke the Boost multi-agent orchestrator for complex tasks'], ['agy-customizations', 'Guide and reference for Antigravity customizations'],
  ['antigravity-guide', 'Guide and quick reference for Antigravity'], ['run-workflow', 'How to write and run a dynamic workflow script'],
  ['swarm', '(Preview & Quota Heavy) Run a swarm: several agents in parallel'],
].map(([name, description]) => ({ name, description, hint: '' }));

class AgyHub {
  constructor(settings, shared) { this.settings = settings; this.shared = shared; this.rpc = null; this.ready = null; this.threads = new Map(); this.loaded = new Set(); }
  ensure() {
    if (this.rpc && !this.rpc.io.exited) return this.ready;
    const io = new JsonlProcess(this.settings.paths.agy, ['acp'], { cwd: process.cwd() });
    const rpc = this.rpc = new RpcPeer(io);
    this.loaded.clear();
    rpc.on('notification', (method, params) => { const e = this.threads.get(params.sessionId); if (e && method === 'session/update') e._update(params.update || {}); });
    rpc.on('request', (method, params, id) => {
      const e = this.threads.get(params.sessionId);
      if (e && method === 'session/request_permission') return e._permission(params, id);
      rpc.fail(id, -32601, 'AI Desk không hỗ trợ ' + method);
    });
    rpc.on('exit', (code, tail) => { if (this.rpc !== rpc) return; this.rpc = null; for (const e of this.threads.values()) e._serverGone(code, tail); });
    this.ready = rpc.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'ai_desk', version: '0.1.0' } })
      .then((r) => { this.caps = (r && r.agentCapabilities) || {}; this.shared.setAccount('agy', 'Antigravity ' + ((r && r.agentInfo && r.agentInfo.version) || '')); });
    return this.ready;
  }
  idle() { for (const e of this.threads.values()) if (e.busy) return false; return true; }
  stop() { if (this.rpc) { const r = this.rpc; this.rpc = null; r.io.kill(); } }
}

class AgyEngine {
  constructor(thread, emit, settings, shared, hub) {
    this.thread = thread; this.emit = emit; this.shared = shared; this.hub = hub;
    this.busy = false; this.queue = []; this.turnStart = 0; this.textId = null; this.thinkId = null; this.seq = 0;
    this.permissions = new Map(); this.replaying = false; this.applied = {};
  }
  async _session() {
    await this.hub.ensure();
    const t = this.thread, rpc = this.hub.rpc;
    // AI Desk's browser pane as MCP tools for the session; turning them on or off reloads the session.
    const browser = t.browser !== false && !!this.shared.browserSpec;
    const mcpServers = [];
    if (browser) { const s = this.shared.browserSpec(t.id); mcpServers.push({ name: 'aidesk_browser', command: s.command, args: s.args, env: Object.entries(s.env).map(([name, value]) => ({ name, value })) }); }
    if (t.engineSession && this.hub.loaded.has(t.engineSession) && this.loadedBrowser === browser) return t.engineSession;
    if (t.engineSession) this.hub.loaded.delete(t.engineSession);
    this.loadedBrowser = browser;
    let id = t.engineSession, r = null;
    const base = { cwd: t.cwd, mcpServers };
    if (id) {
      this.hub.threads.set(id, this);
      try {
        const caps = this.hub.caps && this.hub.caps.sessionCapabilities || {};
        if (caps.resume) r = await rpc.request('session/resume', Object.assign({ sessionId: id }, base));
        else { this.replaying = true; r = await rpc.request('session/load', Object.assign({ sessionId: id }, base)); }
      } catch (e) { this.emit({ t: 'notice', message: T('Không mở lại được luồng {0} cũ ({1}). Bắt đầu luồng mới.', 'Antigravity', e.message) }); this.hub.threads.delete(id); id = null; }
      this.replaying = false;
    }
    if (!id) {
      r = await rpc.request('session/new', base);
      id = r.sessionId;
      this.hub.threads.set(id, this);
      this.emit({ t: 'session', id });
    }
    this.hub.loaded.add(id);
    this.applied = {};
    if (r && r.models && r.models.availableModels) this.shared.setModels('agy', r.models.availableModels.map((m) => ({ id: m.modelId, name: m.name })));
    if (r && r.models) this.applied.model = r.models.currentModelId;
    if (r && r.modes) this.applied.mode = r.modes.currentModeId;
    return id;
  }
  async _applyOptions(sessionId) {
    const t = this.thread, rpc = this.hub.rpc;
    if (t.model && this.applied.model !== t.model) { await rpc.request('session/set_model', { sessionId, modelId: t.model }); this.applied.model = t.model; }
    const mode = MODE_ID[t.mode] || 'default';
    if (this.applied.mode !== mode) { await rpc.request('session/set_mode', { sessionId, modeId: mode }).catch(() => {}); this.applied.mode = mode; }
  }
  _prompt(text, files) {
    const { images, others } = C.splitFiles(files);
    const prompt = [{ type: 'text', text: text || '(xem ảnh)' }];
    for (const im of images) prompt.push({ type: 'image', mimeType: im.mime, data: im.data() });
    for (const f of others) prompt.push({ type: 'resource_link', uri: pathToFileURL(f).href, name: f.split(/[\\/]/).pop() });
    return prompt;
  }
  async send(msg) {
    if (this.busy) { this.queue.push(msg); this.emit({ t: 'notice', message: T('Đã xếp hàng: sẽ gửi khi lượt này xong.') }); return; }
    this.busy = true; this.turnStart = Date.now(); this.textId = null; this.thinkId = null;
    this.emit({ t: 'status', state: 'running' });
    try {
      const sessionId = await this._session();
      await this._applyOptions(sessionId);
      const r = await this.hub.rpc.request('session/prompt', { sessionId, prompt: this._prompt(msg.text, msg.files) });
      const u = r && r.usage;
      if (u && this.shared.recordUsage) this.shared.recordUsage('agy', this.applied.model || this.thread.model, { in: u.inputTokens, out: u.outputTokens, cr: u.cachedReadTokens, cw5: u.cachedWriteTokens });
      this._finish(r && r.stopReason === 'cancelled' ? T('Đã dừng.') : (r && r.stopReason === 'refusal' ? T('Model từ chối.') : ''), u ? (u.totalTokens || 0).toLocaleString(require('../../shared/i18n').locale()) + ' token' : '');
    } catch (e) { this._finish('Antigravity: ' + e.message, ''); }
  }
  _finish(error, usage) {
    if (!this.busy) return;
    this.busy = false;
    this.emit({ t: 'turn_done', ms: C.ms(this.turnStart), error, usage });
    this.emit({ t: 'status', state: 'idle' });
    this.shared.refreshUsage('agy');
    const next = this.queue.shift();
    if (next) setTimeout(() => this.send(next), 50);
  }
  interrupt() { this.queue = []; if (this.busy && this.hub.rpc && this.thread.engineSession) this.hub.rpc.notify('session/cancel', { sessionId: this.thread.engineSession }); }
  answer(reqId, optionId) {
    const id = this.permissions.get(reqId);
    if (id === undefined || !this.hub.rpc) return;
    this.permissions.delete(reqId);
    this.hub.rpc.respond(id, { outcome: optionId === '__cancel' ? { outcome: 'cancelled' } : { outcome: 'selected', optionId } });
    this.emit({ t: 'permission_done', reqId, choice: optionId });
  }
  dispose() { if (this.thread.engineSession) this.hub.threads.delete(this.thread.engineSession); }
  _serverGone(code, tail) { this._finish(T('{0} đã dừng (mã {1}).', 'Antigravity', code) + ' ' + (tail || '').trim().slice(-400), ''); }
  _permission(p, id) {
    const reqId = 'ag' + id;
    this.permissions.set(reqId, id);
    const VI = { allow_once: T('Cho phép'), allow_always: T('Cho phép luôn'), reject_once: T('Từ chối'), reject_always: T('Luôn từ chối') };
    const options = (p.options || []).map((o) => ({ id: o.optionId, label: VI[o.kind] || o.name, kind: o.kind }));
    if (this.thread.mode === 'all') {
      const allow = options.find((o) => o.kind === 'allow_always') || options.find((o) => o.kind === 'allow_once');
      if (allow) return this.answer(reqId, allow.id);
    }
    const tc = p.toolCall || {};
    const diff = this._diff(tc.content);
    this.emit({ t: 'permission', reqId, title: tc.title || T('{0} xin phép', 'Antigravity'), diff, detail: diff ? '' : C.shortJson(tc.rawInput || tc.content || '', 2500), options });
  }
  // Opening a session started elsewhere: session/load replays its history as session/update notifications, which
  // become this thread's items (user chunks are gathered into one message).
  async loadHistory() {
    await this.hub.ensure();
    const t = this.thread, id = t.engineSession;
    this.hub.threads.set(id, this);
    this.capture = true; this.replayUser = ''; this.turnStart = Date.now();
    try {
      const r = await this.hub.rpc.request('session/load', { sessionId: id, cwd: t.cwd, mcpServers: [] });
      this._flushUser();
      this.hub.loaded.add(id);
      this.applied = {};
      if (r && r.models) this.applied.model = r.models.currentModelId;
      if (r && r.modes) this.applied.mode = r.modes.currentModeId;
      if (r && r.models && r.models.currentModelId && !t.model) t.model = r.models.currentModelId;
    } finally { this.capture = false; }
  }
  _flushUser() {
    if (this.replayUser) { this.emit({ t: 'user', text: this.replayUser.trim(), files: [] }); this.replayUser = ''; this.textId = null; this.thinkId = null; }
  }
  _update(u) {
    if (this.replaying) return;
    if (this.capture) {
      if (u.sessionUpdate === 'user_message_chunk') { const c = u.content || {}; if (c.type === 'text') this.replayUser += c.text; return; }
      this._flushUser();
    }
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': {
        if (!this.textId) this.textId = 'ag-t' + this.turnStart + '-' + (++this.seq);
        const c = u.content || {};
        if (c.type === 'text') this.emit({ t: 'text', id: this.textId, delta: c.text });
        return;
      }
      case 'agent_thought_chunk': {
        if (!this.thinkId) this.thinkId = 'ag-k' + this.turnStart + '-' + (++this.seq);
        const c = u.content || {};
        if (c.type === 'text') this.emit({ t: 'thinking', id: this.thinkId, delta: c.text });
        return;
      }
      case 'tool_call': {
        this.textId = null; this.thinkId = null;
        const kind = { execute: 'cmd', edit: 'edit', read: 'read', search: 'search', fetch: 'web', think: 'other', delete: 'edit', move: 'edit' }[u.kind] || 'other';
        const bt = C.browserTool(u.title) || C.browserTool((u._meta && u._meta.toolName) || '');
        this.emit({ t: 'tool', id: u.toolCallId, kind: bt ? 'browser' : kind, title: bt ? C.BROWSER_TITLE[bt](u.rawInput || {}) : (u.title || u.kind || T('công cụ')), detail: C.shortJson(u.rawInput || '', 3000), diff: this._diff(u.content) });
        if (u.status && u.status !== 'pending' && u.status !== 'in_progress') this.emit({ t: 'tool_update', id: u.toolCallId, status: u.status === 'failed' ? 'error' : 'done', output: this._text(u.content) });
        return;
      }
      case 'tool_call_update': {
        const status = u.status === 'completed' ? 'done' : (u.status === 'failed' ? 'error' : undefined);
        const out = this._text(u.content) || (u.rawOutput !== undefined ? C.shortJson(u.rawOutput, 20000) : undefined);
        // Keep AI Desk's own title for its browser tools (Antigravity's would be "Run mcp_aidesk_browser_click").
        this.emit({ t: 'tool_update', id: u.toolCallId, status, title: u.title && !C.browserTool(u.title) ? u.title : undefined, output: out || undefined, diff: this._diff(u.content) });
        return;
      }
      case 'plan': return this.emit({ t: 'plan', entries: (u.entries || []).map((e) => ({ text: e.content, status: e.status })) });
      case 'session_info_update': if (u.title) this.emit({ t: 'title', text: u.title }); return;
      case 'available_commands_update': {
        const list = (u.availableCommands || u.available_commands || []).map((c) => ({ name: c.name, description: c.description || '', hint: (c.input && c.input.hint) || '' }));
        if (list.length) this.shared.setCommands('agy', list);
        return;
      }
    }
  }
  _text(content) {
    if (!Array.isArray(content)) return '';
    return content.map((c) => c.type === 'content' && c.content && c.content.type === 'text' ? c.content.text : (c.type === 'terminal' ? '[terminal]' : '')).filter(Boolean).join('\n');
  }
  _diff(content) {
    if (!Array.isArray(content)) return null;
    const d = content.filter((c) => c.type === 'diff').map((c) => ({ path: c.path, old: c.oldText || '', new: c.newText || '' }));
    return d.length ? d : null;
  }
}

module.exports = { AgyHub, AgyEngine, AGY_FALLBACK_COMMANDS };
