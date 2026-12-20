/* Голосовые сообщения и видео-кружки: запись, отправка и проигрывание. */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../lib/store.js';
import { fileUrl, uploadFiles } from '../lib/api.js';
import { Icon } from '../components/ui.jsx';
import { playSound } from '../lib/sounds.js';

const pickMime = (list) => list.find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';
const extOf = (mime) => (mime.includes('mp4') ? 'mp4' : mime.includes('ogg') ? 'ogg' : 'webm');
export const fmtDur = (s) => { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const sound = (k) => { if (useStore.getState().settings.sounds !== false) playSound(k); };

/* Одновременно играет только одно голосовое или кружок */
let activeStop = null;
function claimPlayback(stop) { if (activeStop && activeStop !== stop) activeStop(); activeStop = stop; }
function releasePlayback(stop) { if (activeStop === stop) activeStop = null; }

/* Отправка: сообщение появляется сразу, файл догружается в фоне */
async function sendRecorded(channelId, { blob, mime, duration, waveform }, kind) {
  const local = URL.createObjectURL(blob);
  const file = new File([blob], `${kind}-${Date.now()}.${extOf(mime)}`, { type: mime.split(';')[0] });
  const meta = { kind, duration: Math.round(duration * 10) / 10, waveform };
  await useStore.getState().sendMessage(channelId, '', [{ ...meta, local, mime: file.type, name: file.name, size: file.size }], {
    upload: async () => (await uploadFiles([file])).map((a) => ({ ...a, ...meta })),
  });
}

/* Уменьшает историю громкости до n столбиков 0…1 */
function squeeze(levels, n = 48) {
  if (!levels.length) return Array(n).fill(0.1);
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * levels.length) / n), b = Math.max(a + 1, Math.floor(((i + 1) * levels.length) / n));
    let m = 0;
    for (let j = a; j < b; j++) m = Math.max(m, levels[j] || 0);
    out.push(m);
  }
  const max = Math.max(0.2, ...out);
  return out.map((v) => Math.round(Math.max(0.06, v / max) * 100) / 100);
}

/* ───────────────────────── Запись звука/видео ───────────────────────── */
function useRecorder(kind) {
  const [state, setState] = useState('idle'); // idle | starting | recording
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState([]);
  const r = useRef({});

  const cleanup = () => {
    const x = r.current;
    clearInterval(x.timer);
    x.stream?.getTracks().forEach((t) => t.stop());
    x.ctx?.close().catch(() => {});
    r.current = {};
    setState('idle'); setElapsed(0); setLevels([]);
  };

  const start = async (opts = {}) => {
    if (r.current.mr) return r.current.stream;
    setState('starting');
    const st = useStore.getState().settings;
    const audio = { echoCancellation: true, noiseSuppression: st.noiseSuppression !== false, autoGainControl: true, ...(st.micId ? { deviceId: { ideal: st.micId } } : {}) };
    const video = kind === 'circle' ? { facingMode: opts.facing || 'user', width: { ideal: 640 }, height: { ideal: 640 }, aspectRatio: { ideal: 1 } } : false;
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio, video }); }
    catch (e) {
      setState('idle');
      useStore.getState().snack(e?.name === 'NotAllowedError' ? (kind === 'circle' ? 'Нет разрешения на камеру' : 'Нет разрешения на микрофон') : e?.name === 'NotFoundError' ? (kind === 'circle' ? 'Камера не найдена' : 'Микрофон не найден') : 'Не удалось начать запись', { icon: kind === 'circle' ? 'videocam_off' : 'mic_off' });
      return null;
    }
    const mime = kind === 'circle'
      ? pickMime(['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm'])
      : pickMime(['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm']);
    const mr = new MediaRecorder(stream, { mimeType: mime || undefined, audioBitsPerSecond: 64000, ...(kind === 'circle' ? { videoBitsPerSecond: 1_200_000 } : {}) });
    const chunks = [];
    mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Float32Array(an.fftSize);
    const all = [];
    const t0 = performance.now();
    const timer = setInterval(() => {
      an.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const db = 20 * Math.log10(Math.sqrt(sum / buf.length) + 1e-8);
      const v = Math.max(0, Math.min(1, (db + 58) / 46));
      all.push(v);
      setLevels((l) => (l.length > 80 ? [...l.slice(-80), v] : [...l, v]));
      const sec = (performance.now() - t0) / 1000;
      setElapsed(sec);
      const max = kind === 'circle' ? 60 : 600;
      if (sec >= max) r.current.autoStop?.();
    }, 60);
    mr.start(250);
    r.current = { stream, mr, chunks, ctx, timer, all, t0, mime: mr.mimeType || mime };
    setState('recording');
    sound('mute');
    return stream;
  };

  // send=true → вернёт запись; false → отмена
  const stop = (send) => new Promise((resolve) => {
    const x = r.current;
    if (!x.mr) { cleanup(); resolve(null); return; }
    const duration = (performance.now() - x.t0) / 1000;
    x.mr.onstop = () => {
      const res = send && duration >= 0.7 ? { blob: new Blob(x.chunks, { type: x.mime }), mime: x.mime, duration, waveform: squeeze(x.all) } : null;
      cleanup();
      resolve(res);
    };
    try { x.mr.stop(); } catch { cleanup(); resolve(null); }
  });

  useEffect(() => () => { const x = r.current; if (x.mr) { try { x.mr.stop(); } catch { /* */ } } x.stream?.getTracks().forEach((t) => t.stop()); clearInterval(x.timer); }, []);
  return { state, elapsed, levels, start, stop, ref: r };
}

