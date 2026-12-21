// MessangeGo Hub — установщик и обновлятор MessangeGo.
// Находит установленную версию, скачивает свежую из GitHub Releases, ставит её одной кнопкой и запускает.
const { app, BrowserWindow, ipcMain, shell, nativeTheme } = require('electron');
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SITE = 'https://mak2016commate-sudo.github.io/MessangeGo';
const RELEASE_JSON = SITE + '/release.json';
const GH_API = 'https://api.github.com/repos/mak2016commate-sudo/MessangeGo/releases/latest';
const IS_WIN = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';
const HOME = os.homedir();
const APPIMAGE_PATH = path.join(HOME, 'Applications', 'MessangeGo.AppImage');
const FLATPAK_ID = 'com.messangego.app';

app.setName('MessangeGo Hub');
if (IS_WIN) app.setAppUserModelId('com.messangego.hub');
if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
let downloadAbort = null;

/* ── настройки Hub ── */
const settingsFile = () => path.join(app.getPath('userData'), 'hub.json');
function readSettings() {
  try { return { autoUpdate: true, linuxMethod: null, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) }; }
  catch { return { autoUpdate: true, linuxMethod: null }; }
}
function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
  return next;
}

/* ── вспомогательное ── */
const run = (cmd, args, opts = {}) => new Promise((resolve) => {
  execFile(cmd, args, { windowsHide: true, timeout: 20000, ...opts }, (err, stdout, stderr) => resolve({ code: err ? (err.code ?? 1) : 0, out: String(stdout || ''), err: String(stderr || '') }));
});
const cmpVer = (a, b) => {
  const pa = String(a || '0').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '0').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
};
const send = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };

