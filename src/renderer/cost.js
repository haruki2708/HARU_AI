// Usage page, "Tokens and cost" tab: tokens per day, tool and model from the tools' logs (main/costscan.js and the
// Antigravity ledger), priced at API rates (shared/prices.js, editable in Settings → API prices). It is what the
// tokens would cost on the pay-per-token API, not the owner's bill (they pay a subscription).
const COST = { data: null, period: '30', progress: null, loading: false };
const SERIES = { claude: { name: 'Claude Code', color: '#338ced' }, agy: { name: 'Antigravity', color: '#e76624' }, codex: { name: 'Codex', color: '#00a888' } };
const ENGINE_ORDER = ['claude', 'agy', 'codex'];

function priceOf(model) { return Prices.priceFor(model, S.settings.prices); }
function money(usd, digits) {
  if (usd === null || usd === undefined) return '—';
  const dg = digits === undefined ? 2 : digits;
  const cur = S.settings.currency || { code: 'USD', rate: 26000 };
  if (cur.code === 'VND') return Math.round(usd * (cur.rate || 0)).toLocaleString(I18n.locale()) + ' ₫';
  return '$' + usd.toLocaleString(I18n.locale(), { minimumFractionDigits: dg, maximumFractionDigits: dg });
}
function tok(n) {
  if (!n) return '0';
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e5 ? 0 : 1) + 'K';
  return String(n);
}
function dayKey(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function periodDays() {
  const all = Object.keys((COST.data && COST.data.days) || {}).sort();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (COST.period === 'all') {
    if (!all.length) return [];
    const out = []; const d = new Date(all[0] + 'T00:00:00');
    while (d <= today) { out.push(dayKey(d)); d.setDate(d.getDate() + 1); }
    return out;
  }
  if (COST.period === 'month') { const out = []; const d = new Date(today.getFullYear(), today.getMonth(), 1); while (d <= today) { out.push(dayKey(d)); d.setDate(d.getDate() + 1); } return out; }
  const n = Number(COST.period); const out = [];
  for (let i = n - 1; i >= 0; i--) { const d = new Date(today); d.setDate(d.getDate() - i); out.push(dayKey(d)); }
  return out;
}
// Sums the period: per day per engine cost, and per engine per model tokens and cost.
function costSummary() {
  const days = periodDays();
  const perDay = days.map((d) => ({ day: d, by: { claude: 0, agy: 0, codex: 0 } }));
  const models = {}; let total = 0, tokens = 0; const byEngine = { claude: 0, agy: 0, codex: 0 };
  days.forEach((d, i) => {
    const day = (COST.data.days || {})[d] || {};
    for (const [k, a] of Object.entries(day)) {
      const [engine, model, tier] = k.split('|');
      const p = priceOf(model);
      const c = Prices.cost(a, p && tier === 'long' && p.long ? p.long : p);
      const m = models[engine + '|' + model] || (models[engine + '|' + model] = { engine, model, in: 0, out: 0, cr: 0, cw: 0, n: 0, cost: 0, priced: !!p });
      m.in += a.in; m.out += a.out; m.cr += a.cr; m.cw += (a.cw5 || 0) + (a.cw1h || 0); m.n += a.n;
      tokens += a.in + a.out + a.cr + (a.cw5 || 0) + (a.cw1h || 0);
      if (c !== null) { m.cost += c; perDay[i].by[engine] = (perDay[i].by[engine] || 0) + c; byEngine[engine] += c; total += c; }
    }
  });
  return { perDay, models: Object.values(models), total, tokens, byEngine };
}

async function loadCost(refresh) {
  COST.loading = true;
  const d = await desk.invoke('cost:get', !!refresh);
  COST.data = d; COST.loading = false; COST.progress = d.scanning ? (COST.progress || 0) : null;
  if (S.view === 'page' && S.page.name === 'usage') renderPage();
}
desk.on('cost:progress', (p) => { COST.progress = p; const e = document.getElementById('costProgress'); if (e) e.textContent = tr('Đang đọc nhật ký… {0}%', Math.round(p * 100)); });
desk.on('cost:data', (d) => { COST.data = d; COST.progress = null; if (S.view === 'page' && S.page && S.page.name === 'usage' && S.usageTab === 'cost') renderPage(); });

function renderCostTab(box) {
  if (!COST.data) { box.append(el('div', 'hint', tr('Đang tải…'))); if (!COST.loading) loadCost(false); return; }
  const bar = el('div', 'cost-bar');
  const seg = el('div', 'seg');
  for (const [v, label] of [['1', tr('Hôm nay')], ['7', tr('7 ngày')], ['30', tr('30 ngày')], ['month', tr('Tháng này')], ['all', tr('Tất cả')]]) {
    const b = el('button', 'seg-btn' + (COST.period === v ? ' on' : ''), label); b.onclick = () => { COST.period = v; renderPage(); }; seg.append(b);
  }
  const curSeg = el('div', 'seg');
  const cur = S.settings.currency || { code: 'USD', rate: 26000 };
  for (const c of ['USD', 'VND']) { const b = el('button', 'seg-btn' + (cur.code === c ? ' on' : ''), c); b.onclick = async () => { S.settings = await desk.invoke('settings:currency', { code: c, rate: cur.rate || 26000 }); renderPage(); }; curSeg.append(b); }
  bar.append(seg, el('span', 'grow'), curSeg);
  if (cur.code === 'VND') {
    const rate = el('input', 'rate'); rate.type = 'number'; rate.value = cur.rate || 26000; rate.title = tr('Tỷ giá bạn tự đặt: 1 USD = ? đồng');
    rate.onchange = async () => { S.settings = await desk.invoke('settings:currency', { code: 'VND', rate: Number(rate.value) || 0 }); renderPage(); };
    bar.append(el('span', 'hint', '1 USD ='), rate, el('span', 'hint', '₫'));
  }
  const again = el('button', 'btn small', tr('Đọc lại')); again.onclick = () => { COST.progress = 0; loadCost(true); renderPage(); };
  bar.append(again);
  box.append(bar);
  if (COST.progress !== null || COST.data.scanning) { const pr = el('div', 'hint', tr('Đang đọc nhật ký… {0}%', Math.round((COST.progress || 0) * 100))); pr.id = 'costProgress'; box.append(pr); }
  const sum = costSummary();
  // Stat tiles: the period's total, then one per tool.
  const tiles = el('div', 'tiles');
  const t0 = el('div', 'tile glass'); t0.append(el('div', 'tile-l', tr('Chi phí theo giá API')), el('div', 'tile-v', money(sum.total)), el('div', 'tile-s', tr('{0} token', tok(sum.tokens))));
  tiles.append(t0);
  for (const e of ENGINE_ORDER) {
    const t = el('div', 'tile glass'); const l = el('div', 'tile-l'); const sw = el('span', 'sw'); sw.style.background = SERIES[e].color; l.append(sw, document.createTextNode(SERIES[e].name));
    t.append(l, el('div', 'tile-v small', money(sum.byEngine[e]))); tiles.append(t);
  }
  box.append(tiles);
  box.append(costChart(sum.perDay));
  box.append(costTable(sum.models));
  const notes = el('div', 'unote');
  notes.append(el('div', '', tr('Đây là số tiền nếu trả theo token trên API, không phải hoá đơn của bạn (bạn trả theo gói tháng).')),
    el('div', '', tr('Claude Code: mọi phiên trên máy này (terminal, SpaceVibe Deck, HARU AI), đọc từ nhật ký phiên. Không gồm các lượt gọi model không ghi vào nhật ký (công cụ advisor, tóm tắt khi phiên quá dài, đặt tên…); phiên dùng advisor nhiều có thể tốn hơn đáng kể so với số ở đây.')),
    el('div', '', tr('Codex: mọi phiên trong thư mục .codex. Antigravity: chỉ các lượt chạy trong HARU AI (Antigravity không cho đọc nhật ký của nó), tính từ hôm nay trở đi.')),
    el('div', '', tr('Giá lấy từ trang chính thức của Anthropic, OpenAI, Google (tháng {0}); sửa ở Cài đặt → Giá API.', Prices.SOURCES_DATE)));
  box.append(notes);
}

// Stacked bars, one per day, cost by tool. Thin bars, 2px gaps between segments, rounded top, hover for the numbers.
function costChart(perDay) {
  const wrap = el('div', 'chart glass');
  const head = el('div', 'chart-head'); head.append(el('span', 'chart-t', tr('Chi phí mỗi ngày')));
  const legend = el('span', 'legend');
  for (const e of ENGINE_ORDER) { const it = el('span', 'lg'); const sw = el('span', 'sw'); sw.style.background = SERIES[e].color; it.append(sw, document.createTextNode(SERIES[e].name)); legend.append(it); }
  head.append(legend); wrap.append(head);
  const W = 860, H = 200, L = 56, B = 22, T = 8;
  const max = Math.max(0.01, ...perDay.map((d) => ENGINE_ORDER.reduce((s, e) => s + d.by[e], 0)));
  const nice = (v) => { const p = Math.pow(10, Math.floor(Math.log10(v))); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= v); };
  const top = nice(max);
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'chart-svg');
  const mk = (tag, attrs) => { const x = document.createElementNS(ns, tag); for (const k in attrs) x.setAttribute(k, attrs[k]); return x; };
  for (let i = 0; i <= 4; i++) {
    const y = T + (H - T - B) * (1 - i / 4);
    svg.append(mk('line', { x1: L, x2: W, y1: y, y2: y, class: 'grid' }));
    const lab = mk('text', { x: L - 8, y: y + 4, class: 'axis', 'text-anchor': 'end' }); lab.textContent = money(top * i / 4, top >= 10 ? 0 : 2); svg.append(lab);
  }
  const n = perDay.length; const slot = (W - L) / Math.max(1, n); const bw = Math.max(3, Math.min(22, slot * 0.62));
  const tip = el('div', 'tip hidden');
  perDay.forEach((d, i) => {
    const x = L + slot * i + (slot - bw) / 2;
    let y = H - B;
    const segs = ENGINE_ORDER.filter((e) => d.by[e] > 0);
    segs.forEach((e, k) => {
      const h = (H - T - B) * d.by[e] / top;
      const gap = k > 0 ? 2 : 0;
      const hh = Math.max(0, h - gap);
      const topSeg = k === segs.length - 1;
      const r = topSeg ? Math.min(4, bw / 2, hh) : 0;
      const yTop = y - h;
      // Rounded only at the data end (the top of the stack).
      const p = `M${x},${y - gap} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + bw - r} Q${x + bw},${yTop} ${x + bw},${yTop + r} V${y - gap} Z`;
      svg.append(mk('path', { d: p, fill: SERIES[e].color }));
      y = yTop;
    });
    // Hit target: the whole column.
    const hit = mk('rect', { x: L + slot * i, y: T, width: slot, height: H - T - B, fill: 'transparent' });
    hit.addEventListener('mouseenter', () => {
      tip.textContent = '';
      const total = ENGINE_ORDER.reduce((s, e) => s + d.by[e], 0);
      tip.append(el('div', 'tip-h', new Date(d.day + 'T00:00:00').toLocaleDateString(I18n.locale(), { weekday: 'short', day: 'numeric', month: 'short' }) + ' · ' + money(total)));
      for (const e of ENGINE_ORDER) if (d.by[e] > 0) { const r = el('div', 'tip-r'); const sw = el('span', 'sw'); sw.style.background = SERIES[e].color; r.append(sw, document.createTextNode(SERIES[e].name + ': ' + money(d.by[e]))); tip.append(r); }
      tip.classList.remove('hidden');
      const bx = svg.getBoundingClientRect(); const px = (L + slot * i + slot / 2) / W * bx.width;
      tip.style.left = Math.min(bx.width - 180, Math.max(0, px - 80)) + 'px';
    });
    hit.addEventListener('mouseleave', () => tip.classList.add('hidden'));
    svg.append(hit);
    const every = Math.ceil(n / 10);
    if (i % every === 0 || i === n - 1) { const lab = mk('text', { x: L + slot * i + slot / 2, y: H - 6, class: 'axis', 'text-anchor': 'middle' }); lab.textContent = d.day.slice(8) + '/' + d.day.slice(5, 7); svg.append(lab); }
  });
  const area = el('div', 'chart-area'); area.append(svg, tip); wrap.append(area);
  return wrap;
}
function costTable(models) {
  const wrap = el('div', 'glass cost-table-wrap');
  const table = el('table', 'cost-table');
  const head = el('tr'); for (const h of [tr('Model'), tr('Lượt gọi'), tr('Vào'), tr('Ghi cache'), tr('Đọc cache'), tr('Ra'), tr('Chi phí')]) head.append(el('th', '', h));
  table.append(head);
  for (const e of ENGINE_ORDER) {
    const list = models.filter((m) => m.engine === e).sort((a, b) => b.cost - a.cost || (b.in + b.out) - (a.in + a.out));
    if (!list.length) continue;
    const sec = el('tr', 'sec'); const td = el('td'); td.colSpan = 7; const sw = el('span', 'sw'); sw.style.background = SERIES[e].color; td.append(sw, document.createTextNode(SERIES[e].name)); sec.append(td); table.append(sec);
    for (const m of list) {
      const r = el('tr');
      r.append(el('td', 'mono', m.model), el('td', 'num', m.n.toLocaleString(I18n.locale())), el('td', 'num', tok(m.in)), el('td', 'num', tok(m.cw)), el('td', 'num', tok(m.cr)), el('td', 'num', tok(m.out)),
        el('td', 'num strong', m.priced ? money(m.cost) : tr('chưa có giá')));
      table.append(r);
    }
  }
  if (table.children.length === 1) { const r = el('tr'); const td = el('td', 'hint'); td.colSpan = 7; td.textContent = tr('Không có lượt nào trong khoảng này.'); r.append(td); table.append(r); }
  wrap.append(table);
  return wrap;
}

