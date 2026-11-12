const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('iney', {
  onSnowActive: (cb) => ipcRenderer.on('iney:snow-active', (_e, on) => cb(on)),
  snowGeometry: (g) => ipcRenderer.send('iney:snow-geometry', g),
  onSessions: (cb) => ipcRenderer.on('iney:sessions', (_e, data) => cb(data)),
  onStatus: (cb) => ipcRenderer.on('iney:status', (_e, data) => cb(data)),
  onError: (cb) => ipcRenderer.on('iney:error', (_e, msg) => cb(msg)),
  onShowArchive: (cb) => ipcRenderer.on('iney:show-archive', () => cb()),
  onPrefs: (cb) => ipcRenderer.on('iney:prefs', (_e, p) => cb(p)),
  connect: (provider) => ipcRenderer.invoke('iney:connect', provider),
  hide: () => ipcRenderer.invoke('iney:hide'),
  see: (id) => ipcRenderer.invoke('iney:see', id),
  archive: () => ipcRenderer.invoke('iney:archive'),
  resize: (height, width) => ipcRenderer.send('iney:resize', height, width),
  compact: (on) => ipcRenderer.send('iney:compact', on),
  menu: () => ipcRenderer.send('iney:menu'),
  // Пустые прозрачные места окна пропускают мышь к окнам под ним.
  through: (on) => ipcRenderer.send('iney:through', on),
  ready: () => ipcRenderer.send('iney:ready'),
});
