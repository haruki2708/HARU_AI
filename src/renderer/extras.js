// Pages: Artifacts (files the AI made), Scheduled (tasks at set times), Plugins, Connections (MCP servers), and the
// instruction files section of a project page. The main side is main/extras.js.

// ---------- Artifacts ----------
const ART = { list: null, filter: 'all' };
const ART_KIND = { web: /\.html?$/i, doc: /\.(pdf|docx?|xlsx?|pptx?|md|txt|csv|json)$/i, image: /\.(png|jpe?g|gif|webp|svg)$/i, media: /\.(mp4|mp3|wav|zip)$/i };
async function renderArtifacts(box) {
  const head = el('div', 'page-head'); head.append(el('h1', '', tr('Artifacts')));
  const again = el('button', 'btn small', tr('Làm mới')); again.onclick = () => { ART.list = null; renderPage(); };
  head.append(again); box.append(head);
  box.append(el('div', 'hint', tr('Các file AI đã tạo hoặc sửa trong mọi luồng: trang web, tài liệu, ảnh. Bấm Xem để mở ở khung bên phải.')));
  const seg = el('div', 'seg');
  for (const [v, label] of [['all', tr('Tất cả')], ['web', tr('Trang web')], ['doc', tr('Tài liệu')], ['image', tr('Ảnh')], ['media', tr('Khác')]]) {
    const b = el('button', 'seg-btn' + (ART.filter === v ? ' on' : ''), label); b.onclick = () => { ART.filter = v; renderPage(); }; seg.append(b);
  }
  const segRow = el('div', 'cost-bar'); segRow.append(seg); box.append(segRow);
  if (!ART.list) { box.append(el('div', 'hint', tr('Đang tải…'))); ART.list = await desk.invoke('artifacts:list'); return renderPage(); }
  const list = ART.list.filter((a) => ART.filter === 'all' || ART_KIND[ART.filter].test(a.path));
  const grid = el('div', 'art-grid');
  for (const a of list.slice(0, 300)) {
    const c = el('div', 'art-card glass' + (a.gone ? ' gone' : ''));
    const th = el('div', 'art-thumb');
    if (isImage(a.path) && !a.gone) { const img = el('img'); img.src = fileUrl(a.path); img.onerror = () => img.remove(); th.append(img); }
    else th.textContent = /\.pdf$/i.test(a.path) ? 'PDF' : /\.html?$/i.test(a.path) ? '</>' : (a.path.match(/\.([a-z0-9]+)$/i) || [, '?'])[1].toUpperCase();
    const info = el('div', 'art-info');
    info.append(el('div', 'fname', base(a.path)), el('div', 'fsub', fileKind(a.path) + ' · ' + ago(a.mtime || a.at) + (a.gone ? ' · ' + tr('đã xoá hoặc chuyển') : '')));
    const from = el('button', 'link-btn', '↳ ' + (a.title || tr('Luồng mới'))); from.title = tr('Mở luồng đã làm ra file này'); from.onclick = () => openThread(a.thread);
    info.append(from);
    info.title = a.path;
    const btns = el('div', 'fbtns');
    if (!a.gone && PREVIEW.test(a.path)) { const v = el('button', 'btn small', tr('Xem')); v.onclick = () => openPane(a.path); btns.append(v); }
    if (!a.gone) {
      const o = el('button', 'btn small', tr('Mở')); o.onclick = () => desk.invoke('file:open', a.path);
      const r = el('button', 'icon-btn'); r.append(icon('folder', 16)); r.title = tr('Hiện trong thư mục'); r.onclick = () => desk.invoke('file:reveal', a.path);
      btns.append(o, r);
    }
    c.append(th, info, btns);
    grid.append(c);
  }
  if (!list.length) grid.append(el('div', 'hint', tr('Chưa có file nào.')));
  box.append(grid);
}

