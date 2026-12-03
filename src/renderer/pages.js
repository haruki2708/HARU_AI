// HARU AI window, part 2: pages (projects, usage), dialogs (search, import, settings), menus, slash commands, wiring.

// ---------- pages ----------
function showPage(name, arg, fromHist) {
  S.view = 'page'; S.page = { name, arg };
  if (!fromHist) pushHist({ view: 'page', name, arg });
  $('chatView').classList.add('hidden'); $('pageView').classList.remove('hidden');
  renderPage(); renderHead(); renderSidebar();
}
function renderPage() {
  const box = $('pageView'); box.textContent = '';
  const inner = el('div', 'page'); box.append(inner);
  const { name, arg } = S.page;
  const title = { projects: tr('Dự án'), project: base(arg), usage: tr('Mức dùng và chi phí'), artifacts: tr('Artifacts'), scheduled: tr('Việc hẹn giờ'), plugins: tr('Plugin'), connections: tr('Kết nối') }[name] || '';
  $('pageTitle').textContent = title;
  if (name === 'projects') return renderProjects(inner);
  if (name === 'project') return renderProject(inner, arg);
  if (name === 'usage') return renderUsagePage(inner);
  if (name === 'artifacts') return renderArtifacts(inner);
  if (name === 'scheduled') return renderScheduled(inner);
  if (name === 'plugins') return renderPlugins(inner);
  if (name === 'connections') return renderConnections(inner);
}
function allFolders() {
  const out = [...S.settings.folders];
  for (const t of S.threads.values()) if (t.cwd && !out.includes(t.cwd)) out.push(t.cwd);
  return out;
}
function renderProjects(box) {
  const head = el('div', 'page-head');
  head.append(el('h1', '', tr('Dự án')));
  const add = el('button', 'btn primary'); add.append(icon('plus', 15), el('span', '', tr('Thêm thư mục dự án')));
  add.onclick = async () => { const d = await desk.invoke('folder:pick'); if (d) { if (!S.settings.folders.includes(d)) S.settings.folders.unshift(d); renderPage(); } };
  head.append(add); box.append(head);
  box.append(el('div', 'hint', tr('Mỗi thư mục làm việc là một dự án. Bấm vào để xem các luồng của nó, mở luồng mới hoặc mở các phiên đã làm ngoài HARU AI.')));
  const grid = el('div', 'proj-grid');
  for (const f of allFolders()) {
    const list = [...S.threads.values()].filter((t) => t.cwd === f);
    const last = Math.max(0, ...list.map((t) => t.updatedAt || 0));
    const card = el('div', 'proj-card');
    const top = el('div', 'pc-top'); top.append(icon('folder', 20), el('span', 'pc-name', base(f)));
    card.append(top, el('div', 'pc-path', f), el('div', 'pc-meta', tr('{0} luồng', list.length) + (last ? ' · ' + ago(last) : '')));
    card.onclick = () => showPage('project', f);
    grid.append(card);
  }
  if (!grid.childNodes.length) grid.append(el('div', 'hint', tr('Chưa có dự án nào.')));
  box.append(grid);
}
function renderProject(box, f) {
  const head = el('div', 'page-head');
  const h = el('h1'); h.append(icon('folder', 22), el('span', '', base(f)));
  head.append(h);
  const nw = el('button', 'btn primary'); nw.append(icon('plus', 15), el('span', '', tr('Luồng mới'))); nw.onclick = () => newDraft(f);
  const imp = el('button', 'btn'); imp.append(icon('down', 15), el('span', '', tr('Phiên làm ngoài HARU AI…'))); imp.onclick = () => openImport(f);
  const op = el('button', 'btn'); op.append(icon('open', 15), el('span', '', tr('Mở thư mục'))); op.onclick = () => desk.invoke('open', f);
  const rm = el('button', 'btn'); rm.textContent = tr('Bỏ khỏi danh sách'); rm.title = tr('Bỏ thư mục khỏi danh sách (không xoá gì trên ổ đĩa)');
  rm.onclick = async () => { S.settings.folders = await desk.invoke('folder:remove', f); showPage('projects'); };
  head.append(nw, imp, op, rm); box.append(head);
  box.append(el('div', 'pc-path', f));
  const list = [...S.threads.values()].filter((t) => t.cwd === f).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const tl = el('div', 'proj-threads');
  for (const t of list) {
    const row = el('div', 'pt-row');
    const tt = el('div', 'pt-title', t.title || tr('Luồng mới'));
    row.append(tt, el('span', 'eng', ENGINE_SHORT[t.engine]), el('span', 'pt-when', ago(t.updatedAt)));
    row.onclick = () => openThread(t.id);
    tl.append(row);
  }
  if (!list.length) tl.append(el('div', 'hint', tr('Chưa có luồng nào trong dự án này.')));
  box.append(el('h3', '', tr('Luồng')), tl);
  projectFilesSection(box, f);
}

