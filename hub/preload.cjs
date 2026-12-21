const { contextBridge, ipcRenderer } = require('electron');

const call = async (ch, ...a) => {
  const r = await ipcRenderer.invoke(ch, ...a);
  if (!r.ok) throw new Error(r.error);
  return r.data;
};

contextBridge.exposeInMainWorld('hub', {
  info: () => call('hub:info'),
  release: () => call('hub:release'),
  detect: () => call('hub:detect'),
  install: (rel, method) => call('hub:install', rel, method),
  cancel: () => call('hub:cancel'),
  launch: () => call('hub:launch'),
  settings: (patch) => call('hub:settings', patch),
  open: (url) => call('hub:open', url),
  save: (asset) => call('hub:save', asset),
  selfUpdate: (rel) => call('hub:self-update', rel),
  cmp: (a, b) => ipcRenderer.invoke('hub:cmp', a, b),
  win: (action) => ipcRenderer.send('hub:window', action),
  onProgress: (fn) => ipcRenderer.on('hub:progress', (e, p) => fn(p)),
  onToast: (fn) => ipcRenderer.on('hub:toast', (e, t) => fn(t)),
});
