const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rec', {
  ready: (info) => ipcRenderer.send('rec:ready', info),
  // монтаж: план съёмки, кадры приложения по номеру, отдача готовых кадров и звука
  onRender: (fn) => ipcRenderer.on('render', (e, plan) => fn(plan)),
  frame: (i) => ipcRenderer.invoke('rec:frame', i),
  out: (buf) => ipcRenderer.invoke('rec:out', buf),
  audio: (buf) => ipcRenderer.invoke('rec:audio', buf),
  poster: (buf) => ipcRenderer.invoke('rec:poster', buf),
  progress: (p) => ipcRenderer.send('rec:progress', p),
  done: () => ipcRenderer.send('rec:done'),
});