/* ── последний выпуск ── */
async function fetchJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'MessangeGo-Hub', Accept: 'application/json' }, cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function getRelease() {
  let rel = null;
  try {
    const j = await fetchJson(RELEASE_JSON + '?t=' + Date.now());
    if (j.version && j.files?.length) rel = { version: j.version, files: j.files };
  } catch { /* сайт недоступен — спросим GitHub */ }
  let notes = '';
  try {
    const g = await fetchJson(GH_API);
    notes = g.body || '';
    if (!rel) rel = { version: String(g.tag_name || '').replace(/^v/, ''), files: (g.assets || []).map((a) => ({ name: a.name, size: a.size, url: a.browser_download_url })) };
  } catch { /* без заметок к выпуску */ }
  if (!rel) throw new Error('Не удалось узнать последнюю версию. Проверьте интернет.');
  return { ...rel, notes: parseNotes(notes, rel.version) };
}
function parseNotes(md, version) {
  // берём пункты из раздела «Что нового в MessangeGo <версия>»
  const lines = md.split(/\r?\n/);
  let on = false; const out = [];
  for (const l of lines) {
    if (/^#+\s/.test(l)) { if (on) break; on = /что нового/i.test(l) && (!version || l.includes(version)); continue; }
    if (on && /^---/.test(l)) break;
    if (!on) continue;
    let t = null;
    if (/^\s*[-*]\s+/.test(l)) t = l.replace(/^\s*[-*]\s+/, '');
    else if (/^\*\*/.test(l)) t = l;
    if (!t) continue;
    // «**📹 Видеозвонки.** текст» → «📹 Видеозвонки — текст», коротко
    t = t.replace(/^\*\*(.+?)[.:]?\*\*\s*/, '$1 — ').replace(/\*\*/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();
    out.push(t.length > 120 ? t.slice(0, 117).replace(/\s\S*$/, '').replace(/[.,;:—\s]+$/, '') + '…' : t);
  }
  return out.slice(0, 8);
}
const pickAsset = (rel, re) => rel.files.find((f) => re.test(f.name));
const ASSETS = {
  win: /-Setup\.exe$/i,
  appimage: /\.AppImage$/i,
  deb: /\.deb$/i,
  flatpak: /\.flatpak$/i,
  android: /\.apk$/i,
  ios: /\.ipa$/i,
  hubWin: /^MessangeGo-Hub-.*-Setup\.exe$/i,
  hubLinux: /^MessangeGo-Hub-.*\.AppImage$/i,
};
// установщик самого Hub не должен считаться установщиком MessangeGo
const appAsset = (rel, kind) => rel.files.find((f) => ASSETS[kind].test(f.name) && !/Hub/i.test(f.name));

/* ── что установлено ── */
async function detectWindows() {
  const roots = [
    'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  ];
  for (const root of roots) {
    const r = await run('reg', ['query', root, '/s', '/f', 'MessangeGo', '/d']);
    if (r.code !== 0) continue;
    // поиск с /d печатает только совпавшее значение — сам ключ читаем целиком
    const keys = [...new Set(r.out.split(/\r?\n/).filter((l) => /^HKEY_/.test(l)).map((l) => l.trim()))];
    for (const key of keys) {
      const full = await run('reg', ['query', key]);
      if (full.code !== 0) continue;
      const val = (k) => (full.out.match(new RegExp('^\\s+' + k + '\\s+REG_\\w+\\s+(.*?)\\r?$', 'mi')) || [])[1]?.trim();
      const name = val('DisplayName');
      if (!name || !/^MessangeGo\b/i.test(name) || /Hub/i.test(name)) continue;
      const uninst = (val('UninstallString') || '').match(/^"([^"]+)"|^(\S+)/);
      const loc = val('InstallLocation') || (uninst ? path.dirname(uninst[1] || uninst[2]) : null);
      const exe = loc ? path.join(loc, 'MessangeGo.exe') : null;
      return { installed: true, version: val('DisplayVersion') || (name.match(/\d+\.\d+(\.\d+)?/) || [])[0] || null, kind: 'win', exe, location: loc, scope: key.startsWith('HKEY_LOCAL_MACHINE') ? 'machine' : 'user' };
    }
  }
  const fallback = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'messangego', 'MessangeGo.exe');
  if (fs.existsSync(fallback)) return { installed: true, version: null, kind: 'win', exe: fallback };
  return { installed: false, kind: 'win' };
}
async function detectLinux() {
  const found = [];
  const s = readSettings();
  if (fs.existsSync(APPIMAGE_PATH)) found.push({ kind: 'appimage', version: s.appimageVersion || null, exe: APPIMAGE_PATH });
  const deb = await run('dpkg-query', ['-W', '-f=${Version}', 'messangego']);
  if (deb.code === 0 && deb.out.trim()) found.push({ kind: 'deb', version: deb.out.trim().replace(/-\d+$/, ''), exe: 'messangego' });
  const fp = await run('flatpak', ['list', '--app', '--columns=application,version']);
  if (fp.code === 0) {
    const line = fp.out.split('\n').find((l) => l.startsWith(FLATPAK_ID));
    if (line) found.push({ kind: 'flatpak', version: line.split(/\s+/)[1] || s.flatpakVersion || null, exe: FLATPAK_ID });
  }
  const methods = { appimage: true, deb: (await run('which', ['dpkg'])).code === 0, flatpak: (await run('which', ['flatpak'])).code === 0 };
  if (!found.length) return { installed: false, kind: s.linuxMethod || 'appimage', methods };
  const pref = found.find((f) => f.kind === s.linuxMethod) || found[0];
  return { installed: true, ...pref, all: found, methods };
}
const detect = () => (IS_WIN ? detectWindows() : IS_LINUX ? detectLinux() : Promise.resolve({ installed: false, unsupported: true }));

/* ── загрузка с прогрессом ── */
async function download(asset, stage = 'download') {
  const dir = path.join(app.getPath('temp'), 'messangego-hub');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, asset.name);
  if (fs.existsSync(file) && asset.size && fs.statSync(file).size === asset.size) {
    send('hub:progress', { stage, received: asset.size, total: asset.size, speed: 0 });
    return file;
  }
  downloadAbort = new AbortController();
  const r = await fetch(asset.url, { signal: downloadAbort.signal, headers: { 'User-Agent': 'MessangeGo-Hub' } });
  if (!r.ok || !r.body) throw new Error('Не удалось скачать файл (HTTP ' + r.status + ')');
  const total = Number(r.headers.get('content-length')) || asset.size || 0;
  const part = file + '.part';
  const out = fs.createWriteStream(part);
  let received = 0, last = 0, lastBytes = 0, speed = 0;
  const t0 = Date.now();
  try {
    for await (const chunk of r.body) {
      received += chunk.length;
      if (!out.write(chunk)) await new Promise((res) => out.once('drain', res));
      const now = Date.now();
      if (now - last > 120) {
        if (now - t0 > 400) speed = speed ? speed * 0.7 + ((received - lastBytes) / ((now - last) / 1000)) * 0.3 : (received - lastBytes) / ((now - last) / 1000);
        last = now; lastBytes = received;
        send('hub:progress', { stage, received, total, speed });
      }
    }
  } catch (e) {
    out.destroy(); try { fs.rmSync(part, { force: true }); } catch { /* ignore */ }
    if (e.name === 'AbortError') throw new Error('Загрузка отменена');
    throw e;
  } finally { downloadAbort = null; }
  await new Promise((res, rej) => out.end((err) => (err ? rej(err) : res())));
  fs.renameSync(part, file);
  send('hub:progress', { stage, received: total || received, total: total || received, speed: 0 });
  return file;
}

