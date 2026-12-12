// Helpers shared by the engine adapters.
const fs = require('node:fs');
const path = require('node:path');
const T = require('../../shared/i18n').tr;

const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function imageType(file) { return IMAGE_TYPES[path.extname(file).toLowerCase()] || null; }

// Splits attachments into images the model can see and other files it is told about by path.
function splitFiles(files) {
  const images = [], others = [];
  for (const f of files || []) {
    let size = 0;
    try { size = fs.statSync(f).size; } catch { others.push(f); continue; }
    if (imageType(f) && size <= MAX_IMAGE_BYTES) images.push({ path: f, mime: imageType(f), data: () => fs.readFileSync(f).toString('base64') });
    else others.push(f);
  }
  return { images, others };
}

function withFileList(text, files) {
  if (!files || !files.length) return text;
  return (text ? text + '\n\n' : '') + 'Tệp đính kèm:\n' + files.map((f) => '- ' + f).join('\n');
}

function shortJson(value, max = 4000) {
  let s;
  try { s = typeof value === 'string' ? value : JSON.stringify(value, null, 2); } catch { s = String(value); }
  return s && s.length > max ? s.slice(0, max) + '\n…' : s || '';
}

function ms(start) { return Date.now() - start; }

// "C:\...\pwsh.exe" -Command 'git status'  ->  git status  (Codex wraps every command in the shell call).
function prettyCommand(cmd) {
  const m = /^\s*"?[^"]*?(pwsh|powershell|cmd|bash|sh)(\.exe)?"?\s+(-NoProfile\s+)?(-Command|-c|\/c|\/d \/c)\s+([\s\S]*)$/i.exec(String(cmd || ''));
  if (!m) return cmd;
  let inner = m[5].trim();
  if ((inner.startsWith("'") && inner.endsWith("'")) || (inner.startsWith('"') && inner.endsWith('"'))) inner = inner.slice(1, -1);
  return inner;
}

// One line saying what a tool call does, for the card title.
// HARU AI's browser tools (src/mcp/browser.js), whatever prefix the engine adds (mcp__aidesk_browser__click…).
const BROWSER_TITLE = {
  navigate: (a) => T('Trình duyệt: mở {0}', a.url || ''), read_page: () => T('Trình duyệt: đọc trang'), click: (a) => T('Trình duyệt: bấm [{0}]', a.ref),
  click_at: (a) => T('Trình duyệt: bấm ({0}, {1})', Math.round(a.x || 0), Math.round(a.y || 0)),
  type: (a) => T('Trình duyệt: gõ "{0}"', String(a.text || '').slice(0, 50)),
  upload_file: (a) => T('Trình duyệt: tải lên {0} tệp', Array.isArray(a.files) ? a.files.length : 1),
  press_key: (a) => T('Trình duyệt: nhấn {0}', a.key || ''),
  scroll: (a) => T('Trình duyệt: cuộn {0}', a.direction === 'up' ? T('lên') : T('xuống')), back: () => T('Trình duyệt: quay lại'), screenshot: () => T('Trình duyệt: chụp trang'),
};
function browserTool(name) {
  const m = /aidesk[_-]browser[^a-z]*([a-z_]+)$/i.exec(String(name || ''));
  return m && BROWSER_TITLE[m[1]] ? m[1] : null;
}
function toolTitle(name, input) {
  input = input || {};
  const n = String(name || '');
  const bt = browserTool(n);
  if (bt) return { kind: 'browser', title: BROWSER_TITLE[bt](input) };
  if (/^mcp__claude-in-chrome__/.test(n)) return { kind: 'web', title: 'Chrome: ' + n.replace('mcp__claude-in-chrome__', '') + (input.url ? ' ' + input.url : '') };
  const file = input.file_path || input.path || input.notebook_path || '';
  if (/^(Bash|PowerShell|shell|exec)/i.test(n)) return { kind: 'cmd', title: input.description || input.command || n };
  if (/^(Edit|MultiEdit|Write|NotebookEdit)$/i.test(n)) return { kind: 'edit', title: (n === 'Write' ? T('Ghi {0}', file) : T('Sửa {0}', file)) };
  if (/^Read$/i.test(n)) return { kind: 'read', title: T('Đọc {0}', file) };
  if (/^(Grep|Glob)$/i.test(n)) return { kind: 'search', title: input.path ? T('Tìm {0} trong {1}', input.pattern || '', input.path) : T('Tìm {0}', input.pattern || '') };
  if (/^(WebFetch|WebSearch)$/i.test(n)) return { kind: 'web', title: (input.query || input.url || n) };
  if (/^(Task|Agent)$/i.test(n)) return { kind: 'agent', title: T('Trợ lý phụ: {0}', input.description || input.subagent_type || '') };
  if (/^TodoWrite$/i.test(n)) return { kind: 'todo', title: T('Cập nhật danh sách việc') };
  return { kind: 'other', title: n + (file ? ' ' + file : '') };
}

function editDiff(name, input) {
  if (!input) return null;
  if (name === 'Edit' && (input.old_string !== undefined)) return [{ path: input.file_path, old: input.old_string, new: input.new_string }];
  if (name === 'MultiEdit' && Array.isArray(input.edits)) return input.edits.map((e) => ({ path: input.file_path, old: e.old_string, new: e.new_string }));
  if (name === 'Write' && input.content !== undefined) return [{ path: input.file_path, old: '', new: input.content }];
  return null;
}

module.exports = { splitFiles, withFileList, shortJson, ms, toolTitle, editDiff, imageType, prettyCommand, browserTool, BROWSER_TITLE };
