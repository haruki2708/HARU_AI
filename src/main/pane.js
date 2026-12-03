// The right-hand pane of an AI Desk window: a small browser (WebContentsView) that shows web pages and local files
// (HTML, PDF, images, text). The window draws the pane's frame and address bar and reports where the page area is;
// the page itself is a native view laid over that area. One pane per window, with its own storage partition.
const { BrowserWindow, WebContentsView, ipcMain, shell } = require('electron');
const fs = require('node:fs');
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

module.exports = { setup, paneFor, panes, toUrl };
