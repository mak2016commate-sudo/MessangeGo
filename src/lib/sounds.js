let ctx = null;
const ac = () => (ctx ||= new (window.AudioContext || window.webkitAudioContext)());
export const audioCtx = ac;

function tone(freqs, { duration = 0.12, gap = 0.07, type = 'sine', volume = 0.12 } = {}) {
  try {
    const c = ac();
    let t = c.currentTime;
    for (const f of freqs) {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = type;
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(volume, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      o.connect(g).connect(c.destination);
      o.start(t);
      o.stop(t + duration + 0.02);
      t += gap;
    }
  } catch { /* audio unavailable */ }
}

/* мягкий «вжух» при отправке: шум через полосовой фильтр с растущей частотой */
function swoosh() {
  try {
    const c = ac();
    const t = c.currentTime;
    const len = Math.floor(c.sampleRate * 0.22);
    const b = c.createBuffer(1, len, c.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = c.createBufferSource();
    src.buffer = b;
    const f = c.createBiquadFilter();
    f.type = 'bandpass'; f.Q.value = 1.2;
    f.frequency.setValueAtTime(600, t);
    f.frequency.exponentialRampToValueAtTime(3800, t + 0.2);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    src.connect(f).connect(g).connect(c.destination);
    src.start(t);
    tone([1568], { duration: 0.09, volume: 0.05 });
  } catch { /* audio unavailable */ }
}

/* шорох: пыль (свип вверх) или ластик (быстрая «тёрка») */
function sand(dur, from, to, vol, rub = 0) {
  try {
    const c = ac();
    const t = c.currentTime;
    const len = Math.floor(c.sampleRate * dur);
    const b = c.createBuffer(1, len, c.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const k = i / len;
      const env = Math.sin(Math.PI * k) * (rub ? 0.55 + 0.45 * Math.sin(2 * Math.PI * rub * (i / c.sampleRate)) : 1);
      d[i] = (Math.random() * 2 - 1) * env * (Math.random() < 0.35 ? 1 : 0.4);
    }
    const src = c.createBufferSource(); src.buffer = b;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 0.9;
    f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = c.createGain(); g.gain.value = vol;
    src.connect(f).connect(g).connect(c.destination);
    src.start(t);
  } catch { /* audio unavailable */ }
}

export function playSound(kind) {
  switch (kind) {
    case 'message': return tone([880, 1320], { duration: 0.14 });
    case 'notify': return tone([660, 990, 1320], { duration: 0.16 });
    case 'join': return tone([523, 784], { duration: 0.16, gap: 0.09 });
    case 'leave': return tone([784, 523], { duration: 0.16, gap: 0.09 });
    case 'send': return swoosh();
    case 'dust': return sand(0.9, 300, 5200, 0.1);
    case 'erase': return sand(0.5, 1800, 2600, 0.07, 22);
    case 'mute': return tone([440], { duration: 0.08 });
    case 'unmute': return tone([660], { duration: 0.08 });
    default: return undefined;
  }
}
