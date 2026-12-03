// Several accounts per tool. Claude Code and Codex keep each account in its own folder (CLAUDE_CONFIG_DIR / CODEX_HOME);
// the main account is the tool's default folder. Antigravity signs in one Google account per Windows user (it keeps the
// sign-in in Windows Credential Manager), so it has only its main account.
//
// A folder HARU AI creates for a new account shares the main account's sessions, memory, plugins and skills through
// junctions (no admin rights needed), so a thread moves between accounts with its whole session. A folder that already
// exists (made for the lanes, say) is used as it is; a session is copied into it when a thread moves there.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const MAX = 5;
const MULTI = ['claude', 'codex'];

function defaultHome(engine) {
  if (engine === 'claude') return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  if (engine === 'codex') return process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  return '';
}
// The accounts of a tool, main first: [{ id, name, home }]. settings.accountList[engine] holds the extra ones.
function list(settings, engine) {
  const extra = ((settings.accountList || {})[engine] || []).filter((a) => a && a.id && a.id !== 'main');
  const mainName = ((settings.accountNames || {})[engine]) || '';
  return [{ id: 'main', name: mainName, home: '' }].concat(MULTI.includes(engine) ? extra : []);
}
function get(settings, engine, id) { return list(settings, engine).find((a) => a.id === (id || 'main')) || list(settings, engine)[0]; }
function homeOf(settings, engine, id) { const a = get(settings, engine, id); return (a && a.home) || defaultHome(engine); }
// Environment for a tool process of this account ({} for the main account).
function env(settings, engine, id) {
  const a = get(settings, engine, id);
  if (!a || a.id === 'main' || !a.home) return {};
  if (engine === 'claude') return { CLAUDE_CONFIG_DIR: a.home };
  if (engine === 'codex') return { CODEX_HOME: a.home };
  return {};
}
// Key for per-account data (usage, account text): 'claude' for the main account, 'claude:<id>' for the others.
function key(engine, id) { return !id || id === 'main' ? engine : engine + ':' + id; }

function real(p) { try { return fs.realpathSync(p); } catch { return path.resolve(p); } }
function junction(target, at) {
  if (fs.existsSync(at)) return;
  fs.mkdirSync(target, { recursive: true });
  fs.symlinkSync(target, at, 'junction');
}
// A new account folder that shares the main account's sessions and setup.
function createHome(engine, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const main = defaultHome(engine);
  if (engine === 'claude') {
    for (const d of ['projects', 'plugins', 'skills', 'agents', 'commands']) {
      if (d === 'projects' || fs.existsSync(path.join(main, d))) { try { junction(path.join(main, d), path.join(dir, d)); } catch {} }
    }
    for (const f of ['settings.json', 'CLAUDE.md']) { try { if (fs.existsSync(path.join(main, f)) && !fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(main, f), path.join(dir, f)); } catch {} }
  } else if (engine === 'codex') {
    try { junction(path.join(main, 'sessions'), path.join(dir, 'sessions')); } catch {}
    for (const f of ['config.toml', 'AGENTS.md']) { try { if (fs.existsSync(path.join(main, f)) && !fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(main, f), path.join(dir, f)); } catch {} }
  }
  return dir;
}

function findFile(dir, test, depth = 5) {
  let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isFile() && test(e.name)) return p;
  }
  if (depth <= 0) return null;
  for (const e of entries) { if (e.isDirectory() || e.isSymbolicLink()) { const r = findFile(path.join(dir, e.name), test, depth - 1); if (r) return r; } }
  return null;
}
// Makes a tool's session available in another account's folder before it is resumed there. True when it is there
// (shared folder, already present, or copied); false when the session file could not be found.
function bringSession(engine, fromHome, toHome, sessionId, cwd) {
  if (!sessionId || !fromHome || !toHome) return false;
  if (engine === 'claude') {
    const slug = String(cwd || '').replace(/[^a-zA-Z0-9]/g, '-');
    const src = path.join(fromHome, 'projects', slug), dst = path.join(toHome, 'projects', slug);
    if (fs.existsSync(path.join(dst, sessionId + '.jsonl'))) {
      if (real(src) === real(dst)) return true;
      // Both have it: the newer one wins (the thread kept working in the other account).
      try { if (fs.statSync(path.join(src, sessionId + '.jsonl')).mtimeMs <= fs.statSync(path.join(dst, sessionId + '.jsonl')).mtimeMs) return true; } catch { return true; }
    }
    if (!fs.existsSync(path.join(src, sessionId + '.jsonl'))) return false;
    fs.mkdirSync(dst, { recursive: true });
    fs.copyFileSync(path.join(src, sessionId + '.jsonl'), path.join(dst, sessionId + '.jsonl'));
    // Subagent transcripts and large tool results sit in a folder named after the session.
    if (fs.existsSync(path.join(src, sessionId))) { try { fs.cpSync(path.join(src, sessionId), path.join(dst, sessionId), { recursive: true }); } catch {} }
    return true;
  }
  if (engine === 'codex') {
    const srcRoot = path.join(fromHome, 'sessions'), dstRoot = path.join(toHome, 'sessions');
    if (real(srcRoot) === real(dstRoot)) return true;
    const test = (n) => n.startsWith('rollout-') && n.endsWith(sessionId + '.jsonl');
    const src = findFile(srcRoot, test);
    const there = findFile(dstRoot, test);
    if (!src) return !!there;
    if (there) { try { if (fs.statSync(src).mtimeMs <= fs.statSync(there).mtimeMs) return true; } catch { return true; } }
    const dst = there || path.join(dstRoot, path.relative(srcRoot, src));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    return true;
  }
  return false;
}
// Folders whose logs the cost page reads: every account's, each real folder once.
function logRoots(settings) {
  const out = { claude: [], codex: [] }; const seen = new Set();
  for (const engine of MULTI) {
    for (const a of list(settings, engine)) {
      const root = path.join(a.home || defaultHome(engine), engine === 'claude' ? 'projects' : 'sessions');
      const r = real(root);
      if (seen.has(r.toLowerCase()) || !fs.existsSync(r)) continue;
      seen.add(r.toLowerCase()); out[engine].push(r);
    }
  }
  return out;
}

module.exports = { MAX, MULTI, defaultHome, list, get, homeOf, env, key, createHome, bringSession, logRoots };
