const { contextBridge, ipcRenderer } = require('electron');

// The only things the page may ask of the app: install the update, follow its progress.
contextBridge.exposeInMainWorld('pingolineUpdater', {
  install: () => ipcRenderer.invoke('update:install'),
  onProgress: (fn) => {
    ipcRenderer.removeAllListeners('update:progress');
    ipcRenderer.on('update:progress', (_e, p) => fn(p));
  },
});
