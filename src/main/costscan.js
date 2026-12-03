// Token usage from the tools' own session logs, summed per day, tool and model. Run as a separate process
// (Electron as Node) so reading gigabytes never blocks the window:
//   HARU AI.exe costscan.js <cache.json>         (ELECTRON_RUN_AS_NODE=1)
// Claude Code: ~/.claude/projects/**/*.jsonl, one line per content block of a response, each repeating the response's
//   usage, so a response counts once by message id + request id. Subagent transcripts are real usage and count too.
// Codex: ~/.codex/sessions/**/rollout-*.jsonl, a token_count event per model request (last_token_usage) and the model
//   in turn_context; an event repeating the previous running total is skipped.
// Logs only grow, so each file is read from where the last scan stopped. Prints {progress} and {done} lines.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const CACHE = process.argv[2];
const VERSION = 3; // 3: Codex reports deduplicated across account folders (full rescan once)
const CHUNK = 32 * 1024 * 1024;
// Price tiers by request size: Claude Haiku 5.5 above 100K prompt tokens, OpenAI above 272K input tokens.
const LONG = [[/haiku-5-5/, 100000], [/^gpt-/, 272000]];

function load() {
  try { const c = JSON.parse(fs.readFileSync(CACHE, 'utf8')); if (c.v === VERSION) return c; } catch {}
  return { v: VERSION, files: {}, seen: {}, days: {} };
}
function day(ts) { const d = ts ? new Date(ts) : new Date(); if (isNaN(d)) return null; return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function add(c, d, engine, model, size, u) {
  if (!d || !model) return;
  const long = LONG.some(([re, lim]) => re.test(model) && size > lim);
  const key = engine + '|' + model + '|' + (long ? 'long' : 'std');
  const day = c.days[d] || (c.days[d] = {});
  const a = day[key] || (day[key] = { in: 0, out: 0, cr: 0, cw5: 0, cw1h: 0, n: 0 });
  a.in += u.in || 0; a.out += u.out || 0; a.cr += u.cr || 0; a.cw5 += u.cw5 || 0; a.cw1h += u.cw1h || 0; a.n += 1;
}
function walk(dir, out) {
  let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.jsonl')) out.push(p); }
}
// Calls fn(line) for each complete new line of a file and returns where the next scan should start.
function readNew(file, from, size, fn) {
  const fd = fs.openSync(file, 'r');
  let off = from, rest = '';
  try {
    while (off < size) {
      const len = Math.min(CHUNK, size - off);
      const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, off); off += len;
      const text = rest + buf.toString('utf8');
      const cut = text.lastIndexOf('\n');
      if (cut < 0) { rest = text; continue; }
      for (const line of text.slice(0, cut).split('\n')) if (line) fn(line);
      rest = text.slice(cut + 1);
    }
  } finally { fs.closeSync(fd); }
  return size - Buffer.byteLength(rest, 'utf8');
}

function claudeLine(c, line) {
  if (line.indexOf('"usage"') < 0 || line.indexOf('"assistant"') < 0) return;
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.type !== 'assistant' || !m.message || !m.message.usage) return;
  const model = m.message.model;
  if (!model || model === '<synthetic>') return;
  const id = (m.message.id || '') + ':' + (m.requestId || '');
  if (id.length > 1) { if (c.seen[id]) return; c.seen[id] = 1; }
  const u = m.message.usage;
  const cc = u.cache_creation || {};
  const w1h = cc.ephemeral_1h_input_tokens || 0;
  const w5 = cc.ephemeral_5m_input_tokens !== undefined ? cc.ephemeral_5m_input_tokens : Math.max(0, (u.cache_creation_input_tokens || 0) - w1h);
  const size = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
  add(c, day(m.timestamp), 'claude', model, size, { in: u.input_tokens, out: u.output_tokens, cr: u.cache_read_input_tokens, cw5: w5, cw1h: w1h });
}
function codexLine(c, st, line, file) {
  if (line.indexOf('"turn_context"') >= 0) {
    try { const m = JSON.parse(line); if (m.payload && m.payload.model) st.model = m.payload.model; } catch {}
    return;
  }
  if (line.indexOf('"token_count"') < 0) return;
  let m; try { m = JSON.parse(line); } catch { return; }
  const info = m.payload && m.payload.info; if (!info || !info.last_token_usage) return;
  const total = info.total_token_usage && info.total_token_usage.total_tokens;
  if (total !== undefined && total === st.lastTotal) return; // the same report again
  st.lastTotal = total;
  if (file && m.timestamp) { const k = 'cx:' + path.basename(file) + ':' + m.timestamp + ':' + total; if (c.seen[k]) return; c.seen[k] = 1; }
  const l = info.last_token_usage;
  const cached = l.cached_input_tokens || 0;
  // OpenAI's input count includes the cached part; output includes reasoning.
  add(c, day(m.timestamp), 'codex', st.model || 'gpt (?)', l.input_tokens || 0, { in: Math.max(0, (l.input_tokens || 0) - cached), out: l.output_tokens, cr: cached, cw5: l.cache_write_input_tokens || 0 });
}

function main() {
  const c = load();
  const files = [];
  // Every account's folders (HARU AI passes them; each real folder once), else the tools' default folders.
  let roots = null; try { roots = JSON.parse(process.env.COSTSCAN_ROOTS || 'null'); } catch {}
  const claudeRoots = (roots && roots.claude && roots.claude.length) ? roots.claude : [path.join(os.homedir(), '.claude', 'projects')];
  const codexRoots = (roots && roots.codex && roots.codex.length) ? roots.codex : [path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions')];
  for (const r of claudeRoots) { const list = []; walk(r, list); for (const f of list) files.push(['claude', f]); }
  for (const r of codexRoots) { const list = []; walk(r, list); for (const f of list) files.push(['codex', f]); }
  const work = [];
  let totalBytes = 0;
  for (const [engine, f] of files) {
    let size; try { size = fs.statSync(f).size; } catch { continue; }
    const st = c.files[f] || (c.files[f] = { off: 0 });
    // A file that shrank was rewritten: its earlier counts cannot be taken back, so it is only read again from the start
    // for new responses (ids already counted are skipped).
    if (size < st.off) { st.off = 0; st.lastTotal = undefined; }
    if (size > st.off) { work.push([engine, f, st, size]); totalBytes += size - st.off; }
  }
  let done = 0, last = 0;
  for (const [engine, f, st, size] of work) {
    const start = st.off;
    try {
      st.off = readNew(f, st.off, size, (line) => (engine === 'claude' ? claudeLine(c, line) : codexLine(c, st, line, f)));
    } catch (e) { process.stdout.write(JSON.stringify({ error: f + ': ' + e.message }) + '\n'); }
    done += size - start;
    const p = totalBytes ? Math.min(1, done / totalBytes) : 1;
    if (p - last > 0.02) { last = p; process.stdout.write(JSON.stringify({ progress: p }) + '\n'); }
  }
  c.at = Date.now();
  fs.writeFileSync(CACHE + '.tmp', JSON.stringify(c));
  fs.renameSync(CACHE + '.tmp', CACHE);
  process.stdout.write(JSON.stringify({ done: true, files: files.length, read: totalBytes }) + '\n');
}
main();
