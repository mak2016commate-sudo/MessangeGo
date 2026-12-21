// Запись видео-обзора MessangeGo для сайта — 4K, 60 кадров/с.
//   npm run demo          (сначала соберите интерфейс: npm run build:web)
// 1) Съёмка: временный сервер с демо-переписками, настоящее приложение в невидимом окне 3840×2160;
//    «режиссёр» водит курсором, печатает и кликает, а кадры приложения с точным временем уходят в ffmpeg на диск.
// 2) Монтаж: recorder.html собирает видео кадр за кадром (поэтому без рывков и зависаний), звук — офлайн.
// 3) ffmpeg кодирует website/assets/demo-4k.mp4 (4K) и demo-1080.mp4 (для телефонов) с оглавлением в начале файла.
import { app, BrowserWindow, ipcMain } from 'electron';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';
import { startServer } from '../../server/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const OUT_DIR = path.join(ROOT, 'website', 'assets');
// Приложение снимаем в 2560×1440 (интерфейс видит 1280×720) — так съёмка успевает 30 кадров/с без пропусков;
// итоговое видео собирается в 3840×2160, 60 кадров/с.
const W = 1920, H = 1080, ZOOM = 1.5; // 1920×1080 — меньше памяти; монтаж всё равно в 4K
const FFMPEG = createRequire(import.meta.url)('ffmpeg-static');
const PORT = 3290;

app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* «Задуманное» время сценария: сумма всех пауз. Если компьютер где-то притормозил, реальное время ушло вперёд —
   при монтаже задержки вырезаются, и видео идёт в задуманном темпе. */
let nominal = null; // мс с начала съёмки
let syncPoints = [];
let clockFn = () => 0;
const sleep = async (ms) => {
  await realSleep(ms);
  if (nominal !== null) { nominal += ms; syncPoints.push({ n: nominal / 1000, r: clockFn() }); }
};
const log = (...a) => console.log('[demo]', ...a);

