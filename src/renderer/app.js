// HARU AI window: sidebar, chat view, composer. Pages, dialogs and settings are in pages.js. Talks to the main process
// only through window.desk. Every visible string goes through tr() (shared/i18n.js): the key is the Vietnamese text.
const $ = (id) => document.getElementById(id);
const tr = (...a) => I18n.tr(...a);
const ENGINE_NAME = { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity' };
const ENGINE_SHORT = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity' };
const S = { settings: null, shared: { models: {}, accounts: {}, usage: {} }, threads: new Map(), current: null, files: [],
  collapsed: new Set(JSON.parse(localStorage.getItem('collapsedGroups') || '[]')), dirty: new Set(), full: false, frame: 0, els: [],
  view: 'chat', page: null, hist: [], histAt: -1 };

// ---------- helpers ----------
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function base(p) { return String(p || '').split(/[\\/]/).filter(Boolean).pop() || p; }
function fileUrl(p) { return 'file:///' + encodeURI(String(p).replace(/\\/g, '/')).replace(/#/g, '%23'); }
function isImage(p) { return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(p); }
function ago(ts) {
  const s = (Date.now() - (ts || 0)) / 1000;
  if (s < 60) return tr('vừa xong');
  if (s < 3600) return tr('{0} phút trước', Math.floor(s / 60));
  if (s < 86400) return tr('{0} giờ trước', Math.floor(s / 3600));
  return tr('{0} ngày trước', Math.floor(s / 86400));
}
function secs(ms) { const s = Math.round(ms / 1000); return s < 60 ? tr('{0} giây', s) : tr('{0} phút {1} giây', Math.floor(s / 60), s % 60); }
function toast(msg, ms) { const x = $('toast'); x.textContent = msg; x.classList.remove('hidden'); clearTimeout(toast.h); toast.h = setTimeout(() => x.classList.add('hidden'), ms || 2600); }
function cleanErr(e) { return String((e && e.message) || e).replace(/^Error invoking remote method [^:]+: (Error: )?/, ''); }
marked.use({ gfm: true, breaks: true, renderer: { html(token) { return esc(token.text || token.raw || ''); } } });
function md(text) { try { return marked.parse(text || ''); } catch { return esc(text || ''); } }
function modelName(engine, id) { const m = (S.shared.models[engine] || []).find((x) => x.id === id); return m ? m.name : (id || tr('mặc định')); }

// Line icons (24x24, stroke): drawn here so no icon font or file is needed.
const ICONS = {
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  plus: 'M12 5v14M5 12h14', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  folder: 'M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z',
  box: 'M4 7.5 12 3.5l8 4v9l-8 4-8-4zM4 7.5l8 4 8-4M12 11.5v9', clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5V12l3 2',
  chart: 'M5 20v-6M12 20V8M19 20V4M3 20h18', plug: 'M9 3v5M15 3v5M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0zM12 17v4',
  dots: 'M5 12h.01M12 12h.01M19 12h.01', sidebar: 'M4 5h16v14H4zM10 5v14', left: 'M15 18l-6-6 6-6', right: 'M9 18l6-6-6-6',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z',
  share: 'M12 15V3M7 8l5-5 5 5M5 13v6.5A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V13',
  pin: 'M12 16v5M8 3h8l-1.2 6 3.2 3.5H6L9.2 9z', branch: 'M6 4v12M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 8c0 5-4 6-12 8',
  window: 'M3 5h18v14H3zM3 9h18', trash: 'M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13', mic: 'M9 4.5a3 3 0 0 1 6 0V11a3 3 0 0 1-6 0zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21',
  send: 'M12 19V5M5.5 11.5 12 5l6.5 6.5', stop: 'M7 7h10v10H7z', down: 'M12 4v12M7 11l5 5 5-5M5 20h14', chevron: 'M7 10l5 5 5-5',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4', image: 'M3 5h18v14H3zM8 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 16l-5-5-9 8', clip: 'M12 5v14M5 12h14',
  open: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
};
function icon(name, size) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size || 18); s.setAttribute('height', size || 18); s.setAttribute('class', 'svg');
  const p = document.createElementNS(ns, 'path'); p.setAttribute('d', ICONS[name] || ICONS.dots); s.append(p);
  return s;
}
function setIcon(id, name, size) { const b = $(id); b.textContent = ''; b.append(icon(name, size)); }

// Static text in index.html: data-tr (text), data-tr-title, data-tr-ph.
function applyStatic() {
  document.documentElement.lang = I18n.getLang();
  for (const e of document.querySelectorAll('[data-tr]')) e.textContent = tr(e.dataset.tr);
  for (const e of document.querySelectorAll('[data-tr-title]')) e.title = tr(e.dataset.trTitle);
  $('input').placeholder = tr('Hỏi hoặc giao việc…  (Enter gửi · Shift+Enter xuống dòng · / lệnh · @ file · ! chạy lệnh · kéo thả hoặc dán ảnh/tệp)');
  $('searchInput').placeholder = tr('Tìm trong tên và nội dung các luồng…');
  $('title').placeholder = tr('Luồng mới');
  $('exportBtn').textContent = ''; $('exportBtn').append(icon('share', 15), el('span', '', tr('Xuất')));
}

// ---------- background ----------
function applyBackground() {
  const b = (S.settings && S.settings.bg) || {};
  const bg = $('bg');
  const mode = b.mode || 'default';
  document.body.classList.toggle('has-bg', mode !== 'none');
  bg.style.backgroundImage = mode === 'none' ? 'none' : mode === 'custom' && b.path ? 'url("' + fileUrl(b.path) + '")' : 'url("bg/default.jpg")';
  document.documentElement.style.setProperty('--veil', String(b.dim === undefined ? 0.5 : b.dim));
}

// ---------- navigation (back / forward between threads and pages) ----------
function pushHist(entry) {
  const cur = S.hist[S.histAt];
  if (cur && JSON.stringify(cur) === JSON.stringify(entry)) return;
  S.hist = S.hist.slice(0, S.histAt + 1); S.hist.push(entry); if (S.hist.length > 60) S.hist.shift();
  S.histAt = S.hist.length - 1; updateNavButtons();
}
function updateNavButtons() { $('navBack').disabled = S.histAt <= 0; $('navFwd').disabled = S.histAt >= S.hist.length - 1; }
function goHist(step) {
  const i = S.histAt + step; const e = S.hist[i]; if (!e) return;
  S.histAt = i; updateNavButtons();
  if (e.view === 'thread' && S.threads.has(e.id)) openThread(e.id, true);
  else if (e.view === 'draft') newDraft(e.cwd, true);
  else if (e.view === 'page') showPage(e.name, e.arg, true);
}
function showChat() { S.view = 'chat'; $('chatView').classList.remove('hidden'); $('pageView').classList.add('hidden'); renderHead(); }

// ---------- sidebar ----------
// The items under New; the owner can hide some (Settings → Appearance and language).
const NAV = [
  { id: 'new', icon: 'plus', label: 'Luồng mới', run: () => newDraft() },
  { id: 'search', icon: 'search', label: 'Tìm kiếm', run: () => openSearch() },
  { id: 'projects', icon: 'folder', label: 'Dự án', run: () => showPage('projects') },
  { id: 'artifacts', icon: 'box', label: 'Artifacts', run: () => { ART.list = null; showPage('artifacts'); } },
  { id: 'scheduled', icon: 'clock', label: 'Việc hẹn giờ', run: () => { TASKS.list = null; showPage('scheduled'); } },
  { id: 'usage', icon: 'chart', label: 'Mức dùng và chi phí', run: () => showPage('usage') },
  { id: 'plugins', icon: 'plug', label: 'Plugin', run: () => showPage('plugins') },
  { id: 'connections', icon: 'link', label: 'Kết nối', run: () => showPage('connections') },
  { id: 'more', icon: 'dots', label: 'Thêm', run: (e) => openMoreMenu(e.currentTarget) },
];
function renderNav() {
  const box = $('sideNav'); box.textContent = '';
  const hidden = new Set(((S.settings.ui || {}).hiddenNav) || []);
  for (const n of NAV) {
    if (hidden.has(n.id) && n.id !== 'new' && n.id !== 'more') continue;
    const b = el('button', 'nav-item' + (S.view === 'page' && S.page && S.page.name === n.id ? ' on' : ''));
    b.append(icon(n.icon), el('span', '', tr(n.label)));
    b.onclick = (e) => n.run(e);
    box.append(b);
  }
}
function dayStart(ts) { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }
function groups() {
  const list = [...S.threads.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const out = [];
  const pinned = list.filter((t) => t.pinned);
  if (pinned.length) out.push({ key: '__pinned', name: tr('Đã ghim'), threads: pinned });
  const today = dayStart(Date.now()); const DAY = 86400000;
  const byKey = new Map();
  for (const t of list) {
    if (t.pinned) continue;
    const d = dayStart(t.updatedAt || 0);
    let key, name;
    if (d >= today) { key = 'today'; name = tr('Hôm nay'); }
    else if (d >= today - DAY) { key = 'yesterday'; name = tr('Hôm qua'); }
    else if (d >= today - 7 * DAY) { key = 'd' + d; name = new Date(d).toLocaleDateString(I18n.locale(), { weekday: 'short', day: 'numeric', month: 'short' }); }
    else if (d >= today - 30 * DAY) { key = 'month'; name = tr('30 ngày qua'); }
    else { key = 'older'; name = tr('Cũ hơn'); }
    if (!byKey.has(key)) { const g = { key, name, threads: [] }; byKey.set(key, g); out.push(g); }
    byKey.get(key).threads.push(t);
  }
  return out;
}
function renderSidebar() {
  renderNav();
  const box = $('threadList'); box.textContent = '';
  const gs = groups();
  if (!gs.length) box.append(el('div', 'side-empty', tr('Chưa có luồng nào. Bấm Luồng mới để bắt đầu.')));
  for (const g of gs) {
    const head = el('div', 'group-head');
    head.append(el('span', 'name', g.name), el('span', 'arrow', S.collapsed.has(g.key) ? '›' : '⌄'));
    head.onclick = () => { S.collapsed.has(g.key) ? S.collapsed.delete(g.key) : S.collapsed.add(g.key); localStorage.setItem('collapsedGroups', JSON.stringify([...S.collapsed])); renderSidebar(); };
    box.append(head);
    if (S.collapsed.has(g.key)) continue;
    for (const t of g.threads) box.append(threadRow(t));
  }
  renderAccount();
}
function threadRow(t) {
  const active = S.view === 'chat' && S.current && S.current.id === t.id;
  const row = el('div', 'thread' + (active ? ' active' : ''));
  const l1 = el('div', 't1');
  if (t.attention) l1.append(el('span', 'dot att')); else if (t.state === 'running') l1.append(el('span', 'dot run'));
  l1.append(el('span', 'tt', t.title || tr('Luồng mới')));
  const more = el('button', 'row-menu'); more.append(icon('dots', 16)); more.title = tr('Tuỳ chọn luồng');
  more.onclick = (e) => { e.stopPropagation(); openThreadMenu(more, t.id); };
  l1.append(more);
  const status = t.attention ? tr('Chờ bạn cho phép') : t.state === 'running' ? tr('Đang làm') : '';
  const l2 = el('div', 't2', [status, base(t.cwd), ENGINE_SHORT[t.engine]].filter(Boolean).join(' · '));
  l2.title = t.cwd || '';
  row.append(l1, l2);
  row.onclick = () => openThread(t.id);
  return row;
}
function renderAccount() {
  const b = $('accountBtn'); b.textContent = '';
  const acc = (S.shared.accounts || {}).claude || '';
  const plan = ((S.shared.usage || {}).claude || {}).plan || '';
  const av = el('span', 'avatar', 'H');
  const txt = el('span', 'acc-text');
  txt.append(el('span', 'acc-name', 'HARU AI'), el('span', 'acc-sub', plan ? 'Claude ' + plan : (acc ? acc.split(' · ')[0] : tr('Tài khoản'))));
  b.append(av, txt);
  b.title = ['claude', 'agy', 'codex'].map((e) => ENGINE_NAME[e] + ': ' + ((S.shared.accounts || {})[e] || tr('chưa kiểm tra'))).join('\n');
}
let sideTimer = 0;
function sidebarSoon() { clearTimeout(sideTimer); sideTimer = setTimeout(renderSidebar, 120); }

// ---------- threads ----------
async function openThread(id, fromHist) {
  const t = await desk.invoke('thread:get', id);
  if (!t) return;
  S.current = t;
  desk.invoke('thread:viewing', id);
  if (!fromHist) pushHist({ view: 'thread', id });
  showChat(); renderThread(); syncComposer(); renderSidebar();
  $('input').focus();
}
function newDraft(cwd, fromHist) {
  const d = S.settings.defaults;
  const engine = d.engine || 'claude';
  S.current = { draft: true, engine, model: d.models[engine] || '', effort: d.efforts[engine] || '', mode: d.mode || 'ask', cwd: cwd || d.cwd || S.settings.folders[0] || '', items: [] };
  if (!fromHist) pushHist({ view: 'draft', cwd: S.current.cwd });
  showChat(); renderThread(); syncComposer(); renderSidebar();
  $('input').focus();
}
function summaryOf() { return S.current && !S.current.draft ? S.threads.get(S.current.id) : null; }
function renderHead() {
  const page = S.view === 'page';
  const t = S.current;
  $('crumbProject').classList.toggle('hidden', page || !t);
  $('crumbSep').classList.toggle('hidden', page || !t || !t.cwd);
  $('title').classList.toggle('hidden', page);
  $('threadMenuBtn').classList.toggle('hidden', page || !t || t.draft);
  $('pageTitle').classList.toggle('hidden', !page);
  $('engineBadge').classList.toggle('hidden', page || !t);
  $('exportBtn').classList.toggle('hidden', page || !t || t.draft);
  if (page || !t) return;
  $('crumbProject').textContent = ''; $('crumbProject').append(icon('folder', 15), el('span', '', t.cwd ? base(t.cwd) : tr('Chọn thư mục làm việc')));
  $('crumbProject').title = t.cwd ? t.cwd + '\n' + tr('Bấm để mở trang dự án') : tr('Chọn thư mục làm việc');
  $('title').value = t.draft ? '' : (t.title || '');
  $('title').disabled = !!t.draft;
  $('engineBadge').textContent = ENGINE_NAME[t.engine] + ' · ' + modelName(t.engine, t.model);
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
    welcome.append(el('h1', '', tr('Hôm nay làm gì?')), el('div', 'sub', tr('Chọn thư mục làm việc, công cụ và model ở ô dưới rồi gõ việc cần làm.')));
    const fl = el('div', 'folders');
    for (const f of S.settings.folders.slice(0, 8)) {
      const b = el('button', f === t.cwd ? 'on' : ''); b.append(icon('folder', 15), el('span', '', base(f))); b.title = f;
      b.onclick = () => { t.cwd = f; renderThread(); }; fl.append(b);
    }
    const other = el('button', ''); other.append(icon('plus', 15), el('span', '', tr('Thư mục khác…'))); other.onclick = pickDraftFolder; fl.append(other);
    welcome.append(fl);
    if (t.cwd) { const imp = el('button', 'btn ghost'); imp.append(icon('down', 15), el('span', '', tr('Mở phiên đã làm ngoài HARU AI trong {0}…', base(t.cwd)))); imp.onclick = () => openImport(t.cwd); welcome.append(imp); }
  } else {
    welcome.classList.add('hidden'); box.classList.remove('hidden');
    // Two or more finished steps in a row fold into one line ("Edited 2 files, ran 3 commands…"). A step still running,
    // and permission and question cards, are never folded away.
    const running = !!(summaryOf() && summaryOf().state === 'running');
    const items = t.items;
    let i = 0;
    while (i < items.length) {
      if (isStep(items[i])) {
        let j = i; while (j < items.length && isStep(items[j])) j++;
        const run = items.slice(i, j);
        if (run.length >= 2 && !run.some((x) => x.status === 'running') && !(j === items.length && running)) { box.append(stepsGroup(run, i, t.cwd)); i = j; continue; }
      }
      const e = renderItem(items[i], i); S.els[i] = e; box.append(e); i++;
    }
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
      if (it.handoff) wrap.append(el('div', 'handoff-note', tr('↪ đã gửi kèm {0} mục trò chuyện trước đó cho {1}', it.handoff, ENGINE_NAME[it.eng || S.current.engine] || '')));
      if (S.current.engine === 'claude' && it.uuid && !it.shell) {
        const rw = el('button', 'rewind', tr('↶ Hoàn tác file từ đây')); rw.title = tr('Đưa các file Claude đã sửa về như trước tin nhắn này (cuộc trò chuyện giữ nguyên)');
        rw.onclick = () => rewindTo(it.uuid); wrap.append(rw);
      }
      break;
    }
    case 'text': { const d = el('div', 'text'); d.innerHTML = md(it.text); addCopy(d); wrap.append(d); break; }
    case 'think': {
      const d = el('details', 'card think'); const s = el('summary');
      s.append(el('span', 'st', '💭'), el('span', 'tl', tr('Suy nghĩ'))); d.append(s, el('div', 'card-body', it.text)); wrap.append(d); break;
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
      d.textContent = (it.error ? '⚠ ' + it.error : '✓ ' + tr('Xong')) + (it.ms ? ' · ' + secs(it.ms) : '') + (it.usage ? ' · ' + it.usage : '');
      const files = turnFiles(S.current.items, i, S.current.cwd);
      if (files.length) wrap.append(fileCards(files));
      wrap.append(d); break;
    }
    case 'err': wrap.append(el('div', 'err', '⚠ ' + it.text)); break;
    case 'notice': wrap.append(el('div', 'notice', it.text)); break;
    case 'limit': wrap.append(limitBar(it)); break;
  }
  return wrap;
}
const TOOL_ICON = { cmd: '❯', edit: '✎', read: '📄', search: '🔍', web: '🌐', browser: '🧭', agent: '🤖', todo: '☑', other: '⚙' };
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
  if (!body.childNodes.length) body.append(el('div', 'hint', it.status === 'running' ? tr('Đang chạy…') : tr('Không có nội dung.')));
  d.append(body);
  return d;
}
function diffView(list) {
  const box = el('div', 'diff');
  for (const f of list) {
    box.append(el('div', 'fn', (f.kind === 'add' ? tr('Tạo') + ' ' : f.kind === 'delete' ? tr('Xoá') + ' ' : '') + (f.path || '')));
    const lines = [];
    if (f.unified !== undefined) for (const l of String(f.unified).split('\n')) lines.push([l.startsWith('+') && !l.startsWith('+++') ? 'add' : l.startsWith('-') && !l.startsWith('---') ? 'del' : l.startsWith('@@') ? 'hunk' : '', l]);
    else {
      if (f.old) for (const l of String(f.old).split('\n')) lines.push(['del', '- ' + l]);
      if (f.new !== undefined) for (const l of String(f.new).split('\n')) lines.push(['add', '+ ' + l]);
    }
    for (const [c, l] of lines.slice(0, 600)) box.append(el('div', 'ln ' + c, l || ' '));
    if (lines.length > 600) box.append(el('div', 'ln hunk', tr('… còn {0} dòng', lines.length - 600)));
  }
  return box;
}
function permCard(it) {
  if (it.choice) {
    const opt = (it.options || []).find((o) => o.id === it.choice);
    const label = it.choice === 'expired' ? tr('Hết hạn (lượt đã kết thúc)') : (opt ? opt.label : it.choice);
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
    if (!parts.length) return toast(tr('Chọn ít nhất một câu trả lời.'));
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
  if (!answered && (it.questions.length > 1 || it.questions.some((q) => q.multi))) { const go = el('button', 'btn primary', tr('Gửi câu trả lời')); go.onclick = sendAnswer; d.append(go); }
  if (!answered) d.append(el('div', 'hint', tr('Hoặc gõ câu trả lời khác vào ô chat.')));
  return d;
}
function addCopy(container) {
  for (const pre of container.querySelectorAll('pre')) {
    const code = pre.innerText;
    const b = el('button', 'copy', tr('Chép'));
    b.onclick = () => { navigator.clipboard.writeText(code); b.textContent = tr('Đã chép'); setTimeout(() => { b.textContent = tr('Chép'); }, 1200); };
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
  w.append(el('span', 'spin'), el('span', '', tr('Đang làm…')));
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
  if (S.current && !S.current.draft && S.current.id === sum.id && (sum.engine !== S.current.engine || (sum.account || 'main') !== (S.current.account || 'main'))) { openThread(sum.id, true); sidebarSoon(); return; }
  if (S.current && !S.current.draft && S.current.id === sum.id) {
    Object.assign(S.current, { title: sum.title, model: sum.model, effort: sum.effort, mode: sum.mode, pinned: sum.pinned, chrome: sum.chrome, browser: sum.browser });
    $('modeSel').value = S.current.mode || 'ask';
    renderHead(); updateRunState();
  }
  sidebarSoon();
});
desk.on('debug:open', (id) => { desk.invoke('init').then((r) => { for (const x of r.threads) S.threads.set(x.id, x); openThread(id); }); });
desk.on('shared', (sh) => {
  S.shared = sh; if (S.current) syncComposer(true); renderUsage();
  // New figures arrive every minute: never redraw under the owner's typing, and keep the page where it was scrolled.
  const ae = document.activeElement;
  const typing = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName);
  if (!$('settings').classList.contains('hidden') && !(typing && $('settings').contains(ae))) renderSettings();
  if (S.view === 'page' && S.page && S.page.name === 'usage' && !(typing && $('pageView').contains(ae))) { const st = $('pageView').scrollTop; renderPage(); $('pageView').scrollTop = st; }
  sidebarSoon();
});
function isNearBottom() { const s = $('scroller'); return s.scrollHeight - s.scrollTop - s.clientHeight < 160; }
function scrollBottom(force) { const s = $('scroller'); if (force || isNearBottom()) s.scrollTop = s.scrollHeight; }
let runTimer = 0;
function updateRunState() {
  const sum = summaryOf();
  const running = !!(sum && sum.state === 'running');
  const w = $('working'); if (w) w.classList.toggle('hidden', !running);
  const btn = $('sendBtn');
  const hasText = $('input').value.trim() || S.files.length;
  const stop = running && !hasText;
  btn.classList.toggle('stop', stop);
  btn.textContent = ''; btn.append(icon(stop ? 'stop' : 'send', 17));
  btn.title = stop ? tr('Dừng (Esc)') : running ? tr('Gửi thêm (máy đang làm)') : tr('Gửi (Enter)');
  clearInterval(runTimer);
  if (running) {
    const start = (S.current.items.filter((i) => i.k === 'user').pop() || {}).at || Date.now();
    const tick = () => { $('runState').textContent = tr('Đang làm · {0}', secs(Date.now() - start)); };
    tick(); runTimer = setInterval(tick, 1000);
  } else $('runState').textContent = '';
}