/* ───────────────────────── Кнопка микрофона + панель записи ───────────────────────── */
export function VoiceButton({ channelId, onRecording }) {
  const rec = useRecorder('voice');
  const [mode, setMode] = useState(null); // null | 'hold' | 'locked'
  const [drag, setDrag] = useState(0);
  const press = useRef(null);

  useEffect(() => { onRecording?.(rec.state !== 'idle'); }, [rec.state]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = async (send) => {
    setMode(null); setDrag(0);
    const res = await rec.stop(send);
    if (!send) { sound('leave'); return; }
    if (!res) { useStore.getState().snack('Слишком короткое — удерживайте кнопку или нажмите и говорите', { icon: 'mic' }); return; }
    sound('message');
    sendRecorded(channelId, res, 'voice');
  };
  rec.ref.current.autoStop = () => finish(true);

  const onDown = async (e) => {
    if (rec.state !== 'idle') return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    press.current = { x: e.clientX, t: Date.now() };
    const ok = await rec.start();
    if (!ok) { press.current = null; return; }
    // кнопку уже отпустили, пока выдавалось разрешение → режим «нажал и говори»
    setMode(press.current ? 'hold' : 'locked');
  };
  const onMove = (e) => { if (press.current && mode === 'hold') setDrag(Math.min(0, e.clientX - press.current.x)); };
  const onUp = () => {
    const p = press.current;
    press.current = null;
    if (!p) return;
    if (rec.state === 'starting') return; // решит onDown
    if (Date.now() - p.t < 350) { setMode('locked'); setDrag(0); return; } // короткое нажатие — запись без удержания
    if (drag < -110) finish(false);
    else finish(true);
  };

  const active = rec.state !== 'idle';
  return (
    <>
      {active && (
        <div className={'rec-bar' + (drag < -110 ? ' cancel' : '')} style={{ '--drag': drag + 'px' }}>
          <button className="rec-cancel state" onClick={() => finish(false)} aria-label="Отменить запись"><Icon name="delete" /></button>
          <span className="rec-dot" />
          <span className="rec-time">{fmtDur(rec.elapsed)}</span>
          <div className="rec-wave" aria-hidden="true">
            {rec.levels.slice(-56).map((v, i) => <i key={i} style={{ '--h': Math.max(0.08, v) }} />)}
          </div>
          {mode === 'hold'
            ? <span className="rec-hint body-s"><Icon name="chevron_left" size={18} />Влево — отмена</span>
            : <span className="rec-hint body-s">Нажмите <Icon name="arrow_upward" size={16} />, чтобы отправить</span>}
        </div>
      )}
      <button
        className={'send-fab mic state' + (active ? ' recording' : '')}
        style={{ '--lvl': rec.levels[rec.levels.length - 1] || 0 }}
        aria-label={active ? 'Отправить голосовое' : 'Записать голосовое'}
        title={active ? 'Отправить' : 'Голосовое: нажмите или удерживайте'}
        onPointerDown={active ? undefined : onDown}
        onPointerMove={onMove}
        onPointerUp={active && mode === 'locked' ? undefined : onUp}
        onClick={active && mode === 'locked' ? () => finish(true) : undefined}
      >
        <span className="mic-halo" />
        <Icon name={active && mode === 'locked' ? 'arrow_upward' : 'mic'} filled />
      </button>
    </>
  );
}

/* ───────────────────────── Запись кружка ───────────────────────── */
export function CircleButton({ channelId }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="cmp-circle state" title="Видеосообщение (кружок)" aria-label="Записать кружок" onClick={() => setOpen(true)}>
        <Icon name="radio_button_checked" />
      </button>
      {open && <CircleRecorder channelId={channelId} onClose={() => setOpen(false)} />}
    </>
  );
}

