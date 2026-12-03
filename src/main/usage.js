// Account usage of the three tools, read without any model call, in one shape for the window:
//   { engine, plan, rows: [{ label, sub, used (0-100), resetsAt (ISO or ''), severity }], notes: [string], at, error }
// Claude Code: control_request get_usage (after initialize). Codex: account/rateLimits/read. Antigravity: `agy usage --json`.
const { execFile } = require('node:child_process');
const { JsonlProcess } = require('./engines/proc');
const T = require('../shared/i18n').tr;

function severity(used) { return used >= 90 ? 'critical' : used >= 70 ? 'warning' : 'normal'; }
function cap(s) { return s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : ''; }

function fromClaude(r) {
  const rl = (r && r.rate_limits) || {};
  const out = { engine: 'claude', plan: cap(r && r.subscription_type), rows: [], notes: [], at: Date.now() };
  const shares = rl.weekly_scoped_shares || [];
  (rl.limits || []).forEach((l, i) => {
    let label = l.kind;
    let sub = '';
    if (l.kind === 'session') label = T('Phiên hiện tại (5 giờ)');
    else if (l.kind === 'weekly_all') label = T('Cả tuần (mọi model)');
    else if (l.kind === 'weekly_scoped') {
      const m = l.scope && l.scope.model && l.scope.model.display_name;
      const s = l.scope && l.scope.surface;
      label = T('{0} (theo tuần)', m || s || T('Giới hạn riêng'));
      const share = shares.find((x) => x.limit_index === i);
      if (share && share.allowance_percent_of_weekly) sub = T('Tối đa {0}% giới hạn tuần', share.allowance_percent_of_weekly);
    }
    const used = Math.round(l.percent_precise !== undefined && l.percent_precise !== null ? l.percent_precise : l.percent || 0);
    out.rows.push({ label, sub, used, resetsAt: l.resets_at || '', severity: l.severity || severity(used) });
  });
  if (!out.rows.length) {
    if (rl.five_hour) out.rows.push({ label: T('Phiên hiện tại (5 giờ)'), sub: '', used: Math.round(rl.five_hour.utilization || 0), resetsAt: rl.five_hour.resets_at || '', severity: severity(rl.five_hour.utilization || 0) });
    if (rl.seven_day) out.rows.push({ label: T('Cả tuần (mọi model)'), sub: '', used: Math.round(rl.seven_day.utilization || 0), resetsAt: rl.seven_day.resets_at || '', severity: severity(rl.seven_day.utilization || 0) });
  }
  const br = rl.seven_day_breakdown && rl.seven_day_breakdown.rows;
  if (br && br.some((x) => x.percent > 0)) out.notes.push(T('Tuần này dùng cho: {0}', br.filter((x) => x.percent > 0).map((x) => x.display_name + ' ' + x.percent + '%').join(', ')));
  const ex = rl.extra_usage;
  if (ex) out.notes.push(ex.is_enabled ? T('Tín dụng dùng thêm: đã dùng {0} / {1} {2}', (ex.used_credits / 100).toFixed(2), (ex.monthly_limit / 100).toFixed(2), ex.currency || 'USD') : T('Tín dụng dùng thêm: đang tắt'));
  return out;
}

// From a rate_limit_event (sent during a turn) when get_usage has not answered yet.
function fromClaudeEvent(info) {
  const w = (info && info.unifiedWindows) || {};
  const rows = [];
  const iso = (s) => (s ? new Date(s * 1000).toISOString() : '');
  if (w.five_hour) rows.push({ label: T('Phiên hiện tại (5 giờ)'), sub: '', used: Math.round((w.five_hour.utilization || 0) * 100), resetsAt: iso(w.five_hour.resetsAt), severity: severity((w.five_hour.utilization || 0) * 100) });
  if (w.seven_day) rows.push({ label: T('Cả tuần (mọi model)'), sub: '', used: Math.round((w.seven_day.utilization || 0) * 100), resetsAt: iso(w.seven_day.resetsAt), severity: severity((w.seven_day.utilization || 0) * 100) });
  return { engine: 'claude', plan: '', rows, notes: [], at: Date.now() };
}

function windowName(mins) {
  if (!mins) return '';
  if (mins <= 300) return T('{0} giờ', Math.round(mins / 60));
  if (mins <= 1440) return T('ngày');
  if (mins <= 10080) return T('tuần');
  return T('{0} ngày', Math.round(mins / 1440));
}
function fromCodex(r) {
  const rl = (r && r.rateLimits) || r || {};
  const out = { engine: 'codex', plan: cap(rl.planType), rows: [], notes: [], at: Date.now() };
  for (const [key, w] of [['primary', rl.primary], ['secondary', rl.secondary]]) {
    if (!w || w.usedPercent === undefined || w.usedPercent === null) continue;
    const used = Math.round(w.usedPercent);
    out.rows.push({ window: !w.windowDurationMins ? '' : w.windowDurationMins <= 300 ? 'five_hour' : 'seven_day', label: T('Giới hạn {0}', windowName(w.windowDurationMins)).trim(), sub: key === 'primary' ? '' : T('Giới hạn phụ'), used, resetsAt: w.resetsAt ? new Date(w.resetsAt * 1000).toISOString() : '', severity: severity(used) });
  }
  const resets = r && r.rateLimitResetCredits;
  if (resets && resets.availableCount) out.notes.push(T('Còn {0} lượt làm mới giới hạn miễn phí (dùng trong app Codex)', resets.availableCount));
  if (rl.credits && rl.credits.hasCredits) out.notes.push(T('Tín dụng: {0}', rl.credits.unlimited ? T('không giới hạn') : (rl.credits.balance || 0)));
  if (rl.rateLimitReachedType) out.notes.push(T('Đã chạm giới hạn: {0}', rl.rateLimitReachedType));
  return out;
}