/* ───────────────────────── демо-данные ───────────────────────── */
async function seed(base) {
  const post = async (p, b) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    const j = await r.json();
    if (!r.ok) throw new Error(p + ': ' + JSON.stringify(j));
    return j;
  };
  const user = async (phone, username, displayName) => {
    const rc = await post('/api/auth/request-code', { phone, country: 'RU' });
    const v = await post('/api/auth/verify', { phone, country: 'RU', code: rc.devCode });
    if (v.token) return v;
    return post('/api/auth/register', { signupToken: v.signupToken, username, displayName });
  };
  const sock = (t) => new Promise((res) => { const s = io(base, { auth: { token: t }, transports: ['websocket'] }); s.on('connect', () => res(s)); });
  const rpcOf = (s) => (ev, p) => new Promise((res, rej) => s.emit(ev, p, (a) => (a?.ok ? res(a.data) : rej(new Error(ev + ': ' + a?.error)))));

  const people = [
    ['+79160000101', 'Anna', 'Анна Смирнова'],
    ['+79160000102', 'Max', 'Максим Орлов'],
    ['+79160000103', 'Lena', 'Лена Ким'],
    ['+79160000104', 'Dima', 'Дима Волков'],
    ['+79160000105', 'Sonya', 'Соня Белова'],
    ['+79160000106', 'Vera', 'Вера Лебедева'], // не в друзьях — её находим через поиск людей
  ];
  const U = [];
  for (const [ph, un, dn] of people) U.push(await user(ph, un, dn));
  const S = await Promise.all(U.map((u) => sock(u.token)));
  const R = S.map(rpcOf);
  const [A, M, L, D, So, V] = R;
  const id = (i) => U[i].user.id;
  const say = async (r, ch, content, extra = {}) => { const m = await r('message:send', { channelId: ch, content, ...extra }); await sleep(25); return m; };

  for (const i of [1, 2, 3, 4]) { await R[i]('friend:request', { username: 'Anna' }).catch(() => {}); await A('friend:accept', { userId: id(i) }).catch(() => {}); }

  // личные чаты
  const dmL = await A('dm:open', { userId: id(2) });
  await say(L, dmL.id, 'Скинь, пожалуйста, фотки с выходных 📸');
  await say(A, dmL.id, 'Сейчас, только до дома доеду');
  await say(L, dmL.id, 'Жду! 😊');
  const dmD = await A('dm:open', { userId: id(3) });
  await say(D, dmD.id, 'Во сколько завтра встречаемся?');
  await say(A, dmD.id, 'Давай в 11 у метро');
  const dmS = await A('dm:open', { userId: id(4) });
  await say(So, dmS.id, 'Спасибо за помощь с проектом! 🙌');
  const dmM = await A('dm:open', { userId: id(1) });
  await say(M, dmM.id, 'Привет! Ты видел, что вышел MessangeGo? 👀');
  const m1 = await say(A, dmM.id, 'Да, уже ставлю! Говорят, тут всё круглое, как на Pixel');
  await say(M, dmM.id, 'Ага, и **эфир** без звонков — просто заходишь в комнату', { replyTo: m1.id });

  // сообщества
  const g = await A('guild:create', { name: 'Игровая тусовка', template: 'gaming', color: '#0B57D0' });
  const inv = await A('invite:create', { guildId: g.id });
  for (const r of [M, L, D, So]) await r('guild:join', { code: inv.code });
  const room = g.channels.find((x) => x.type === 'text');
  await say(A, room.id, 'Всем привет! Это наша болталка 🎮');
  await say(M, room.id, 'Йо! Кто сегодня играет?');
  await say(L, room.id, 'Я в деле, после 8 вечера');
  await say(D, room.id, 'Я тоже, только поем 🍕');
  await say(So, room.id, 'Возьмите меня в команду!');
  const last = await say(L, room.id, 'Тогда в 20:00 в эфире «Лобби» 🎧');
  for (const [r, e] of [[M, '👍'], [A, '👍'], [D, '🔥'], [So, '🔥'], [M, '🎉']]) await r('message:react', { messageId: last.id, emoji: e });
  const g2 = await M('guild:create', { name: 'Учёба 11Б', template: 'study', color: '#146C2E' });
  const inv2 = await M('invite:create', { guildId: g2.id });
  for (const r of [A, L, So]) await r('guild:join', { code: inv2.code });
  await say(M, g2.channels[0].id, 'Завтра контрольная по алгебре, не забудьте!');
  const g3 = await D('guild:create', { name: 'Музыка', template: 'friends', color: '#B3261E' });
  const inv3 = await D('invite:create', { guildId: g3.id });
  await A('guild:join', { code: inv3.code });
  await say(D, g3.channels[0].id, 'Новый трек залил 🎶');

  const voice = g.channels.find((x) => x.type === 'voice');


  // голосовое от Максима: синтезированная «речь» (WAV) + волна для пузыря
  const voiceMsg = await (async () => {
    const sr = 16000, sec = 6, n = sr * sec, buf = Buffer.alloc(44 + n * 2);
    buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
    const amp = [];
    for (let i = 0; i < n; i++) {
      const s = i / sr;
      const e = Math.max(0, Math.sin(s * 4.7)) * Math.max(0, Math.sin(s * 1.3 + 0.6)) * (s < 5.6 ? 1 : 0);
      const f0 = 150 + 40 * Math.sin(s * 2.1);
      const v = (Math.sin(2 * Math.PI * f0 * s) + 0.5 * Math.sin(4 * Math.PI * f0 * s) + 0.25 * Math.sin(6 * Math.PI * f0 * s)) * e;
      buf.writeInt16LE(Math.round(v * 9000), 44 + i * 2);
      if (i % Math.floor(n / 48) === 0) amp.push(e);
    }
    const fd = new FormData();
    fd.append('files', new Blob([buf], { type: 'audio/wav' }), 'voice.wav');
    const up = await fetch(base + '/api/upload', { method: 'POST', headers: { Authorization: 'Bearer ' + U[1].token }, body: fd }).then((r) => r.json());
    const max = Math.max(...amp);
    return { ...up.files[0], kind: 'voice', duration: sec, waveform: amp.slice(0, 48).map((v) => Math.round(Math.max(0.08, v / max) * 100) / 100) };
  })();
  return { voiceMsg, token: U[0].token, me: U[0].user, socks: S, rpc: { A, M, L, D, So, V }, dmM, guild: g, room, voice };
}