// ---------- Scheduled ----------
const TASKS = { list: null, editing: null };
const DAY_NAMES = () => [tr('CN'), tr('T2'), tr('T3'), tr('T4'), tr('T5'), tr('T6'), tr('T7')];
desk.on('tasks:changed', (list) => { TASKS.list = list; if (S.view === 'page' && S.page.name === 'scheduled') renderPage(); });
function scheduleText(s) {
  s = s || {};
  if (s.type === 'once') return tr('Một lần, {0} lúc {1}', s.date || '?', s.time || '?');
  if (s.type === 'weekly') return tr('Hằng tuần ({0}) lúc {1}', (s.days || []).map((d) => DAY_NAMES()[d]).join(', ') || '—', s.time || '?');
  return tr('Hằng ngày lúc {0}', s.time || '?');
}
async function renderScheduled(box) {
  const head = el('div', 'page-head'); head.append(el('h1', '', tr('Việc hẹn giờ')));
  const add = el('button', 'btn primary'); add.append(icon('plus', 15), el('span', '', tr('Việc mới')));
  add.onclick = () => { const d = S.settings.defaults; TASKS.editing = { name: '', engine: d.engine || 'claude', model: d.models[d.engine || 'claude'] || '', effort: '', mode: 'edits', cwd: d.cwd || S.settings.folders[0] || '', prompt: '', schedule: { type: 'daily', time: '08:00', days: [1, 2, 3, 4, 5] }, enabled: true }; renderPage(); };
  head.append(add); box.append(head);
  box.append(el('div', 'hint', tr('Đến giờ, AI Desk mở một luồng mới và gửi lời nhắn bạn đặt. Chỉ chạy khi AI Desk đang mở; việc bị lỡ trong ngày sẽ chạy khi bạn mở lại app. Ở chế độ "Hỏi trước khi làm", việc sẽ dừng chờ bạn cho phép.')));
  if (TASKS.editing) box.append(taskForm(TASKS.editing));
  if (!TASKS.list) { TASKS.list = await desk.invoke('tasks:list'); return renderPage(); }
  const tl = el('div', 'proj-threads');
  for (const task of TASKS.list) {
    const row = el('div', 'pt-row task-row');
    const sw = el('input'); sw.type = 'checkbox'; sw.checked = !!task.enabled; sw.title = tr('Bật / tắt');
    sw.onclick = (e) => e.stopPropagation();
    sw.onchange = async () => { task.enabled = sw.checked; TASKS.list = await desk.invoke('tasks:save', task); };
    const info = el('div', 'pt-title');
    info.append(el('div', '', task.name || tr('Việc hẹn giờ')), el('div', 'fsub', scheduleText(task.schedule) + ' · ' + ENGINE_SHORT[task.engine] + ' · ' + base(task.cwd) + ' · ' + modeName(task.mode) + (task.lastRun ? ' · ' + tr('lần cuối {0}', ago(task.lastRun)) : '')));
    const runNow = el('button', 'btn small', tr('Chạy ngay')); runNow.onclick = async (e) => { e.stopPropagation(); const id = await desk.invoke('tasks:run', task.id); if (id) setTimeout(() => openThread(id), 150); };
    const del = el('button', 'icon-btn'); del.append(icon('trash', 16)); del.title = tr('Xoá');
    del.onclick = async (e) => { e.stopPropagation(); if (window.confirm(tr('Xoá việc hẹn giờ "{0}"?', task.name || ''))) { TASKS.list = await desk.invoke('tasks:delete', task.id); renderPage(); } };
    row.append(sw, info, runNow, del);
    row.onclick = () => { TASKS.editing = JSON.parse(JSON.stringify(task)); renderPage(); };
    tl.append(row);
  }
  if (!TASKS.list.length) tl.append(el('div', 'hint', tr('Chưa có việc hẹn giờ nào.')));
  box.append(el('h3', '', tr('Các việc')), tl);
}
function taskForm(task) {
  const f = el('div', 'task-form glass');
  const field = (label, input) => { const l = el('label', 'tf'); l.append(el('span', '', label), input); f.append(l); return input; };
  const name = field(tr('Tên'), el('input')); name.value = task.name; name.oninput = () => { task.name = name.value; };
  const eng = field(tr('Công cụ'), el('select'));
  for (const e of ['claude', 'codex', 'agy']) eng.append(new Option(ENGINE_NAME[e], e));
  eng.value = task.engine;
  const model = field(tr('Model'), el('select'));
  const fillModels = () => { model.textContent = ''; for (const m of S.shared.models[task.engine] || []) model.append(new Option(m.name, m.id)); if (task.model) model.value = task.model; if (!model.value && model.options.length) { model.selectedIndex = 0; } task.model = model.value; };
  fillModels();
  eng.onchange = () => { task.engine = eng.value; task.model = ''; fillModels(); mode.textContent = ''; for (const x of MODES_FOR[task.engine]) mode.append(new Option(modeName(x), x)); mode.value = MODES_FOR[task.engine].includes(task.mode) ? task.mode : 'edits'; task.mode = mode.value; };
  model.onchange = () => { task.model = model.value; };
  const mode = field(tr('Chế độ quyền'), el('select'));
  for (const x of MODES_FOR[task.engine]) mode.append(new Option(modeName(x), x));
  mode.value = task.mode; mode.onchange = () => { task.mode = mode.value; };
  const folder = field(tr('Thư mục'), el('select'));
  for (const d of allFolders()) folder.append(new Option(d, d));
  folder.value = task.cwd; folder.onchange = () => { task.cwd = folder.value; };
  const prompt = field(tr('Lời nhắn gửi cho AI'), el('textarea')); prompt.rows = 4; prompt.value = task.prompt; prompt.oninput = () => { task.prompt = prompt.value; };
  const type = field(tr('Lặp lại'), el('select'));
  for (const [v, label] of [['daily', tr('Hằng ngày')], ['weekly', tr('Hằng tuần')], ['once', tr('Một lần')]]) type.append(new Option(label, v));
  type.value = task.schedule.type; type.onchange = () => { task.schedule.type = type.value; renderPage(); };
  const time = field(tr('Giờ'), el('input')); time.type = 'time'; time.value = task.schedule.time; time.onchange = () => { task.schedule.time = time.value; };
  if (task.schedule.type === 'weekly') {
    const days = el('div', 'days');
    DAY_NAMES().forEach((n, i) => { const b = el('button', 'seg-btn' + ((task.schedule.days || []).includes(i) ? ' on' : ''), n); b.onclick = () => { const s = new Set(task.schedule.days || []); s.has(i) ? s.delete(i) : s.add(i); task.schedule.days = [...s].sort(); renderPage(); }; days.append(b); });
    field(tr('Ngày'), days);
  }
  if (task.schedule.type === 'once') { const date = field(tr('Ngày'), el('input')); date.type = 'date'; date.value = task.schedule.date || ''; date.onchange = () => { task.schedule.date = date.value; }; }
  if (task.mode === 'ask') f.append(el('div', 'uerr', tr('Chế độ "Hỏi trước khi làm": việc sẽ dừng ở lần xin phép đầu tiên nếu bạn không ở máy.')));
  const btns = el('div', 'row-btns');
  const save = el('button', 'btn primary', tr('Lưu'));
  save.onclick = async () => {
    if (!task.prompt.trim() || !task.cwd) return toast(tr('Cần thư mục và lời nhắn.'));
    TASKS.list = await desk.invoke('tasks:save', task); TASKS.editing = null; renderPage(); toast(tr('Đã lưu việc hẹn giờ.'));
  };
  const cancel = el('button', 'btn', tr('Huỷ')); cancel.onclick = () => { TASKS.editing = null; renderPage(); };
  btns.append(save, cancel); f.append(btns);
  return f;
}

