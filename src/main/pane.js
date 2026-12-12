// The right-hand pane of an HARU AI window: a small browser (WebContentsView) that shows web pages and local files
// (HTML, PDF, images, text). The window draws the pane's frame and address bar and reports where the page area is;
// the page itself is a native view laid over that area. One pane per window, with its own storage partition.
const { BrowserWindow, WebContentsView, ipcMain, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL, fileURLToPath } = require('node:url');

const panes = new Map(); // window id -> { win, view, open, covered, attached, bounds }

// What the address bar or a card asks for, as a URL: a Windows path becomes file://, a bare name becomes https://,
// anything else becomes a web search.
function toUrl(s) {
  s = String(s || '').trim();
  if (!s) return 'about:blank';
  if (/^[a-z]:[\\/]/i.test(s) || s.startsWith('\\\\')) return pathToFileURL(s).href;
  if (/^(https?|file|about|data):/i.test(s)) return s;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(s) || /^localhost(:\d+)?(\/.*)?$/i.test(s)) return (/^localhost/i.test(s) ? 'http://' : 'https://') + s;
  return 'https://www.google.com/search?q=' + encodeURIComponent(s);
}

function paneFor(win) {
  let p = panes.get(win.id);
  if (p) return p;
  const view = new WebContentsView({ webPreferences: { partition: 'persist:aidesk-pane', sandbox: true, contextIsolation: true, nodeIntegration: false, plugins: true } });
  view.setBackgroundColor('#1c1c1e');
  p = { win, view, open: false, covered: false, attached: false, bounds: null };
  const wc = view.webContents;
  // Pop-ups open in the same pane; nothing gets a new window.
  wc.setWindowOpenHandler(({ url }) => { if (/^(https?|file):/i.test(url)) wc.loadURL(url); return { action: 'deny' }; });
  const state = () => {
    if (win.isDestroyed()) return;
    const h = wc.navigationHistory;
    win.webContents.send('pane:state', { url: wc.getURL(), title: wc.getTitle(), back: h.canGoBack(), fwd: h.canGoForward(), loading: wc.isLoading() });
  };
  for (const ev of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-start-loading', 'did-stop-loading', 'did-fail-load']) wc.on(ev, state);
  win.on('closed', () => { panes.delete(win.id); try { wc.close(); } catch {} });
  panes.set(win.id, p);
  return p;
}
// Shows the native view only while the pane is open, has a place, and no dialog of the window lies over it.
function sync(p) {
  if (p.win.isDestroyed()) return;
  const want = p.open && !p.covered && p.bounds && p.bounds.width > 20 && p.bounds.height > 20;
  if (want && !p.attached) { p.win.contentView.addChildView(p.view); p.attached = true; }
  if (!want && p.attached) { p.win.contentView.removeChildView(p.view); p.attached = false; }
  if (want) p.view.setBounds(p.bounds);
}
function winOf(e) { return BrowserWindow.fromWebContents(e.sender); }

function setup() {
  startToolServer();
  ipcMain.handle('pane:open', (e, target) => {
    const win = winOf(e); if (!win) return false;
    const p = paneFor(win); p.open = true;
    p.view.webContents.loadURL(toUrl(target)).catch(() => {});
    sync(p);
    return true;
  });
  ipcMain.handle('pane:bounds', (e, b) => {
    const win = winOf(e); if (!win) return;
    const p = paneFor(win);
    p.bounds = { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) };
    sync(p);
  });
  ipcMain.handle('pane:close', (e) => { const win = winOf(e); const p = win && panes.get(win.id); if (p) { p.open = false; sync(p); } });
  ipcMain.handle('pane:cover', (e, covered) => { const win = winOf(e); const p = win && panes.get(win.id); if (p) { p.covered = !!covered; sync(p); } });
  ipcMain.handle('pane:nav', (e, cmd, arg) => {
    const win = winOf(e); const p = win && panes.get(win.id); if (!p) return;
    const wc = p.view.webContents;
    if (cmd === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (cmd === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    else if (cmd === 'reload') wc.reload();
    else if (cmd === 'go') wc.loadURL(toUrl(arg)).catch(() => {});
    else if (cmd === 'external') {
      const url = wc.getURL();
      if (/^file:/i.test(url)) shell.openPath(fileURLToPath(url)); else if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });
  // File cards: open with the default program, show in Explorer, save a copy, and which files still exist.
  ipcMain.handle('file:open', (_e, f) => (fs.existsSync(f) ? shell.openPath(f) : 'missing'));
  ipcMain.handle('file:reveal', (_e, f) => { if (fs.existsSync(f)) shell.showItemInFolder(f); });
  ipcMain.handle('files:stat', (_e, list) => list.map((f) => { try { const s = fs.statSync(f); return s.isFile() ? s.size : null; } catch { return null; } }));
}


// ---------- the AI's browser tools (src/mcp/browser.js talks to this over a named pipe) ----------
const net = require('node:net');
const crypto = require('node:crypto');
const PIPE = '\\\\.\\pipe\\aidesk-browser-' + process.pid;
const TOKEN = crypto.randomBytes(16).toString('hex');
let resolveWin = () => null; // thread id -> the window that shows it (set by main)

// Runs in the page: text of the page with links, buttons and fields numbered; elements are kept in window.__aideskRefs
// (works across Shadow DOM and display:contents/Angular/React wrappers whose container has zero client rects).
const READ_PAGE = `(max) => {
  let n = 0; const out = [];
  const refs = window.__aideskRefs = new Map();
  const clearOld = (root) => {
    for (const e of root.querySelectorAll('[data-aidesk-ref]')) e.removeAttribute('data-aidesk-ref');
    for (const e of root.querySelectorAll('*')) if (e.shadowRoot) clearOld(e.shadowRoot);
  };
  clearOld(document);
  const SEL = 'a[href],button,input:not([type=hidden]):not([type=file]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=option],[role=switch],[role=textbox],[role=combobox],[contenteditable=""],[contenteditable=true],[contenteditable="plaintext-only"]';
  const label = (e) => {
    const dp = e.getAttribute('data-placeholder') || (e.querySelector && (e.querySelector('[data-placeholder]') || {}).getAttribute ? e.querySelector('[data-placeholder]').getAttribute('data-placeholder') : '');
    const txt = (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA') ? '' : ((e.innerText || '').trim() || (e.shadowRoot ? (e.shadowRoot.textContent || '') : ''));
    return (e.getAttribute('aria-label') || txt || e.placeholder || dp || e.title || e.getAttribute('mattooltip') || e.getAttribute('data-tooltip') || e.alt || e.name || '').trim().replace(/\\s+/g, ' ').slice(0, 80);
  };
  const visibleBox = (el, cs) => {
    if (el.tagName === 'OPTION') return true;
    if (cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
    const r = el.getBoundingClientRect();
    return (r.width > 0 || r.height > 0) && el.getClientRects().length > 0;
  };
  const fileInputs = [];
  const collectFiles = (root) => {
    if (!root || !root.querySelectorAll) return;
    for (const fi of root.querySelectorAll('input[type="file"]')) fileInputs.push(fi);
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) collectFiles(el.shadowRoot);
  };
  const walk = (node, parentVis) => {
    for (const c of node.childNodes) {
      if (c.nodeType === 3) {
        if (!parentVis) continue;
        const t = c.textContent.replace(/\\s+/g, ' ').trim();
        if (t) out.push(t);
        continue;
      }
      if (c.nodeType !== 1) continue;
      const tag = c.tagName;
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|svg|SVG|IFRAME)$/.test(tag)) continue;
      if (tag === 'INPUT' && c.type === 'file') { fileInputs.push(c); continue; }
      const cs = getComputedStyle(c);
      if (cs.display === 'none') {
        // Still discover hidden <input type="file"> inside display:none containers (common in ChatGPT / Google Flow).
        collectFiles(c);
        if (c.shadowRoot) collectFiles(c.shadowRoot);
        continue;
      }
      const vis = cs.visibility !== 'hidden' && cs.visibility !== 'collapse';
      if (c.matches(SEL) && visibleBox(c, cs)) {
        const id = ++n; refs.set(id, c); try { c.setAttribute('data-aidesk-ref', id); } catch {}
        const kind = c.getAttribute('role') || (c.isContentEditable ? 'textbox' : tag.toLowerCase());
        let d = '[' + id + ' ' + kind + (tag === 'INPUT' ? ' ' + (c.type || 'text') : '') + ' "' + label(c) + '"';
        if (tag === 'A') d += ' -> ' + c.href;
        if ((tag === 'INPUT' || tag === 'TEXTAREA') && c.type !== 'password' && c.value) d += ' value="' + String(c.value).slice(0, 60) + '"';
        if (c.isContentEditable && (c.innerText || '').trim()) d += ' value="' + c.innerText.trim().replace(/\\s+/g, ' ').slice(0, 60) + '"';
        if (tag === 'INPUT' && (c.type === 'checkbox' || c.type === 'radio')) d += c.checked ? ' checked' : ' unchecked';
        if (tag === 'SELECT') d += ' selected="' + ((c.selectedOptions[0] || {}).text || '') + '"';
        out.push(d + ']');
        if (tag !== 'SELECT' && tag !== 'SUMMARY' && !c.matches('[role=tab],[role=option]')) continue;
      }
      if (/^(H1|H2|H3|H4|H5|P|LI|TR|DIV|SECTION|ARTICLE|BR|HEADER|FOOTER|NAV|UL|OL|TABLE|FORM)$/.test(tag)) out.push('\\n');
      if (c.shadowRoot) walk(c.shadowRoot, vis);
      walk(c, vis);
    }
  };
  if (document.body) walk(document.body, true);
  if (fileInputs.length) {
    const seen = new Set();
    const lines = [];
    for (const fi of fileInputs) {
      if (seen.has(fi)) continue;
      seen.add(fi);
      const id = ++n; refs.set(id, fi); try { fi.setAttribute('data-aidesk-ref', id); } catch {}
      const info = [fi.accept ? 'accept=' + fi.accept : '', fi.multiple ? 'multiple' : '', fi.getAttribute('aria-label') || fi.name || fi.id || ''].filter(Boolean).join(' ');
      lines.push('[' + id + ' input file "' + info.slice(0, 80) + '"]');
    }
    if (lines.length) out.push('\\nFile inputs (use upload_file): ' + lines.join(' '));
  }
  const text = out.join(' ').replace(/ *\\n[ \\n]*/g, '\\n').trim();
  const head = 'Title: ' + document.title + '\\nURL: ' + location.href + '\\nViewport: ' + innerWidth + 'x' + innerHeight + '\\n\\n';
  return head + (text.length > max ? text.slice(0, max) + '\\n… (cut; scroll then read_page again for more)' : text);
}`;
// Runs in the page: where the element with a ref is (scrolled into view), and what it is.
const FIND = `(ref) => {
  const e = (window.__aideskRefs && window.__aideskRefs.get(Number(ref))) || document.querySelector('[data-aidesk-ref="' + ref + '"]');
  if (!e || !e.isConnected) return { error: 'No element ' + ref + ' on this page now. Call read_page again.' };
  e.scrollIntoView({ block: 'center', inline: 'center' });
  const r = e.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), tag: e.tagName, type: e.type || '', password: e.type === 'password', editable: !!e.isContentEditable, label: (e.getAttribute('aria-label') || e.innerText || e.placeholder || e.getAttribute('data-placeholder') || e.value || '').trim().slice(0, 60) };
}`;
const KEYS = { Enter: 'Enter', Tab: 'Tab', Escape: 'Escape', Backspace: 'Backspace', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', PageUp: 'PageUp', PageDown: 'PageDown', Home: 'Home', End: 'End', Delete: 'Delete', Space: 'Space' };

const text = (t) => ({ content: [{ type: 'text', text: t }] });
const error = (t) => ({ isError: true, content: [{ type: 'text', text: t }] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function settle(wc) { await wait(250); for (let i = 0; i < 40 && wc.isLoading(); i++) await wait(250); await wait(200); }
function pressKey(wc, key) {
  const code = KEYS[key] || key;
  wc.focus();
  wc.sendInputEvent({ type: 'keyDown', keyCode: code });
  if (code === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: '\r' });
  wc.sendInputEvent({ type: 'keyUp', keyCode: code });
}
function mouseClick(wc, x, y, button = 'left', clickCount = 1) {
  wc.focus();
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', x, y, button, clickCount });
  wc.sendInputEvent({ type: 'mouseUp', x, y, button, clickCount });
}

async function browserTool(win, tool, args) {
  const p = paneFor(win);
  if (!p.open) { // show the pane first: the owner sees what the AI does
    p.open = true; win.webContents.send('pane:reveal');
    for (let i = 0; i < 20 && !p.bounds; i++) await wait(100);
    sync(p);
  }
  const wc = p.view.webContents;
  const url = wc.getURL();
  const needPage = tool !== 'navigate';
  if (needPage && (!url || url === 'about:blank')) return error('The browser pane has no page yet. Use navigate first.');
  switch (tool) {
    case 'navigate': {
      if (!args.url) return error('url is missing');
      try { await wc.loadURL(toUrl(args.url)); } catch (e) { if (!/ERR_ABORTED/.test(e.message)) return error('Could not open ' + args.url + ': ' + e.message); }
      await settle(wc);
      return text('Opened: ' + wc.getTitle() + '\n' + wc.getURL());
    }
    case 'read_page': return text(await wc.executeJavaScript('(' + READ_PAGE + ')(' + Math.min(Math.max(Number(args.max_chars) || 20000, 1000), 100000) + ')'));
    case 'click': {
      const at = await wc.executeJavaScript('(' + FIND + ')(' + JSON.stringify(args.ref) + ')');
      if (at.error) return error(at.error);
      await wait(150);
      // A real mouse click; if the page did not get it (the pane hidden behind a dialog, for one), the element's own
      // click() instead.
      await wc.executeJavaScript(`window.__aideskDown = false; document.addEventListener('mousedown', () => { window.__aideskDown = true; }, { once: true, capture: true }); true`);
      mouseClick(wc, at.x, at.y);
      await wait(200);
      let how = '';
      const got = await wc.executeJavaScript('window.__aideskDown === true').catch(() => true);
      if (!got) { await wc.executeJavaScript(`(() => { const e = (window.__aideskRefs && window.__aideskRefs.get(${Number(args.ref)})) || document.querySelector('[data-aidesk-ref="${Number(args.ref)}"]'); if (e) e.click(); })()`); how = ' (by the page\'s click())'; }
      await settle(wc);
      return text('Clicked [' + args.ref + '] ' + at.label + how + (wc.getURL() !== url ? '\nNow at: ' + wc.getTitle() + '\n' + wc.getURL() : ''));
    }
    case 'click_at': {
      const x = Math.round(Number(args.x)), y = Math.round(Number(args.y));
      if (!Number.isFinite(x) || !Number.isFinite(y)) return error('x and y must be numbers (CSS viewport pixels).');
      const btn = args.button === 'right' ? 'right' : 'left';
      const clicks = args.double ? 2 : 1;
      const hit = await wc.executeJavaScript(`(() => { const e = document.elementFromPoint(${x}, ${y}); return e ? (e.tagName.toLowerCase() + ' "' + (e.getAttribute('aria-label') || e.innerText || e.title || '').trim().replace(/\\s+/g, ' ').slice(0, 60) + '"') : 'none'; })()`).catch(() => '');
      mouseClick(wc, x, y, btn, clicks);
      await settle(wc);
      return text('Clicked at (' + x + ', ' + y + ')' + (hit ? ' -> ' + hit : '') + (wc.getURL() !== url ? '\nNow at: ' + wc.getTitle() + '\n' + wc.getURL() : ''));
    }
    case 'type': {
      const at = await wc.executeJavaScript('(' + FIND + ')(' + JSON.stringify(args.ref) + ')');
      if (at.error) return error(at.error);
      if (at.password) return error('That is a password field. Ask the user to type the password themselves.');
      // Real click first so React/ProseMirror/Angular activate the field, then select existing text so new text replaces it.
      if (at.x > 0 || at.y > 0) { mouseClick(wc, at.x, at.y); await wait(80); }
      await wc.executeJavaScript(`(() => { const e = (window.__aideskRefs && window.__aideskRefs.get(${Number(args.ref)})) || document.querySelector('[data-aidesk-ref="${Number(args.ref)}"]'); if (!e) return; e.focus(); if (e.select) e.select(); else if (e.isContentEditable && (e.innerText || '').trim()) { const r = document.createRange(); r.selectNodeContents(e); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } })()`);
      wc.focus();
      await wc.insertText(String(args.text || ''));
      if (args.submit) { await wait(100); pressKey(wc, 'Enter'); await settle(wc); }
      return text('Typed into [' + args.ref + '] ' + at.label + (args.submit ? ' and pressed Enter' : ''));
    }
    case 'upload_file': {
      const raw = Array.isArray(args.files) ? args.files : (args.path ? [args.path] : []);
      if (!raw.length) return error('files is missing (provide an array of absolute file paths).');
      const files = raw.map((f) => path.resolve(String(f || '').trim())).filter(Boolean);
      const missing = files.filter((f) => !fs.existsSync(f));
      if (missing.length) return error('File not found: ' + missing.join(', '));
      const wasAttached = wc.debugger.isAttached();
      if (!wasAttached) wc.debugger.attach('1.3');
      try {
        await wc.debugger.sendCommand('DOM.enable');
        const expr = `(() => {
          const ref = ${args.ref != null ? Number(args.ref) : 'null'};
          const sel = ${args.selector ? JSON.stringify(String(args.selector)) : 'null'};
          const findAll = (root, q, acc = []) => {
            try { for (const e of root.querySelectorAll(q)) acc.push(e); } catch {}
            for (const e of root.querySelectorAll('*')) if (e.shadowRoot) findAll(e.shadowRoot, q, acc);
            return acc;
          };
          let el = null;
          if (ref !== null) {
            el = (window.__aideskRefs && window.__aideskRefs.get(ref)) || document.querySelector('[data-aidesk-ref="' + ref + '"]');
            if (el && (el.tagName !== 'INPUT' || el.type !== 'file')) el = el.querySelector && el.querySelector('input[type="file"]');
          }
          if (!el && sel) el = findAll(document, sel)[0] || null;
          if (!el && ref === null && !sel) {
            const all = findAll(document, 'input[type="file"]');
            el = all.find((x) => !x.disabled) || all[0] || null;
          }
          return (el && el.tagName === 'INPUT' && el.type === 'file') ? el : null;
        })()`;
        const ev = await wc.debugger.sendCommand('Runtime.evaluate', { expression: expr, returnByValue: false });
        if (!ev || !ev.result || !ev.result.objectId) return error('No <input type="file"> found on this page. Click the upload/attach button first or pass ref/selector.');
        await wc.debugger.sendCommand('DOM.setFileInputFiles', { files, objectId: ev.result.objectId });
        await wc.debugger.sendCommand('Runtime.releaseObject', { objectId: ev.result.objectId }).catch(() => {});
      } finally {
        if (!wasAttached) try { wc.debugger.detach(); } catch {}
      }
      await settle(wc);
      return text('Uploaded ' + files.length + ' file(s): ' + files.join(', '));
    }
    case 'press_key': pressKey(wc, String(args.key || 'Enter')); await settle(wc); return text('Pressed ' + args.key);
    case 'scroll': {
      const dir = args.direction === 'up' ? -1 : 1, amount = Number(args.amount) || 0.85;
      const y = await wc.executeJavaScript(`(() => { window.scrollBy(0, ${dir * amount} * innerHeight); return Math.round(scrollY) + ' / ' + Math.round(document.documentElement.scrollHeight - innerHeight); })()`);
      await wait(250);
      return text('Scrolled ' + args.direction + ' (position ' + y + ')');
    }
    case 'back':
      if (!wc.navigationHistory.canGoBack()) return error('There is no previous page.');
      wc.navigationHistory.goBack(); await settle(wc);
      return text('Back to: ' + wc.getTitle() + '\n' + wc.getURL());
    case 'screenshot': {
      const vp = await wc.executeJavaScript('({ w: innerWidth, h: innerHeight })').catch(() => ({ w: 0, h: 0 }));
      const meta = wc.getTitle() + '\n' + wc.getURL() + (vp.w ? '\nViewport: ' + vp.w + 'x' + vp.h + ' (CSS px for click_at)' : '');
      // stayHidden/stayAwake: capture even when Windows is not drawing the window (covered by another one).
      let img;
      try { img = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true }); } catch { img = null; }
      if (!img || img.isEmpty()) {
        // Covered window: ask Chromium to draw the page for a screenshot (DevTools protocol, on the pane only).
        const wasAttached = wc.debugger.isAttached();
        try {
          if (!wasAttached) wc.debugger.attach('1.3');
          const shot = await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'jpeg', quality: 70 });
          if (!wasAttached) wc.debugger.detach();
          return { content: [{ type: 'image', data: shot.data, mimeType: 'image/jpeg' }, { type: 'text', text: meta }] };
        } catch { if (!wasAttached) try { wc.debugger.detach(); } catch {} }
        return error('The pane cannot be pictured right now (the HARU AI window is hidden or minimized). Use read_page instead.');
      }
      const targetW = vp.w && vp.w <= 1280 ? vp.w : 1280;
      const s = img.getSize(); if (s.width > targetW) img = img.resize({ width: targetW });
      return { content: [{ type: 'image', data: img.toJPEG(70).toString('base64'), mimeType: 'image/jpeg' }, { type: 'text', text: meta }] };
    }
  }
  return error('Unknown tool ' + tool);
}
function startToolServer() {
  const server = net.createServer((sock) => {
    let buf = '';
    sock.on('data', async (d) => {
      buf += d.toString('utf8'); const i = buf.indexOf('\n'); if (i < 0) return;
      let req; try { req = JSON.parse(buf.slice(0, i)); } catch { return sock.end(); }
      buf = '';
      let res;
      if (req.token !== TOKEN) res = error('Not allowed.');
      else {
        const win = resolveWin(req.thread);
        if (!win || win.isDestroyed()) res = error('No HARU AI window is open.');
        else { try { res = await browserTool(win, req.tool, req.args || {}); } catch (e) { res = error(String(e && e.message || e)); } }
      }
      sock.end(JSON.stringify(res) + '\n');
    });
    sock.on('error', () => {});
  });
  server.on('error', () => {});
  server.listen(PIPE);
}
// What an engine needs to start the browser MCP server for a thread.
function toolSpec(threadId, script) {
  return { command: process.execPath, args: [script], env: { ELECTRON_RUN_AS_NODE: '1', AIDESK_PIPE: PIPE, AIDESK_TOKEN: TOKEN, AIDESK_THREAD: threadId } };
}
function setResolver(fn) { resolveWin = fn; }

module.exports = { setup, paneFor, panes, toUrl, toolSpec, setResolver };
