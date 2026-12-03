// The only bridge between the window and the main process.
const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('desk', {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  on: (channel, fn) => { const h = (_e, ...a) => fn(...a); ipcRenderer.on(channel, h); return () => ipcRenderer.off(channel, h); },
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } },
  // False would mean drag-and-drop cannot see file paths in this Electron build.
  canDrop: !!(webUtils && typeof webUtils.getPathForFile === 'function'),
});
