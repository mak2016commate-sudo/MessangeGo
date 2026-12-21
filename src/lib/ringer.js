/* Звук звонка MessangeGo: своя мелодия входящего вызова и мягкие гудки исходящего.
   Всё синтезируется в WebAudio — никаких чужих файлов. */
import { useStore } from './store.js';
import { useVoice } from './voice.js';
import { audioCtx } from './sounds.js';

const RING_LIMIT = 45000;   // входящий звонит не дольше 45 с
const DIAL_LIMIT = 60000;   // исходящие гудки — до минуты

let mode = null;            // 'ring' | 'dial' | null
let master = null;
let loop = null;
let limit = null; // только для «Послушать» в настройках
let notice = null;

/* «колокольчик»: основной тон + неровный обертон, как у металлофона */
function bell(c, out, t, f, vol, len = 1.1) {
  for (const [mul, k, d] of [[1, 1, len], [2.76, 0.35, len * 0.45], [5.4, 0.12, len * 0.25]]) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.value = f * mul;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol * k, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + d + 0.05);
  }
}

/* мягкий тёплый тон для гудков */
function hum(c, out, t, f, vol, len) {
  const o = c.createOscillator();
  const o2 = c.createOscillator();
  const g = c.createGain();
  o.type = 'triangle'; o.frequency.value = f;
  o2.type = 'sine'; o2.frequency.value = f * 1.5;
  const g2 = c.createGain(); g2.gain.value = 0.25;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.05);
  g.gain.setValueAtTime(vol, t + len - 0.08);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g); o2.connect(g2).connect(g); g.connect(out);
  o.start(t); o2.start(t);
  o.stop(t + len + 0.05); o2.stop(t + len + 0.05);
}

/* Входящий: восходящая «искорка» ми-мажор и ответная фраза, цикл 2,6 с */
function ringPhrase(c, out) {
  const t = c.currentTime + 0.05;
  const notes = [[659.3, 0], [830.6, 0.13], [987.8, 0.26], [1318.5, 0.39], [987.8, 0.7], [1318.5, 0.83]];
  for (const [f, at] of notes) bell(c, out, t + at, f, 0.16, 1.0);
  bell(c, out, t + 0.39, 329.6, 0.08, 1.4); // мягкий бас под вершиной
}

/* Исходящий: два коротких тёплых «ту-ду», пауза — цикл 2,4 с */
function dialPhrase(c, out) {
  const t = c.currentTime + 0.05;
  hum(c, out, t, 440, 0.07, 0.42);
  hum(c, out, t + 0.5, 554.4, 0.07, 0.42);
}

function start(next, name) {
  if (mode === next) return;
  stop();
  let c;
  try { c = audioCtx(); c.resume?.(); } catch { return; }
  mode = next;
  master = c.createGain();
  master.gain.value = 1;
  master.connect(c.destination);
  const out = master;
  const play = next === 'ring' ? () => ringPhrase(c, out) : () => dialPhrase(c, out);
  play();
  loop = setInterval(play, next === 'ring' ? 2600 : 2400);
  if (next === 'ring') showNotice(name);
}

export function stop() {
  clearInterval(loop); clearTimeout(limit);
  loop = limit = null;
  if (master) {
    try {
      const c = master.context;
      master.gain.cancelScheduledValues(c.currentTime);
      master.gain.setValueAtTime(master.gain.value, c.currentTime);
      master.gain.linearRampToValueAtTime(0, c.currentTime + 0.08);
      const m = master;
      setTimeout(() => { try { m.disconnect(); } catch { /* уже отключён */ } }, 150);
    } catch { /* аудио недоступно */ }
  }
  master = null;
  mode = null;
  try { notice?.close(); } catch { /* нет уведомлений */ }
  notice = null;
}

function showNotice(name) {
  const s = useStore.getState();
  if (!s.settings.notifications || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  if (document.hasFocus()) return;
  try { notice = new Notification('MessangeGo', { body: `${name || 'Вам'} звонит`, tag: 'mg-call', requireInteraction: true }); notice.onclick = () => window.focus(); } catch { /* нет уведомлений */ }
}

/* Что сейчас должно звучать: смотрим на личные чаты и на свой звонок.
   since — когда начался каждый вызов; после лимита он больше не звенит, пока не закончится. */
const since = new Map();
const talked = new Set(); // звонки, где уже ответили, — гудки больше не нужны
let wake = null;
function fresh(key, ms) {
  const now = Date.now();
  if (!since.has(key)) since.set(key, now);
  const left = since.get(key) + ms - now;
  if (left <= 0) return false;
  clearTimeout(wake); wake = setTimeout(update, left + 50);
  return true;
}

function update() {
  const s = useStore.getState();
  const v = useVoice.getState();
  const me = s.me?.id;
  const live = new Set();
  let want = null; let who = null;

  if (me && s.settings.ringtone !== false && s.me.status !== 'dnd') {
    if (v.channelId && s.dms[v.channelId]) {
      // исходящий: я в личном звонке и пока один
      const members = s.voice[v.channelId] || [];
      const key = 'dial:' + v.channelId; live.add(key);
      if (members.some((m) => m.userId !== me)) talked.add(key);
      else if (!v.connecting && !talked.has(key) && fresh(key, DIAL_LIMIT)) want = 'dial';
    } else if (!v.channelId) {
      // входящий: в личном чате кто-то ждёт, а меня там нет
      for (const id of Object.keys(s.voice)) {
        const members = s.voice[id] || [];
        if (!s.dms[id] || !members.length || members.some((m) => m.userId === me)) continue;
        const key = 'ring:' + id; live.add(key);
        if (!want && fresh(key, RING_LIMIT)) { want = 'ring'; who = s.users[members[0].userId]?.displayName; }
      }
    }
  }
  for (const k of [...since.keys()]) if (!live.has(k)) since.delete(k);
  for (const k of [...talked]) if (!live.has(k)) talked.delete(k);
  if (want) start(want, who); else stop();
}

let started = false;
export function initRinger() {
  if (started) return;
  started = true;
  useStore.subscribe((s, p) => { if (s.voice !== p.voice || s.dms !== p.dms || s.me !== p.me || s.settings !== p.settings) update(); });
  useVoice.subscribe((s, p) => { if (s.channelId !== p.channelId || s.connecting !== p.connecting) update(); });
  update();
}

/* для кнопки «Послушать» в настройках */
export function previewRing(kind = 'ring') {
  if (mode) { stop(); return false; }
  start(kind, null);
  clearTimeout(limit);
  limit = setTimeout(stop, kind === 'ring' ? 5400 : 5000);
  return true;
}

/* для проверки: что звучит сейчас */
export const ringerMode = () => mode;
