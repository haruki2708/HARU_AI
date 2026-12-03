// The right-hand pane: a small browser for web pages and local files (HTML, PDF, images, text). This file draws its
// frame and address bar; the page itself is a native view that main lays over #paneBody (main/pane.js).
const PANE = { open: false, url: '' };

function paneReport() {
  if (!PANE.open) return;
  const r = $('paneBody').getBoundingClientRect();
  desk.invoke('pane:bounds', { x: r.left, y: r.top, width: r.width, height: r.height });
}
function openPane(target) {
  PANE.open = true;
  $('pane').classList.remove('hidden'); $('paneSplit').classList.remove('hidden');
  $('paneBtn').classList.add('on');
  requestAnimationFrame(() => { paneReport(); desk.invoke('pane:open', target || 'about:blank'); });
  if (!target) setTimeout(() => { $('paneUrl').focus(); $('paneUrl').select(); }, 50);
}
// The AI is about to act in the pane: show it without loading anything (main loads the page).
function revealPane() {
  if (PANE.open) return;
  PANE.open = true;
  $('pane').classList.remove('hidden'); $('paneSplit').classList.remove('hidden'); $('paneBtn').classList.add('on');
  requestAnimationFrame(paneReport);
}
function closePane() {
  PANE.open = false;
  $('pane').classList.add('hidden'); $('paneSplit').classList.add('hidden'); $('paneBtn').classList.remove('on');
  desk.invoke('pane:close');
}
// A native view always sits above the page, so it steps aside while a dialog, menu or toast list is open.
function paneCoverCheck() {
  const covered = ['settings', 'importModal', 'searchModal', 'menu'].some((id) => !$(id).classList.contains('hidden'));
  if (covered !== PANE.covered) { PANE.covered = covered; desk.invoke('pane:cover', covered); }
}
function paneLabel(url) {
  if (!url || url === 'about:blank') return '';
  if (/^file:/i.test(url)) { try { return decodeURIComponent(url.replace(/^file:\/\/\/?/i, '')).replace(/\//g, '\\'); } catch { return url; } }
  return url;
}
function wirePane() {
  setIcon('paneBtn', 'globe'); setIcon('paneBack', 'left'); setIcon('paneFwd', 'right'); setIcon('paneExt', 'open');
  $('paneBtn').onclick = () => (PANE.open ? closePane() : openPane(PANE.url || ''));
  $('paneClose').onclick = closePane;
  $('paneBack').onclick = () => desk.invoke('pane:nav', 'back');
  $('paneFwd').onclick = () => desk.invoke('pane:nav', 'forward');
  $('paneReload').onclick = () => desk.invoke('pane:nav', 'reload');
  $('paneExt').onclick = () => desk.invoke('pane:nav', 'external');
  $('paneUrl').placeholder = tr('Gõ địa chỉ web, đường dẫn file, hoặc từ khoá để tìm');
  $('paneUrl').onkeydown = (e) => { if (e.key === 'Enter') { desk.invoke('pane:nav', 'go', $('paneUrl').value); $('paneBody').focus(); } };
  desk.on('pane:state', (st) => {
    PANE.url = st.url;
    if (document.activeElement !== $('paneUrl')) $('paneUrl').value = paneLabel(st.url);
    $('paneBack').disabled = !st.back; $('paneFwd').disabled = !st.fwd;
    $('paneReload').textContent = st.loading ? '✕' : '↻';
  });
  desk.on('pane:reveal', revealPane);
  new ResizeObserver(paneReport).observe($('paneBody'));
  window.addEventListener('resize', paneReport);
  const mo = new MutationObserver(paneCoverCheck);
  for (const id of ['settings', 'importModal', 'searchModal', 'menu']) mo.observe($(id), { attributes: true, attributeFilter: ['class'] });
  const pane = $('pane'); const w = Number(localStorage.getItem('paneW')); if (w) pane.style.width = w + 'px';
  $('paneSplit').onmousedown = (e) => {
    const x0 = e.clientX, w0 = pane.offsetWidth;
    desk.invoke('pane:cover', true); // the native view would swallow the mouse while dragging
    const move = (ev) => { pane.style.width = Math.min(innerWidth - 520, Math.max(320, w0 - (ev.clientX - x0))) + 'px'; };
    const up = () => { localStorage.setItem('paneW', pane.offsetWidth); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); desk.invoke('pane:cover', PANE.covered); paneReport(); };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  };
}

// ---------- files the AI created or changed in a turn ----------
const PREVIEW = /\.(html?|pdf|png|jpe?g|gif|webp|svg|bmp|txt|md|json|csv|log|xml)$/i;
// Antigravity writes paths as /D:/dir/file; relative paths are inside the thread's folder.
function absPath(p, cwd) {
  p = String(p || '').replace(/^\/([a-z]:)/i, '$1');
  if (/^[a-z]:[\\/]/i.test(p) || p.startsWith('\\\\')) return p.replace(/\//g, '\\');
  return (cwd || '').replace(/[\\/]+$/, '') + '\\' + p.replace(/\//g, '\\');
}
function turnFiles(items, end, cwd) {
  let start = end; while (start > 0 && items[start - 1].k !== 'user') start--;
  const seen = new Map();
  for (let i = start; i < end; i++) {
    const it = items[i];
    if (it.k !== 'tool' || !it.diff || it.status === 'error') continue;
    for (const f of it.diff) {
      if (!f.path || f.kind === 'delete') continue;
      const p = absPath(f.path, cwd);
      const created = f.kind === 'add' || (f.old === '' && !!f.new);
      const k = p.toLowerCase();
      if (!seen.has(k)) seen.set(k, { path: p, created });
    }
  }
  return [...seen.values()];
}
function fileKind(p) {
  const ext = (p.match(/\.([a-z0-9]+)$/i) || [, ''])[1].toLowerCase();
  const map = { pdf: 'PDF', html: tr('Trang web'), htm: tr('Trang web'), docx: 'Word', doc: 'Word', xlsx: 'Excel', xls: 'Excel', pptx: 'PowerPoint', md: 'Markdown', txt: tr('Văn bản'), json: 'JSON', csv: 'CSV', zip: 'ZIP',
    png: tr('Ảnh'), jpg: tr('Ảnh'), jpeg: tr('Ảnh'), gif: tr('Ảnh'), webp: tr('Ảnh'), svg: tr('Ảnh'), mp4: 'Video', mp3: 'Audio', wav: 'Audio' };
  if (map[ext]) return map[ext] + (map[ext] === tr('Ảnh') ? ' · ' + ext.toUpperCase() : '');
  if (/^(js|ts|py|gd|cs|cpp|c|h|java|go|rs|rb|php|sh|ps1|bat|cmd|css|scss|tscn|tres|cfg|ini|yaml|yml|toml)$/.test(ext)) return tr('Mã nguồn') + ' · ' + ext.toUpperCase();
  return ext ? ext.toUpperCase() : tr('Tệp');
}
function fileCards(files) {
  const box = el('div', 'fcards');
  const shown = files.slice(0, 6);
  shown.forEach((f) => {
    const c = el('div', 'fcard');
    const th = el('div', 'fthumb');
    if (isImage(f.path)) { const img = el('img'); img.src = fileUrl(f.path); img.onerror = () => { img.remove(); th.textContent = '🖼'; }; th.append(img); }
    else th.textContent = /\.pdf$/i.test(f.path) ? 'PDF' : /\.html?$/i.test(f.path) ? '</>' : '📄';
    const info = el('div', 'finfo');
    info.append(el('div', 'fname', base(f.path)), el('div', 'fsub', fileKind(f.path) + ' · ' + (f.created ? tr('mới tạo') : tr('đã sửa'))));
    info.title = f.path;
    const btns = el('div', 'fbtns');
    if (PREVIEW.test(f.path)) { const v = el('button', 'btn small', tr('Xem')); v.onclick = () => openPane(f.path); btns.append(v); }
    const o = el('button', 'btn small', tr('Mở')); o.title = tr('Mở bằng chương trình mặc định'); o.onclick = async () => { if (await desk.invoke('file:open', f.path) === 'missing') toast(tr('File không còn ở đó.')); };
    const r = el('button', 'icon-btn'); r.append(icon('folder', 16)); r.title = tr('Hiện trong thư mục'); r.onclick = () => desk.invoke('file:reveal', f.path);
    const s = el('button', 'icon-btn'); s.append(icon('down', 16)); s.title = tr('Lưu một bản sao…'); s.onclick = async () => { const to = await desk.invoke('file:saveCopy', f.path); if (to) toast(tr('Đã lưu {0}', to)); };
    btns.append(o, r, s);
    c.append(th, info, btns);
    box.append(c);
  });
  if (files.length > shown.length) box.append(el('div', 'hint', tr('… và {0} file khác', files.length - shown.length)));
  // Mark files that are gone (moved or deleted later).
  desk.invoke('files:stat', shown.map((f) => f.path)).then((sizes) => sizes.forEach((sz, i) => { if (sz === null) box.children[i].classList.add('gone'); }));
  return box;
}

// ---------- grouping finished steps ----------
function isStep(it) { return it.k === 'tool' || it.k === 'think'; }
function stepsSummary(run, cwd) {
  const created = new Set(), edited = new Set(); let cmd = 0, read = 0, search = 0, browse = 0, used = 0;
  for (const it of run) {
    if (it.k === 'tool' && it.diff && it.diff.length) {
      for (const f of it.diff) { const k = String(f.path || '').toLowerCase(); if (f.kind === 'add' || (f.old === '' && !!f.new)) created.add(k); else edited.add(k); }
      used++;
    } else if (it.k === 'tool' && it.kind === 'cmd') { cmd++; used++; }
    else if (it.k === 'tool' && it.kind === 'read') { read++; used++; }
    else if (it.k === 'tool' && (it.kind === 'search' || it.kind === 'web')) { search++; used++; }
    else if (it.k === 'tool' && it.kind === 'browser') { browse++; used++; }
  }
  for (const k of created) edited.delete(k);
  const parts = [];
  if (created.size) parts.push(tr('tạo {0} file', created.size));
  if (edited.size) parts.push(tr('sửa {0} file', edited.size));
  if (cmd) parts.push(tr('chạy {0} lệnh', cmd));
  if (read) parts.push(tr('đọc {0} file', read));
  if (search) parts.push(tr('tìm {0} lần', search));
  if (browse) parts.push(tr('dùng trình duyệt {0} lần', browse));
  const rest = run.length - used;
  if (rest) parts.push(parts.length ? tr('{0} bước khác', rest) : tr('{0} bước', rest));
  const text = parts.length > 1 ? parts.slice(0, -1).join(', ') + ' ' + tr('và') + ' ' + parts[parts.length - 1] : parts[0] || '';
  const s = tr('Đã {0}', text);
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function stepsGroup(run, first, cwd) {
  const d = el('details', 'steps');
  const s = el('summary');
  s.append(el('span', 'steps-t', stepsSummary(run, cwd)), el('span', 'steps-a', '›'));
  const imgs = [];
  for (const it of run) for (const f of it.diff || []) if (isImage(f.path || '') && imgs.length < 3) imgs.push(absPath(f.path, cwd));
  if (imgs.length) { const th = el('span', 'steps-th'); for (const p of imgs) { const im = el('img'); im.src = fileUrl(p); im.onerror = () => im.remove(); th.append(im); } s.append(th); }
  d.append(s);
  const body = el('div', 'steps-body');
  run.forEach((it, k) => { const e = renderItem(it, first + k); S.els[first + k] = e; body.append(e); });
  d.append(body);
  return d;
}