// ---------- usage page ----------
const USAGE_ORDER = ['claude', 'agy', 'codex'];
const usageLoading = new Set();
async function loadUsage(engines, account) {
  for (const e of engines) usageLoading.add(account ? accKey(e, account) : e);
  if (S.view === 'page' && S.page.name === 'usage') renderPage();
  await Promise.all(engines.map((e) => desk.invoke('usage:get', e, account).catch(() => null).finally(() => usageLoading.delete(account ? accKey(e, account) : e))));
  if (S.view === 'page' && S.page.name === 'usage') renderPage();
}
function renderUsagePage(box) {
  const head = el('div', 'page-head'); head.append(el('h1', '', tr('Mức dùng và chi phí')));
  S.usageTab = S.usageTab || 'limits';
  const tabs = el('div', 'seg');
  for (const [v, label] of [['limits', tr('Giới hạn tài khoản')], ['cost', tr('Token và chi phí')]]) { const b = el('button', 'seg-btn' + (S.usageTab === v ? ' on' : ''), label); b.onclick = () => { S.usageTab = v; renderPage(); }; tabs.append(b); }
  head.append(tabs); box.append(head);
  if (S.usageTab === 'cost') return renderCostTab(box);
  const again = el('button', 'btn small'); again.textContent = tr('Làm mới tất cả'); again.onclick = () => loadUsage(USAGE_ORDER);
  const row = el('div', 'cost-bar'); row.append(el('span', 'grow'), again); box.append(row);
  box.append(el('div', 'hint', tr('Giới hạn của từng tài khoản, đọc thẳng từ từng công cụ, không tốn lượt dùng. Tự cập nhật mỗi phút khi HARU AI ở phía trước (Codex 3 phút, 5 phút khi ở nền), kể cả phần bạn dùng ở terminal hay app khác.')));
  for (const e of USAGE_ORDER) for (const acc of accountsOf(e)) {
    const k = accKey(e, acc.id), many = accountsOf(e).length > 1;
    const u = (S.shared.usage || {})[k];
    const sec = el('div', 'usage-sec glass');
    const h = el('div', 'uh');
    h.append(el('h3', '', ENGINE_NAME[e] + (many ? ' · ' + accName(e, acc.id) : '')));
    if (planOf(e, acc.id)) h.append(el('span', 'plan-tag', planOf(e, acc.id)));
    h.append(el('span', 'grow'));
    const loading = usageLoading.has(e) || usageLoading.has(k);
    if (loading) h.append(el('span', 'when', tr('Đang đọc…')));
    else if (u && u.at) h.append(el('span', 'when', tr('Cập nhật {0}', ago(u.at))));
    const r = el('button', 'icon-btn', '↻'); r.title = tr('Làm mới {0}', ENGINE_NAME[e]); r.onclick = () => loadUsage([e], acc.id);
    h.append(r);
    sec.append(h);
    if (!u) sec.append(el('div', 'hint', loading ? tr('Đang đọc mức dùng…') : tr('Chưa có số liệu.')));
    else {
      if (u.error) sec.append(el('div', 'uerr', '⚠ ' + u.error));
      for (const row of u.rows || []) {
        const line = el('div', 'urow'); if (row.hint) line.title = row.hint;
        const left = el('div'); left.append(el('div', 'ul', row.label));
        const sub = [row.sub, fmtReset(row.resetsAt)].filter(Boolean).join(' · ');
        if (sub) left.append(el('div', 'us', sub));
        const track = el('div', 'track'); const fill = el('div', 'fill ' + (row.severity || '')); fill.style.width = Math.max(1, Math.min(100, row.used)) + '%'; track.append(fill);
        line.append(left, track, el('div', 'upct ' + (row.severity || ''), tr('{0}% đã dùng', row.used)));
        sec.append(line);
      }
      for (const n of u.notes || []) sec.append(el('div', 'unote', n));
    }
    box.append(sec);
  }
}

// ---------- menus ----------
function openMenu(anchor, items) {
  const m = $('menu'); m.textContent = '';
  for (const it of items) {
    if (it === '-') { m.append(el('div', 'menu-sep')); continue; }
    const b = el('button', 'menu-item' + (it.danger ? ' danger' : ''));
    if (it.icon) b.append(icon(it.icon, 16)); else b.append(el('span', 'menu-ico'));
    b.append(el('span', '', it.label));
    if (it.tag) b.append(el('span', 'menu-tag', it.tag));
    b.onclick = () => { closeMenu(); it.run(); };
    m.append(b);
  }
  m.classList.remove('hidden');
  const r = anchor.getBoundingClientRect();
  const w = m.offsetWidth, h = m.offsetHeight;
  let x = r.left, y = r.bottom + 4;
  if (x + w > innerWidth - 8) x = innerWidth - w - 8;
  if (y + h > innerHeight - 8) y = Math.max(8, r.top - h - 4);
  if (anchor.closest('#sideNav')) { x = r.right + 6; y = Math.min(r.top, innerHeight - h - 8); }
  m.style.left = x + 'px'; m.style.top = y + 'px';
  setTimeout(() => document.addEventListener('mousedown', menuAway, true), 0);
}
function menuAway(e) { if (!$('menu').contains(e.target)) closeMenu(); }
function closeMenu() { $('menu').classList.add('hidden'); document.removeEventListener('mousedown', menuAway, true); }
function openMoreMenu(anchor) {
  openMenu(anchor, [
    { icon: 'gear', label: tr('Tài khoản'), run: () => openSettings('accounts') },
    { icon: 'image', label: tr('Giao diện và ngôn ngữ'), run: () => openSettings('appearance') },
    { label: tr('Lệnh /'), run: () => openSettings('commands') },
    { label: tr('Giá API'), run: () => openSettings('prices') },
    '-',
    { icon: 'edit', label: tr('Sửa thanh bên…'), run: () => openSettings('appearance') },
  ]);
}
async function openThreadMenu(anchor, id) {
  const sum = S.threads.get(id); if (!sum) return;
  openMenu(anchor, [
    { icon: 'edit', label: tr('Đổi tên'), run: () => renameThread(id) },
    { icon: 'pin', label: sum.pinned ? tr('Bỏ ghim') : tr('Ghim'), run: () => desk.invoke('thread:update', id, { pinned: !sum.pinned }).then(() => { if (S.current && S.current.id === id) S.current.pinned = !sum.pinned; }) },
    { icon: 'branch', label: tr('Tách nhánh'), run: () => forkThread(id) },
    { icon: 'window', label: tr('Mở ở cửa sổ riêng'), run: () => desk.invoke('window:open', id) },
    { icon: 'share', label: tr('Xuất ra file Markdown…'), run: () => exportThread(id) },
    { icon: 'open', label: tr('Mở thư mục làm việc'), run: () => desk.invoke('open', sum.cwd) },
    '-',
    { icon: 'trash', label: tr('Xoá luồng'), danger: true, run: () => deleteThread(id) },
  ]);
}
// Renaming happens in the title box (Electron has no prompt()).
function renameThread(id) {
  if (S.current && S.current.id === id && S.view === 'chat') { $('title').focus(); $('title').select(); return; }
  openThread(id).then(() => { $('title').focus(); $('title').select(); });
}
async function deleteThread(id) {
  const sum = S.threads.get(id); if (!sum) return;
  if (!window.confirm(tr('Xoá luồng "{0}" khỏi HARU AI?\n(Phiên trong công cụ gốc vẫn còn.)', sum.title || tr('Luồng mới')))) return;
  await desk.invoke('thread:delete', id); S.threads.delete(id);
  if (S.current && S.current.id === id) newDraft(sum.cwd); else renderSidebar();
}
async function exportThread(id) {
  try { const file = await desk.invoke('thread:export', id); if (file) toast(tr('Đã lưu {0}', file)); } catch (e) { toast(tr('Không xuất được: {0}', cleanErr(e))); }
}

