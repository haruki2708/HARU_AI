// AI Desk computer-use MCP server (stdio, JSON-RPC 2.0, no dependencies). Started by Claude Code, Codex or Antigravity
// when a thread has "Điều khiển máy tính" on; runs desk_input.exe for the screen, mouse and keyboard.
// Environment: AIDESK_PID (AI Desk's process: its windows are off limits), AIDESK_HELPER (desk_input.exe),
// AIDESK_SHOTS (folder for screenshots, shown in AI Desk's tool cards).
// Coordinates the model gives are in screenshot pixels (the screenshot is at most MAX_WIDTH wide); converted here.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const MAX_WIDTH = 1280;
const KEEP_SHOTS = 200;
const HELPER = process.env.AIDESK_HELPER || path.join(__dirname, 'desk_input.exe');
const SHOTS = process.env.AIDESK_SHOTS || path.join(require('node:os').tmpdir(), 'aidesk_shots');
fs.mkdirSync(SHOTS, { recursive: true });
try {
  const old = fs.readdirSync(SHOTS).filter((f) => f.endsWith('.jpg')).sort();
  for (const f of old.slice(0, Math.max(0, old.length - KEEP_SHOTS))) fs.unlinkSync(path.join(SHOTS, f));
} catch {}

// ---------- helper process: one command per line, one reply per line ----------
let helper = null, buf = '', waiting = [];
function startHelper() {
  // AIDESK_ONLY_PID (tests only): the helper refuses input to any other process's windows.
  helper = spawn(HELPER, [process.env.AIDESK_PID || '0', process.env.AIDESK_ONLY_PID || '0'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  helper.stdout.setEncoding('utf8');
  helper.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); const w = waiting.shift(); if (w) w(line); } });
  helper.on('exit', () => { helper = null; for (const w of waiting.splice(0)) w('err helper stopped'); });
  helper.on('error', () => { helper = null; });
}
function cmd(line) {
  if (!helper) startHelper();
  return new Promise((resolve) => { waiting.push(resolve); helper.stdin.write(line + '\n'); });
}
let screen = null; // { w, h } physical
async function screenSize() {
  if (!screen) { const r = (await cmd('size')).split(' '); screen = { w: +r[1], h: +r[2] }; }
  return screen;
}
async function scale() { const s = await screenSize(); return s.w > MAX_WIDTH ? s.w / MAX_WIDTH : 1; }
async function toScreen(x, y) {
  const k = await scale(), s = await screenSize();
  const px = Math.round(Number(x) * k), py = Math.round(Number(y) * k);
  if (!Number.isFinite(px) || !Number.isFinite(py) || px < 0 || py < 0 || px >= s.w || py >= s.h) throw new Error('coordinates outside the screenshot');
  return [px, py];
}
async function screenshot() {
  const file = path.join(SHOTS, new Date().toISOString().replace(/[:.]/g, '-') + '.jpg');
  const r = await cmd('shot ' + file + ' ' + MAX_WIDTH);
  if (!r.startsWith('ok')) throw new Error(r.replace(/^err /, ''));
  const [, sw, sh, iw, ih] = r.split(' ');
  screen = { w: +sw, h: +sh };
  return [
    { type: 'image', data: fs.readFileSync(file).toString('base64'), mimeType: 'image/jpeg' },
    { type: 'text', text: 'Screenshot ' + iw + 'x' + ih + ' (screen ' + sw + 'x' + sh + '). Give coordinates in this screenshot\'s pixels. Ảnh chụp: ' + file },
  ];
}
function ok(r) { if (!r.startsWith('ok')) throw new Error(r.replace(/^err /, '')); return r; }