function CircleRecorder({ channelId, onClose }) {
  const rec = useRecorder('circle');
  const videoRef = useRef();
  const [facing, setFacing] = useState('user');
  const [closing, setClosing] = useState(false);
  const MAX = 60;

  const begin = async (f) => {
    const stream = await rec.start({ facing: f });
    if (!stream) { onClose(); return; }
    if (videoRef.current) { videoRef.current.srcObject = stream; videoRef.current.play().catch(() => {}); }
  };
  useEffect(() => { begin(facing); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => { setClosing(true); setTimeout(onClose, 260); };
  const finish = async (send) => {
    const res = await rec.stop(send);
    close();
    if (!send) { sound('leave'); return; }
    if (!res) { useStore.getState().snack('Кружок слишком короткий', { icon: 'radio_button_checked' }); return; }
    sound('message');
    sendRecorded(channelId, res, 'circle');
  };
  rec.ref.current.autoStop = () => finish(true);
  const flip = async () => { await rec.stop(false); const f = facing === 'user' ? 'environment' : 'user'; setFacing(f); begin(f); };

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') finish(false); if (e.key === 'Enter') finish(true); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const p = Math.min(1, rec.elapsed / MAX);
  const R = 47;
  return createPortal(
    <div className={'circle-rec' + (closing ? ' closing' : '')} onClick={(e) => e.target === e.currentTarget && finish(false)}>
      <div className="cr-stage">
        <svg className="cr-ring" viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r={R} className="cr-track" />
          <circle cx="50" cy="50" r={R} className="cr-progress" style={{ strokeDasharray: 2 * Math.PI * R, strokeDashoffset: 2 * Math.PI * R * (1 - p) }} />
        </svg>
        <div className="cr-video">
          <video ref={videoRef} muted playsInline className={facing === 'user' ? 'mirror' : ''} />
          {rec.state !== 'recording' && <div className="cr-wait"><span className="spinner" /></div>}
        </div>
        <div className="cr-time"><span className="rec-dot" />{fmtDur(rec.elapsed)} <span className="muted">/ 1:00</span></div>
      </div>
      <div className="cr-actions">
        <button className="cr-btn state" onClick={() => finish(false)} aria-label="Отменить"><Icon name="close" /></button>
        <button className="cr-send state" onClick={() => finish(true)} aria-label="Отправить кружок" disabled={rec.state !== 'recording'}><Icon name="arrow_upward" /></button>
        <button className="cr-btn state" onClick={flip} aria-label="Сменить камеру" disabled={rec.state !== 'recording'}><Icon name="cameraswitch" /></button>
      </div>
      <div className="cr-hint body-s">Enter — отправить · Esc — отменить</div>
    </div>,
    document.body,
  );
}

/* ───────────────────────── Голосовое в чате ───────────────────────── */
export function VoiceMessage({ att, pending }) {
  const src = att.local || fileUrl(att.url);
  const bars = att.waveform?.length ? att.waveform : Array(48).fill(0.3);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0); // 0…1
  const [speed, setSpeed] = useState(1);
  const [dur, setDur] = useState(att.duration || 0);
  const a = useRef(null);
  const raf = useRef(0);
  const stopRef = useRef(null);

  const audio = () => {
    if (!a.current) {
      const el = new Audio(src);
      el.preload = 'auto';
      el.onloadedmetadata = () => { if (isFinite(el.duration)) setDur(el.duration); };
      el.onended = () => { setPlaying(false); setPos(0); cancelAnimationFrame(raf.current); releasePlayback(stopRef.current); };
      a.current = el;
    }
    return a.current;
  };
  stopRef.current ||= () => { a.current?.pause(); setPlaying(false); cancelAnimationFrame(raf.current); };
  useEffect(() => () => { a.current?.pause(); cancelAnimationFrame(raf.current); releasePlayback(stopRef.current); }, []);
  useEffect(() => { if (a.current && !a.current.src.endsWith(src)) { a.current.pause(); a.current = null; } }, [src]);

  const total = () => (isFinite(a.current?.duration) && a.current.duration) || dur || 1;
  const loop = () => { const el = a.current; if (el) setPos(el.currentTime / total()); raf.current = requestAnimationFrame(loop); };
  const toggle = () => {
    const el = audio();
    if (playing) { el.pause(); setPlaying(false); cancelAnimationFrame(raf.current); return; }
    claimPlayback(stopRef.current);
    el.playbackRate = speed;
    el.play().then(() => { setPlaying(true); loop(); }).catch(() => useStore.getState().snack('Не удалось воспроизвести'));
  };
  const seek = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const k = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const el = audio();
    const go = () => { el.currentTime = k * total(); setPos(k); };
    if (el.readyState >= 1) go(); else el.addEventListener('loadedmetadata', go, { once: true });
  };
  const nextSpeed = () => { const s = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1; setSpeed(s); if (a.current) a.current.playbackRate = s; };

  const shown = playing || pos > 0 ? pos * total() : dur;
  return (
    <div className={'voice-msg' + (playing ? ' playing' : '')}>
      <button className="vm-play state" onClick={toggle} disabled={pending && !att.local} aria-label={playing ? 'Пауза' : 'Слушать'}>
        <Icon name={playing ? 'pause' : 'play_arrow'} filled />
      </button>
      <div className="vm-body">
        <div className="vm-wave" onPointerDown={(e) => { seek(e); e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={(e) => e.buttons && seek(e)}>
          {bars.map((v, i) => <i key={i} className={i / bars.length < pos ? 'on' : ''} style={{ '--h': v }} />)}
        </div>
        <div className="vm-meta">
          <span>{fmtDur(shown)}</span>
          <button className="vm-speed" onClick={nextSpeed} title="Скорость">{speed}×</button>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────── Кружок в чате ───────────────────────── */
export function CircleMessage({ att, pending }) {
  const src = att.local || fileUrl(att.url);
  const v = useRef();
  const [active, setActive] = useState(false);
  const [paused, setPaused] = useState(false);
  const [p, setP] = useState(0);
  const stopRef = useRef(null);
  stopRef.current ||= () => { const el = v.current; if (!el) return; el.muted = true; el.loop = true; setActive(false); setPaused(false); setP(0); };
  useEffect(() => () => releasePlayback(stopRef.current), []);

  const click = () => {
    const el = v.current;
    if (!el) return;
    if (!active) {
      claimPlayback(stopRef.current);
      el.muted = false; el.loop = false; el.currentTime = 0;
      el.play().catch(() => {});
      setActive(true); setPaused(false);
      return;
    }
    if (el.paused) { el.play(); setPaused(false); } else { el.pause(); setPaused(true); }
  };
  const R = 48.5;
  return (
    <div className={'circle-msg' + (active ? ' active' : '') + (paused ? ' paused' : '')} onClick={click}>
      <video
        ref={v}
        src={src}
        muted
        loop
        autoPlay
        playsInline
        preload="metadata"
        onTimeUpdate={(e) => active && setP(e.currentTarget.currentTime / (e.currentTarget.duration || att.duration || 1))}
        onEnded={() => { stopRef.current(); releasePlayback(stopRef.current); v.current?.play().catch(() => {}); }}
      />
      <svg className="cm-ring" viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r={R} style={{ strokeDasharray: 2 * Math.PI * R, strokeDashoffset: 2 * Math.PI * R * (1 - p) }} />
      </svg>
      <span className="cm-badge">
        <Icon name={active ? (paused ? 'pause' : 'volume_up') : 'volume_off'} size={14} filled />
        {fmtDur(active ? (att.duration || 0) * (1 - p) : att.duration)}
      </span>
      {pending && <span className="cm-pending"><span className="spinner" /></span>}
      {paused && <span className="cm-paused"><Icon name="play_arrow" filled size={44} /></span>}
    </div>
  );
}