// ---------- search ----------
let searchSeq = 0;
function openSearch() {
  $('searchModal').classList.remove('hidden');
  const inp = $('searchInput'); inp.value = ''; inp.focus();
  runSearch('');
}
async function runSearch(q) {
  const seq = ++searchSeq;
  const box = $('searchResults');
  const query = q.trim().toLowerCase();
  let hits;
  if (!query) hits = [...S.threads.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 30).map((t) => ({ id: t.id, snippet: '' }));
  else { hits = await desk.invoke('threads:search', query); if (seq !== searchSeq) return; }
  box.textContent = '';
  if (!hits.length) box.append(el('div', 'hint pad', tr('Không thấy luồng nào khớp.')));
  hits.forEach((h, i) => {
    const t = S.threads.get(h.id); if (!t) return;
    const row = el('div', 'sr' + (i === 0 ? ' on' : ''));
    const a = el('div', 'sr-t'); a.append(el('span', 'tt', t.title || tr('Luồng mới')), el('span', 'eng', ENGINE_SHORT[t.engine]), el('span', 'sr-when', ago(t.updatedAt)));
    row.append(a, el('div', 'sr-s', h.snippet || base(t.cwd)));
    row.onclick = () => { $('searchModal').classList.add('hidden'); openThread(t.id); };
    box.append(row);
  });
}

