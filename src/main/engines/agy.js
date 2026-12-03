// Antigravity, driven through `agy acp` (Agent Client Protocol, JSON-RPC over stdio).
// One server process hosts every Antigravity thread. Models carry their effort in the id (gemini-4-neon-high).
const { pathToFileURL } = require('node:url');
const { JsonlProcess, RpcPeer } = require('./proc');
const C = require('./common');

const MODE_ID = { ask: 'default', edits: 'accept-edits', plan: 'plan', all: 'accept-edits' };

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
    if (t.engineSession && this.hub.loaded.has(t.engineSession)) return t.engineSession;
    let id = t.engineSession, r = null;
    const base = { cwd: t.cwd, mcpServers: [] };
    if (id) {
      this.hub.threads.set(id, this);
      try {
        const caps = this.hub.caps && this.hub.caps.sessionCapabilities || {};
        if (caps.resume) r = await rpc.request('session/resume', Object.assign({ sessionId: id }, base));
        else { this.replaying = true; r = await rpc.request('session/load', Object.assign({ sessionId: id }, base)); }
      } catch (e) { this.emit({ t: 'notice', message: 'Không mở lại được luồng Antigravity cũ (' + e.message + '). Bắt đầu luồng mới.' }); this.hub.threads.delete(id); id = null; }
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
    if (this.busy) { this.queue.push(msg); this.emit({ t: 'notice', message: 'Đã xếp hàng: sẽ gửi khi lượt này xong.' }); return; }
    this.busy = true; this.turnStart = Date.now(); this.textId = null; this.thinkId = null;
    this.emit({ t: 'status', state: 'running' });
    try {
      const sessionId = await this._session();
      await this._applyOptions(sessionId);
      const r = await this.hub.rpc.request('session/prompt', { sessionId, prompt: this._prompt(msg.text, msg.files) });
      const u = r && r.usage;
      this._finish(r && r.stopReason === 'cancelled' ? 'Đã dừng.' : (r && r.stopReason === 'refusal' ? 'Model từ chối.' : ''), u ? (u.totalTokens || 0).toLocaleString('vi-VN') + ' token' : '');
    } catch (e) { this._finish('Antigravity: ' + e.message, ''); }
  }
  _finish(error, usage) {
    if (!this.busy) return;
    this.busy = false;
    this.emit({ t: 'turn_done', ms: C.ms(this.turnStart), error, usage });
    this.emit({ t: 'status', state: 'idle' });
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
  _serverGone(code, tail) { this._finish('Antigravity đã dừng (mã ' + code + '). ' + (tail || '').trim().slice(-400), ''); }
  _permission(p, id) {
    const reqId = 'ag' + id;
    this.permissions.set(reqId, id);
    const VI = { allow_once: 'Cho phép', allow_always: 'Cho phép luôn', reject_once: 'Từ chối', reject_always: 'Luôn từ chối' };
    const options = (p.options || []).map((o) => ({ id: o.optionId, label: VI[o.kind] || o.name, kind: o.kind }));
    if (this.thread.mode === 'all') {
      const allow = options.find((o) => o.kind === 'allow_always') || options.find((o) => o.kind === 'allow_once');
      if (allow) return this.answer(reqId, allow.id);
    }
    const tc = p.toolCall || {};
    this.emit({ t: 'permission', reqId, title: tc.title || 'Antigravity xin phép', detail: C.shortJson(tc.rawInput || tc.content || '', 2500), options });
  }
  _update(u) {
    if (this.replaying) return;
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
        this.emit({ t: 'tool', id: u.toolCallId, kind, title: u.title || u.kind || 'công cụ', detail: C.shortJson(u.rawInput || '', 3000), diff: this._diff(u.content) });
        if (u.status && u.status !== 'pending' && u.status !== 'in_progress') this.emit({ t: 'tool_update', id: u.toolCallId, status: u.status === 'failed' ? 'error' : 'done', output: this._text(u.content) });
        return;
      }
      case 'tool_call_update': {
        const status = u.status === 'completed' ? 'done' : (u.status === 'failed' ? 'error' : undefined);
        const out = this._text(u.content) || (u.rawOutput !== undefined ? C.shortJson(u.rawOutput, 20000) : undefined);
        this.emit({ t: 'tool_update', id: u.toolCallId, status, title: u.title, output: out || undefined, diff: this._diff(u.content) });
        return;
      }
      case 'plan': return this.emit({ t: 'plan', entries: (u.entries || []).map((e) => ({ text: e.content, status: e.status })) });
      case 'session_info_update': if (u.title) this.emit({ t: 'title', text: u.title }); return;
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

module.exports = { AgyHub, AgyEngine };