/* ── установка ── */
async function closeRunningApp() {
  if (IS_WIN) await run('taskkill', ['/IM', 'MessangeGo.exe', '/F', '/T']);
  else await run('pkill', ['-f', 'MessangeGo.AppImage']);
  await new Promise((r) => setTimeout(r, 800));
}
function runInstaller(file, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(file, args, { windowsHide: true });
    p.on('error', reject);
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('Установщик завершился с ошибкой (код ' + code + ')'))));
  });
}
async function installWindows(rel) {
  const asset = appAsset(rel, 'win');
  if (!asset) throw new Error('В выпуске нет установщика для Windows');
  const file = await download(asset);
  send('hub:progress', { stage: 'install' });
  await closeRunningApp();
  const d = await detectWindows();
  // поверх установки «для всех» ставим тоже для всех (Windows спросит разрешение), иначе — только для себя
  await runInstaller(file, d.installed && d.scope === 'machine' ? ['/S', '/allusers'] : ['/S', '/currentuser']);
}
function writeDesktopEntry() {
  const apps = path.join(HOME, '.local', 'share', 'applications');
  const icons = path.join(HOME, '.local', 'share', 'icons', 'hicolor', '512x512', 'apps');
  fs.mkdirSync(apps, { recursive: true }); fs.mkdirSync(icons, { recursive: true });
  try { fs.copyFileSync(path.join(__dirname, 'icon.png'), path.join(icons, 'messangego.png')); } catch { /* без значка */ }
  fs.writeFileSync(path.join(apps, 'messangego-appimage.desktop'), [
    '[Desktop Entry]', 'Type=Application', 'Name=MessangeGo', 'Comment=Чаты, сообщества, голосовой эфир, голосовые и кружки',
    `Exec="${APPIMAGE_PATH}" %U`, 'Icon=messangego', 'Terminal=false', 'Categories=Network;InstantMessaging;Chat;', 'StartupWMClass=MessangeGo', '',
  ].join('\n'));
}
async function installLinux(rel, method) {
  const asset = appAsset(rel, method);
  if (!asset) throw new Error('В выпуске нет файла для этого способа установки');
  const file = await download(asset);
  send('hub:progress', { stage: 'install' });
  await closeRunningApp();
  if (method === 'appimage') {
    fs.mkdirSync(path.dirname(APPIMAGE_PATH), { recursive: true });
    fs.copyFileSync(file, APPIMAGE_PATH + '.new');
    fs.chmodSync(APPIMAGE_PATH + '.new', 0o755);
    fs.renameSync(APPIMAGE_PATH + '.new', APPIMAGE_PATH);
    writeDesktopEntry();
    writeSettings({ appimageVersion: rel.version, linuxMethod: 'appimage' });
  } else if (method === 'deb') {
    // pkexec покажет системное окно с вводом пароля
    const r = await run('pkexec', ['apt-get', 'install', '-y', '--allow-downgrades', file], { timeout: 15 * 60000 });
    if (r.code !== 0) throw new Error('Установка .deb не удалась: ' + (r.err.split('\n').filter(Boolean).pop() || 'отменено'));
    writeSettings({ linuxMethod: 'deb' });
  } else if (method === 'flatpak') {
    const r = await run('flatpak', ['install', '--user', '-y', '--noninteractive', '--reinstall', file], { timeout: 15 * 60000 });
    if (r.code !== 0) throw new Error('Установка Flatpak не удалась: ' + (r.err.split('\n').filter(Boolean).pop() || 'ошибка'));
    writeSettings({ linuxMethod: 'flatpak', flatpakVersion: rel.version });
  }
}

