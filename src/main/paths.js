// Finds the three CLIs on this machine (each can be changed in Settings).
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function where(name) {
  try { return execFileSync('where.exe', [name], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/).map((s) => s.trim()).filter(Boolean); }
  catch { return []; }
}
function first(list) { return list.find((p) => p && fs.existsSync(p)) || ''; }

function detect() {
  const home = process.env.USERPROFILE || '';
  const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const claude = first([path.join(home, '.local', 'bin', 'claude.exe'), ...where('claude').filter((p) => /\.exe$/i.test(p))]);
  // Codex from npm is a .cmd shim around node_modules/@openai/codex/bin/codex.js: run the .js directly.
  const codexJs = where('codex').filter((p) => /\.cmd$/i.test(p)).map((p) => path.join(path.dirname(p), 'node_modules', '@openai', 'codex', 'bin', 'codex.js'));
  const codex = first([...codexJs, ...where('codex').filter((p) => /\.exe$/i.test(p))]);
  const agy = first([path.join(local, 'agy', 'bin', 'agy.exe'), ...where('agy').filter((p) => /\.exe$/i.test(p))]);
  return { claude, codex, agy };
}

module.exports = { detect };