function fromAgy(j) {
  const data = j && j.command && j.command.data;
  const out = { engine: 'agy', plan: '', rows: [], notes: [], at: Date.now() };
  for (const g of (data && data.groups) || []) {
    const group = /^gemini/i.test(g.name) ? 'Gemini' : /claude/i.test(g.name) ? T('Claude và GPT') : g.name;
    for (const b of g.buckets || []) {
      const used = Math.round((1 - (b.remaining_fraction !== undefined ? b.remaining_fraction : 1)) * 100);
      const never = !b.reset_time || /^1970/.test(b.reset_time);
      out.rows.push({ group: /^gemini/i.test(g.name) ? 'gemini' : 'other', groupName: group, window: b.window === 'weekly' ? 'seven_day' : b.window === '5h' ? 'five_hour' : '',
        label: group + ' · ' + (b.window === 'weekly' ? T('tuần') : b.window === '5h' ? T('{0} giờ', 5) : b.window), sub: never ? T('Chưa dùng trong khung này') : '', used,
        resetsAt: never ? '' : b.reset_time, severity: severity(used), hint: g.description || '' });
    }
  }
  if (data && data.groups && data.groups.length) out.notes.push(T('Các model trong cùng nhóm dùng chung giới hạn tuần và 5 giờ; việc ngắn hoặc model rẻ thì giới hạn lâu hết hơn.'));
  return out;
}

// One short-lived `claude -p` process: initialize, get_usage, quit. No prompt, no model call.
function claudeUsage(exe, cwd, env) {
  return new Promise((resolve) => {
    if (!exe) return resolve({ engine: 'claude', rows: [], notes: [], error: T('Chưa tìm thấy {0}', 'Claude Code') });
    const io = new JsonlProcess(exe, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { cwd, env: env && Object.keys(env).length ? Object.assign({}, process.env, env) : undefined });
    let done = false, signedOut = false;
    const finish = (v) => { if (done) return; done = true; clearTimeout(timer); io.kill(); resolve(v); };
    const timer = setTimeout(() => finish({ engine: 'claude', rows: [], notes: [], error: T('Claude Code không trả lời') }), 25000);
    io.on('message', (m) => {
      if (m.type !== 'control_response' || !m.response) return;
      if (m.response.request_id === 'init') { signedOut = ((m.response.response || {}).account || {}).tokenSource === 'none'; io.write({ type: 'control_request', request_id: 'usage', request: { subtype: 'get_usage' } }); }
      // A folder with no sign-in (an account added but not signed in yet) answers with no limits at all.
      if (m.response.request_id === 'usage' && signedOut) return finish({ engine: 'claude', rows: [], notes: [], error: T('Tài khoản này chưa đăng nhập. Vào Cài đặt → Tài khoản và bấm Đăng nhập ở dòng của nó.') });
      if (m.response.request_id === 'usage') finish(m.response.subtype === 'success' ? fromClaude(m.response.response) : { engine: 'claude', rows: [], notes: [], error: m.response.error || T('lỗi') });
    });
    io.on('exit', (code, tail) => finish({ engine: 'claude', rows: [], notes: [], error: T('Claude Code đã dừng (mã {0}).', code) + ' ' + (tail || '').slice(-200) }));
    io.write({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize', hooks: null } });
  });
}

function agyUsage(exe) {
  return new Promise((resolve) => {
    if (!exe) return resolve({ engine: 'agy', rows: [], notes: [], error: T('Chưa tìm thấy {0}', 'Antigravity') });
    execFile(exe, ['usage', '--json'], { windowsHide: true, timeout: 30000, encoding: 'utf8' }, (err, stdout) => {
      try { resolve(fromAgy(JSON.parse(stdout))); }
      catch { resolve({ engine: 'agy', rows: [], notes: [], error: (err && err.message) || T('Không đọc được `agy usage`') }); }
    });
  });
}

async function codexUsage(hub) {
  try {
    await hub.ensure();
    const r = await hub.rpc.request('account/rateLimits/read', {});
    return fromCodex(r);
  } catch (e) { return { engine: 'codex', rows: [], notes: [], error: e.message }; }
}

module.exports = { claudeUsage, agyUsage, codexUsage, fromClaude, fromClaudeEvent, fromCodex, fromAgy };