// ---------- tools ----------
const XY = { x: { type: 'number', description: 'X in screenshot pixels' }, y: { type: 'number', description: 'Y in screenshot pixels' } };
const AFTER = { screenshot_after: { type: 'boolean', description: 'Also return a screenshot taken 0.5 s after the action (costs an image)' } };
const TOOLS = [
  { name: 'screenshot', description: 'Take a screenshot of the primary screen (Windows). Always look before acting; coordinates for other tools are in this screenshot\'s pixels.', inputSchema: { type: 'object', properties: {} } },
  { name: 'click', description: 'Move the mouse to (x, y) and click.', inputSchema: { type: 'object', properties: Object.assign({}, XY, { button: { type: 'string', enum: ['left', 'right', 'middle'] }, clicks: { type: 'integer', minimum: 1, maximum: 3, description: '2 = double click' } }, AFTER), required: ['x', 'y'] } },
  { name: 'move_mouse', description: 'Move the mouse to (x, y) without clicking (hover).', inputSchema: { type: 'object', properties: Object.assign({}, XY, AFTER), required: ['x', 'y'] } },
  { name: 'drag', description: 'Press the left button at (from_x, from_y), move to (to_x, to_y), release.', inputSchema: { type: 'object', properties: Object.assign({ from_x: { type: 'number' }, from_y: { type: 'number' }, to_x: { type: 'number' }, to_y: { type: 'number' } }, AFTER), required: ['from_x', 'from_y', 'to_x', 'to_y'] } },
  { name: 'scroll', description: 'Scroll the mouse wheel at (x, y). down > 0 scrolls down, < 0 up (in wheel notches); right likewise.', inputSchema: { type: 'object', properties: Object.assign({}, XY, { down: { type: 'integer' }, right: { type: 'integer' } }, AFTER), required: ['x', 'y'] } },
  { name: 'type_text', description: 'Type text into the focused window (any Unicode, including Vietnamese). Newlines press Enter.', inputSchema: { type: 'object', properties: Object.assign({ text: { type: 'string' } }, AFTER), required: ['text'] } },
  { name: 'press_keys', description: 'Press a key or combination, e.g. "enter", "ctrl+s", "alt+tab", "ctrl+shift+esc", "win+d", "f5".', inputSchema: { type: 'object', properties: Object.assign({ keys: { type: 'string' } }, AFTER), required: ['keys'] } },
  { name: 'wait', description: 'Wait some seconds (max 10), e.g. for a window to open.', inputSchema: { type: 'object', properties: Object.assign({ seconds: { type: 'number' } }, AFTER) } },
  { name: 'cursor_position', description: 'Where the mouse is, in screenshot pixels, and which window is in front.', inputSchema: { type: 'object', properties: {} } },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(name, a) {
  a = a || {};
  let text = 'done';
  switch (name) {
    case 'screenshot': return screenshot();
    case 'click': { const [x, y] = await toScreen(a.x, a.y); ok(await cmd('click ' + x + ' ' + y + ' ' + (a.button || 'left') + ' ' + (a.clicks || 1))); text = 'clicked ' + (a.button || 'left') + ' at ' + a.x + ',' + a.y; break; }
    case 'move_mouse': { const [x, y] = await toScreen(a.x, a.y); ok(await cmd('move ' + x + ' ' + y)); text = 'moved to ' + a.x + ',' + a.y; break; }
    case 'drag': { const [x1, y1] = await toScreen(a.from_x, a.from_y); const [x2, y2] = await toScreen(a.to_x, a.to_y); ok(await cmd('drag ' + x1 + ' ' + y1 + ' ' + x2 + ' ' + y2)); text = 'dragged'; break; }
    case 'scroll': { const [x, y] = await toScreen(a.x, a.y); ok(await cmd('scroll ' + x + ' ' + y + ' ' + Math.round(a.down || 0) + ' ' + Math.round(a.right || 0))); text = 'scrolled'; break; }
    case 'type_text': ok(await cmd('type ' + Buffer.from(String(a.text || ''), 'utf8').toString('base64'))); text = 'typed ' + String(a.text || '').length + ' characters'; break;
    case 'press_keys': ok(await cmd('key ' + String(a.keys || '').replace(/\s+/g, ''))); text = 'pressed ' + a.keys; break;
    case 'wait': await sleep(Math.max(0, Math.min(10, Number(a.seconds) || 1)) * 1000); text = 'waited'; break;
    case 'cursor_position': {
      const k = await scale(); const c = ok(await cmd('cursor')).split(' '); const f = ok(await cmd('fg')).split(' ');
      return [{ type: 'text', text: 'mouse at ' + Math.round(c[1] / k) + ',' + Math.round(c[2] / k) + '; front window: ' + f.slice(2).join(' ') }];
    }
    default: throw new Error('unknown tool ' + name);
  }
  const out = [{ type: 'text', text }];
  if (a.screenshot_after) { await sleep(500); out.push(...await screenshot()); }
  return out;
}

// ---------- MCP over stdio ----------
function send(m) { process.stdout.write(JSON.stringify(m) + '\n'); }
let inBuf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  inBuf += d; let i;
  while ((i = inBuf.indexOf('\n')) >= 0) {
    const line = inBuf.slice(0, i).trim(); inBuf = inBuf.slice(i + 1);
    if (!line) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    handle(m);
  }
});
process.stdin.on('end', () => { if (helper) helper.kill(); process.exit(0); });
async function handle(m) {
  if (m.id === undefined || m.id === null) return; // notifications
  try {
    if (m.method === 'initialize') return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'aidesk-computer', version: '0.1.0' },
      instructions: 'Controls this Windows PC: take a screenshot first, act with coordinates from it, take another screenshot to check. The AI Desk window (the chat you are in) minimizes itself before screenshots and actions, and cannot be clicked or typed into.' } });
    if (m.method === 'ping') return send({ jsonrpc: '2.0', id: m.id, result: {} });
    if (m.method === 'tools/list') return send({ jsonrpc: '2.0', id: m.id, result: { tools: TOOLS } });
    if (m.method === 'tools/call') {
      try { send({ jsonrpc: '2.0', id: m.id, result: { content: await call(m.params.name, m.params.arguments) } }); }
      catch (e) { send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'Error: ' + e.message }], isError: true } }); }
      return;
    }
    send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'method not found: ' + m.method } });
  } catch (e) { send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: e.message } }); }
}
