// Helpers shared by the engine adapters.
const fs = require('node:fs');
const path = require('node:path');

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
const COMPUTER_TITLE = {
  screenshot: () => 'Chụp màn hình', click: (a) => (a.clicks === 2 ? 'Nhấp đúp' : a.button === 'right' ? 'Nhấp phải' : 'Bấm chuột') + ' tại ' + a.x + ', ' + a.y,
  move_mouse: (a) => 'Rê chuột tới ' + a.x + ', ' + a.y, drag: (a) => 'Kéo từ ' + a.from_x + ', ' + a.from_y + ' tới ' + a.to_x + ', ' + a.to_y,
  scroll: (a) => 'Cuộn ' + (a.down || 0) + ' nấc tại ' + a.x + ', ' + a.y, type_text: (a) => 'Gõ: ' + String(a.text || '').slice(0, 60),
  press_keys: (a) => 'Nhấn phím ' + a.keys, wait: (a) => 'Chờ ' + (a.seconds || 1) + ' giây', cursor_position: () => 'Xem vị trí chuột',
};
// The AI Desk computer tools, whatever prefix the engine puts on them (mcp__aidesk_computer__click, aidesk_computer.click…).
function computerTool(name) {
  const m = /aidesk[_-]computer[^a-z]*([a-z_]+)$/i.exec(String(name || ''));
  return m && COMPUTER_TITLE[m[1]] ? m[1] : null;
}

function toolTitle(name, input) {
  input = input || {};
  const n = String(name || '');
  const ct = computerTool(n);
  if (ct) return { kind: 'computer', title: COMPUTER_TITLE[ct](input) };
  if (/^mcp__claude-in-chrome__/.test(n)) return { kind: 'web', title: 'Chrome: ' + n.replace('mcp__claude-in-chrome__', '') + (input.url ? ' ' + input.url : '') };
  const file = input.file_path || input.path || input.notebook_path || '';
  if (/^(Bash|PowerShell|shell|exec)/i.test(n)) return { kind: 'cmd', title: input.description || input.command || n };
  if (/^(Edit|MultiEdit|Write|NotebookEdit)$/i.test(n)) return { kind: 'edit', title: (n === 'Write' ? 'Ghi ' : 'Sửa ') + file };
  if (/^Read$/i.test(n)) return { kind: 'read', title: 'Đọc ' + file };
  if (/^(Grep|Glob)$/i.test(n)) return { kind: 'search', title: 'Tìm ' + (input.pattern || '') + (input.path ? ' trong ' + input.path : '') };
  if (/^(WebFetch|WebSearch)$/i.test(n)) return { kind: 'web', title: (input.query || input.url || n) };
  if (/^(Task|Agent)$/i.test(n)) return { kind: 'agent', title: 'Trợ lý phụ: ' + (input.description || input.subagent_type || '') };
  if (/^TodoWrite$/i.test(n)) return { kind: 'todo', title: 'Cập nhật danh sách việc' };
  return { kind: 'other', title: n + (file ? ' ' + file : '') };
}

function editDiff(name, input) {
  if (!input) return null;
  if (name === 'Edit' && (input.old_string !== undefined)) return [{ path: input.file_path, old: input.old_string, new: input.new_string }];
  if (name === 'MultiEdit' && Array.isArray(input.edits)) return input.edits.map((e) => ({ path: input.file_path, old: e.old_string, new: e.new_string }));
  if (name === 'Write' && input.content !== undefined) return [{ path: input.file_path, old: '', new: input.content }];
  return null;
}

module.exports = { splitFiles, withFileList, shortJson, ms, toolTitle, editDiff, imageType, prettyCommand, computerTool, COMPUTER_TITLE };
