// Shared by the main process (persistence) and the window (display): folds engine events into a thread's items.
// Events (from engines/*.js):
//   {t:'user', text, files}            the owner's message
//   {t:'text', id, delta} / {t:'text_done', id, text}       assistant text, streamed then final
//   {t:'thinking', id, delta}
//   {t:'tool', id, kind, title, detail} / {t:'tool_update', id, status, output, append, diff, title}
//   {t:'permission', reqId, title, detail, options:[{id,label,kind}]} / {t:'permission_done', reqId, choice}
//   {t:'plan', entries:[{text,status}]}
//   {t:'question', id, questions:[{question, header, multi, options:[{label, description}]}]}   Claude's multiple-choice question
//   {t:'turn_done', ms, usage, error} / {t:'error', message} / {t:'notice', message}
// Items: {k:'user'|'text'|'think'|'tool'|'perm'|'plan'|'turn'|'err'|'notice', ...}
(function (root) {
  const MAX_OUTPUT = 60000;
  function find(items, k, key, value) {
    for (let i = items.length - 1; i >= 0; i--) if (items[i].k === k && items[i][key] === value) return items[i];
    return null;
  }
  function clip(s) { return s && s.length > MAX_OUTPUT ? s.slice(0, MAX_OUTPUT / 2) + '\n…(cắt bớt)…\n' + s.slice(-MAX_OUTPUT / 2) : s; }
  function apply(thread, ev) {
    const items = thread.items || (thread.items = []);
    switch (ev.t) {
      case 'user': items.push(Object.assign({ k: 'user', text: ev.text, files: ev.files || [], at: ev.at || Date.now() }, ev.uuid ? { uuid: ev.uuid } : {}, ev.shell ? { shell: true } : {}, ev.handoff ? { handoff: ev.handoff } : {}, ev.awaitId ? { awaitId: true } : {})); break;
      case 'user_id': {
        // Claude echoes each message it receives with the message's id. Only messages marked when they were sent wait for
        // one (never old, imported, branch-copied or "!" messages); the echo carries the text that was sent, so a waiting
        // message the tool never echoed (a local slash command) is skipped.
        const sent = ev.text == null ? null : String(ev.text);
        const it = items.find((x) => x.k === 'user' && x.awaitId && (sent === null || sent.includes(String(x.text || '').trim())));
        if (it) { it.uuid = ev.uuid; delete it.awaitId; }
        break;
      }
      case 'text': {
        const it = find(items, 'text', 'id', ev.id);
        if (it) it.text += ev.delta; else items.push({ k: 'text', id: ev.id, text: ev.delta });
        break;
      }
      case 'text_done': {
        const it = find(items, 'text', 'id', ev.id);
        if (it) it.text = ev.text; else if (ev.text) items.push({ k: 'text', id: ev.id, text: ev.text });
        break;
      }
      case 'thinking': {
        const it = find(items, 'think', 'id', ev.id);
        if (it) it.text += ev.delta; else items.push({ k: 'think', id: ev.id, text: ev.delta });
        break;
      }
      case 'tool': {
        const it = find(items, 'tool', 'id', ev.id);
        if (it) Object.assign(it, { kind: ev.kind || it.kind, title: ev.title || it.title, detail: ev.detail || it.detail });
        else items.push({ k: 'tool', id: ev.id, kind: ev.kind || 'other', title: ev.title || '', detail: ev.detail || '', status: 'running', output: '', diff: ev.diff || null });
        break;
      }
      case 'tool_update': {
        const it = find(items, 'tool', 'id', ev.id);
        if (!it) break;
        if (ev.status) it.status = ev.status;
        if (ev.title) it.title = ev.title;
        if (ev.append) it.output = clip((it.output || '') + ev.append);
        if (ev.output !== undefined && ev.output !== null) it.output = clip(ev.output);
        if (ev.diff) it.diff = ev.diff;
        break;
      }
      case 'permission': items.push({ k: 'perm', reqId: ev.reqId, title: ev.title, detail: ev.detail || '', diff: ev.diff || null, options: ev.options, choice: null }); break;
      case 'question': items.push({ k: 'question', id: ev.id, questions: ev.questions || [] }); break;
      case 'permission_done': { const it = find(items, 'perm', 'reqId', ev.reqId); if (it) it.choice = ev.choice; break; }
      case 'plan': {
        const last = items[items.length - 1];
        if (last && last.k === 'plan') last.entries = ev.entries; else items.push({ k: 'plan', entries: ev.entries });
        break;
      }
      case 'turn_done':
        for (const it of items) if (it.k === 'tool' && it.status === 'running') it.status = ev.error ? 'error' : 'done';
        for (const it of items) if (it.k === 'perm' && !it.choice) it.choice = 'expired';
        items.push({ k: 'turn', ms: ev.ms || 0, usage: ev.usage || '', error: ev.error || '', at: Date.now() });
        break;
      case 'error': items.push({ k: 'err', text: ev.message }); break;
      case 'notice': items.push({ k: 'notice', text: ev.message }); break;
      case 'limit': items.push({ k: 'limit', engine: ev.engine, status: ev.status, window: ev.window, resetsAt: ev.resetsAt, used: ev.used, group: ev.group || '' }); break;
    }
    return thread;
  }
  const api = { apply };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Reduce = api;
})(typeof window !== 'undefined' ? window : globalThis);