/* ── запуск ── */
async function launch() {
  const d = await detect();
  if (!d.installed) throw new Error('MessangeGo не установлен');
  let p;
  if (d.kind === 'win' || d.kind === 'appimage') p = spawn(d.exe, [], { detached: true, stdio: 'ignore' });
  else if (d.kind === 'deb') p = spawn('messangego', [], { detached: true, stdio: 'ignore' });
  else if (d.kind === 'flatpak') p = spawn('flatpak', ['run', FLATPAK_ID], { detached: true, stdio: 'ignore' });
  p?.on('error', () => send('hub:toast', 'Не удалось запустить MessangeGo'));
  p?.unref();
  return true;
}

/* ── IPC ── */
const wrap = (fn) => async (e, ...a) => { try { return { ok: true, data: await fn(...a) } } catch (err) { return { ok: false, error: err.message || String(err) }; } };
ipcMain.handle('hub:info', wrap(async () => ({ platform: process.platform, hubVersion: app.getVersion(), settings: readSettings(), site: SITE })));
ipcMain.handle('hub:release', wrap(getRelease));
ipcMain.handle('hub:detect', wrap(detect));
ipcMain.handle('hub:install', wrap(async (rel, method) => {
  if (IS_WIN) await installWindows(rel); else if (IS_LINUX) await installLinux(rel, method || 'appimage');
  else throw new Error('Эта система пока не поддерживается');
  send('hub:progress', { stage: 'done' });
  return detect();
}));
ipcMain.handle('hub:cancel', wrap(async () => { downloadAbort?.abort(); return true; }));
ipcMain.handle('hub:launch', wrap(launch));
ipcMain.handle('hub:settings', wrap(async (patch) => writeSettings(patch || {})));
ipcMain.handle('hub:open', wrap(async (url) => { if (/^https:\/\//.test(url)) await shell.openExternal(url); return true; }));
ipcMain.handle('hub:save', wrap(async (asset) => {
  // скачать файл для телефона в «Загрузки» и показать его в папке
  const file = await download(asset, 'phone');
  const dest = path.join(app.getPath('downloads'), asset.name);
  fs.copyFileSync(file, dest);
  shell.showItemInFolder(dest);
  return dest;
}));
ipcMain.handle('hub:self-update', wrap(async (rel) => {
  const asset = pickAsset(rel, IS_WIN ? ASSETS.hubWin : ASSETS.hubLinux);
  if (!asset) throw new Error('Новой версии Hub в выпуске нет');
  const file = await download(asset, 'hub');
  if (IS_WIN) { spawn(file, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref(); setTimeout(() => app.quit(), 500); }
  else if (process.env.APPIMAGE) {
    fs.copyFileSync(file, process.env.APPIMAGE + '.new'); fs.chmodSync(process.env.APPIMAGE + '.new', 0o755);
    fs.renameSync(process.env.APPIMAGE + '.new', process.env.APPIMAGE);
    spawn(process.env.APPIMAGE, [], { detached: true, stdio: 'ignore' }).unref(); setTimeout(() => app.quit(), 500);
  } else shell.showItemInFolder(file);
  return true;
}));
ipcMain.on('hub:window', (e, action) => {
  if (!win) return;
  if (action === 'min') win.minimize();
  else if (action === 'close') win.close();
});
ipcMain.handle('hub:cmp', (e, a, b) => cmpVer(a, b));

/* ── окно ── */
function createWindow() {
  nativeTheme.themeSource = 'dark';
  win = new BrowserWindow({
    width: 1000, height: 660, minWidth: 860, minHeight: 580,
    frame: false, backgroundColor: '#141218', show: false,
    title: 'MessangeGo Hub', icon: path.join(__dirname, 'icon.png'),
    paintWhenInitiallyHidden: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: !process.env.HUB_SHOT, offscreen: !!process.env.HUB_SHOT },
  });
  win.setMenuBarVisibility(false);
  // HUB_SHOT=файл.png — снимок окна без показа (для проверки при разработке)
  if (process.env.HUB_SHOT) {
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      await new Promise((r) => setTimeout(r, 900));
      fs.writeFileSync(process.env.HUB_SHOT, (await win.webContents.capturePage()).toPNG()); app.quit();
    }, Number(process.env.HUB_WAIT || 4000)));
  } else win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, 'ui', 'index.html'), process.env.HUB_PAGE ? { hash: process.env.HUB_PAGE } : undefined);
  win.on('closed', () => { win = null; });
}
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
