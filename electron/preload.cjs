const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  platform: process.platform,
  startServer: (opts) => ipcRenderer.invoke('server:start', opts),
  serverInfo: () => ipcRenderer.invoke('server:info'),
  getServerConfig: () => ipcRenderer.invoke('server:getConfig'),
  setServerConfig: (patch) => ipcRenderer.invoke('server:setConfig', patch),
  testSms: (phone, country) => ipcRenderer.invoke('server:testSms', { phone, country }),
  testMail: (to) => ipcRenderer.invoke('server:testMail', { to }),
  openDownloads: () => ipcRenderer.invoke('server:openDownloads'),
  setTitleBarColors: (colors) => ipcRenderer.send('titlebar:colors', colors),
  notify: (title, body) => ipcRenderer.send('app:notify', { title, body }),
  focus: () => ipcRenderer.send('app:focus'),
  setBadge: (count) => ipcRenderer.send('app:badge', count),
  onNotificationClick: (cb) => ipcRenderer.on('notification:click', cb),
});
