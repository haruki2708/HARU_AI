// MCP server (stdio, no dependencies) giving a model the browser pane of the HARU AI window the owner is looking at.
// Each tool call goes to the HARU AI main process over a named pipe (AIDESK_PIPE, checked with AIDESK_TOKEN), which
// acts only inside that pane (main/pane.js). Run with Electron as Node: ELECTRON_RUN_AS_NODE=1 "HARU AI.exe" browser.js
const net = require('node:net');

const PIPE = process.env.AIDESK_PIPE, TOKEN = process.env.AIDESK_TOKEN, THREAD = process.env.AIDESK_THREAD || '';
const REF = { type: 'integer', description: 'The element number from read_page, e.g. 12 for [12 button "Send"]' };
const TOOLS = [
  { name: 'navigate', description: 'Open a web address (or a local file path) in the browser pane of HARU AI, which the user sees beside the chat. Returns the title and address once loaded.',
    inputSchema: { type: 'object', properties: { url: { type: 'string', description: 'https://… address, a site name, or a file path' } }, required: ['url'] } },
  { name: 'read_page', description: 'Read the page in the browser pane as text. Links, buttons and fields are marked [number kind "label"]; use the number as ref for click and type. Call it again after the page changes.',
    inputSchema: { type: 'object', properties: { max_chars: { type: 'integer', description: 'Longest text to return (default 20000)' } } } },
  { name: 'click', description: 'Click the element with this ref from read_page (a real mouse click in the pane).', inputSchema: { type: 'object', properties: { ref: REF }, required: ['ref'] } },
  { name: 'click_at', description: 'Click at CSS viewport coordinates (x, y) in the browser pane. Use Viewport dimensions reported by screenshot or read_page as fallback when an element is not listed by read_page.',
    inputSchema: { type: 'object', properties: { x: { type: 'number', description: 'X coordinate in CSS viewport pixels' }, y: { type: 'number', description: 'Y coordinate in CSS viewport pixels' }, button: { type: 'string', enum: ['left', 'right'] }, double: { type: 'boolean', description: 'Double-click' } }, required: ['x', 'y'] } },
  { name: 'type', description: 'Replace the text of the field with this ref and type new text into it. Password fields are refused: ask the user to type passwords themselves.',
    inputSchema: { type: 'object', properties: { ref: REF, text: { type: 'string' }, submit: { type: 'boolean', description: 'Press Enter afterwards' } }, required: ['ref', 'text'] } },
  { name: 'upload_file', description: 'Attach one or more local files to an <input type="file"> on the page without opening the Windows file dialog. Pass ref from read_page (listed under "File inputs") or selector, or omit both to target the page\'s file input automatically.',
    inputSchema: { type: 'object', properties: { files: { type: 'array', items: { type: 'string' }, description: 'Absolute paths to local files to upload' }, ref: REF, selector: { type: 'string', description: 'Optional CSS selector for the <input type="file">' } }, required: ['files'] } },
  { name: 'press_key', description: 'Press one key in the pane: Enter, Tab, Escape, Backspace, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, PageUp, PageDown, Home, End.',
    inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] } },
  { name: 'scroll', description: 'Scroll the page up or down by about one screen (amount = screens).',
    inputSchema: { type: 'object', properties: { direction: { type: 'string', enum: ['down', 'up'] }, amount: { type: 'number' } }, required: ['direction'] } },
  { name: 'back', description: 'Go back to the previous page.', inputSchema: { type: 'object', properties: {} } },
  { name: 'screenshot', description: 'A picture of what the browser pane shows now.', inputSchema: { type: 'object', properties: {} } },
];

function callDesk(tool, args) {
  return new Promise((resolve) => {
    const sock = net.connect(PIPE);
    let buf = '', done = false;
    const finish = (r) => { if (done) return; done = true; try { sock.destroy(); } catch {} resolve(r); };
    const timer = setTimeout(() => finish({ isError: true, content: [{ type: 'text', text: 'HARU AI did not answer in time.' }] }), 90000);
    sock.on('connect', () => sock.write(JSON.stringify({ token: TOKEN, thread: THREAD, tool, args: args || {} }) + '\n'));
    sock.on('data', (d) => { buf += d.toString('utf8'); const i = buf.indexOf('\n'); if (i >= 0) { clearTimeout(timer); try { finish(JSON.parse(buf.slice(0, i))); } catch (e) { finish({ isError: true, content: [{ type: 'text', text: e.message }] }); } } });
    sock.on('error', (e) => { clearTimeout(timer); finish({ isError: true, content: [{ type: 'text', text: 'HARU AI is not reachable: ' + e.message }] }); });
  });
}

function reply(id, result) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n'); }
function fail(id, code, message) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) + '\n'); }
async function onMessage(m) {
  if (m.id === undefined || m.id === null) return; // notifications
  if (m.method === 'initialize') return reply(m.id, { protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'aidesk_browser', version: '1.0.0' } });
  if (m.method === 'ping') return reply(m.id, {});
  if (m.method === 'tools/list') return reply(m.id, { tools: TOOLS });
  if (m.method === 'tools/call') {
    const p = m.params || {};
    if (!TOOLS.find((t) => t.name === p.name)) return reply(m.id, { isError: true, content: [{ type: 'text', text: 'Unknown tool ' + p.name }] });
    return reply(m.id, await callDesk(p.name, p.arguments));
  }
  if (m.method === 'resources/list') return reply(m.id, { resources: [] });
  if (m.method === 'prompts/list') return reply(m.id, { prompts: [] });
  fail(m.id, -32601, 'Method not found: ' + m.method);
}
let buf = '';
process.stdin.on('data', (d) => {
  buf += d.toString('utf8'); let i;
  while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue; let m; try { m = JSON.parse(line); } catch { continue; } onMessage(m).catch((e) => fail(m.id, -32603, e.message)); }
});
process.stdin.on('end', () => process.exit(0));