// ---------- slash commands ----------
const EFFORT_ALIAS = { low: 'low', it: 'low', 'ít': 'low', medium: 'medium', vua: 'medium', 'vừa': 'medium', high: 'high', ky: 'high', 'kỹ': 'high', xhigh: 'xhigh', max: 'max' };
const MODE_ALIAS = { ask: 'ask', hoi: 'ask', 'hỏi': 'ask', edits: 'edits', sua: 'edits', 'sửa': 'edits', plan: 'plan', kehoach: 'plan', auto: 'auto', tudong: 'auto', all: 'all', tatca: 'all' };
function picker(id) { const s = $(id); s.focus(); try { s.showPicker(); } catch {} }
const APP_COMMANDS = [
  { name: 'new', description: 'Luồng mới, cùng thư mục, công cụ và model', run: () => newDraftLike() },
  { name: 'clear', description: 'Bắt đầu lại với ngữ cảnh trống: mở luồng mới cùng thư mục, công cụ, model', run: () => newDraftLike() },
  { name: 'model', hint: '[tên model]', description: 'Đổi model của luồng này (không ghi tên: mở danh sách)', run: (a) => {
    if (!a) return picker('modelSel');
    const list = S.shared.models[S.current.engine] || []; const q = a.toLowerCase();
    const m = list.find((x) => x.id.toLowerCase() === q) || list.find((x) => x.name.toLowerCase() === q) || list.find((x) => x.id.toLowerCase().includes(q) || x.name.toLowerCase().includes(q));
    if (!m) return toast(tr('Không thấy model "{0}" trong {1}', a, ENGINE_NAME[S.current.engine]));
    changeOption('model', m.id); toast(tr('Model: {0}', m.name));
  } },
  { name: 'effort', hint: '[low|medium|high|xhigh|max]', description: 'Đổi mức suy nghĩ', run: (a) => {
    if (S.current.engine === 'agy') return toast(tr('Antigravity: mức suy nghĩ nằm trong tên model (chọn bản Low/Medium/High/XHigh).'));
    if (!a) return picker('effortSel');
    const v = EFFORT_ALIAS[a.toLowerCase()]; if (!v) return toast(tr('Mức không hợp lệ: {0}', a));
    changeOption('effort', v); toast(tr('Mức suy nghĩ: {0}', effortName(v)));
  } },
  { name: 'mode', hint: '[hoi|sua|kehoach|tudong|tatca]', description: 'Đổi chế độ quyền: hỏi trước / tự sửa file / chỉ lập kế hoạch / tự động / tự duyệt tất cả', run: (a) => {
    if (!a) return picker('modeSel');
    const v = MODE_ALIAS[a.toLowerCase().replace(/\s/g, '')]; if (!v) return toast(tr('Chế độ không hợp lệ: {0}', a));
    changeOption('mode', v); toast(tr('Chế độ: {0}', modeName(v)));
  } },
  { name: 'usage', description: 'Xem mức dùng của Claude Code, Antigravity, Codex', run: () => showPage('usage') },
  { name: 'rename', hint: '<tên mới>', description: 'Đổi tên luồng', run: (a) => {
    if (S.current.draft) return toast(tr('Luồng chưa bắt đầu.'));
    if (!a) { $('title').focus(); $('title').select(); return; }
    desk.invoke('thread:update', S.current.id, { title: a });
  } },
  { name: 'pin', description: 'Ghim hoặc bỏ ghim luồng', run: () => { if (!S.current.draft) desk.invoke('thread:update', S.current.id, { pinned: !S.current.pinned }); } },
  { name: 'status', description: 'Thông tin luồng: công cụ, model, mức suy nghĩ, chế độ, thư mục, phiên, tài khoản', run: () => {
    const t = S.current; const acc = (S.shared.accounts || {})[t.engine] || '';
    toast([ENGINE_NAME[t.engine] + (acc ? ' · ' + acc : ''), tr('Model: {0}', t.model || tr('mặc định')) + (t.effort ? ' · ' + effortName(t.effort) : ''), tr('Chế độ: {0}', modeName(t.mode)), tr('Thư mục: {0}', t.cwd || ''), tr('Phiên: {0}', t.engineSession || tr('chưa có'))].join(String.fromCharCode(10)), 9000);
  } },
  { name: 'export', description: 'Xuất cuộc trò chuyện ra file Markdown', run: () => { if (!S.current.draft) exportThread(S.current.id); } },
  { name: 'window', description: 'Mở luồng này ở cửa sổ riêng để xem song song (Win + ← / → để xếp cạnh nhau)', run: () => { if (!S.current.draft) desk.invoke('window:open', S.current.id); } },
  { name: 'fork', description: 'Tách nhánh: bản sao luồng này để thử hướng khác (luồng gốc giữ nguyên)', run: () => forkThread() },
  { name: 'rewind', description: 'Claude: đưa file về như trước tin nhắn gần nhất (hoặc bấm ↶ dưới một tin nhắn)', run: () => {
    if (S.current.engine !== 'claude') return toast(tr('Hoàn tác file chỉ có với Claude Code.'));
    const last = [...S.current.items].reverse().find((x) => x.k === 'user' && x.uuid && !x.shell);
    if (!last) return toast(tr('Chưa có tin nhắn nào có điểm lưu file.'));
    rewindTo(last.uuid);
  } },
  { name: 'stop', description: 'Dừng việc đang chạy', run: () => { if (!S.current.draft) desk.invoke('stop', S.current.id); } },
  { name: 'login', description: 'Mở cửa sổ đăng nhập của công cụ đang dùng', run: () => desk.invoke('terminal', S.current.engine, 'login') },
  { name: 'terminal', description: 'Mở công cụ đang dùng trong terminal', run: () => desk.invoke('terminal', S.current.engine, 'shell') },
  { name: 'help', description: 'Xem tất cả lệnh /', run: () => openSettings('commands') },
];
const SRC_NAME = { app: 'HARU AI', claude: 'Claude Code', agy: 'Antigravity', codex: 'Codex', file: 'file' };
function commandsFor(engine) {
  const own = new Set(APP_COMMANDS.map((c) => c.name));
  const list = APP_COMMANDS.map((c) => Object.assign({ src: 'app' }, c, { description: tr(c.description) }));
  for (const c of (S.shared.commands || {})[engine] || []) if (!own.has(c.name)) list.push({ name: c.name, hint: c.hint ? tr(c.hint) : c.hint, description: tr(c.description || ''), src: engine });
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
  if (!slash.items.length) box.append(el('div', 'empty', fileIndex.loading ? tr('Đang đọc danh sách file…') : tr('Không có file khớp.')));
  slash.items.forEach((c, i) => {
    const row = el('div', 'cmd' + (i === slash.index ? ' on' : ''));
    const cut = c.file.lastIndexOf('/');
    row.append(el('span', 'cn', c.file.slice(cut + 1)), el('span', 'cs', 'file'), el('span', 'cd', cut > 0 ? c.file.slice(0, cut) : tr('(thư mục gốc)')));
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
  if (!slash.items.length) box.append(el('div', 'empty', tr('Không có lệnh khớp. Enter để gửi nguyên văn cho {0}.', ENGINE_NAME[S.current.engine])));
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
// An HARU AI command typed in full (with or without arguments) runs here; any other /command goes to the engine.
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

// ---------- settings ----------
function openSettings(tab) {
  S.tab = tab || S.tab || 'accounts';
  $('settings').classList.remove('hidden');
  renderSettings();
}
function renderSettings() {
  const body = $('settingsBody'); body.textContent = '';
  S.tab = S.tab || 'accounts';
  for (const b of document.querySelectorAll('.sheet-nav .tab')) b.classList.toggle('on', b.dataset.tab === S.tab);
  $('sheetTitle').textContent = { accounts: tr('Tài khoản'), appearance: tr('Giao diện và ngôn ngữ'), commands: tr('Lệnh /'), prices: tr('Giá API') }[S.tab] || '';
  if (S.tab === 'commands') return renderCommandsPanel(body);
  if (S.tab === 'prices') { if (!COST.data) loadCost(false).then(() => { if (S.tab === 'prices') renderSettings(); }); return renderPricesPanel(body); }
  if (S.tab === 'appearance') return renderAppearance(body);
  const p = S.settings.paths;
  for (const e of ['claude', 'codex', 'agy']) {
    const box = el('div', 'acct');
    const row = el('div', 'row');
    row.append(el('h3', '', ENGINE_NAME[e]));
    const login = el('button', 'btn primary', tr('Đăng nhập…')); login.title = tr('Mở cửa sổ đăng nhập riêng của {0}. Bạn tự đăng nhập ở đó; HARU AI không thấy mật khẩu.', ENGINE_NAME[e]);
    login.onclick = () => desk.invoke('terminal', e, 'login').then((ok) => toast(ok ? tr('Đã mở cửa sổ đăng nhập. Xong thì bấm Kiểm tra.') : tr('Chưa tìm thấy {0}', ENGINE_NAME[e])));
    const term = el('button', 'btn', tr('Mở terminal')); term.title = tr('Mở {0} trong terminal (cho việc HARU AI chưa làm được)', ENGINE_NAME[e]);
    term.onclick = () => desk.invoke('terminal', e, 'shell');
    const check = el('button', 'btn', tr('Kiểm tra')); check.onclick = () => { toast(tr('Đang kiểm tra {0}…', ENGINE_NAME[e])); desk.invoke('models:refresh', e); };
    row.append(login, term, check);
    box.append(row);
    const n = (S.shared.models[e] || []).length;
    box.append(el('div', 'st', (S.shared.accounts[e] ? tr('Tài khoản: {0}', S.shared.accounts[e]) : tr('Chưa kiểm tra tài khoản (bấm Kiểm tra)')) + ' · ' + tr('{0} model', n)));
    const inp = el('input'); inp.value = p[e] || ''; inp.placeholder = tr('Đường dẫn tới {0}', e === 'codex' ? 'codex.js / codex.exe' : e + '.exe');
    inp.onchange = async () => { S.settings = await desk.invoke('settings:paths', { [e]: inp.value.trim() }); toast(tr('Đã lưu đường dẫn.')); };
    box.append(inp);
    if (accountsOf(e).length > 1 || e !== 'agy') {
      const nm = el('input', 'plan-input'); nm.value = (accountsOf(e)[0] || {}).name || ''; nm.placeholder = tr('Tên tài khoản chính (để trống: "chính")');
      nm.onchange = async () => { S.settings = await desk.invoke('accounts:rename', e, 'main', nm.value); syncComposer(); };
      box.append(nm);
    }
    // The plan name, for a tool that does not report it (Antigravity); a reported one wins.
    const reported = ((S.shared.usage || {})[e] || {}).plan || '';
    const pl = el('input', 'plan-input'); pl.value = ((S.settings.planLabels || {})[e]) || '';
    pl.placeholder = reported ? tr('Gói tài khoản: {0} (công cụ tự báo)', reported) : tr('Gói tài khoản (tự ghi, ví dụ Ultra 20x), hiện cạnh tên công cụ');
    pl.title = tr('Tên gói hiện cạnh tên công cụ ở trang Mức dùng. Công cụ nào tự báo gói thì dùng tên nó báo.');
    pl.onchange = async () => { S.settings = await desk.invoke('settings:ui', { planLabels: { [e]: pl.value.trim() } }); toast(tr('Đã lưu tên gói.')); renderUsage(); };
    box.append(pl);
    box.append(extraAccounts(e));
    body.append(box);
  }
  const det = el('button', 'btn', tr('Dò lại đường dẫn tự động')); det.onclick = async () => { S.settings = await desk.invoke('settings:detect'); renderSettings(); };
  body.append(det);
  const hint = el('p', 'hint');
  hint.append(tr('Mỗi công cụ dùng tài khoản đã đăng nhập sẵn của nó trên máy này. HARU AI chỉ điều khiển công cụ, không đọc và không lưu mật khẩu hay token.'), el('br'),
    tr('Thiết lập MCP, plugin, skill, CLAUDE.md… của từng công cụ vẫn có hiệu lực như khi dùng trong terminal. Phím F12 mở bảng gỡ lỗi.'));
  body.append(hint);
}
async function saveUi(patch) {
  S.settings = await desk.invoke('settings:ui', patch);
  I18n.setLang(S.settings.lang);
  applyStatic(); applyBackground(); renderSidebar();
  if (S.view === 'page') renderPage(); else if (S.current) { renderThread(); syncComposer(); }
  renderSettings();
}
// The other accounts of a tool (Settings → Accounts): name, folder, own sign-in, usage, plan; add up to five in all.
function extraAccounts(e) {
  const wrap = el('div', 'acct-extra');
  if (e === 'agy') { wrap.append(el('div', 'hint', tr('Antigravity chỉ đăng nhập được một tài khoản Google trên mỗi máy (nó lưu đăng nhập trong Windows). Muốn đổi tài khoản thì đăng xuất và đăng nhập lại trong Antigravity.'))); return wrap; }
  const list = accountsOf(e).slice(1);
  list.forEach((a, i) => {
    const row = el('div', 'acct-row');
    const top = el('div', 'row');
    const nm = el('input', 'acct-name'); nm.value = a.name || ''; nm.placeholder = tr('Tên (để trống: "số {0}")', i + 2);
    nm.onchange = async () => { S.settings = await desk.invoke('accounts:rename', e, a.id, nm.value); syncComposer(); };
    const login = el('button', 'btn small primary', tr('Đăng nhập…')); login.title = tr('Mở cửa sổ đăng nhập của {0} cho tài khoản này. Bạn tự đăng nhập ở đó.', ENGINE_NAME[e]);
    login.onclick = () => desk.invoke('terminal', e, 'login', a.id).then((ok) => toast(ok ? tr('Đã mở cửa sổ đăng nhập. Xong thì bấm Kiểm tra.') : tr('Chưa tìm thấy {0}', ENGINE_NAME[e])));
    const check = el('button', 'btn small', tr('Kiểm tra')); check.title = tr('Đọc hạn mức của tài khoản này');
    check.onclick = async () => { toast(tr('Đang kiểm tra…')); await desk.invoke('usage:get', e, a.id); const u = (S.shared.usage || {})[accKey(e, a.id)] || {}; toast(u.error ? '⚠ ' + u.error.slice(0, 160) : tr('Đọc được hạn mức.') + (u.plan ? ' ' + u.plan : ''), 6000); renderSettings(); };
    const rm = el('button', 'icon-btn'); rm.append(icon('trash', 15)); rm.title = tr('Bỏ khỏi danh sách (không xoá thư mục)');
    rm.onclick = async () => { if (!window.confirm(tr('Bỏ tài khoản "{0}" khỏi danh sách? Các luồng đang dùng nó chuyển về tài khoản chính; thư mục của nó vẫn giữ.', accName(e, a.id)))) return; const r = await desk.invoke('accounts:remove', e, a.id); if (r.error) return toast(r.error, 5000); S.settings = r; renderSettings(); syncComposer(); };
    top.append(nm, login, check, rm);
    row.append(top);
    const u = (S.shared.usage || {})[accKey(e, a.id)];
    row.append(el('div', 'st', a.home + (u && u.plan ? ' · ' + u.plan : '') + (u && u.error ? ' · ⚠ ' + u.error.slice(0, 80) : '')));
    const pl = el('input', 'plan-input'); pl.value = ((S.settings.planLabels || {})[accKey(e, a.id)]) || ''; pl.placeholder = tr('Gói tài khoản (tự ghi nếu công cụ không báo)');
    pl.onchange = async () => { S.settings = await desk.invoke('settings:ui', { planLabels: { [accKey(e, a.id)]: pl.value.trim() } }); toast(tr('Đã lưu tên gói.')); };
    row.append(pl);
    wrap.append(row);
  });
  if (accountsOf(e).length < 5) {
    const add = el('div', 'row-btns');
    const neu = el('button', 'btn small', tr('+ Thêm tài khoản mới')); neu.title = tr('Tạo thư mục riêng cho tài khoản mới (dùng chung phiên làm việc, plugin và ghi nhớ với tài khoản chính), rồi bấm Đăng nhập.');
    neu.onclick = async () => { const r = await desk.invoke('accounts:add', e, false); if (r.error) return toast(r.error, 5000); S.settings = r.settings; renderSettings(); syncComposer(); toast(tr('Đã thêm. Bấm Đăng nhập ở dòng mới để đăng nhập tài khoản đó.'), 6000); };
    const old = el('button', 'btn small', tr('Thêm từ thư mục có sẵn…')); old.title = e === 'codex' ? tr('Một thư mục CODEX_HOME đã đăng nhập sẵn, ví dụ C:\\Users\\<bạn>\\.codex-accountA') : tr('Một thư mục CLAUDE_CONFIG_DIR đã đăng nhập sẵn');
    old.onclick = async () => { const r = await desk.invoke('accounts:add', e, true); if (r.cancelled) return; if (r.error) return toast(r.error, 5000); S.settings = r.settings; renderSettings(); syncComposer(); desk.invoke('usage:get', e, r.id); };
    add.append(neu, old, el('span', 'hint', tr('{0}/5 tài khoản', accountsOf(e).length)));
    wrap.append(add);
  }
  return wrap;
}
function renderAppearance(body) {
  body.append(el('h4', '', tr('Ngôn ngữ')));
  const langs = el('div', 'seg');
  for (const [v, label] of [['vi', 'Tiếng Việt'], ['en', 'English']]) {
    const b = el('button', 'seg-btn' + (S.settings.lang === v ? ' on' : ''), label); b.onclick = () => saveUi({ lang: v }); langs.append(b);
  }
  body.append(langs, el('div', 'hint', tr('Tin nhắn đã có trong các luồng giữ nguyên ngôn ngữ lúc viết.')));
  body.append(el('h4', '', tr('Hình nền')));
  const bg = S.settings.bg || {};
  const prev = el('div', 'bg-preview');
  if ((bg.mode || 'default') !== 'none') prev.style.backgroundImage = bg.mode === 'custom' && bg.path ? 'url("' + fileUrl(bg.path) + '")' : 'url("bg/default.jpg")';
  else prev.textContent = tr('Không dùng hình nền');
  body.append(prev);
  const row = el('div', 'row-btns');
  const pick = el('button', 'btn', tr('Chọn ảnh khác…')); pick.onclick = async () => { const p = await desk.invoke('bg:pick'); if (p) saveUi({ bg: { mode: 'custom', path: p } }); };
  const def = el('button', 'btn', tr('Ảnh mặc định')); def.onclick = () => saveUi({ bg: { mode: 'default' } });
  const off = el('button', 'btn', tr('Tắt hình nền')); off.onclick = () => saveUi({ bg: { mode: 'none' } });
  row.append(pick, def, off); body.append(row);
  const dimRow = el('label', 'slider');
  dimRow.append(el('span', '', tr('Độ tối của hình nền')));
  const r = el('input'); r.type = 'range'; r.min = '0.15'; r.max = '0.85'; r.step = '0.05'; r.value = String(bg.dim === undefined ? 0.5 : bg.dim);
  r.oninput = () => document.documentElement.style.setProperty('--veil', r.value);
  r.onchange = () => saveUi({ bg: { dim: Number(r.value) } });
  dimRow.append(r); body.append(dimRow);
  body.append(el('h4', '', tr('Hạn mức')));
  { const lab = el('label', 'check'); const c = el('input'); c.type = 'checkbox'; c.checked = (S.settings.ui || {}).liveUsage !== false;
    c.onchange = () => saveUi({ ui: { liveUsage: c.checked } });
    lab.append(c, el('span', '', tr('Tự cập nhật hạn mức (mỗi phút khi HARU AI ở phía trước, 5 phút khi ở nền; không tốn lượt dùng)'))); body.append(lab); }
  body.append(el('h4', '', tr('Thanh bên')));
  body.append(el('div', 'hint', tr('Chọn mục hiện ở thanh bên.')));
  const hidden = new Set(((S.settings.ui || {}).hiddenNav) || []);
  for (const n of NAV) {
    if (n.id === 'new' || n.id === 'more') continue;
    const lab = el('label', 'check'); const c = el('input'); c.type = 'checkbox'; c.checked = !hidden.has(n.id);
    c.onchange = () => { c.checked ? hidden.delete(n.id) : hidden.add(n.id); saveUi({ ui: { hiddenNav: [...hidden] } }); };
    lab.append(c, el('span', '', tr(n.label))); body.append(lab);
  }
}
function renderCommandsPanel(body) {
  body.append(el('div', 'hint', tr('Gõ / trong ô chat để hiện danh sách; ↑ ↓ để chọn, Enter hoặc Tab để dùng. Lệnh của HARU AI chạy ngay trong app; lệnh của công cụ được gửi cho công cụ đó (giống gõ trong terminal).')));
  const gs = [['app', APP_COMMANDS.map((c) => Object.assign({}, c, { description: tr(c.description) }))], ['claude', (S.shared.commands || {}).claude || []], ['agy', (S.shared.commands || {}).agy || []], ['codex', (S.shared.commands || {}).codex || []]];
  for (const [src, list] of gs) {
    body.append(el('h4', '', SRC_NAME[src] + ' (' + list.length + ')'));
    const table = el('table', 'cmd-table');
    for (const c of list) {
      const row = el('tr'); const d = el('td'); const cl = el('div', 'clamp', tr(c.description || '')); cl.title = cl.textContent; d.append(cl);
      row.append(el('td', '', '/' + c.name + (c.hint ? ' ' + c.hint : '')), d); table.append(row);
    }
    if (!list.length) { const row = el('tr'); row.append(el('td', '', ''), el('td', '', tr('Chưa có (mở một luồng {0} để công cụ gửi danh sách).', SRC_NAME[src]))); table.append(row); }
    body.append(table);
  }
}

// ---------- branch and rewind ----------
async function forkThread(id) {
  const tid = id || (S.current && !S.current.draft && S.current.id); if (!tid) return;
  const sum = S.threads.get(tid);
  if (sum && sum.state === 'running') return toast(tr('Đợi luồng làm xong lượt này rồi hãy tách nhánh.'));
  try { const ns = await desk.invoke('thread:fork', tid); S.threads.set(ns.id, ns); renderSidebar(); openThread(ns.id); toast(tr('Đã tách nhánh. Luồng gốc giữ nguyên.')); }
  catch (e) { toast(tr('Không tách được: {0}', cleanErr(e))); }
}
async function rewindTo(uuid) {
  const t = S.current;
  let r;
  try { r = await desk.invoke('rewind', t.id, uuid, true); } catch (e) { return toast(tr('Không hoàn tác được: {0}', cleanErr(e))); }
  if (!r || r.canRewind === false) return toast(r && r.error ? tr('Không hoàn tác được: {0}', r.error) : tr('Không hoàn tác được: tin nhắn này không có điểm lưu file.'));
  const files = r.filesChanged || [];
  if (!files.length) return toast(tr('Từ tin nhắn này tới giờ Claude chưa sửa file nào.'));
  if (!window.confirm(tr('Đưa {0} file về như trước tin nhắn này?', files.length) + '\n\n' + files.slice(0, 15).join('\n') + (files.length > 15 ? '\n…' : '') + '\n\n' + tr('Cuộc trò chuyện giữ nguyên. Thay đổi bạn tự làm trên các file này sau đó cũng mất.'))) return;
  try { await desk.invoke('rewind', t.id, uuid, false); toast(tr('Đã đưa {0} file về.', files.length)); } catch (e) { toast(tr('Không hoàn tác được: {0}', cleanErr(e))); }
}

// ---------- sessions started outside HARU AI ----------
async function openImport(cwd) {
  $('importTitle').textContent = tr('Phiên trong {0}', base(cwd));
  const list = $('importList'); list.textContent = '';
  list.append(el('div', 'hint', tr('Đang tìm phiên của Claude Code, Codex và Antigravity…')));
  $('importModal').classList.remove('hidden');
  const sessions = await desk.invoke('sessions:list', cwd);
  list.textContent = '';
  if (!sessions.length) list.append(el('div', 'hint', tr('Không có phiên nào trong thư mục này.')));
  for (const s of sessions) {
    const row = el('div', 'imp');
    const txt = el('div', 'it-t'); txt.append(el('div', '', s.title), el('div', '', new Date(s.updatedAt).toLocaleString(I18n.locale()) + ' · ' + ago(s.updatedAt)));
    const b = el('button', s.inDesk ? 'btn' : 'btn primary', s.inDesk ? tr('Đã có, mở') : tr('Mở'));
    b.onclick = async () => {
      b.disabled = true; b.textContent = tr('Đang mở…');
      try {
        const sum = await desk.invoke('sessions:import', s, cwd);
        S.threads.set(sum.id, sum); if (!S.settings.folders.includes(cwd)) S.settings.folders.unshift(cwd);
        $('importModal').classList.add('hidden'); openThread(sum.id);
      } catch (e) { b.disabled = false; b.textContent = tr('Mở'); toast(tr('Không mở được: {0}', cleanErr(e))); }
    };
    row.append(el('span', 'eng', ENGINE_SHORT[s.engine]), txt, b);
    list.append(row);
  }
}

// ---------- wiring ----------
function wire() {
  setIcon('hideSide', 'sidebar'); setIcon('showSide', 'sidebar'); setIcon('navBack', 'left'); setIcon('navFwd', 'right');
  wirePane();
  setIcon('openSettings', 'gear'); setIcon('threadMenuBtn', 'chevron', 16); setIcon('attachBtn', 'plus'); setIcon('micBtn', 'mic');
  const setSide = (hide) => { document.body.classList.toggle('side-hidden', hide); $('showSide').classList.toggle('hidden', !hide); localStorage.setItem('sideHidden', hide ? '1' : ''); };
  $('hideSide').onclick = () => setSide(true); $('showSide').onclick = () => setSide(false);
  if (localStorage.getItem('sideHidden')) setSide(true);
  $('navBack').onclick = () => goHist(-1); $('navFwd').onclick = () => goHist(1);
  $('openSettings').onclick = () => openSettings('accounts');
  $('accountBtn').onclick = () => openSettings('accounts');
  $('usageBar').onclick = () => showPage('usage');
  for (const b of document.querySelectorAll('.sheet-nav .tab')) b.onclick = () => openSettings(b.dataset.tab);
  $('closeSettings').onclick = () => $('settings').classList.add('hidden');
  $('closeImport').onclick = () => $('importModal').classList.add('hidden');
  for (const id of ['importModal', 'settings', 'searchModal']) $(id).onclick = (e) => { if (e.target.id === id) $(id).classList.add('hidden'); };
  $('searchInput').oninput = (e) => runSearch(e.target.value);
  $('searchInput').onkeydown = (e) => {
    const rows = [...document.querySelectorAll('#searchResults .sr')]; const i = rows.findIndex((r) => r.classList.contains('on'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = rows.length; if (!n) return; const j = (i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; rows.forEach((r, k) => r.classList.toggle('on', k === j)); rows[j].scrollIntoView({ block: 'nearest' }); }
    if (e.key === 'Enter' && rows[i]) rows[i].click();
    if (e.key === 'Escape') $('searchModal').classList.add('hidden');
  };
  $('crumbProject').onclick = () => { if (S.current.draft) pickDraftFolder(); else showPage('project', S.current.cwd); };
  $('threadMenuBtn').onclick = () => { if (!S.current.draft) openThreadMenu($('threadMenuBtn'), S.current.id); };
  $('exportBtn').onclick = () => { if (!S.current.draft) exportThread(S.current.id); };
  $('title').onchange = () => { if (!S.current.draft) desk.invoke('thread:update', S.current.id, { title: $('title').value.trim() || tr('Luồng mới') }); };
  $('title').onkeydown = (e) => { if (e.key === 'Enter') $('input').focus(); };
  $('engineSel').onchange = (e) => changeOption('engine', e.target.value);
  $('accountSel').onchange = (e) => changeOption('account', e.target.value);
  $('modelSel').onchange = (e) => changeOption('model', e.target.value);
  $('effortSel').onchange = (e) => changeOption('effort', e.target.value);
  $('modeSel').onchange = (e) => changeOption('mode', e.target.value);
  $('sendBtn').onclick = send;
  $('chromeBtn').onclick = () => changeOption('chrome', !S.current.chrome);
  $('browserBtn').onclick = () => changeOption('browser', S.current.browser === false);
  $('attachBtn').onclick = async () => addFiles(await desk.invoke('files:pick'));
  $('micBtn').onclick = () => { $('input').focus(); toast(tr('Nhấn Win + H để nói: Windows gõ chữ vào ô này (nói tiếng Việt được).'), 5000); };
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
    if (S.view !== 'chat') showChat();
    addFiles([...(e.dataTransfer.files || [])].map((f) => desk.pathForFile(f)).filter(Boolean));
  });
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href');
    // A link to a local file opens in the right-hand pane; web links open in the normal browser.
    if (/^file:/i.test(href) || /^[a-z]:[\\/]/i.test(href)) openPane(href); else desk.invoke('open', href);
  });
  document.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (e.ctrlKey && k === 'n') { e.preventDefault(); newDraft(); }
    if (e.ctrlKey && k === 'k') { e.preventDefault(); openSearch(); }
    if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); goHist(-1); }
    if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); goHist(1); }
    if (e.key === 'Escape') closeMenu();
  });
  const side = $('side'); const w = Number(localStorage.getItem('sideW')); if (w) side.style.width = w + 'px';
  $('resizer').onmousedown = (e) => {
    const x0 = e.clientX, w0 = side.offsetWidth;
    const move = (ev) => { side.style.width = Math.min(480, Math.max(220, w0 + ev.clientX - x0)) + 'px'; };
    const up = () => { localStorage.setItem('sideW', side.offsetWidth); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  };
  setInterval(sidebarSoon, 60000);
}