// Settings → API prices: every known model (defaults and any seen in the logs), editable per 1M tokens.
function renderPricesPanel(body) {
  body.append(el('div', 'hint', tr('Giá theo 1 triệu token (USD). Sửa ô nào thì giá đó dùng cho mọi lượt cũ và mới. Để trống: tính như 0.')));
  const over = Object.assign({}, S.settings.prices || {});
  const keys = new Set(Object.keys(Prices.DEFAULTS));
  for (const day of Object.values((COST.data && COST.data.days) || {})) for (const k of Object.keys(day)) keys.add(Prices.keyOf(k.split('|')[1]));
  for (const k of Object.keys(over)) keys.add(k);
  const table = el('table', 'cost-table prices');
  const head = el('tr'); for (const h of ['Model', tr('Vào'), tr('Ra'), tr('Đọc cache'), tr('Ghi cache 5 phút'), tr('Ghi cache 1 giờ')]) head.append(el('th', '', h));
  table.append(head);
  const fields = ['in', 'out', 'cr', 'cw5', 'cw1h'];
  for (const k of [...keys].sort()) {
    const p = over[k] || Prices.DEFAULTS[k] || null;
    const r = el('tr'); r.append(el('td', 'mono', k + (over[k] ? ' ✎' : '')));
    for (const f of fields) {
      const td = el('td'); const inp = el('input', 'price'); inp.type = 'number'; inp.step = 'any'; inp.value = p && p[f] !== undefined ? +p[f].toFixed(4) : '';
      inp.placeholder = '—';
      inp.onchange = async () => {
        const cur = Object.assign({}, over[k] || Prices.DEFAULTS[k] || {});
        cur[f] = inp.value === '' ? 0 : Number(inp.value);
        over[k] = cur; S.settings = await desk.invoke('prices:set', over); toast(tr('Đã lưu giá {0}.', k));
      };
      td.append(inp); r.append(td);
    }
    table.append(r);
  }
  body.append(table);
  const reset = el('button', 'btn', tr('Khôi phục giá mặc định'));
  reset.onclick = async () => { S.settings = await desk.invoke('prices:set', {}); renderSettings(); toast(tr('Đã dùng lại giá mặc định.')); };
  body.append(reset, el('p', 'hint', tr('Giá mặc định lấy từ trang chính thức của Anthropic, OpenAI, Google (tháng {0}). Giá dài hạn (Haiku 5.5 trên 100K token, GPT trên 272K token) dùng bảng riêng có sẵn.', Prices.SOURCES_DATE)));
}