// ---------- composer ----------
function effortName(e) { return ({ low: tr('Suy nghĩ ít'), medium: tr('Suy nghĩ vừa'), high: tr('Suy nghĩ kỹ'), xhigh: tr('Suy nghĩ rất kỹ'), max: tr('Suy nghĩ tối đa') })[e] || e; }
function modeName(m) { return ({ ask: tr('Hỏi trước khi làm'), edits: tr('Tự sửa file, hỏi lệnh'), plan: tr('Chỉ lập kế hoạch'), auto: tr('Tự động (AI tự xét an toàn)'), all: tr('Tự duyệt tất cả') })[m] || m; }
// Antigravity's ACP server offers no auto mode; Codex's auto is its auto review.
const MODES_FOR = { claude: ['ask', 'edits', 'plan', 'auto', 'all'], codex: ['ask', 'edits', 'plan', 'auto', 'all'], agy: ['ask', 'edits', 'plan', 'all'] };
// Switching the thread to another tool keeps the conversation; main sends the new tool the part it missed.
async function switchAccount(account) {
  const t = S.current; if (!t || t.draft || account === (t.account || 'main')) return;
  const r = await desk.invoke('thread:switchAccount', t.id, account);
  if (r.error) { toast(r.error, 5000); syncComposer(); return; }
  await openThread(t.id, true);
  toast(tr('Đã chuyển sang tài khoản {0}. Gõ tiếp như bình thường.', accName(t.engine, account)), 4000);
}
async function switchEngine(engine, account) {
  const t = S.current; if (!t || t.draft || engine === t.engine) return;
  const r = await desk.invoke('thread:switchEngine', t.id, engine, account);
  if (r.error) { toast(r.error, 5000); syncComposer(); return; }
  await openThread(t.id, true);
  toast(tr('Đã chuyển sang {0}. Gõ tiếp như bình thường.', ENGINE_NAME[engine]), 4000);
}
async function handoffSwitch(engine, account) {
  const t = S.current; if (!t || t.draft) return;
  const r = await desk.invoke('thread:handoffSwitch', t.id, engine, account);
  if (r.error) return toast(r.error, 5000);
  toast(tr('Đang nhờ {0} ghi bàn giao; xong sẽ tự chuyển sang {1}.', ENGINE_NAME[t.engine], ENGINE_NAME[engine]), 5000);
}
// Claude Code says its usage is nearly or fully used up: offer the other tools right there.
function limitBar(it) {
  const box = el('div', 'limit-bar' + (it.status === 'rejected' ? ' hard' : ''));
  const win = { five_hour: tr('5 giờ'), seven_day: tr('tuần'), seven_day_opus: tr('tuần (Opus)'), seven_day_sonnet: tr('tuần (Sonnet)') }[it.window] || it.window || '';
  const when = it.resetsAt ? new Date(it.resetsAt * 1000).toLocaleString(I18n.locale(), { weekday: 'short', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '';
  const pct = typeof it.used === 'number' ? ' (' + Math.round(it.used * 100) + '%)' : '';
  const winText = win + (it.group ? ' (' + it.group + ')' : '');
  const who = ENGINE_NAME[it.engine] + (accountsOf(it.engine).length > 1 ? ' (' + tr('tài khoản {0}', accName(it.engine, it.account)) + ')' : '');
  const msg = it.status === 'rejected' ? tr('{0} đã hết hạn mức {1}. Dùng lại lúc {2}.', who, winText, when || '?') : tr('{0} sắp hết hạn mức {1}{2}. Dùng lại lúc {3}.', who, winText, pct, when || '?');
  box.append(el('span', 'lb-text', '⚠ ' + msg));
  if (S.current && !S.current.draft && S.current.engine === it.engine && (S.current.account || 'main') === (it.account || 'main')) {
    // Same tool, another account: the session moves along whole, nothing to hand over. Accounts known to be near
    // their own limit (90 %+) are left out.
    // Left out: accounts not signed in or unreadable (an error), and ones near their own limit; unknown ones are offered
    // but not as the main choice.
    const usageOf = (a) => (S.shared.usage || {})[accKey(it.engine, a.id)];
    const mates = accountsOf(it.engine).filter((a) => a.id !== (it.account || 'main') && !(usageOf(a) && usageOf(a).error) && !((usageOf(a) || {}).rows || []).some((r) => r.used >= 90));
    for (const a of mates) { const b = el('button', 'btn small' + (usageOf(a) ? ' primary' : ''), tr('Chuyển sang tài khoản {0}', accName(it.engine, a.id))); b.title = tr('Cùng {0}, tài khoản khác: phiên làm việc đi theo nguyên vẹn.', ENGINE_NAME[it.engine]); b.onclick = () => switchAccount(a.id); box.append(b); }
    const others = { claude: ['agy', 'codex'], agy: ['claude', 'codex'], codex: ['claude', 'agy'] }[it.engine] || ['agy', 'codex'];
    if (it.status === 'rejected') {
      for (const e of others) { const b = el('button', 'btn small', tr('Chuyển sang {0}', ENGINE_NAME[e])); b.onclick = () => switchEngine(e); box.append(b); }
    } else {
      // Still under the limit: let the current tool write a short handoff first, then switch by itself.
      for (const e of others) {
        const b = el('button', 'btn small' + (mates.length ? '' : ' primary'), tr('Ghi bàn giao rồi chuyển sang {0}', ENGINE_NAME[e]));
        b.title = tr('{0} ghi ngắn việc đã xong, việc còn lại và các quyết định, rồi luồng tự chuyển. Tốn rất ít hạn mức.', ENGINE_NAME[it.engine]);
        b.onclick = () => handoffSwitch(e); box.append(b);
      }
      const now = el('span', 'lb-now'); now.append(document.createTextNode(tr('hoặc chuyển ngay:') + ' '));
      others.forEach((e, i) => { const a = el('button', 'link-btn', ENGINE_NAME[e]); a.onclick = () => switchEngine(e); if (i) now.append(document.createTextNode(' · ')); now.append(a); });
      box.append(now);
    }
  }
  return box;
}
function syncComposer(fromShared) {
  const t = S.current; if (!t) return;
  const engineSel = $('engineSel'), modelSel = $('modelSel'), effortSel = $('effortSel'), modeSel = $('modeSel');
  engineSel.value = t.engine;
  const runningNow = !t.draft && summaryOf() && summaryOf().state === 'running';
  engineSel.disabled = !!runningNow;
  const accSel = $('accountSel'), accs = accountsOf(t.engine);
  accSel.textContent = '';
  for (const a of accs) accSel.append(new Option(accName(t.engine, a.id) + (planOf(t.engine, a.id) ? ' · ' + planOf(t.engine, a.id) : ''), a.id));
  if (!accs.some((a) => a.id === t.account)) t.account = 'main';
  accSel.value = t.account || 'main';
  accSel.classList.toggle('hidden', accs.length < 2);
  accSel.disabled = !!runningNow;
  accSel.title = runningNow ? tr('Đợi lượt đang chạy xong rồi hãy đổi tài khoản') : tr('Tài khoản dùng cho luồng này; đổi giữa chừng thì phiên làm việc đi theo');
  engineSel.title = t.draft ? tr('Công cụ') : runningNow ? tr('Đợi lượt đang chạy xong rồi hãy đổi công cụ') : tr('Đổi công cụ cho luồng này (ví dụ khi Claude hết hạn mức): công cụ mới nhận kèm phần trò chuyện trước đó');
  const models = S.shared.models[t.engine] || [];
  modelSel.textContent = '';
  if (!models.length) { modelSel.append(new Option(tr('Đang tải danh sách model…'), t.model || '')); if (!fromShared) desk.invoke('models:refresh', t.engine); }
  for (const m of models) modelSel.append(new Option(m.name, m.id));
  if (t.model && models.length && !models.find((m) => m.id === t.model)) modelSel.append(new Option(t.model, t.model));
  if (!t.model && models.length) t.model = (models.find((m) => m.isDefault) || models[0]).id;
  modelSel.value = t.model || '';
  const m = models.find((x) => x.id === t.model);
  const efforts = (m && m.efforts && m.efforts.length) ? m.efforts : (t.engine === 'agy' ? [] : ['low', 'medium', 'high', 'xhigh', 'max']);
  effortSel.textContent = '';
  effortSel.classList.toggle('hidden', !efforts.length);
  for (const e of efforts) effortSel.append(new Option(effortName(e), e));
  if (efforts.length && !efforts.includes(t.effort)) t.effort = efforts.includes('medium') ? 'medium' : efforts[0];
  effortSel.value = t.effort || '';
  const modes = MODES_FOR[t.engine] || MODES_FOR.agy;
  modeSel.textContent = '';
  for (const x of modes) modeSel.append(new Option(modeName(x), x));
  if (!modes.includes(t.mode)) t.mode = 'ask';
  modeSel.value = t.mode || 'ask';
  $('chromeBtn').classList.toggle('hidden', t.engine !== 'claude');
  $('chromeBtn').classList.toggle('on', !!t.chrome);
  $('chromeBtn').textContent = t.chrome ? '🌐 Chrome ✓' : '🌐 Chrome';
  $('browserBtn').classList.toggle('on', t.browser !== false);
  $('browserBtn').textContent = '🧭 ' + tr('Trình duyệt') + (t.browser !== false ? ' ✓' : '');
  renderHead(); renderUsage();
}
async function changeOption(key, value) {
  const t = S.current;
  if (key === 'engine' && !t.draft) return switchEngine(value);
  if (key === 'account' && !t.draft) return switchAccount(value);
  if (key === 'account') { t.account = value; return syncComposer(); }
  t[key] = value;
  if (key === 'engine') { const d = S.settings.defaults; t.model = d.models[value] || ''; t.effort = d.efforts[value] || ''; t.account = 'main'; }
  if (key === 'model') { const m = (S.shared.models[t.engine] || []).find((x) => x.id === value); if (m && m.efforts && m.efforts.length && !m.efforts.includes(t.effort)) t.effort = m.efforts.includes('medium') ? 'medium' : m.efforts[0]; }
  if (key === 'engine' && value !== 'claude') t.chrome = false;
  if (!t.draft) await desk.invoke('thread:update', t.id, { model: t.model, effort: t.effort, mode: t.mode, chrome: !!t.chrome, browser: t.browser !== false });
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
  if (shell && summaryOf() && summaryOf().state === 'running') return toast(tr('Đợi việc đang chạy xong rồi hãy chạy lệnh !'));
  const sum = summaryOf();
  if (!text && !S.files.length) { if (sum && sum.state === 'running') desk.invoke('stop', t.id); return; }
  if (t.draft) {
    if (!t.cwd) { toast(tr('Chọn thư mục làm việc trước.')); return pickDraftFolder(); }
    const created = await desk.invoke('thread:create', { engine: t.engine, account: t.account || 'main', model: t.model, effort: t.effort, mode: t.mode, cwd: t.cwd, chrome: !!t.chrome, browser: t.browser !== false });
    S.threads.set(created.id, created);
    S.settings.defaults = Object.assign(S.settings.defaults, { engine: t.engine, mode: t.mode, cwd: t.cwd });
    S.settings.defaults.models[t.engine] = t.model; if (t.effort) S.settings.defaults.efforts[t.engine] = t.effort;
    if (!S.settings.folders.includes(t.cwd)) S.settings.folders.unshift(t.cwd);
    S.current = await desk.invoke('thread:get', created.id);
    S.hist[S.histAt] = { view: 'thread', id: created.id };
    renderThread(); syncComposer(); renderSidebar();
  }
  if (shell) { $('input').value = ''; autosize(); updateSlash(); return desk.invoke('shell', S.current.id, shell[1]); }
  const files = S.files.slice();
  $('input').value = ''; S.files = []; renderChips(); autosize();
  await desk.invoke('send', S.current.id, { text, files });
}

// ---------- usage bar above the composer ----------
function shortLabel(label) { return String(label).replace(/\s*\(.*\)\s*/, '').replace(tr('Phiên hiện tại'), tr('Phiên')).replace(tr('Cả tuần'), tr('Tuần')).replace(tr('Giới hạn') + ' ', ''); }
// The plan a tool reports (Claude Max, Codex Plus…), or else the one the owner typed in Settings → Accounts
// (Antigravity does not report its plan).
// Accounts of a tool (main first) and their display names: "Claude Code · Work", or "chính" / "số 2" when unnamed.
function accountsOf(e) { return ((S.settings || {}).accounts || {})[e] || [{ id: 'main', name: '' }]; }
function accKey(e, id) { return !id || id === 'main' ? e : e + ':' + id; }
function accName(e, id) { const l = accountsOf(e); const i = Math.max(0, l.findIndex((a) => a.id === (id || 'main'))); return (l[i] && l[i].name) || (i === 0 ? tr('chính') : tr('số {0}', i + 1)); }
function planOf(e, id) { const k = accKey(e, id); const u = (S.shared.usage || {})[k] || {}; return u.plan || String(((S.settings || {}).planLabels || {})[k] || '').trim(); }
function renderUsage() {
  const bar = $('usageBar'); bar.textContent = '';
  const e = S.current && S.current.engine;
  const acc = S.current && S.current.account;
  const u = e && (S.shared.usage || {})[accKey(e, acc)];
  if (!u || !u.rows || !u.rows.length) { bar.classList.add('hidden'); return; }
  bar.append(el('span', '', ENGINE_NAME[e] + (accountsOf(e).length > 1 ? ' · ' + accName(e, acc) : '') + (planOf(e, acc) ? ' ' + planOf(e, acc) : '')));
  for (const row of u.rows) {
    const s = el('span', row.severity === 'normal' ? '' : row.severity, shortLabel(row.label) + ' ' + row.used + '%');
    s.title = row.label + (row.resetsAt ? ' · ' + fmtReset(row.resetsAt) : '');
    const mini = el('span', 'mini'); const i = el('i', row.severity || ''); i.style.width = Math.max(2, Math.min(100, row.used)) + '%'; mini.append(i); s.append(mini);
    bar.append(s);
  }
  bar.title = tr('Bấm để xem chi tiết mức dùng');
  bar.classList.remove('hidden');
}
function fmtReset(iso) {
  if (!iso) return '';
  const d = new Date(iso); if (isNaN(d)) return '';
  const ms = d - Date.now();
  const time = d.toLocaleTimeString(I18n.locale(), { hour: '2-digit', minute: '2-digit' });
  if (ms <= 0) return tr('Đã làm mới');
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
  const left = h >= 24 ? tr('{0} ngày {1} giờ', Math.floor(h / 24), h % 24) : h ? tr('{0} giờ {1} phút', h, m) : tr('{0} phút', m);
  const day = ms < 86400000 && d.getDate() === new Date().getDate() ? tr('hôm nay') : d.toLocaleDateString(I18n.locale(), { weekday: 'long', day: '2-digit', month: '2-digit' });
  return tr('Làm mới {0} {1} (còn {2})', time, day, left);
}