// ---------- Plugins ----------
const PLUG = { data: null, busy: false };
async function renderPlugins(box) {
  const head = el('div', 'page-head'); head.append(el('h1', '', tr('Plugin')));
  const again = el('button', 'btn small', tr('Làm mới')); again.onclick = () => { PLUG.data = null; renderPage(); };
  head.append(again); box.append(head);
  box.append(el('div', 'hint', tr('Plugin đã cài của từng công cụ (lệnh plugin của Claude Code và Antigravity; Codex qua giao thức của nó). Bật, tắt hoặc cài thêm ở đây; luồng đang chạy dùng thay đổi từ lượt sau hoặc khi mở lại.')));
  if (!PLUG.data) { box.append(el('div', 'hint', tr('Đang đọc danh sách plugin…'))); PLUG.data = await desk.invoke('plugins:list'); return renderPage(); }
  for (const e of ['claude', 'agy', 'codex']) {
    const sec = el('div', 'usage-sec glass');
    const h = el('div', 'uh'); h.append(el('h3', '', ENGINE_NAME[e]));
    sec.append(h);
    const d = PLUG.data[e];
    if (!d) sec.append(el('div', 'hint', tr('Chưa đọc được.')));
    else if (d.error) sec.append(el('div', 'uerr', '⚠ ' + d.error));
    else {
      if (!d.length) sec.append(el('div', 'hint', tr('Chưa cài plugin nào.')));
      for (const pl of d) {
        const row = el('div', 'plug-row');
        const info = el('div', 'pt-title'); info.append(el('div', '', pl.name + (pl.version ? ' · ' + pl.version : '')), el('div', 'fsub', pl.id + (pl.source ? ' · ' + pl.source : '')));
        row.append(info);
        if (e !== 'codex') {
          const b = el('button', 'btn small', pl.enabled ? tr('Tắt') : tr('Bật'));
          b.onclick = async () => { b.disabled = true; const r = await desk.invoke('plugins:action', e, pl.enabled ? 'disable' : 'enable', pl.id); toast(r.ok ? tr('Xong.') : tr('Không được: {0}', r.err)); PLUG.data = null; renderPage(); };
          row.append(el('span', pl.enabled ? 'tag-on' : 'tag-off', pl.enabled ? tr('đang bật') : tr('đang tắt')), b);
        } else row.append(el('span', pl.enabled ? 'tag-on' : 'tag-off', pl.enabled ? tr('đang bật') : tr('đang tắt')));
        sec.append(row);
      }
      if (e !== 'codex') {
        const add = el('div', 'row-btns');
        const inp = el('input', 'plug-input'); inp.placeholder = tr('Tên plugin để cài (ví dụ ten-plugin@marketplace)');
        const go = el('button', 'btn small', tr('Cài'));
        go.onclick = async () => { if (!inp.value.trim()) return; go.disabled = true; go.textContent = tr('Đang cài…'); const r = await desk.invoke('plugins:action', e, 'install', inp.value.trim()); toast(r.ok ? tr('Đã cài.') : tr('Không được: {0}', (r.err || r.out || '').slice(0, 200)), 6000); PLUG.data = null; renderPage(); };
        add.append(inp, go); sec.append(add);
      }
    }
    box.append(sec);
  }
}