/* ───────────────────────── окна ───────────────────────── */
function appWindow() {
  const win = new BrowserWindow({
    width: W, height: H, show: false, useContentSize: true,
    webPreferences: { offscreen: true, zoomFactor: ZOOM, backgroundThrottling: false },
  });
  // Windows ограничивает окно размером экрана при создании — растягиваем до 4K уже после
  win.setContentSize(W, H); win.setMinimumSize(W, H); win.setBounds({ x: 0, y: 0, width: W, height: H });
  win.webContents.session.setPermissionRequestHandler((wc, p, cb) => cb(true));
  win.webContents.session.setPermissionCheckHandler(() => true);
  win.webContents.setFrameRate(30);
  return win;
}

function recorderWindow() {
  const win = new BrowserWindow({
    width: W, height: H, show: false, useContentSize: true,
    webPreferences: { offscreen: true, backgroundThrottling: false, preload: path.join(__dirname, 'recorder-preload.cjs') },
  });
  win.webContents.setFrameRate(1);
  win.webContents.setAudioMuted(true);
  return win;
}

/* ───────────────────────── «режиссёр» ───────────────────────── */
async function main() {
  if (process.env.DEMO_RENDER) return renderOnly(process.env.DEMO_RENDER);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-demo-'));
  const srv = await startServer({ port: PORT, host: '127.0.0.1', dataDir, log: () => {} });
  const base = `http://localhost:${PORT}`;
  const D = await seed(base);
  log('демо-данные готовы');

  const recReady = new Promise((r) => ipcMain.once('rec:ready', (e, info) => r(info)));
  const rec = recorderWindow();
  rec.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 3) log('recorder:', e.message); });
  await rec.loadFile(path.join(__dirname, 'recorder.html'));

  /* журнал съёмки: все события с точным временем от начала */
  let T0 = null;
  const clock = () => (T0 === null ? 0 : (performance.now() - T0) / 1000);
  clockFn = clock;
  const events = [];
  const toRec = (type, data) => {
    if (type === 'start') { T0 = performance.now(); nominal = 0; syncPoints = [{ n: 0, r: 0 }]; return; }
    events.push({ t: clock(), type, data });
  };

  /* кадры приложения → ffmpeg (быстрое сжатие почти без потерь) → после съёмки раскладываем в JPEG */
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-film-'));
  const framesDir = path.join(work, 'frames');
  const capFile = path.join(work, 'capture.mkv');
  fs.mkdirSync(framesDir);
  const frameTimes = [];
  let cap = null, fw = 0, fh = 0, dropped = 0, capClosed = false, capDone = false;
  const w4 = (w, h) => w * h * 4;
  const startCapture = (w, h) => {
    fw = w; fh = h;
    cap = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${w}x${h}`, '-r', '30', '-i', '-',
      '-fps_mode', 'passthrough', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10', '-pix_fmt', 'yuv444p', capFile], { stdio: ['pipe', 'inherit', 'inherit'] });
    cap.on('exit', (c) => { log('захват: ffmpeg завершился, код', c); capDone = true; if (!capClosed) { console.error('[demo] захват кадров прервался (скорее всего, не хватило памяти) — закройте тяжёлые программы и запустите снова'); app.exit(2); } });
    cap.stdin.on('error', (e) => log('захват: ошибка потока', e.message));
  };
  const win = appWindow();
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.setAudioMuted(true); // звуки приложения при съёмке не нужны — звук собирается отдельно
  wc.on('paint', (e, dirty, image) => {
    const sz = image.getSize();
    if (capClosed) return;
    if (!cap) startCapture(sz.width, sz.height);
    if (sz.width !== fw || sz.height !== fh) return;
    if (cap.stdin.writableLength > 12 * w4(fw, fh)) { dropped++; return; } // ffmpeg не успевает — пропускаем кадр
    frameTimes.push({ t: clock() });
    cap.stdin.write(image.toBitmap());
  });

  // вход: подставляем адрес сервера, токен и оформление
  await win.loadFile(path.join(ROOT, 'dist', 'index.html'));
  await wc.executeJavaScript(`
    localStorage.clear();
    localStorage.setItem('mg.config', ${JSON.stringify(JSON.stringify({ mode: 'remote', url: base }))});
    localStorage.setItem('mg.tokens', ${JSON.stringify(JSON.stringify({ [base]: D.token }))});
    localStorage.setItem('mg-server-manual', '1'); localStorage.setItem('mg-cloud-default', '1'); // свой временный сервер, не облако
    localStorage.setItem('mg.settings', JSON.stringify({ seed: '#6750A4', mode: 'dark', variant: 'tonal', sounds: false, notifications: false }));
    true`);
  wc.reload();
  await sleep(1200);
  wc.setZoomFactor(ZOOM); // масштаб явно: интерфейс должен видеть 1280×720
  await sleep(3500);
  log('приложение открыто', JSON.stringify(win.getContentSize()), await wc.executeJavaScript('innerWidth + "×" + innerHeight'));
  console.log('[demo] кодек:', JSON.stringify(await recReady));

  /* ── помощники ── */
  let cur = { x: 640, y: 420, hand: false };
  const handAt = async (p) => wc.executeJavaScript(`(() => { const el = document.elementFromPoint(${p.x}, ${p.y}); return !!el && getComputedStyle(el).cursor.includes('pointer'); })()`).catch(() => false);
  const rect = async (sel, text, nth = 0) => {
    const r = await wc.executeJavaScript(`(() => {
      const all = [...document.querySelectorAll(${JSON.stringify(sel)})].filter((el) => {
        const b = el.getBoundingClientRect();
        return b.width > 0 && b.height > 0 && (${JSON.stringify(text || '')} === '' || el.textContent.includes(${JSON.stringify(text || '')}));
      });
      const el = all[${nth}];
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: b.left, y: b.top, w: b.width, h: b.height };
    })()`);
    if (!r) { if (process.env.DEMO_DEBUG) fs.writeFileSync(process.env.DEMO_DEBUG, (await wc.capturePage()).toPNG()); throw new Error(`Не найден элемент ${sel} «${text || ''}»`); }
    return r;
  };
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const moveTo = async (x, y, ms = 700, target = null) => {
    const from = { ...cur };
    const over = (p) => !!target && p.x >= target.x - 2 && p.x <= target.x + target.w + 2 && p.y >= target.y - 2 && p.y <= target.y + target.h + 2;
    const steps = Math.max(8, Math.round(ms / 16));
    // лёгкая дуга, как у живой руки
    const bend = Math.min(60, Math.hypot(x - from.x, y - from.y) * 0.12);
    for (let i = 1; i <= steps; i++) {
      const t = ease(i / steps);
      const arc = Math.sin(Math.PI * t) * bend;
      const px = from.x + (x - from.x) * t;
      const py = from.y + (y - from.y) * t - arc;
      cur = { x: px, y: py, hand: target ? over({ x: px, y: py }) : (i < steps * 0.15 && from.hand) };
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(px * ZOOM), y: Math.round(py * ZOOM) });
      toRec('cursor', cur);
      await sleep(16);
    }
    cur = { ...cur, hand: await handAt(cur) };
    toRec('cursor', cur);
  };
  const moveToEl = async (sel, text, ms, nth) => { const r = await rect(sel, text, nth); await moveTo(r.x + r.w / 2, r.y + r.h / 2, ms, r); return r; };
  const click = async () => {
    const p = { x: Math.round(cur.x * ZOOM), y: Math.round(cur.y * ZOOM) };
    toRec('click', cur);
    wc.sendInputEvent({ type: 'mouseDown', ...p, button: 'left', clickCount: 1 });
    await sleep(90);
    wc.sendInputEvent({ type: 'mouseUp', ...p, button: 'left', clickCount: 1 });
    await sleep(120);
  };
  const clickEl = async (sel, text, ms = 700, nth = 0) => { await moveToEl(sel, text, ms, nth); await sleep(160); await click(); };
  const type = async (text, speed = 55) => {
    for (const ch of text) {
      if (/\p{Extended_Pictographic}/u.test(ch)) wc.insertText(ch);
      else wc.sendInputEvent({ type: 'char', keyCode: ch });
      toRec('sfx', ch === ' ' ? 'space' : 'key');
      await sleep(speed + Math.random() * 45);
    }
  };
  const key = async (k) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode: k });
    await sleep(40);
    wc.sendInputEvent({ type: 'keyUp', keyCode: k });
  };
  const wheel = async (dy, times = 6) => {
    for (let i = 0; i < times; i++) {
      wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(cur.x * ZOOM), y: Math.round(cur.y * ZOOM), deltaX: 0, deltaY: -dy, canScroll: true });
      await sleep(45);
    }
  };
  const caption = (title, sub, icon) => { if (title) log('сцена:', title, clock().toFixed(1) + ' с, кадров', frameTimes.length, 'пропущено', dropped); toRec('caption', { title, sub, icon }); };
  const camera = (x, y, zoom, ms = 1200) => toRec('camera', { x, y, zoom, ms });
  const typingAs = (s, ch) => s.emit('typing', { channelId: ch }, () => {});

  /* ── сценарий ── */
  toRec('start');
  toRec('scene', 'intro');
  await sleep(4200);
  toRec('scene', 'app');
  toRec('sfx', 'whoosh');
  await sleep(900);

  // 0. Новый курсор
  caption('Фирменный курсор', 'Чёрная стрелка, а над кнопками — рука', 'arrow_selector_tool');
  await moveTo(700, 330, 900);
  await sleep(300);
  for (const t of ['Чаты', 'Сообщества', 'Контакты']) { await moveToEl('.rail-item', t, 650).catch(() => {}); await sleep(380); }
  await moveTo(760, 420, 800);
  await sleep(500);

  // 1. Чаты
  caption('Чаты', 'Пузыри, ответы и реакции — всё живое', 'chat_bubble');
  await sleep(600);
  await clickEl('.conv-row', 'Максим Орлов', 1000);
  await sleep(900);
  camera(820, 470, 1.18, 1400);
  await sleep(700);
  typingAs(D.socks[1], D.dmM.id);
  await sleep(1500);
  await D.rpc.M('message:send', { channelId: D.dmM.id, content: 'Заходи вечером, покажу комнаты 🎧' });
  toRec('sfx', 'pop');
  await sleep(1100);
  await clickEl('textarea', '', 800);
  await sleep(200);
  await type('Уже здесь! Как же тут красиво ✨');
  await sleep(250);
  await key('Return');
  toRec('sfx', 'send');
  await sleep(500);

  // 1а. Галочки прочтения
  caption('Галочки прочтения', 'Одна — доставлено, две — собеседник прочитал', 'done_all');
  {
    const tk = await rect('.ticks', '', 0).catch(() => null);
    const all = await wc.executeJavaScript(`[...document.querySelectorAll('.ticks')].map((e) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top }; })`);
    const last = all[all.length - 1] || tk;
    if (last) { camera(Math.min(last.x - 120, 1000), last.y - 40, 2.1, 1100); await moveTo(last.x + 6, last.y + 30, 900); }
    await sleep(1900);
    const lastId = await D.rpc.M('messages:list', { channelId: D.dmM.id }).then((ms) => (ms.messages || ms).slice(-1)[0]?.id).catch(() => null);
    if (lastId) await D.rpc.M('read', { channelId: D.dmM.id, messageId: lastId }).catch(() => {});
    toRec('sfx', 'tick');
    await sleep(2200);
    camera(640, 360, 1, 1100);
    await sleep(700);
  }
  typingAs(D.socks[1], D.dmM.id);
  await sleep(1300);
  await D.rpc.M('message:send', { channelId: D.dmM.id, content: '🔥' });
  toRec('sfx', 'pop');
  await sleep(1300);

  // 1б. Голосовые
  caption('Голосовые и кружки', 'Запись одним нажатием, волна и скорость ×2', 'mic');
  typingAs(D.socks[1], D.dmM.id);
  await sleep(900);
  await D.rpc.M('message:send', { channelId: D.dmM.id, content: '', attachments: [D.voiceMsg] });
  toRec('sfx', 'pop');
  await sleep(900);
  await clickEl('.vm-play', '', 900).catch(() => {});
  await sleep(2600);
  await clickEl('.vm-speed', '', 600).catch(() => {});
  toRec('sfx', 'tick');
  await sleep(1800);
  await moveToEl('.send-fab.mic', '', 800).catch(() => {});
  await sleep(900);
  camera(640, 360, 1, 1200);

  // 1в. Поиск людей
  caption('Поиск людей', 'По @нику или имени — по всему MessangeGo', 'person_search');
  await clickEl('input[placeholder="Поиск по чатам и людям"]', '', 900);
  await sleep(300);
  await type('Вера', 110);
  await sleep(1500);
  await clickEl('.people-row', 'Вера', 800).catch(() => {});
  await sleep(1500);
  await D.rpc.V('message:send', { channelId: (await D.rpc.V('dm:open', { userId: D.me.id })).id, content: 'Привет! Нашла тебя через поиск 🙂' }).catch(() => {});
  toRec('sfx', 'pop');
  await sleep(1600);

  // 1г. Меню чата: архив, блокировка, подарок Plus, удаление; видеозвонок
  caption('Архив, блокировка и подарок Plus', 'Всё в меню чата — и видеозвонок одной кнопкой', 'more_vert');
  await moveToEl('.chat-bar button[aria-label="Видеозвонок"]', '', 900).catch(() => {});
  await sleep(900);
  await clickEl('.chat-bar button[aria-label="Ещё"]', '', 800).catch(() => {});
  await sleep(700);
  for (const t of ['В архив', 'Подарить Plus', 'Заблокировать', 'Удалить чат']) { await moveToEl('.menu button', t, 420).catch(() => {}); await sleep(380); }
  await key('Escape');
  await sleep(700);

  // 2. Сообщества
  caption('Сообщества', 'Комнаты с эмодзи, роли и приглашения', 'diversity_2');
  await clickEl('.rail-item', 'Сообщества', 900);
  await sleep(1100);
  await clickEl('.space-card', 'Игровая тусовка', 900).catch(() => clickEl('button', 'Игровая тусовка', 900));
  await sleep(1300);
  await clickEl('.room-row', 'Болталка', 800);
  await sleep(1200);
  await moveTo(820, 380, 600);
  await wheel(-90, 2);
  await sleep(600);
  typingAs(D.socks[3], D.room.id);
  await sleep(1200);
  await D.rpc.D('message:send', { channelId: D.room.id, content: 'Я готов, создаю лобби 🚀' });
  toRec('sfx', 'pop');
  await sleep(1300);

  // 3. Эфир
  caption('Эфир', 'Заходите в голосовую комнату одним нажатием', 'graphic_eq');
  await clickEl('.room-row', 'Лобби', 900);
  toRec('sfx', 'join');
  await sleep(1200);
  for (const r of [D.rpc.L, D.rpc.M]) { r('voice:join', { channelId: D.voice.id }).catch(() => {}); toRec('sfx', 'join'); await sleep(900); }
  camera(760, 330, 1.12, 1400);
  await sleep(1800);
  toRec('snap'); // обложка видео
  await sleep(1400);
  camera(640, 360, 1, 1000);
  await sleep(500);

  // 4. Оформление
  caption('Ваш стиль', 'Любой цвет, светлая и тёмная тема', 'palette');
  await clickEl('[aria-label="Настройки"]', '', 900);
  await sleep(1100);
  await clickEl('.set-item', 'Оформление', 800);
  await sleep(1000);
  for (const i of [3, 5, 1, 0]) {
    await clickEl('.swatches .swatch:not(.custom)', '', 520, i).catch(() => {});
    toRec('sfx', 'tick');
    await sleep(750);
  }
  await clickEl('.segmented button', 'Светлая', 700).catch(() => {});
  toRec('sfx', 'whoosh');
  await sleep(1500);
  await clickEl('.segmented button', 'Тёмная', 700).catch(() => {});
  toRec('sfx', 'whoosh');
  await sleep(1200);

  // 5. Защита
  caption('Защита', 'Вход по SMS + код с почты', 'shield_lock');
  await clickEl('.set-item', 'Профиль', 800);
  await sleep(900);
  await moveTo(800, 420, 500);
  await wheel(-160, 10);
  await sleep(1200);
  await moveToEl('.sec-hero', '', 800).catch(() => {});
  await sleep(1800);
  // 6. Звук звонка
  caption('Свой звук звонка', 'Мелодия входящего и мягкие гудки при вызове', 'ring_volume');
  await clickEl('.set-item', 'Уведомления', 800);
  await sleep(900);
  await clickEl('button', 'Послушать', 800);
  toRec('sfx', 'ring');
  await sleep(3400);

  // 7. Plus и отмена оплаты
  caption('MessangeGo Plus', 'Крылья, светящийся ник и GIF-аватарка — 200 ₽', 'diamond');
  await clickEl('.set-item', 'MessangeGo Plus', 800);
  await sleep(1700);
  await moveToEl('.ph-btn', '', 900);
  await sleep(1100);
  await click();
  await sleep(1500);
  caption('Отмена оплаты', 'Передумали — отмените в один клик', 'close');
  await clickEl('.ph-wait button', 'Отменить оплату', 900);
  await sleep(1200);
  await clickEl('.dialog-actions button', 'Отменить оплату', 800);
  toRec('sfx', 'tick');
  await sleep(2200);
  await key('Escape');
  await sleep(700);

  // финал
  caption(null);
  toRec('scene', 'outro');
  await sleep(5200);

  const duration = clock() + 0.3;
  const nominalDuration = nominal / 1000 + 0.3;
  log(`задуманная длина ${nominalDuration.toFixed(1)} с, реальная ${duration.toFixed(1)} с`);
  win.webContents.setFrameRate(1);
  capClosed = true;
  if (!capDone) await new Promise((r) => { cap.on('close', r); cap.stdin.end(); });
  log('раскладываю кадры…');
  await new Promise((r) => spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', capFile, '-fps_mode', 'passthrough', '-q:v', '2', '-start_number', '0',
    path.join(framesDir, '%06d.jpg')], { stdio: 'inherit' }).on('close', r));
  const onDisk = fs.readdirSync(framesDir).length;
  log(`съёмка окончена: ${duration.toFixed(1)} с, кадров приложения ${frameTimes.length} (на диске ${onDisk}, пропущено ${dropped}), размер ${fw}×${fh}`);
  for (const s of D.socks) s.close();
  await srv.close?.();
  win.destroy();

  const plan = { duration: nominalDuration, realDuration: duration, fw, fh, frames: frameTimes, events, sync: syncPoints, onDisk };
  fs.writeFileSync(path.join(work, 'plan.json'), JSON.stringify(plan));
  log('план сохранён — если монтаж упадёт, повторить без новой съёмки: DEMO_RENDER=' + work + ' npm run demo');
  await montage(rec, work, plan);
}

async function renderOnly(work) {
  const plan = JSON.parse(fs.readFileSync(path.join(work, 'plan.json'), 'utf8'));
  const recReady = new Promise((r) => ipcMain.once('rec:ready', (e, info) => r(info)));
  const rec = recorderWindow();
  rec.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 3) log('recorder:', e.message); });
  await rec.loadFile(path.join(__dirname, 'recorder.html'));
  await recReady;
  log('только монтаж: ' + work);
  await montage(rec, work, plan);
}

async function montage(rec, work, plan) {
  const framesDir = path.join(work, 'frames');
  const onDisk = plan.onDisk || fs.readdirSync(framesDir).length;
  /* ── монтаж и кодирование ── */
  const audioPath = path.join(work, 'audio.wav');
  const out4k = path.join(work, 'demo.mp4');
  let enc = null, encEnded = false;
  ipcMain.handle('rec:frame', (e, i) => fs.readFileSync(path.join(framesDir, String(Math.min(i, onDisk - 1)).padStart(6, '0') + '.jpg')));
  ipcMain.handle('rec:poster', (e, buf) => { fs.writeFileSync(path.join(OUT_DIR, 'demo-poster.jpg'), Buffer.from(buf)); });
  ipcMain.handle('rec:audio', (e, buf) => {
    fs.writeFileSync(audioPath, Buffer.from(buf));
    enc = spawn(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'image2pipe', '-framerate', '30', '-c:v', 'mjpeg', '-i', '-', '-i', audioPath,
      '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'medium', '-threads', '3', '-x264-params', 'rc-lookahead=10:sync-lookahead=0', '-crf', '21', '-tune', 'animation',
      '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '5.2', '-g', '60', '-keyint_min', '30', '-r', '30',
      '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-shortest', out4k], { stdio: ['pipe', 'inherit', 'inherit'] });
    enc.on('close', (c) => { if (c && !encEnded) { log('кодировщик упал (код ' + c + '). Повторить монтаж: DEMO_RENDER=' + work + ' npm run demo'); app.exit(3); } });
    enc.stdin.on('error', () => {});
  });
  ipcMain.handle('rec:out', async (e, buf) => {
    if (!enc.stdin.write(Buffer.from(buf))) await new Promise((r) => enc.stdin.once('drain', r));
  });
  let lastLog = 0;
  ipcMain.on('rec:progress', (e, p) => {
    if (p.stage === 'audio') log('свожу звук…');
    else if (Date.now() - lastLog > 5000) { lastLog = Date.now(); log(`монтаж: ${Math.round((p.n / p.total) * 100)}% (${p.n}/${p.total})`); }
  });
  const done = new Promise((r) => ipcMain.once('rec:done', r));
  rec.webContents.send('render', plan);
  await done;
  encEnded = true;
  await new Promise((r) => { enc.on('close', r); enc.stdin.end(); });
  log('кодирую версию 1080p для телефонов…');
  const out1080 = path.join(work, 'demo-1080.mp4');
  await new Promise((r, j) => spawn(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-i', out4k, '-vf', 'scale=1920:1080:flags=lanczos',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '21', '-tune', 'animation', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-g', '60', '-r', '30',
    '-c:a', 'copy', '-movflags', '+faststart', out1080], { stdio: 'inherit' }).on('close', (c) => (c ? j(new Error('ffmpeg ' + c)) : r())));
  for (const old of ['demo.mp4', 'demo.webm', 'demo-4k.mp4', 'demo-1080.mp4']) { try { fs.rmSync(path.join(OUT_DIR, old), { force: true }); } catch { /* занят — перезапишем ниже */ } }
  fs.copyFileSync(out4k, path.join(OUT_DIR, 'demo-4k.mp4'));
  fs.copyFileSync(out1080, path.join(OUT_DIR, 'demo-1080.mp4'));
  const mb = (p) => (fs.statSync(p).size / 1048576).toFixed(1) + ' МБ';
  log(`готово: website/assets/demo-4k.mp4 (4K, ${mb(out4k)}) и demo-1080.mp4 (${mb(out1080)})`);
  fs.rmSync(work, { recursive: true, force: true });
  app.exit(0);
}

app.whenReady().then(() => main().catch((e) => { console.error(e); app.exit(1); }));
