import { app, BrowserWindow, ipcMain, shell, nativeTheme, Notification } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startServer, getLanAddresses, APP_ID } from '../server/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev = !app.isPackaged && process.env.MG_DEV === '1';

// Несколько профилей на одном ПК (для теста двух аккаунтов):  MessangeGo.exe --profile=2
const profileArg = process.argv.find((a) => a.startsWith('--profile='));
if (profileArg) {
  const name = profileArg.split('=')[1].replace(/[^\w-]/g, '');
  app.setPath('userData', app.getPath('userData') + '-' + name);
}

if (process.platform === 'win32') app.setAppUserModelId('com.messangego.app');

let win = null;
let hosted = null; // { port, close, addresses }

async function isOurServer(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    const j = await res.json();
    return j.app === APP_ID;
  } catch { return false; }
}

ipcMain.handle('server:start', async (e, { port = 3210 } = {}) => {
  if (hosted) return { port: hosted.port, addresses: hosted.addresses, smsMode: hosted.smsMode };
  try {
    const dataDir = path.join(app.getPath('userData'), 'server-data');
    const downloadsDir = path.join(dataDir, 'downloads');
    fs.mkdirSync(downloadsDir, { recursive: true });
    hosted = await startServer({ port, dataDir, downloadsDir });
    return { port: hosted.port, addresses: hosted.addresses, smsMode: hosted.smsMode };
  } catch (err) {
    if (err.code === 'EADDRINUSE' && (await isOurServer(port))) {
      // Сервер уже запущен другим окном MessangeGo на этом ПК — просто подключаемся к нему
      return { port, addresses: getLanAddresses().map((a) => `http://${a}:${port}`), shared: true };
    }
    return { error: err.code === 'EADDRINUSE' ? `Порт ${port} занят другой программой` : String(err.message || err) };
  }
});

const wrap = (fn) => async (e, arg) => {
  try { return { ok: true, data: await fn(arg || {}) }; }
  catch (err) { return { ok: false, error: err.message }; }
};
const needHosted = () => { if (!hosted) throw new Error('Сервер на этом ПК не запущен'); return hosted; };
ipcMain.handle('server:getConfig', wrap(() => needHosted().getConfig()));
ipcMain.handle('server:setConfig', wrap((patch) => needHosted().setConfig(patch)));
ipcMain.handle('server:testSms', wrap(({ phone, country }) => needHosted().testSms(phone, country)));
ipcMain.handle('server:testMail', wrap(({ to }) => needHosted().testMail(to)));
ipcMain.handle('server:openDownloads', wrap(() => { needHosted(); const dir = path.join(app.getPath('userData'), 'server-data', 'downloads'); fs.mkdirSync(dir, { recursive: true }); shell.openPath(dir); return dir; }));
ipcMain.handle('server:info', () => hosted ? { running: true, port: hosted.port, addresses: hosted.addresses } : { running: false });

ipcMain.on('titlebar:colors', (e, { color, symbolColor }) => {
  try { win?.setTitleBarOverlay({ color, symbolColor, height: 40 }); } catch { /* not supported */ }
  try { win?.setBackgroundColor(color); } catch { /* ignore */ }
});

ipcMain.on('app:focus', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
ipcMain.on('app:badge', (e, count) => {
  try { win?.flashFrame(count > 0 && !win.isFocused()); } catch { /* ignore */ }
});
ipcMain.on('app:notify', (e, { title, body }) => {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false });
  n.on('click', () => { win?.show(); win?.focus(); win?.webContents.send('notification:click'); });
  n.show();
});

function createWindow() {
  const dark = nativeTheme.shouldUseDarkColors;
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 940,
    minHeight: 600,
    title: 'MessangeGo',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    backgroundColor: dark ? '#141218' : '#FEF7FF',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: dark ? '#141218' : '#FEF7FF', symbolColor: dark ? '#E6E0E9' : '#1D1B20', height: 40 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
      autoplayPolicy: 'no-user-gesture-required', // мелодия входящего звонка звучит сразу
    },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://') && !url.startsWith('http://localhost:5173')) { e.preventDefault(); shell.openExternal(url); }
  });
  const allowed = ['media', 'notifications', 'clipboard-sanitized-write', 'fullscreen'];
  win.webContents.session.setPermissionRequestHandler((wc, permission, cb) => cb(allowed.includes(permission)));
  win.webContents.session.setPermissionCheckHandler((wc, permission) => allowed.includes(permission));
  if (isDev) win.loadURL('http://localhost:5173');
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

const gotLock = profileArg ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', async () => {
    if (hosted) await hosted.close().catch(() => {});
    app.quit();
  });
}