// ---------- Connections ----------
const CONN = { data: null };
async function renderConnections(box) {
  const head = el('div', 'page-head'); head.append(el('h1', '', tr('Kết nối')));
  const again = el('button', 'btn small', tr('Kiểm tra lại')); again.onclick = () => { CONN.data = null; renderPage(); };
  head.append(again); box.append(head);
  box.append(el('div', 'hint', tr('Máy chủ MCP (công cụ ngoài) mà mỗi công cụ đang dùng. Kết nối của claude.ai (Gmail, Google Drive, Notion…) bật ở claude.ai → Settings → Connectors; Claude Code tự nạp các kết nối đó. Codex và Antigravity dùng máy chủ MCP trong cấu hình riêng của chúng.')));
  if (!CONN.data) { box.append(el('div', 'hint', tr('Đang kiểm tra (khoảng 10–30 giây)…'))); CONN.data = await desk.invoke('connections:list', S.current && S.current.cwd); return renderPage(); }
  for (const e of ['claude', 'codex', 'agy']) {
    const sec = el('div', 'usage-sec glass');
    sec.append(el('h3', '', ENGINE_NAME[e]));
    const d = CONN.data[e];
    if (!d) sec.append(el('div', 'hint', tr('Chưa đọc được.')));
    else if (d.error) sec.append(el('div', 'uerr', '⚠ ' + d.error));
    else if (d.text !== undefined) sec.append(el('pre', 'conn-pre', d.text || tr('Không có máy chủ MCP nào.')));
    else {
      if (!d.length) sec.append(el('div', 'hint', tr('Không có máy chủ MCP nào.')));
      const rank = (st) => /connected|ready|running|enabled/i.test(st) ? 0 : /pending|starting|configured/i.test(st) ? 1 : /auth/i.test(st) ? 2 : 3;
      for (const s of [...d].sort((a, b) => rank(String(a.status)) - rank(String(b.status)) || a.name.localeCompare(b.name))) {
        const row = el('div', 'plug-row');
        const st = String(s.status || ''), r = rank(st);
        const word = { 0: tr('đã kết nối'), 1: tr('chưa chạy (bật khi cần)'), 2: tr('cần đăng nhập'), 3: tr('lỗi') }[r];
        row.append(el('span', 'dot ' + ['ok', 'idle', 'att', 'bad'][r]), el('div', 'pt-title', s.name), el('span', 'fsub', word + ' · ' + st + (s.info ? ' · ' + s.info : '')));
        sec.append(row);
      }
    }
    box.append(sec);
  }
  const link = el('button', 'btn'); link.textContent = tr('Mở trang kết nối của claude.ai'); link.onclick = () => desk.invoke('open', 'https://claude.ai/settings/connectors');
  box.append(link);
}

// ---------- a project's instruction files ----------
async function projectFilesSection(box, cwd) {
  box.append(el('h3', '', tr('Hướng dẫn cho AI trong dự án này')));
  box.append(el('div', 'hint', tr('Mỗi công cụ đọc file hướng dẫn riêng trong thư mục dự án ở đầu mỗi luồng. Sửa ở đây rồi bấm Lưu.')));
  const files = await desk.invoke('project:files', cwd);
  for (const f of files) {
    const d = el('details', 'card instr');
    const s = el('summary'); s.append(el('span', 'tl', f.name + ' — ' + f.tools), el('span', 'fsub', f.exists ? tr('có') : tr('chưa có')));
    d.append(s);
    const body = el('div', 'card-body');
    if (f.content === null) body.append(el('div', 'hint', tr('File quá lớn để sửa ở đây.')));
    else {
      const ta = el('textarea', 'instr-text'); ta.value = f.content || ''; ta.rows = 14; ta.placeholder = tr('Chưa có file. Gõ hướng dẫn rồi bấm Lưu để tạo.');
      const save = el('button', 'btn small primary', tr('Lưu'));
      save.onclick = async () => { await desk.invoke('project:writeFile', cwd, f.name, ta.value); toast(tr('Đã lưu {0}', f.name)); };
      body.append(ta, save);
    }
    d.append(body);
    box.append(d);
  }
}
