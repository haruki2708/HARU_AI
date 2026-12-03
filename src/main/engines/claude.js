// Claude Code, driven as `claude -p` with stream-json in and out (one process per thread while it is in use).
// Permission prompts come back to us as control_request can_use_tool (needs --permission-prompt-tool stdio and the
// initialize handshake). Login stays with Claude Code itself: we never read or pass its credentials.
const { JsonlProcess } = require('./proc');
const C = require('./common');
const T = require('../../shared/i18n').tr;
const U = require('../usage');

// Slash commands as Claude Code lists them (initialize reply, commands_changed): names starting with __ are internal.
function commandList(cmds) {
  return (cmds || []).filter((c) => c && c.name && !c.name.startsWith('__')).map((c) => ({ name: c.name, description: c.description || '', hint: c.argumentHint || '' }));
}

// auto: Claude Code's own classifier decides what is safe to run without asking.
const MODES = { ask: 'default', edits: 'acceptEdits', plan: 'plan', auto: 'auto', all: 'bypassPermissions' };

class ClaudeEngine {
  constructor(thread, emit, settings, shared) {
    this.thread = thread; this.emit = emit; this.settings = settings; this.shared = shared;
    this.io = null; this.busy = false; this.pending = 0; this.turnStart = 0; this.reqSeq = 0;
    this.blocks = new Map(); this.msgId = ''; this.openText = []; this.permissions = new Map();
    this.spawnedWith = null;
    this.waiters = new Map(); // control request id -> { resolve, reject }
  }
  exe() { return this.settings.paths.claude; }
  _args() {
    const t = this.thread;
    // --replay-user-messages: each message comes back with its id, which file rewind needs.
    const a = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages',
      '--permission-prompts', 'host', '--permission-prompt-tool', 'stdio', '--permission-mode', MODES[t.mode] || 'default'];
    if (t.mode === 'all') a.push('--dangerously-skip-permissions');
    if (t.model) a.push('--model', t.model);
    if (t.effort) a.push('--effort', t.effort);
    if (t.engineSession) a.push('--resume', t.engineSession);
    if (t.engineSession && t.forkNext) a.push('--fork-session'); // a branch: same history, new session id
    // Claude in Chrome (the browser extension): the same browser tools as in Claude's apps.
    if (t.chrome) a.push('--chrome');
    // HARU AI's browser pane, as MCP tools (on unless the thread turned it off).
    if (t.browser !== false && this.shared.browserSpec) a.push('--mcp-config', JSON.stringify({ mcpServers: { aidesk_browser: Object.assign({ type: 'stdio' }, this.shared.browserSpec(t.id)) } }));
    return a;
  }
  _start() {
    const args = this._args();
    this.spawnedWith = { model: this.thread.model, effort: this.thread.effort, mode: this.thread.mode, chrome: !!this.thread.chrome, browser: this.thread.browser !== false, account: this.thread.account || 'main' };
    this.stopping = false;
    // File checkpoints (what the terminal's Esc Esc / rewind restores) are off in this mode unless asked for.
    // Another account: its own config folder (CLAUDE_CONFIG_DIR).
    const env = Object.assign({}, process.env, { CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: 'true' }, this.shared.accountEnv ? this.shared.accountEnv('claude', this.thread.account) : {});
    const io = this.io = new JsonlProcess(this.exe(), args, { cwd: this.thread.cwd, env });
    io.on('message', (m) => this._onMessage(m));
    io.on('exit', (code, tail) => {
      if (this.io !== io) return;
      this.io = null;
      for (const w of this.waiters.values()) w.reject(new Error(T('Claude Code đã dừng')));
      this.waiters.clear();
      if (this.busy) {
        this.busy = false; this.pending = 0;
        this.emit({ t: 'turn_done', ms: C.ms(this.turnStart), error: this.stopping ? T('Đã dừng.') : T('Claude Code đã dừng (mã {0}).', code) + ' ' + (tail || '').trim().slice(-500) });
        this.emit({ t: 'status', state: 'idle' });
      }
    });
    io.write({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize', hooks: null } });
  }
  async send({ text, files }) {
    const t = this.thread;
    const s = this.spawnedWith;
    // Effort and a switch to or from "approve everything" only take effect at start: restart, resuming the session.
    if (this.io && !this.busy && s && (s.effort !== t.effort || (s.mode === 'all') !== (t.mode === 'all') || s.chrome !== !!t.chrome || s.browser !== (t.browser !== false) || s.account !== (t.account || 'main'))) this.dispose();
    if (!this.io) this._start();
    else {
      if (s.model !== t.model) { this.io.write({ type: 'control_request', request_id: 'm' + (++this.reqSeq), request: { subtype: 'set_model', model: t.model || 'default' } }); s.model = t.model; }
      if (s.mode !== t.mode) { this.io.write({ type: 'control_request', request_id: 'p' + (++this.reqSeq), request: { subtype: 'set_permission_mode', mode: MODES[t.mode] || 'default' } }); s.mode = t.mode; }
    }
    const { images, others } = C.splitFiles(files);
    const content = [{ type: 'text', text: C.withFileList(text, others) || '(xem ảnh)' }];
    for (const im of images) content.push({ type: 'image', source: { type: 'base64', media_type: im.mime, data: im.data() } });
    // A message sent while a turn runs is queued by Claude Code and becomes its own turn (one more `result`).
    this.pending++;
    if (!this.busy) { this.busy = true; this.turnStart = Date.now(); this.emit({ t: 'status', state: 'running' }); }
    this.io.write({ type: 'user', message: { role: 'user', content } });
  }
  // A control request whose answer is needed (rewind).
  _control(request, timeoutMs = 30000) {
    if (!this.io) this._start();
    const id = 'c' + (++this.reqSeq);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiters.delete(id); reject(new Error(T('Claude Code không trả lời'))); }, timeoutMs);
      this.waiters.set(id, { resolve: (r) => { clearTimeout(timer); resolve(r); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      this.io.write({ type: 'control_request', request_id: id, request });
    });
  }
  // Files back to how they were before a message (Claude Code's checkpoints). dryRun lists what would change.
  rewind(uuid, dryRun) { return this._control({ subtype: 'rewind_files', user_message_id: uuid, dry_run: !!dryRun }); }
  interrupt() {
    if (!this.io || !this.busy) return;
    // With messages still queued, interrupt would only stop the current one: stop the process instead (the session
    // resumes with --resume on the next message).
    if (this.pending > 1) { this.stopping = true; const io = this.io; io.kill(); return; }
    this.io.write({ type: 'control_request', request_id: 'i' + (++this.reqSeq), request: { subtype: 'interrupt' } });
  }
  answer(reqId, optionId) {
    const req = this.permissions.get(reqId);
    if (!req || !this.io) return;
    this.permissions.delete(reqId);
    let response;
    if (optionId === 'deny') response = { behavior: 'deny', message: 'Người dùng từ chối.' };
    else {
      response = { behavior: 'allow', updatedInput: req.input };
      if (optionId === 'always' && req.suggestions) response.updatedPermissions = req.suggestions;
    }
    this.io.write({ type: 'control_response', response: { subtype: 'success', request_id: reqId, response } });
    this.emit({ t: 'permission_done', reqId, choice: optionId });
    // An approved plan ends plan mode (Claude Code goes back to asking): keep the mode menu in step.
    if (req.tool === 'ExitPlanMode' && optionId !== 'deny' && this.thread.mode === 'plan') {
      if (this.spawnedWith) this.spawnedWith.mode = 'ask';
      this.emit({ t: 'mode', mode: 'ask' });
    }
  }
  dispose() { const io = this.io; this.io = null; if (io) io.kill(); this.busy = false; this.pending = 0; }

  _onMessage(m) {
    switch (m.type) {
      case 'system':
        if (m.subtype === 'init' && m.session_id && m.session_id !== this.thread.engineSession) this.emit({ t: 'session', id: m.session_id });
        if (m.subtype === 'commands_changed' && Array.isArray(m.commands)) this.shared.setCommands('claude', commandList(m.commands));
        break;
      case 'control_response': {
        const r = m.response && m.response.response;
        const waiter = m.response && this.waiters.get(m.response.request_id);
        if (waiter) {
          this.waiters.delete(m.response.request_id);
          if (m.response.subtype === 'success') waiter.resolve(r || {}); else waiter.reject(new Error(m.response.error || T('lỗi')));
          break;
        }
        if (m.response && m.response.request_id === 'init' && r) {
          if (Array.isArray(r.models)) this.shared.setModels('claude', r.models.map((x) => ({ id: x.value, name: x.displayName, efforts: x.supportedEffortLevels || [] })));
          if (r.account) this.shared.setAccount('claude', (r.account.subscriptionType || '') + (r.account.email ? ' · ' + r.account.email : ''));
          if (Array.isArray(r.commands)) this.shared.setCommands('claude', commandList(r.commands));
        }
        if (m.response && String(m.response.request_id).startsWith('usage') && m.response.subtype === 'success') this.shared.setUsageData('claude', U.fromClaude(m.response.response));
        if (m.response && m.response.subtype === 'error' && m.response.request_id !== 'init') this.emit({ t: 'notice', message: 'Claude Code: ' + (m.response.error || T('lỗi')) });
        break;
      }
      case 'control_request':
        if (m.request && m.request.subtype === 'can_use_tool') this._permission(m);
        else this.io.write({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'không hỗ trợ' } });
        break;
      case 'stream_event': this._stream(m.event || {}); break;
      case 'assistant': this._assistant(m.message || {}, m.parent_tool_use_id); break;
      case 'user':
        if (m.isReplay) {
          const c = m.message && m.message.content;
          const text = typeof c === 'string' ? c : (Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text).join('\n') : '');
          if (m.uuid) this.emit({ t: 'user_id', uuid: m.uuid, text });
          break;
        }
        this._toolResults(m.message || {}); break;
      case 'rate_limit_event': this._rateLimit(m.rate_limit_info || {}); break;
      case 'result': {
        this.pending = Math.max(0, this.pending - 1);
        for (const id of this.openText) this.emit({ t: 'text_done', id, text: this.blocks.get(id) || '' });
        this.openText = [];
        const cost = m.total_cost_usd ? '$' + m.total_cost_usd.toFixed(3) : '';
        const err = m.is_error ? (m.result || m.subtype || T('lỗi')) : '';
        this.emit({ t: 'turn_done', ms: C.ms(this.turnStart), usage: cost, error: m.subtype === 'error_during_execution' && !m.result ? T('Đã dừng.') : err });
        if (this.pending === 0) { this.busy = false; this.emit({ t: 'status', state: 'idle' }); }
        // Fresh usage after every turn, from this same process (no model call).
        if (this.io) this.io.write({ type: 'control_request', request_id: 'usage' + (++this.reqSeq), request: { subtype: 'get_usage' } });
        else this.turnStart = Date.now();
        break;
      }
    }
  }
  _stream(ev) {
    if (ev.type === 'message_start') { this.msgId = (ev.message && ev.message.id) || String(Date.now()); return; }
    const id = this.msgId + ':' + ev.index;
    if (ev.type === 'content_block_start' && ev.content_block) {
      const kind = ev.content_block.type;
      if (kind === 'text') { this.blocks.set(id, ''); this.openText.push(id); }
      if (kind === 'thinking') this.blocks.set(id, '');
    } else if (ev.type === 'content_block_delta' && ev.delta) {
      if (ev.delta.type === 'text_delta') { this.blocks.set(id, (this.blocks.get(id) || '') + ev.delta.text); this.emit({ t: 'text', id, delta: ev.delta.text }); }
      if (ev.delta.type === 'thinking_delta' && ev.delta.thinking) this.emit({ t: 'thinking', id, delta: ev.delta.thinking });
    }
  }
  _assistant(msg, parent) {
    for (const b of msg.content || []) {
      if (b.type === 'text') {
        // The complete block: replaces what streamed (the oldest open block of this message).
        const id = this.openText.find((x) => x.startsWith((msg.id || '') + ':'));
        if (id) { this.openText.splice(this.openText.indexOf(id), 1); this.emit({ t: 'text_done', id, text: b.text }); }
        else if (!parent) this.emit({ t: 'text_done', id: (msg.id || Date.now()) + ':t', text: b.text });
      } else if (b.type === 'tool_use') {
        if (b.name === 'AskUserQuestion') continue; // shown as its own question card
        const { kind, title } = C.toolTitle(b.name, b.input);
        this.emit({ t: 'tool', id: b.id, kind, title: (parent ? '↳ ' : '') + title, detail: kind === 'cmd' ? (b.input.command || '') : C.shortJson(b.input), diff: C.editDiff(b.name, b.input) });
        if (b.name === 'TodoWrite' && Array.isArray(b.input.todos)) this.emit({ t: 'plan', entries: b.input.todos.map((x) => ({ text: x.content || x.activeForm, status: x.status })) });
      }
    }
  }
  _toolResults(msg) {
    if (!Array.isArray(msg.content)) return;
    for (const b of msg.content) {
      if (b.type !== 'tool_result') continue;
      const out = Array.isArray(b.content) ? b.content.map((c) => c.type === 'text' ? c.text : c.type === 'image' ? '[' + T('ảnh') + ']' : '[' + c.type + ']').join('\n') : String(b.content || '');
      this.emit({ t: 'tool_update', id: b.tool_use_id, status: b.is_error ? 'error' : 'done', output: out });
    }
  }
  _permission(m) {
    const r = m.request;
    if (r.tool_name === 'AskUserQuestion') return this._askAsText(m);
    const { title } = C.toolTitle(r.tool_name, r.input);
    this.permissions.set(m.request_id, { input: r.input, suggestions: r.permission_suggestions, tool: r.tool_name });
    if (this.thread.mode === 'all') return this.answer(m.request_id, 'once');
    const options = [{ id: 'once', label: T('Cho phép'), kind: 'allow' }];
    if (r.permission_suggestions && r.permission_suggestions.length) options.push({ id: 'always', label: T('Cho phép trong cả phiên'), kind: 'allow_always' });
    options.push({ id: 'deny', label: T('Từ chối'), kind: 'reject' });
    if (r.tool_name === 'ExitPlanMode') {
      options.length = 0;
      options.push({ id: 'once', label: T('Duyệt kế hoạch, làm đi'), kind: 'allow' }, { id: 'deny', label: T('Chưa, sửa tiếp'), kind: 'reject' });
      return this.emit({ t: 'permission', reqId: m.request_id, title: T('Claude xin duyệt kế hoạch'), detail: (r.input && r.input.plan) || C.shortJson(r.input, 6000), options });
    }
    // File edits show their change (review before it is applied); commands show the command.
    const diff = C.editDiff(r.tool_name, r.input);
    this.emit({ t: 'permission', reqId: m.request_id, title: (r.display_name || r.tool_name) + ': ' + title, diff,
      detail: diff ? '' : r.input && r.input.command ? r.input.command : C.shortJson(r.input, 2500), options });
  }
  // Claude's multiple-choice question: shown as a card with one button per option (the answer is sent as the next
  // message); the tool itself is declined so Claude stops and waits for that answer.
  _askAsText(m) {
    const qs = ((m.request.input && m.request.input.questions) || []).map((q) => ({ question: q.question || '', header: q.header || '', multi: !!q.multiSelect,
      options: (q.options || []).map((o) => ({ label: o.label || '', description: o.description || '' })) }));
    this.emit({ t: 'question', id: 'ask-' + m.request_id, questions: qs });
    this.io.write({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { behavior: 'deny',
      message: 'HARU AI đã hiện câu hỏi và các lựa chọn cho người dùng. Dừng lượt này; câu trả lời của họ đến ở tin nhắn sau.' } } });
  }
  _rateLimit(info) {
    // Only until get_usage has answered once (it also has the per-model limits).
    const acc = this.thread.account || 'main', ukey = acc === 'main' ? 'claude' : 'claude:' + acc;
    const cur = this.shared.usage[ukey];
    if (!cur || !cur.plan) this.shared.setUsageData(ukey, U.fromClaudeEvent(info));
    // The figures moved during this turn: read the full limits again (per-model rows included) a few seconds later.
    else if (this.shared.usageSoon) this.shared.usageSoon('claude', acc);
    // Nearly or fully used up (and no paid extra usage covering it): say so in the thread, once per window and reset.
    if ((info.status === 'allowed_warning' || info.status === 'rejected') && !info.isUsingOverage) {
      const key = acc + '|' + info.status + '|' + (info.rateLimitType || '') + '|' + (info.resetsAt || '');
      if (this.thread.limitShown !== key) {
        this.thread.limitShown = key;
        this.emit({ t: 'limit', engine: 'claude', account: acc, status: info.status, window: info.rateLimitType || '', resetsAt: info.resetsAt || 0, used: typeof info.utilization === 'number' ? info.utilization : null });
      }
    }
  }
}

module.exports = { ClaudeEngine, CLAUDE_FALLBACK_MODELS: [
  { id: 'default', name: 'Default' }, { id: 'opus', name: 'Opus 5.5' }, { id: 'fable', name: 'Fable 5.2' }, { id: 'sonnet', name: 'Sonnet 5.5' }, { id: 'haiku', name: 'Haiku 5.5' }] };