(async function init() {
  const r = await desk.invoke('init');
  S.settings = r.settings; S.shared = r.shared;
  I18n.setLang(S.settings.lang);
  for (const t of r.threads) S.threads.set(t.id, t);
  applyStatic(); applyBackground();
  wire();
  const q = new URLSearchParams(location.search);
  const open = q.get('open');
  // A window for one thread: no thread list, so two fit side by side.
  if (q.get('solo')) document.body.classList.add('solo');
  if (open && S.threads.has(open)) openThread(open); else newDraft();
  if (open === 'settings') openSettings('accounts');
  if (open === 'appearance') openSettings('appearance');
  if (open === 'usage') { showPage('usage'); loadUsage(USAGE_ORDER); }
  if (open === 'cost') { S.usageTab = 'cost'; showPage('usage'); }
  if (['artifacts', 'scheduled', 'plugins', 'connections'].includes(open)) showPage(open);
  if (open && open.startsWith('project:')) showPage('project', open.slice(8));
  if (open === 'task-new') { showPage('scheduled'); setTimeout(() => document.querySelector('#pageView .page-head .btn.primary').click(), 400); }
  if (open === 'prices') openSettings('prices');
  if (open === 'projects') showPage('projects');
  if (open === 'search') openSearch();
  if (open === 'more') openMoreMenu(document.querySelector('#sideNav .nav-item:last-child'));
  if (open === 'commands') openSettings('commands');
  if (q.get('pane')) setTimeout(() => openPane(q.get('pane')), 400);
  if (open === 'slash') { $('input').value = '/'; updateSlash(); }
  if (open === 'import' || open === 'import-open') { const f = S.settings.folders.find((x) => /scratch$/i.test(x)) || S.settings.folders[0]; openImport(f); if (open === 'import-open') setTimeout(() => { const b = document.querySelector('#importList .btn'); if (b) b.click(); }, 6000); }
  if (open === 'at') { newDraft('D:/AI_DESK'); $('input').value = 'xem @main'; $('input').focus(); $('input').setSelectionRange(9, 9); updateSlash(); setTimeout(updateSlash, 1500); }
})();
