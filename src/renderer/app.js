// AI Desk window: thread list, chat view, composer. Talks to the main process only through window.desk.
const $ = (id) => document.getElementById(id);
const ENGINE_NAME = { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity' };
const S = { settings: null, shared: { models: {}, accounts: {}, usage: {} }, threads: new Map(), current: null, files: [], filter: '',
  collapsed: new Set(JSON.parse(localStorage.getItem('collapsed') || '[]')), dirty: new Set(), full: false, frame: 0, els: [] };

// ---------- helpers ----------
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function base(p) { return String(p || '').split(/[\\/]/).filter(Boolean).pop() || p; }
function fileUrl(p) { return 'file:///' + encodeURI(String(p).replace(/\\/g, '/')).replace(/#/g, '%23'); }
function isImage(p) { return /\.(png|jpe?g|gif|webp)$/i.test(p); }
function ago(t) {
  const s = (Date.now() - (t || 0)) / 1000;
  if (s < 60) return 'vừa xong'; if (s < 3600) return Math.floor(s / 60) + ' phút'; if (s < 86400) return Math.floor(s / 3600) + ' giờ'; return Math.floor(s / 86400) + ' ngày';
}
function secs(ms) { const s = Math.round(ms / 1000); return s < 60 ? s + ' giây' : Math.floor(s / 60) + ' phút ' + (s % 60) + ' giây'; }
function toast(msg, ms) { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.add('hidden'), ms || 2600); }
marked.use({ gfm: true, breaks: true, renderer: { html(token) { return esc(token.text || token.raw || ''); } } });
function md(text) { try { return marked.parse(text || ''); } catch { return esc(text || ''); } }
function modelName(engine, id) { const m = (S.shared.models[engine] || []).find((x) => x.id === id); return m ? m.name : (id || 'mặc định'); }

// ---------- sidebar ----------
function groups() {
  const list = [...S.threads.values()].filter((t) => !S.filter || (t.title || '').toLowerCase().includes(S.filter));
  list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const out = [];
  const pinned = list.filter((t) => t.pinned);
  if (pinned.length) out.push({ key: '__pinned', name: 'Đã ghim', threads: pinned });
  const folders = [...S.settings.folders];
  for (const t of list) if (t.cwd && !folders.includes(t.cwd)) folders.push(t.cwd);
  for (const f of folders) out.push({ key: f, name: base(f), path: f, threads: list.filter((t) => !t.pinned && t.cwd === f) });
  return out;
}
function renderSidebar() {
  const box = $('threadList'); box.textContent = '';
  for (const g of groups()) {
    const head = el('div', 'group-head');
    const arrow = el('span', '', S.collapsed.has(g.key) ? '▸' : '▾');
    const name = el('span', 'name', g.name); if (g.path) name.title = g.path;
    head.append(arrow, name);
    if (g.path) {
      const imp = el('button', '', '⤓'); imp.title = 'Mở phiên đã làm ngoài AI Desk (terminal, SpaceVibe Deck…) trong thư mục này';
      imp.onclick = (e) => { e.stopPropagation(); openImport(g.path); };
      head.append(imp);
      const add = el('button', '', '＋'); add.title = 'Luồng mới trong thư mục này';
      add.onclick = (e) => { e.stopPropagation(); newDraft(g.path); };
      const rm = el('button', '', '✕'); rm.title = 'Bỏ thư mục khỏi danh sách (không xoá gì trên ổ đĩa)';
      rm.onclick = async (e) => { e.stopPropagation(); S.settings.folders = await desk.invoke('folder:remove', g.path); renderSidebar(); };
      head.append(add, rm);
    }
    head.onclick = () => { S.collapsed.has(g.key) ? S.collapsed.delete(g.key) : S.collapsed.add(g.key); localStorage.setItem('collapsed', JSON.stringify([...S.collapsed])); renderSidebar(); };
    box.append(head);
    if (S.collapsed.has(g.key)) continue;
    for (const t of g.threads) box.append(threadRow(t));
    if (!g.threads.length && g.path) { const e = el('div', 'thread'); e.append(el('div', 't2', 'Chưa có luồng nào')); e.onclick = () => newDraft(g.path); box.append(e); }
  }
}
function threadRow(t) {
  const row = el('div', 'thread' + (S.current && S.current.id === t.id ? ' active' : ''));
  const l1 = el('div', 't1');
  if (t.attention) l1.append(el('span', 'dot att')); else if (t.state === 'running') l1.append(el('span', 'dot run'));
  l1.append(el('span', 'tt', t.title || 'Luồng mới'), el('span', 'eng', { claude: 'Claude', codex: 'Codex', agy: 'Antigravity' }[t.engine]));
  const l2 = el('div', 't2', (t.attention ? 'Chờ bạn cho phép · ' : t.state === 'running' ? 'Đang làm · ' : '') + modelName(t.engine, t.model) + ' · ' + ago(t.updatedAt));
  row.append(l1, l2);
  row.onclick = () => openThread(t.id);
  return row;
}
let sideTimer = 0;
function sidebarSoon() { clearTimeout(sideTimer); sideTimer = setTimeout(renderSidebar, 120); }

// ---------- threads ----------
async function openThread(id) {
  const t = await desk.invoke('thread:get', id);
  if (!t) return;
  S.current = t;
  renderThread(); syncComposer(); renderSidebar();
  $('input').focus();
}
function newDraft(cwd) {
  const d = S.settings.defaults;
  const engine = d.engine || 'claude';
  S.current = { draft: true, engine, model: d.models[engine] || '', effort: d.efforts[engine] || '', mode: d.mode || 'ask', cwd: cwd || d.cwd || S.settings.folders[0] || '', items: [] };
  renderThread(); syncComposer(); renderSidebar();
  $('input').focus();
}
function summaryOf() { return S.current && !S.current.draft ? S.threads.get(S.current.id) : null; }
function renderHead() {
  const t = S.current;
  $('title').value = t.draft ? '' : (t.title || '');
  $('title').disabled = !!t.draft;
  $('engineBadge').textContent = ENGINE_NAME[t.engine] + ' · ' + modelName(t.engine, t.model);
  $('cwdBtn').textContent = t.cwd ? '📁 ' + t.cwd : '📁 Chọn thư mục làm việc';
  $('cwdBtn').title = t.draft ? 'Đổi thư mục làm việc' : 'Mở thư mục trong Explorer';
  $('pinBtn').classList.toggle('hidden', !!t.draft); $('deleteBtn').classList.toggle('hidden', !!t.draft); $('forkBtn').classList.toggle('hidden', !!t.draft); $('winBtn').classList.toggle('hidden', !!t.draft);
  $('pinBtn').classList.toggle('on', !!t.pinned);
}
function renderThread() {
  const t = S.current;
  renderHead();
  const box = $('msgs'); box.textContent = '';
  S.els = [];
  const welcome = $('welcome');
  if (t.draft) {
    welcome.classList.remove('hidden'); box.classList.add('hidden');
    welcome.textContent = '';
    welcome.append(el('h1', '', 'Hôm nay làm gì?'), el('div', '', 'Chọn thư mục làm việc, công cụ và model ở ô dưới rồi gõ việc cần làm.'));
    const fl = el('div', 'folders');
    for (const f of S.settings.folders.slice(0, 8)) { const b = el('button', f === t.cwd ? 'on' : '', '📁 ' + base(f)); b.title = f; b.onclick = () => { t.cwd = f; renderThread(); }; fl.append(b); }
    const other = el('button', '', '＋ Thư mục khác…'); other.onclick = pickDraftFolder; fl.append(other);
    welcome.append(fl);
    if (t.cwd) { const imp = el('button', 'btn', '⤓ Mở phiên đã làm ngoài AI Desk trong ' + base(t.cwd) + '…'); imp.style.marginTop = '14px'; imp.onclick = () => openImport(t.cwd); welcome.append(imp); }
  } else {
    welcome.classList.add('hidden'); box.classList.remove('hidden');
    t.items.forEach((it, i) => { const e = renderItem(it, i); S.els[i] = e; box.append(e); });
    box.append(workingEl());
  }
  updateRunState();
  scrollBottom(true);
}
async function pickDraftFolder() { const d = await desk.invoke('folder:pick'); if (d) { S.current.cwd = d; if (!S.settings.folders.includes(d)) S.settings.folders.unshift(d); renderThread(); renderSidebar(); } }

// ---------- items ----------
function renderItem(it, i) {
  const wrap = el('div', 'it');
  wrap.dataset.i = i;
  switch (it.k) {
    case 'user': {
      wrap.classList.add('user');
      const b = el('div', 'bubble', it.text);
      if (it.files && it.files.length) b.append(fileChips(it.files, false));
      wrap.append(b);
      if (S.current.engine === 'claude' && it.uuid && !it.shell) {
        const rw = el('button', 'rewind', '↶ Hoàn tác file từ đây'); rw.title = 'Đưa các file Claude đã sửa về như trước tin nhắn này (cuộc trò chuyện giữ nguyên)';
        rw.onclick = () => rewindTo(it.uuid); wrap.append(rw);
      }
      break;
    }
    case 'text': { const d = el('div', 'text'); d.innerHTML = md(it.text); addCopy(d); wrap.append(d); break; }
    case 'think': {
      const d = el('details', 'card think'); const s = el('summary');
      s.append(el('span', 'st', '💭'), el('span', 'tl', 'Suy nghĩ')); d.append(s, el('div', 'card-body', it.text)); wrap.append(d); break;
    }
    case 'tool': wrap.append(toolCard(it)); break;
    case 'perm': wrap.append(permCard(it)); break;
    case 'question': wrap.append(questionCard(it, i)); break;
    case 'plan': {
      const d = el('div', 'plan');
      for (const e of it.entries || []) { const r = el('div', 'pi ' + (e.status || '')); r.append(el('span', 'b', e.status === 'completed' ? '✓' : e.status === 'in_progress' ? '◐' : '○'), el('span', '', e.text)); d.append(r); }
      wrap.append(d); break;
    }
    case 'turn': {
      const d = el('div', 'turn' + (it.error ? ' err' : ''));
      d.textContent = (it.error ? '⚠ ' + it.error : '✓ Xong') + (it.ms ? ' · ' + secs(it.ms) : '') + (it.usage ? ' · ' + it.usage : '');
      wrap.append(d); break;
    }
    case 'err': wrap.append(el('div', 'err', '⚠ ' + it.text)); break;
    case 'notice': wrap.append(el('div', 'notice', it.text)); break;
  }
  return wrap;
}
const TOOL_ICON = { cmd: '❯', edit: '✎', read: '📄', search: '🔍', web: '🌐', agent: '🤖', todo: '☑', other: '⚙' };
function toolCard(it) {
  const d = el('details', 'card');
  const s = el('summary');
  const st = el('span', 'st ' + it.status, it.status === 'running' ? '●' : it.status === 'error' ? '✕' : '✓');
  s.append(st, el('span', '', TOOL_ICON[it.kind] || '⚙'), el('span', 'tl', it.title || it.kind));
  d.append(s);
  const body = el('div', 'card-body');
  if (it.detail && it.kind !== 'edit') body.append(el('pre', '', it.detail));
  if (it.diff) body.append(diffView(it.diff));
  if (it.output) body.append(el('pre', '', it.output));
  if (!body.childNodes.length) body.append(el('div', 'hint', it.status === 'running' ? 'Đang chạy…' : 'Không có nội dung.'));
  d.append(body);
  return d;
}
function diffView(list) {
  const box = el('div', 'diff');
  for (const f of list) {
    box.append(el('div', 'fn', (f.kind === 'add' ? 'Tạo ' : f.kind === 'delete' ? 'Xoá ' : '') + (f.path || '')));
    const lines = [];
    if (f.unified !== undefined) for (const l of String(f.unified).split('\n')) lines.push([l.startsWith('+') && !l.startsWith('+++') ? 'add' : l.startsWith('-') && !l.startsWith('---') ? 'del' : l.startsWith('@@') ? 'hunk' : '', l]);
    else {
      if (f.old) for (const l of String(f.old).split('\n')) lines.push(['del', '- ' + l]);
      if (f.new !== undefined) for (const l of String(f.new).split('\n')) lines.push(['add', '+ ' + l]);
    }
    for (const [c, l] of lines.slice(0, 600)) box.append(el('div', 'ln ' + c, l || ' '));
    if (lines.length > 600) box.append(el('div', 'ln hunk', '… còn ' + (lines.length - 600) + ' dòng'));
  }
  return box;
}
function permCard(it) {
  if (it.choice) {
    const opt = (it.options || []).find((o) => o.id === it.choice);
    const label = it.choice === 'expired' ? 'Hết hạn (lượt đã kết thúc)' : (opt ? opt.label : it.choice);
    return el('div', 'perm done', '🔐 ' + it.title + ' — ' + label);
  }
  const d = el('div', 'perm');
  d.append(el('div', 'ph', '🔐 ' + it.title));
  if (it.diff) d.append(diffView(it.diff));
  if (it.detail) d.append(el('pre', '', it.detail));
  const btns = el('div', 'btns');
  for (const o of it.options || []) {
    const b = el('button', /allow/.test(o.kind) && !/always/.test(o.kind) ? 'allow' : '', o.label);
    b.onclick = () => { btns.querySelectorAll('button').forEach((x) => { x.disabled = true; }); desk.invoke('answer', S.current.id, it.reqId, o.id); };
    btns.append(b);
  }
  d.append(btns);
  return d;
}
// Claude's multiple-choice question: a button per option; the choice is sent as the next message. Answered once any
// message follows it.
function questionCard(it, index) {
  const t = S.current;
  const answered = t.items.slice(index + 1).some((x) => x.k === 'user');
  const d = el('div', 'perm question' + (answered ? ' done' : ''));
  const picks = it.questions.map(() => new Set());
  const sendAnswer = () => {
    const parts = it.questions.map((q, qi) => (it.questions.length > 1 ? (q.header || q.question) + ': ' : '') + [...picks[qi]].join(', ')).filter((x) => !/:\s*$/.test(x) && x);
    if (!parts.length) return toast('Chọn ít nhất một câu trả lời.');
    desk.invoke('send', t.id, { text: parts.join('\n'), files: [] });
  };
  it.questions.forEach((q, qi) => {
    d.append(el('div', 'ph', '❓ ' + q.question));
    const btns = el('div', 'btns');
    for (const o of q.options) {
      const b = el('button', '', o.label); if (o.description) b.title = o.description;
      b.disabled = answered;
      b.onclick = () => {
        if (q.multi) { picks[qi].has(o.label) ? picks[qi].delete(o.label) : picks[qi].add(o.label); b.classList.toggle('allow', picks[qi].has(o.label)); return; }
        picks[qi].clear(); picks[qi].add(o.label);
        btns.querySelectorAll('button').forEach((x) => x.classList.toggle('allow', x === b));
        if (it.questions.length === 1) sendAnswer();
      };
      btns.append(b);
    }
    d.append(btns);
    const desc = q.options.filter((o) => o.description).map((o) => o.label + ': ' + o.description).join('\n');
    if (desc) d.append(el('div', 'hint', desc));
  });
  if (!answered && (it.questions.length > 1 || it.questions.some((q) => q.multi))) { const go = el('button', 'btn primary', 'Gửi câu trả lời'); go.onclick = sendAnswer; d.append(go); }
  if (!answered) d.append(el('div', 'hint', 'Hoặc gõ câu trả lời khác vào ô chat.'));
  return d;
}
function addCopy(container) {
  for (const pre of container.querySelectorAll('pre')) {
    const code = pre.innerText;
    const b = el('button', 'copy', 'Chép');
    b.onclick = () => { navigator.clipboard.writeText(code); b.textContent = 'Đã chép'; setTimeout(() => { b.textContent = 'Chép'; }, 1200); };
    pre.append(b);
  }
}
function fileChips(files, removable) {
  const box = el('div', 'files');
  files.forEach((f, i) => {
    const c = el('span', 'file-chip'); c.title = f;
    if (isImage(f)) { const img = el('img'); img.src = fileUrl(f); c.append(img); }
    c.append(el('span', '', base(f)));
    if (removable) { const x = el('button', '', '✕'); x.onclick = () => { S.files.splice(i, 1); renderChips(); }; c.append(x); }
    else c.onclick = () => desk.invoke('open', f);
    box.append(c);
  });
  return box;
}
function workingEl() {
  const w = el('div', 'working hidden'); w.id = 'working';
  w.append(el('span', 'spin'), el('span', '', 'Đang làm…'));
  return w;
}

// ---------- live events ----------
desk.on('thread:event', (id, ev) => {
  const t = S.current;
  if (!t || t.draft || t.id !== id) return;
  const before = t.items.length;
  Reduce.apply(t, ev);
  if (ev.t === 'turn_done') S.full = true;
  for (let i = before; i < t.items.length; i++) S.dirty.add(i);
  const key = ev.id !== undefined ? ['id', ev.id] : ev.reqId !== undefined ? ['reqId', ev.reqId] : null;
  if (key) for (let i = t.items.length - 1; i >= 0; i--) if (t.items[i][key[0]] === key[1]) { S.dirty.add(i); break; }
  if (ev.t === 'plan') S.dirty.add(t.items.length - 1);
  if (!S.frame) S.frame = setTimeout(flush, 40);
});
function flush() {
  S.frame = 0;
  const t = S.current; if (!t || t.draft) return;
  const near = isNearBottom();
  if (S.full) { S.full = false; S.dirty.clear(); const top = $('scroller').scrollTop; renderThread(); if (!near) $('scroller').scrollTop = top; return; }
  const box = $('msgs'); const working = $('working');
  for (const i of [...S.dirty].sort((a, b) => a - b)) {
    const it = t.items[i]; if (!it) continue;
    const old = S.els[i];
    const fresh = renderItem(it, i);
    if (old && old.firstChild && old.firstChild.tagName === 'DETAILS' && old.firstChild.open && fresh.firstChild.tagName === 'DETAILS') fresh.firstChild.open = true;
    if (old) old.replaceWith(fresh); else box.insertBefore(fresh, working);
    S.els[i] = fresh;
  }
  S.dirty.clear();
  if (near) scrollBottom(true);
}
desk.on('thread:meta', (sum) => {
  S.threads.set(sum.id, sum);
  if (S.current && !S.current.draft && S.current.id === sum.id) {
    Object.assign(S.current, { title: sum.title, model: sum.model, effort: sum.effort, mode: sum.mode, pinned: sum.pinned, chrome: sum.chrome });
    $('modeSel').value = S.current.mode || 'ask';
    renderHead(); updateRunState();
  }
  sidebarSoon();
});
desk.on('debug:open', (id) => { desk.invoke('init').then((r) => { for (const t of r.threads) S.threads.set(t.id, t); openThread(id); }); });
desk.on('shared', (sh) => { S.shared = sh; if (S.current) syncComposer(true); renderUsage(); if (!$('settings').classList.contains('hidden')) renderSettings(); sidebarSoon(); });
function isNearBottom() { const s = $('scroller'); return s.scrollHeight - s.scrollTop - s.clientHeight < 160; }
function scrollBottom(force) { const s = $('scroller'); if (force || isNearBottom()) s.scrollTop = s.scrollHeight; }
let runTimer = 0;
function updateRunState() {
  const sum = summaryOf();
  const running = !!(sum && sum.state === 'running');
  const w = $('working'); if (w) w.classList.toggle('hidden', !running);
  const btn = $('sendBtn');
  const hasText = $('input').value.trim() || S.files.length;
  btn.classList.toggle('stop', running && !hasText);
  btn.textContent = running && !hasText ? '■' : '➤';
  btn.title = running && !hasText ? 'Dừng (Esc)' : running ? 'Gửi thêm (máy đang làm)' : 'Gửi (Enter)';
  clearInterval(runTimer);
  if (running) {
    const start = (S.current.items.filter((i) => i.k === 'user').pop() || {}).at || Date.now();
    const tick = () => { $('runState').textContent = 'Đang làm · ' + secs(Date.now() - start); };
    tick(); runTimer = setInterval(tick, 1000);
  } else $('runState').textContent = '';
}

// ---------- composer ----------
const EFF = { low: 'Suy nghĩ ít', medium: 'Suy nghĩ vừa', high: 'Suy nghĩ kỹ', xhigh: 'Suy nghĩ rất kỹ', max: 'Suy nghĩ tối đa' };
function syncComposer(fromShared) {
  const t = S.current; if (!t) return;
  const engineSel = $('engineSel'), modelSel = $('modelSel'), effortSel = $('effortSel'), modeSel = $('modeSel');
  engineSel.value = t.engine;
  engineSel.disabled = !t.draft;
  engineSel.title = t.draft ? 'Công cụ' : 'Một luồng đã bắt đầu thì giữ công cụ (mở luồng mới để dùng công cụ khác)';
  const models = S.shared.models[t.engine] || [];
  modelSel.textContent = '';
  if (!models.length) { modelSel.append(new Option('Đang tải danh sách model…', t.model || '')); if (!fromShared) desk.invoke('models:refresh', t.engine); }
  for (const m of models) modelSel.append(new Option(m.name, m.id));
  if (t.model && models.length && !models.find((m) => m.id === t.model)) modelSel.append(new Option(t.model, t.model));
  if (!t.model && models.length) t.model = (models.find((m) => m.isDefault) || models[0]).id;
  modelSel.value = t.model || '';
  const m = models.find((x) => x.id === t.model);
  const efforts = (m && m.efforts && m.efforts.length) ? m.efforts : (t.engine === 'agy' ? [] : ['low', 'medium', 'high', 'xhigh', 'max']);
  effortSel.textContent = '';
  effortSel.classList.toggle('hidden', !efforts.length);
  for (const e of efforts) effortSel.append(new Option(EFF[e] || e, e));
  if (efforts.length && !efforts.includes(t.effort)) t.effort = efforts.includes('medium') ? 'medium' : efforts[0];
  effortSel.value = t.effort || '';
  const modes = MODES_FOR[t.engine] || MODES_FOR.agy;
  modeSel.textContent = '';
  for (const m of modes) modeSel.append(new Option(MODE_NAME[m], m));
  if (!modes.includes(t.mode)) t.mode = 'ask';
  modeSel.value = t.mode || 'ask';
  $('chromeBtn').classList.toggle('hidden', t.engine !== 'claude');
  $('chromeBtn').classList.toggle('on', !!t.chrome);
  $('chromeBtn').textContent = t.chrome ? '🌐 Chrome ✓' : '🌐 Chrome';
  renderHead(); renderUsage();
}
async function changeOption(key, value) {
  const t = S.current;
  t[key] = value;
  if (key === 'engine') { const d = S.settings.defaults; t.model = d.models[value] || ''; t.effort = d.efforts[value] || ''; }
  if (key === 'model') { const m = (S.shared.models[t.engine] || []).find((x) => x.id === value); if (m && m.efforts && m.efforts.length && !m.efforts.includes(t.effort)) t.effort = m.efforts.includes('medium') ? 'medium' : m.efforts[0]; }
  if (key === 'engine' && value !== 'claude') t.chrome = false;
  if (!t.draft) await desk.invoke('thread:update', t.id, { model: t.model, effort: t.effort, mode: t.mode, chrome: !!t.chrome });
  syncComposer();
}
function renderChips() { const c = $('chips'); c.textContent = ''; if (S.files.length) c.append(fileChips(S.files, true)); updateRunState(); }
function addFiles(paths) { for (const p of paths) if (p && !S.files.includes(p)) S.files.push(p); renderChips(); $('input').focus(); }
function autosize() { const i = $('input'); i.style.height = 'auto'; i.style.height = Math.min(i.scrollHeight, 320) + 'px'; }
async function send() {
  const t = S.current; if (!t) return;
  const text = $('input').value.trim();
  if (text.startsWith('/') && !S.files.length && runAppCommand(text)) return;
  const shell = /^!\s*(\S[\s\S]*)$/.exec(text);
  if (shell && summaryOf() && summaryOf().state === 'running') return toast('Đợi việc đang chạy xong rồi hãy chạy lệnh !');
  const sum = summaryOf();
  if (!text && !S.files.length) { if (sum && sum.state === 'running') desk.invoke('stop', t.id); return; }
  if (t.draft) {
    if (!t.cwd) { toast('Chọn thư mục làm việc trước.'); return pickDraftFolder(); }
    const created = await desk.invoke('thread:create', { engine: t.engine, model: t.model, effort: t.effort, mode: t.mode, cwd: t.cwd, chrome: !!t.chrome });
    S.threads.set(created.id, created);
    S.settings.defaults = Object.assign(S.settings.defaults, { engine: t.engine, mode: t.mode, cwd: t.cwd });
    S.settings.defaults.models[t.engine] = t.model; if (t.effort) S.settings.defaults.efforts[t.engine] = t.effort;
    if (!S.settings.folders.includes(t.cwd)) S.settings.folders.unshift(t.cwd);
    S.current = await desk.invoke('thread:get', created.id);
    renderThread(); syncComposer(); renderSidebar();
  }
  if (shell) { $('input').value = ''; autosize(); updateSlash(); return desk.invoke('shell', S.current.id, shell[1]); }
  const files = S.files.slice();
  $('input').value = ''; S.files = []; renderChips(); autosize();
  await desk.invoke('send', S.current.id, { text, files });
}

// ---------- settings ----------
function renderSettings() {
  const body = $('settingsBody'); body.textContent = '';
  S.tab = S.tab || 'usage';
  for (const b of document.querySelectorAll('.sheet-nav .tab')) b.classList.toggle('on', b.dataset.tab === S.tab);
  $('sheetTitle').textContent = { usage: 'Mức dùng', accounts: 'Tài khoản', commands: 'Lệnh /' }[S.tab];
  if (S.tab === 'usage') return renderUsagePanel(body);
  if (S.tab === 'commands') return renderCommandsPanel(body);
  const p = S.settings.paths;
  for (const e of ['claude', 'codex', 'agy']) {
    const box = el('div', 'acct');
    const row = el('div', 'row');
    row.append(el('h3', '', ENGINE_NAME[e]));
    const login = el('button', 'btn primary', 'Đăng nhập…'); login.title = 'Mở cửa sổ đăng nhập riêng của ' + ENGINE_NAME[e] + '. Bạn tự đăng nhập ở đó; AI Desk không thấy mật khẩu.';
    login.onclick = () => desk.invoke('terminal', e, 'login').then((ok) => toast(ok ? 'Đã mở cửa sổ đăng nhập. Xong thì bấm Kiểm tra.' : 'Chưa tìm thấy ' + ENGINE_NAME[e]));
    const term = el('button', 'btn', 'Mở terminal'); term.title = 'Mở ' + ENGINE_NAME[e] + ' trong terminal (cho việc AI Desk chưa làm được)';
    term.onclick = () => desk.invoke('terminal', e, 'shell');
    const check = el('button', 'btn', 'Kiểm tra'); check.onclick = () => { toast('Đang kiểm tra ' + ENGINE_NAME[e] + '…'); desk.invoke('models:refresh', e); };
    row.append(login, term, check);
    box.append(row);
    const n = (S.shared.models[e] || []).length;
    box.append(el('div', 'st', (S.shared.accounts[e] ? 'Tài khoản: ' + S.shared.accounts[e] : 'Chưa kiểm tra tài khoản (bấm Kiểm tra)') + ' · ' + n + ' model'));
    const inp = el('input'); inp.value = p[e] || ''; inp.placeholder = 'Đường dẫn tới ' + (e === 'codex' ? 'codex.js hoặc codex.exe' : e + '.exe');
    inp.onchange = async () => { S.settings = await desk.invoke('settings:paths', { [e]: inp.value.trim() }); toast('Đã lưu đường dẫn.'); };
    box.append(inp);
    body.append(box);
  }
  const det = el('button', 'btn', 'Dò lại đường dẫn tự động'); det.onclick = async () => { S.settings = await desk.invoke('settings:detect'); renderSettings(); };
  body.append(det);
  const hint = el('p', 'hint');
  hint.append('Mỗi công cụ dùng tài khoản đã đăng nhập sẵn của nó trên máy này. AI Desk chỉ điều khiển công cụ, không đọc và không lưu mật khẩu hay token.', el('br'),
    'Thiết lập MCP, plugin, skill, CLAUDE.md… của từng công cụ vẫn có hiệu lực như khi dùng trong terminal. Phím F12 mở bảng gỡ lỗi.');
  body.append(hint);
}

// ---------- usage ----------
const USAGE_ORDER = ['claude', 'agy', 'codex'];
const usageLoading = new Set();
function fmtReset(iso) {
  if (!iso) return '';
  const d = new Date(iso); if (isNaN(d)) return '';
  const ms = d - Date.now();
  const time = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  if (ms <= 0) return 'Đã làm mới';
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
  const left = h >= 24 ? Math.floor(h / 24) + ' ngày ' + (h % 24) + ' giờ' : h ? h + ' giờ ' + m + ' phút' : m + ' phút';
  const day = ms < 86400000 && d.getDate() === new Date().getDate() ? 'hôm nay' : d.toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit' });
  return 'Làm mới ' + time + ' ' + day + ' (còn ' + left + ')';
}
function shortLabel(label) { return String(label).replace(/\s*\(.*\)\s*/, '').replace('Phiên hiện tại', 'Phiên').replace('Cả tuần', 'Tuần').replace('Giới hạn ', ''); }
async function loadUsage(engines) {
  for (const e of engines) usageLoading.add(e);
  if (S.tab === 'usage' && !$('settings').classList.contains('hidden')) renderSettings();
  await Promise.all(engines.map((e) => desk.invoke('usage:get', e).catch(() => null).finally(() => usageLoading.delete(e))));
  if (S.tab === 'usage' && !$('settings').classList.contains('hidden')) renderSettings();
}
function renderUsagePanel(body) {
  const top = el('div', 'hint', 'Đọc thẳng từ từng công cụ, không tốn lượt dùng. Tự cập nhật sau mỗi lượt làm việc.');
  const again = el('button', 'btn', 'Làm mới tất cả'); again.style.marginLeft = '10px'; again.onclick = () => loadUsage(USAGE_ORDER);
  top.append(again); body.append(top);
  for (const e of USAGE_ORDER) {
    const u = (S.shared.usage || {})[e];
    const sec = el('div', 'usage-sec');
    const head = el('div', 'uh');
    head.append(el('h3', '', ENGINE_NAME[e]));
    if (u && u.plan) head.append(el('span', 'plan', u.plan));
    head.append(el('span', 'grow'));
    if (usageLoading.has(e)) head.append(el('span', 'when', 'Đang đọc…'));
    else if (u && u.at) head.append(el('span', 'when', 'Cập nhật ' + ago(u.at) + (ago(u.at) === 'vừa xong' ? '' : ' trước')));
    const r = el('button', 'icon-btn', '↻'); r.title = 'Làm mới ' + ENGINE_NAME[e]; r.onclick = () => loadUsage([e]);
    head.append(r);
    sec.append(head);
    if (!u) sec.append(el('div', 'hint', usageLoading.has(e) ? 'Đang đọc mức dùng…' : 'Chưa có số liệu.'));
    else {
      if (u.error) sec.append(el('div', 'uerr', '⚠ ' + u.error));
      for (const row of u.rows || []) {
        const line = el('div', 'urow'); if (row.hint) line.title = row.hint;
        const left = el('div'); left.append(el('div', 'ul', row.label));
        const sub = [row.sub, fmtReset(row.resetsAt)].filter(Boolean).join(' · ');
        if (sub) left.append(el('div', 'us', sub));
        const track = el('div', 'track'); const fill = el('div', 'fill ' + (row.severity || '')); fill.style.width = Math.max(1, Math.min(100, row.used)) + '%'; track.append(fill);
        line.append(left, track, el('div', 'upct ' + (row.severity || ''), row.used + '% đã dùng'));
        sec.append(line);
      }
      for (const n of u.notes || []) sec.append(el('div', 'unote', n));
    }
    body.append(sec);
  }
}
function renderUsage() {
  const bar = $('usageBar'); bar.textContent = '';
  const e = S.current && S.current.engine;
  const u = e && (S.shared.usage || {})[e];
  if (!u || !u.rows || !u.rows.length) { bar.classList.add('hidden'); return; }
  bar.append(el('span', '', ENGINE_NAME[e] + (u.plan ? ' ' + u.plan : '')));
  for (const row of u.rows) {
    const s = el('span', row.severity === 'normal' ? '' : row.severity, shortLabel(row.label) + ' ' + row.used + '%');
    s.title = row.label + (row.resetsAt ? ' · ' + fmtReset(row.resetsAt) : '');
    const mini = el('span', 'mini'); const i = el('i', row.severity || ''); i.style.width = Math.max(2, Math.min(100, row.used)) + '%'; mini.append(i); s.append(mini);
    bar.append(s);
  }
  bar.title = 'Bấm để xem chi tiết mức dùng';
  bar.classList.remove('hidden');
}

// ---------- slash commands ----------
const EFFORT_ALIAS = { low: 'low', it: 'low', 'ít': 'low', medium: 'medium', vua: 'medium', 'vừa': 'medium', high: 'high', ky: 'high', 'kỹ': 'high', xhigh: 'xhigh', max: 'max' };
const MODE_ALIAS = { ask: 'ask', hoi: 'ask', 'hỏi': 'ask', edits: 'edits', sua: 'edits', 'sửa': 'edits', plan: 'plan', kehoach: 'plan', auto: 'auto', tudong: 'auto', all: 'all', tatca: 'all' };
const MODE_NAME = { ask: 'Hỏi trước khi làm', edits: 'Tự sửa file, hỏi lệnh', plan: 'Chỉ lập kế hoạch', auto: 'Tự động (AI tự xét an toàn)', all: 'Tự duyệt tất cả' };
// Antigravity's ACP server offers no auto mode; Codex's auto is its auto review.
const MODES_FOR = { claude: ['ask', 'edits', 'plan', 'auto', 'all'], codex: ['ask', 'edits', 'plan', 'auto', 'all'], agy: ['ask', 'edits', 'plan', 'all'] };
function picker(id) { const s = $(id); s.focus(); try { s.showPicker(); } catch {} }
const APP_COMMANDS = [
  { name: 'new', description: 'Luồng mới, cùng thư mục, công cụ và model', run: () => newDraftLike() },
  { name: 'clear', description: 'Bắt đầu lại với ngữ cảnh trống: mở luồng mới cùng thư mục, công cụ, model', run: () => newDraftLike() },
  { name: 'model', hint: '[tên model]', description: 'Đổi model của luồng này (không ghi tên: mở danh sách)', run: (a) => {
    if (!a) return picker('modelSel');
    const list = S.shared.models[S.current.engine] || []; const q = a.toLowerCase();
    const m = list.find((x) => x.id.toLowerCase() === q) || list.find((x) => x.name.toLowerCase() === q) || list.find((x) => x.id.toLowerCase().includes(q) || x.name.toLowerCase().includes(q));
    if (!m) return toast('Không thấy model "' + a + '" trong ' + ENGINE_NAME[S.current.engine]);
    changeOption('model', m.id); toast('Model: ' + m.name);
  } },
  { name: 'effort', hint: '[low|medium|high|xhigh|max]', description: 'Đổi mức suy nghĩ', run: (a) => {
    if (S.current.engine === 'agy') return toast('Antigravity: mức suy nghĩ nằm trong tên model (chọn bản Low/Medium/High/XHigh).');
    if (!a) return picker('effortSel');
    const v = EFFORT_ALIAS[a.toLowerCase()]; if (!v) return toast('Mức không hợp lệ: ' + a);
    changeOption('effort', v); toast('Mức suy nghĩ: ' + (EFF[v] || v));
  } },
  { name: 'mode', hint: '[hoi|sua|kehoach|tudong|tatca]', description: 'Đổi chế độ quyền: hỏi trước / tự sửa file / chỉ lập kế hoạch / tự động / tự duyệt tất cả', run: (a) => {
    if (!a) return picker('modeSel');
    const v = MODE_ALIAS[a.toLowerCase().replace(/\s/g, '')]; if (!v) return toast('Chế độ không hợp lệ: ' + a);
    changeOption('mode', v); toast('Chế độ: ' + MODE_NAME[v]);
  } },
  { name: 'usage', description: 'Xem mức dùng của Claude Code, Antigravity, Codex', run: () => openSettings('usage') },
  { name: 'rename', hint: '<tên mới>', description: 'Đổi tên luồng', run: (a) => {
    if (S.current.draft) return toast('Luồng chưa bắt đầu.');
    if (!a) { $('title').focus(); $('title').select(); return; }
    desk.invoke('thread:update', S.current.id, { title: a });
  } },
  { name: 'pin', description: 'Ghim hoặc bỏ ghim luồng', run: () => { if (!S.current.draft) $('pinBtn').click(); } },
  { name: 'status', description: 'Thông tin luồng: công cụ, model, mức suy nghĩ, chế độ, thư mục, phiên, tài khoản', run: () => {
    const t = S.current; const acc = (S.shared.accounts || {})[t.engine] || '';
    toast([ENGINE_NAME[t.engine] + (acc ? ' · ' + acc : ''), 'Model: ' + (t.model || 'mặc định') + (t.effort ? ' · suy nghĩ ' + (EFF[t.effort] || t.effort) : ''), 'Chế độ: ' + (MODE_NAME[t.mode] || t.mode), 'Thư mục: ' + (t.cwd || ''), 'Phiên: ' + (t.engineSession || 'chưa có')].join(String.fromCharCode(10)), 9000);
  } },
  { name: 'window', description: 'Mở luồng này ở cửa sổ riêng để xem song song (Win + ← / → để xếp cạnh nhau)', run: () => { if (!S.current.draft) desk.invoke('window:open', S.current.id); } },
  { name: 'fork', description: 'Tách nhánh: bản sao luồng này để thử hướng khác (luồng gốc giữ nguyên)', run: () => forkThread() },
  { name: 'rewind', description: 'Claude: đưa file về như trước tin nhắn gần nhất (hoặc bấm ↶ dưới một tin nhắn)', run: () => {
    if (S.current.engine !== 'claude') return toast('Hoàn tác file chỉ có với Claude Code.');
    const last = [...S.current.items].reverse().find((x) => x.k === 'user' && x.uuid && !x.shell);
    if (!last) return toast('Chưa có tin nhắn nào có điểm lưu file.');
    rewindTo(last.uuid);
  } },
  { name: 'stop', description: 'Dừng việc đang chạy', run: () => { if (!S.current.draft) desk.invoke('stop', S.current.id); } },
  { name: 'login', description: 'Mở cửa sổ đăng nhập của công cụ đang dùng', run: () => desk.invoke('terminal', S.current.engine, 'login') },
  { name: 'terminal', description: 'Mở công cụ đang dùng trong terminal', run: () => desk.invoke('terminal', S.current.engine, 'shell') },
  { name: 'help', description: 'Xem tất cả lệnh /', run: () => openSettings('commands') },
];
const SRC_NAME = { app: 'AI Desk', claude: 'Claude Code', agy: 'Antigravity', codex: 'Codex', file: 'file' };
function commandsFor(engine) {
  const own = new Set(APP_COMMANDS.map((c) => c.name));
  const list = APP_COMMANDS.map((c) => Object.assign({ src: 'app' }, c));
  for (const c of (S.shared.commands || {})[engine] || []) if (!own.has(c.name)) list.push({ name: c.name, hint: c.hint, description: c.description, src: engine });
  return list;
}
const slash = { items: [], index: 0, open: false };
// "@" before the caret: file list of the thread's folder.
let fileIndex = { cwd: '', list: [], loading: false };
function updateAt(box) {
  const input = $('input');
  const before = input.value.slice(0, input.selectionStart);
  const m = /(^|\s)@([^\s@]*)$/.exec(before);
  if (!m || !S.current || !S.current.cwd) return false;
  if (fileIndex.cwd !== S.current.cwd) {
    fileIndex = { cwd: S.current.cwd, list: [], loading: true };
    desk.invoke('files:list', S.current.cwd).then((list) => { if (fileIndex.cwd === S.current.cwd) { fileIndex.list = list || []; fileIndex.loading = false; updateSlash(); } });
  }
  const q = m[2].toLowerCase().replace(/\\/g, '/');
  const scored = [];
  for (const f of fileIndex.list) {
    const lf = f.toLowerCase(); const name = lf.slice(lf.lastIndexOf('/') + 1);
    const s = !q ? 2 : name.startsWith(q) ? 0 : name.includes(q) ? 1 : lf.includes(q) ? 2 : -1;
    if (s >= 0) scored.push([s, f]);
    if (scored.length > 4000) break;
  }
  scored.sort((a, b) => a[0] - b[0] || a[1].length - b[1].length);
  slash.items = scored.slice(0, 60).map(([, f]) => ({ file: f, name: f, description: '', src: 'file' }));
  slash.index = Math.min(slash.index, Math.max(0, slash.items.length - 1));
  slash.at = { start: before.length - m[2].length - 1, end: input.selectionStart };
  box.textContent = '';
  if (!slash.items.length) box.append(el('div', 'empty', fileIndex.loading ? 'Đang đọc danh sách file…' : 'Không có file khớp.'));
  slash.items.forEach((c, i) => {
    const row = el('div', 'cmd' + (i === slash.index ? ' on' : ''));
    const cut = c.file.lastIndexOf('/');
    const n = el('span', 'cn', c.file.slice(cut + 1)); row.append(n, el('span', 'cs', 'file'), el('span', 'cd', cut > 0 ? c.file.slice(0, cut) : '(thư mục gốc)'));
    row.title = c.file;
    row.onmousedown = (e) => { e.preventDefault(); chooseSlash(c); };
    box.append(row);
  });
  box.classList.remove('hidden'); slash.open = true;
  const on = box.querySelector('.cmd.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  return true;
}
function updateSlash() {
  const box = $('slash');
  const v = $('input').value;
  $('composer').classList.toggle('shellmode', /^!/.test(v));
  if (updateAt(box)) return;
  const m = /^\/(\S*)$/.exec(v);
  if (!m || !S.current) { box.classList.add('hidden'); slash.open = false; return; }
  const q = m[1].toLowerCase();
  const scored = [];
  for (const c of commandsFor(S.current.engine)) {
    const n = c.name.toLowerCase();
    const s = n.startsWith(q) ? 0 : n.includes(q) ? 1 : (c.description || '').toLowerCase().includes(q) ? 2 : -1;
    if (s >= 0) scored.push([s, c]);
  }
  scored.sort((a, b) => a[0] - b[0] || (a[1].src === 'app' ? 0 : 1) - (b[1].src === 'app' ? 0 : 1) || a[1].name.localeCompare(b[1].name));
  slash.items = scored.slice(0, 80).map((x) => x[1]);
  slash.index = Math.min(slash.index, Math.max(0, slash.items.length - 1));
  box.textContent = '';
  if (!slash.items.length) box.append(el('div', 'empty', 'Không có lệnh khớp. Enter để gửi nguyên văn cho ' + ENGINE_NAME[S.current.engine] + '.'));
  slash.items.forEach((c, i) => {
    const row = el('div', 'cmd' + (i === slash.index ? ' on' : ''));
    const n = el('span', 'cn', '/' + c.name); if (c.hint) n.append(el('span', 'ch', ' ' + c.hint));
    row.append(n, el('span', 'cs', SRC_NAME[c.src]), el('span', 'cd', c.description || ''));
    row.title = c.description || '';
    row.onmousedown = (e) => { e.preventDefault(); chooseSlash(c); };
    box.append(row);
  });
  box.classList.remove('hidden'); slash.open = true;
  const on = box.querySelector('.cmd.on'); if (on) on.scrollIntoView({ block: 'nearest' });
}
function chooseSlash(c) {
  const input = $('input');
  if (c.file) {
    const v = input.value; const ins = '@' + c.file + ' ';
    input.value = v.slice(0, slash.at.start) + ins + v.slice(slash.at.end);
    const pos = slash.at.start + ins.length; input.setSelectionRange(pos, pos);
    $('slash').classList.add('hidden'); slash.open = false; input.focus(); autosize(); return;
  }
  if (c.hint) { input.value = '/' + c.name + ' '; updateSlash(); input.focus(); autosize(); return; }
  input.value = '/' + c.name; $('slash').classList.add('hidden'); slash.open = false; send();
}
function slashKey(e) {
  if (!slash.open) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = slash.items.length; if (n) slash.index = (slash.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; updateSlash(); return true; }
  if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { if (!slash.items.length) return false; e.preventDefault(); chooseSlash(slash.items[slash.index]); return true; }
  if (e.key === 'Escape') { e.preventDefault(); $('slash').classList.add('hidden'); slash.open = false; return true; }
  return false;
}
// An AI Desk command typed in full (with or without arguments) runs here; any other /command goes to the engine.
function runAppCommand(text) {
  const m = /^\/(\S+)\s*([\s\S]*)$/.exec(text);
  if (!m) return false;
  const c = APP_COMMANDS.find((x) => x.name === m[1].toLowerCase());
  if (!c) return false;
  $('input').value = ''; autosize(); updateRunState();
  c.run(m[2].trim());
  return true;
}
function newDraftLike() {
  const t = S.current;
  newDraft(t.cwd);
  Object.assign(S.current, { engine: t.engine, model: t.model, effort: t.effort, mode: t.mode });
  syncComposer(); renderUsage();
}
function renderCommandsPanel(body) {
  body.append(el('div', 'hint', 'Gõ / trong ô chat để hiện danh sách; ↑ ↓ để chọn, Enter hoặc Tab để dùng. Lệnh của AI Desk chạy ngay trong app; lệnh của công cụ được gửi cho công cụ đó (giống gõ trong terminal).'));
  const groups = [['app', APP_COMMANDS], ['claude', (S.shared.commands || {}).claude || []], ['agy', (S.shared.commands || {}).agy || []]];
  for (const [src, list] of groups) {
    body.append(el('h4', '', SRC_NAME[src] + ' (' + list.length + ')'));
    const table = el('table', 'cmd-table');
    for (const c of list) {
      const tr = el('tr'); const d = el('td'); const cl = el('div', 'clamp', c.description || ''); cl.title = c.description || ''; d.append(cl);
      tr.append(el('td', '', '/' + c.name + (c.hint ? ' ' + c.hint : '')), d); table.append(tr);
    }
    if (!list.length) { const tr = el('tr'); tr.append(el('td', '', ''), el('td', '', 'Chưa có (mở một luồng ' + SRC_NAME[src] + ' để công cụ gửi danh sách).')); table.append(tr); }
    body.append(table);
  }
  body.append(el('p', 'hint', 'Codex: chưa có danh sách lệnh / qua chế độ này; dùng các lệnh của AI Desk.'));
}
function openSettings(tab) {
  S.tab = tab || S.tab || 'usage';
  $('settings').classList.remove('hidden');
  renderSettings();
  if (S.tab === 'usage') loadUsage(USAGE_ORDER);
}

// ---------- branch and rewind ----------
async function forkThread() {
  const t = S.current; if (!t || t.draft) return;
  if (summaryOf() && summaryOf().state === 'running') return toast('Đợi luồng làm xong lượt này rồi hãy tách nhánh.');
  try { const sum = await desk.invoke('thread:fork', t.id); S.threads.set(sum.id, sum); renderSidebar(); openThread(sum.id); toast('Đã tách nhánh. Luồng gốc giữ nguyên.'); }
  catch (e) { toast('Không tách được: ' + String(e.message || e).replace(/^Error invoking remote method [^:]+: (Error: )?/, '')); }
}
async function rewindTo(uuid) {
  const t = S.current;
  const clean = (e) => String(e.message || e).replace(/^Error invoking remote method [^:]+: (Error: )?/, '');
  let r;
  try { r = await desk.invoke('rewind', t.id, uuid, true); } catch (e) { return toast('Không hoàn tác được: ' + clean(e)); }
  if (!r || r.canRewind === false) return toast('Không hoàn tác được' + (r && r.error ? ': ' + r.error : ': tin nhắn này không có điểm lưu file.'));
  const files = r.filesChanged || [];
  if (!files.length) return toast('Từ tin nhắn này tới giờ Claude chưa sửa file nào.');
  if (!window.confirm('Đưa ' + files.length + ' file về như trước tin nhắn này?\n\n' + files.slice(0, 15).join('\n') + (files.length > 15 ? '\n…' : '') + '\n\nCuộc trò chuyện giữ nguyên. Thay đổi bạn tự làm trên các file này sau đó cũng mất.')) return;
  try { await desk.invoke('rewind', t.id, uuid, false); toast('Đã đưa ' + files.length + ' file về.'); } catch (e) { toast('Không hoàn tác được: ' + clean(e)); }
}

// ---------- sessions started outside AI Desk ----------
async function openImport(cwd) {
  $('importTitle').textContent = 'Phiên trong ' + base(cwd);
  const list = $('importList'); list.textContent = '';
  list.append(el('div', 'hint', 'Đang tìm phiên của Claude Code, Codex và Antigravity…'));
  $('importModal').classList.remove('hidden');
  const sessions = await desk.invoke('sessions:list', cwd);
  list.textContent = '';
  if (!sessions.length) list.append(el('div', 'hint', 'Không có phiên nào trong thư mục này.'));
  for (const s of sessions) {
    const row = el('div', 'imp');
    const txt = el('div', 'it-t'); txt.append(el('div', '', s.title), el('div', '', new Date(s.updatedAt).toLocaleString('vi-VN') + ' · ' + ago(s.updatedAt) + (ago(s.updatedAt) === 'vừa xong' ? '' : ' trước')));
    const b = el('button', s.inDesk ? 'btn' : 'btn primary', s.inDesk ? 'Đã có, mở' : 'Mở');
    b.onclick = async () => {
      b.disabled = true; b.textContent = 'Đang mở…';
      try {
        const sum = await desk.invoke('sessions:import', s, cwd);
        S.threads.set(sum.id, sum); if (!S.settings.folders.includes(cwd)) S.settings.folders.unshift(cwd);
        $('importModal').classList.add('hidden'); openThread(sum.id);
      } catch (e) { b.disabled = false; b.textContent = 'Mở'; toast('Không mở được: ' + (e.message || e)); }
    };
    row.append(el('span', 'eng', { claude: 'Claude', codex: 'Codex', agy: 'Antigravity' }[s.engine]), txt, b);
    list.append(row);
  }
}

// ---------- wiring ----------
function wire() {
  $('newThread').onclick = () => newDraft();
  $('addFolder').onclick = async () => { const d = await desk.invoke('folder:pick'); if (d) { if (!S.settings.folders.includes(d)) S.settings.folders.unshift(d); renderSidebar(); newDraft(d); } };
  $('search').oninput = (e) => { S.filter = e.target.value.trim().toLowerCase(); renderSidebar(); };
  $('openSettings').onclick = () => openSettings('accounts');
  $('openUsage').onclick = () => openSettings('usage');
  $('usageBar').onclick = () => openSettings('usage');
  for (const b of document.querySelectorAll('.sheet-nav .tab')) b.onclick = () => openSettings(b.dataset.tab);
  $('closeSettings').onclick = () => $('settings').classList.add('hidden');
  $('closeImport').onclick = () => $('importModal').classList.add('hidden');
  $('importModal').onclick = (e) => { if (e.target.id === 'importModal') $('importModal').classList.add('hidden'); };
  $('settings').onclick = (e) => { if (e.target.id === 'settings') $('settings').classList.add('hidden'); };
  $('cwdBtn').onclick = () => { if (S.current.draft) pickDraftFolder(); else desk.invoke('open', S.current.cwd); };
  $('title').onchange = () => { if (!S.current.draft) desk.invoke('thread:update', S.current.id, { title: $('title').value.trim() || 'Luồng mới' }); };
  $('title').onkeydown = (e) => { if (e.key === 'Enter') $('input').focus(); };
  $('forkBtn').onclick = () => forkThread();
  $('winBtn').onclick = () => { if (!S.current.draft) desk.invoke('window:open', S.current.id); };
  $('pinBtn').onclick = () => { S.current.pinned = !S.current.pinned; desk.invoke('thread:update', S.current.id, { pinned: S.current.pinned }); renderHead(); };
  $('deleteBtn').onclick = async () => {
    if (!window.confirm('Xoá luồng "' + (S.current.title || 'Luồng mới') + '" khỏi AI Desk?\n(Phiên trong công cụ gốc vẫn còn.)')) return;
    const cwd = S.current.cwd;
    await desk.invoke('thread:delete', S.current.id); S.threads.delete(S.current.id); newDraft(cwd);
  };
  $('engineSel').onchange = (e) => changeOption('engine', e.target.value);
  $('modelSel').onchange = (e) => changeOption('model', e.target.value);
  $('effortSel').onchange = (e) => changeOption('effort', e.target.value);
  $('modeSel').onchange = (e) => changeOption('mode', e.target.value);
  $('sendBtn').onclick = send;
  $('chromeBtn').onclick = () => changeOption('chrome', !S.current.chrome);
  $('attachBtn').onclick = async () => addFiles(await desk.invoke('files:pick'));
  const input = $('input');
  input.oninput = () => { autosize(); updateRunState(); updateSlash(); };
  input.onclick = () => updateSlash();
  input.onblur = () => setTimeout(() => { $('slash').classList.add('hidden'); slash.open = false; }, 150);
  input.onkeydown = (e) => {
    if (!e.isComposing && slashKey(e)) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
    if (e.key === 'Escape') { const sum = summaryOf(); if (sum && sum.state === 'running') desk.invoke('stop', S.current.id); }
  };
  input.onpaste = async (e) => {
    const items = [...((e.clipboardData && e.clipboardData.items) || [])];
    const files = items.filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter(Boolean);
    if (!files.length) return;
    e.preventDefault();
    for (const f of files) {
      const p = desk.pathForFile(f);
      if (p) { addFiles([p]); continue; }
      const buf = new Uint8Array(await f.arrayBuffer()); let bin = '';
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      addFiles([await desk.invoke('paste:image', btoa(bin), (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg'))]);
    }
  };
  let depth = 0;
  window.addEventListener('dragenter', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { depth++; $('drop').classList.remove('hidden'); } });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) $('drop').classList.add('hidden'); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault(); depth = 0; $('drop').classList.add('hidden');
    addFiles([...(e.dataTransfer.files || [])].map((f) => desk.pathForFile(f)).filter(Boolean));
  });
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if (a) { e.preventDefault(); desk.invoke('open', a.getAttribute('href')); }
  });
  document.addEventListener('keydown', (e) => { if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newDraft(); } });
  const side = $('side'); const w = Number(localStorage.getItem('sideW')); if (w) side.style.width = w + 'px';
  $('resizer').onmousedown = (e) => {
    const x0 = e.clientX, w0 = side.offsetWidth;
    const move = (ev) => { side.style.width = Math.min(480, Math.max(200, w0 + ev.clientX - x0)) + 'px'; };
    const up = () => { localStorage.setItem('sideW', side.offsetWidth); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  };
  setInterval(sidebarSoon, 60000);
}

(async function init() {
  const r = await desk.invoke('init');
  S.settings = r.settings; S.shared = r.shared;
  for (const t of r.threads) S.threads.set(t.id, t);
  wire();
  renderSidebar();
  const open = new URLSearchParams(location.search).get('open');
  // A window for one thread: no thread list, so two fit side by side.
  if (new URLSearchParams(location.search).get('solo')) document.body.classList.add('solo');
  if (open && S.threads.has(open)) openThread(open); else newDraft();
  if (open === 'settings') openSettings('accounts');
  if (open === 'usage') openSettings('usage');
  if (open === 'commands') openSettings('commands');
  if (open === 'slash') { $('input').value = '/'; updateSlash(); }
  if (open === 'import' || open === 'import-open') { const f = S.settings.folders.find((x) => /scratch$/i.test(x)) || S.settings.folders[0]; openImport(f); if (open === 'import-open') setTimeout(() => { const b = document.querySelector('#importList .btn'); if (b) b.click(); }, 6000); }
  if (open === 'at') { newDraft('D:/AI_DESK'); $('input').value = 'xem @main'; $('input').focus(); $('input').setSelectionRange(9, 9); updateSlash(); setTimeout(updateSlash, 1500); }
})();
