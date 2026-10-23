const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('iney', {
  onEvent: (cb) => ipcRenderer.on('iney:event', (_e, data) => cb(data)),
  onSessions: (cb) => ipcRenderer.on('iney:sessions', (_e, data) => cb(data)),
  onStatus:(cb) => ipcRenderer.on('iney:status', (_e, data) => cb(data)),
  onError: (cb) => ipcRenderer.on('iney:error', (_e, msg) => cb(msg)),
  connect: () => ipcRenderer.invoke('iney:connect'),
  hide: () => ipcRenderer.invoke('iney:hide'),
  ready: () => ipcRenderer.send('iney:ready'),
});
