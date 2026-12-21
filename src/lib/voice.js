import { create } from 'zustand';
import { rpc } from './api.js';
import { useStore } from './store.js';
import { playSound } from './sounds.js';

export const useVoice = create(() => ({
  channelId: null,
  connecting: false,
  muted: false,
  deafened: false,
  speaking: {}, // userId -> bool
  error: null,
  ping: null,
  camera: false,      // моя камера включена
  localVideo: null,   // MediaStream моей камеры (для превью)
  videos: {},         // userId -> MediaStream с камеры собеседника
}));

// Сервер присылает их при входе в эфир: STUN + ретранслятор TURN (если настроен) — чтобы эфир соединялся в любой сети
let ICE = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
const peers = new Map(); // userId -> { pc, audio, pending: [], analyser }
let localStream = null;
let camTrack = null; // видеодорожка камеры (одна на все соединения)
let audioCtx = null;
let meterTimer = null;
const analysers = new Map(); // userId -> AnalyserNode
let lastMembers = [];

const myId = () => useStore.getState().me?.id;
const settings = () => useStore.getState().settings;

function signal(to, data) { rpc('voice:signal', { to, data }).catch(() => {}); }

function startMeter() {
  if (meterTimer) return;
  const buf = new Uint8Array(512);
  meterTimer = setInterval(() => {
    const speaking = {};
    for (const [uid, an] of analysers) {
      an.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
      const rms = Math.sqrt(sum / buf.length);
      speaking[uid] = rms > 0.025;
    }
    const st = useVoice.getState();
    if (st.muted) speaking[myId()] = false;
    const prev = st.speaking;
    if (Object.keys(speaking).some((k) => prev[k] !== speaking[k]) || Object.keys(prev).length !== Object.keys(speaking).length) {
      useVoice.setState({ speaking });
    }
  }, 120);
}

function watch(uid, stream) {
  try {
    audioCtx ||= new AudioContext();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    const src = audioCtx.createMediaStreamSource(stream);
    const an = audioCtx.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    analysers.set(uid, an);
    startMeter();
  } catch { /* ignore */ }
}

function createPeer(uid, initiator) {
  const pc = new RTCPeerConnection({ iceServers: ICE });
  const entry = { pc, audio: null, pending: [] };
  peers.set(uid, entry);
  localStream?.getTracks().forEach((t) => pc.addTrack(t, localStream));
  // видео: одна дорожка на соединение, камеру включаем/выключаем через replaceTrack — без пересогласования
  if (initiator) entry.vt = pc.addTransceiver(camTrack || 'video', { direction: 'sendrecv' });
  pc.onicecandidate = (e) => e.candidate && signal(uid, { candidate: e.candidate.toJSON() });
  pc.ontrack = (e) => {
    if (e.track.kind === 'video') {
      useVoice.setState((v) => ({ videos: { ...v.videos, [uid]: new MediaStream([e.track]) } }));
      return;
    }
    const stream = e.streams[0] || new MediaStream([e.track]);
    if (!entry.audio) {
      const audio = new Audio();
      audio.autoplay = true;
      audio.srcObject = stream;
      audio.muted = useVoice.getState().deafened;
      const sink = settings().speakerId;
      if (sink && audio.setSinkId) audio.setSinkId(sink).catch(() => {});
      audio.play().catch(() => {});
      entry.audio = audio;
      watch(uid, stream);
    }
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') pc.restartIce?.();
  };
  if (initiator) {
    (async () => {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      signal(uid, { sdp: pc.localDescription.toJSON() });
    })().catch(console.error);
  }
  return entry;
}

function closePeer(uid) {
  const p = peers.get(uid);
  if (!p) return;
  try { p.pc.close(); } catch { /* ignore */ }
  if (p.audio) { p.audio.srcObject = null; }
  peers.delete(uid);
  analysers.delete(uid);
  if (useVoice.getState().videos[uid]) useVoice.setState((v) => { const videos = { ...v.videos }; delete videos[uid]; return { videos }; });
}

export async function onSignal(from, data) {
  if (!useVoice.getState().channelId) return;
  let p = peers.get(from);
  try {
    if (data.sdp) {
      if (data.sdp.type === 'offer') {
        if (p) closePeer(from);
        p = createPeer(from, false);
        await p.pc.setRemoteDescription(data.sdp);
        const vt = p.pc.getTransceivers().find((t) => t.receiver.track?.kind === 'video');
        if (vt) { vt.direction = 'sendrecv'; p.vt = vt; if (camTrack) await vt.sender.replaceTrack(camTrack).catch(() => {}); }
        const answer = await p.pc.createAnswer();
        await p.pc.setLocalDescription(answer);
        signal(from, { sdp: p.pc.localDescription.toJSON() });
      } else if (p) {
        await p.pc.setRemoteDescription(data.sdp);
      }
      for (const c of p?.pending || []) await p.pc.addIceCandidate(c).catch(() => {});
      if (p) p.pending = [];
    } else if (data.candidate) {
      if (!p) return;
      if (!p.pc.remoteDescription) p.pending.push(data.candidate);
      else await p.pc.addIceCandidate(data.candidate).catch(() => {});
    }
  } catch (e) { console.error('voice signal', e); }
}

export function onVoiceUpdate(channelId, members) {
  const current = useVoice.getState().channelId;
  if (channelId !== current) return;
  const ids = new Set(members.map((m) => m.userId));
  if (!ids.has(myId())) { cleanup(); return; }
  for (const uid of [...peers.keys()]) if (!ids.has(uid)) closePeer(uid);
  const prevIds = new Set(lastMembers.map((m) => m.userId));
  if (settings().sounds) {
    if ([...ids].some((id) => !prevIds.has(id) && id !== myId())) playSound('join');
    else if ([...prevIds].some((id) => !ids.has(id) && id !== myId())) playSound('leave');
  }
  lastMembers = members;
}

export async function joinVoice(channelId, { video = false } = {}) {
  const st = useVoice.getState();
  if (st.channelId === channelId) return;
  if (st.channelId) await leaveVoice();
  useVoice.setState({ connecting: true, error: null, channelId });
  try {
    const s = settings();
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: s.micId ? { exact: s.micId } : undefined,
        echoCancellation: true,
        noiseSuppression: s.noiseSuppression,
        autoGainControl: true,
      },
      video: false,
    });
    const muted = useVoice.getState().muted || useVoice.getState().deafened;
    localStream.getAudioTracks().forEach((t) => { t.enabled = !muted; });
    watch(myId(), localStream);
    const { peers: existing, iceServers } = await rpc('voice:join', { channelId });
    if (Array.isArray(iceServers) && iceServers.length) ICE = iceServers;
    lastMembers = [...existing.map((userId) => ({ userId })), { userId: myId() }];
    for (const uid of existing) createPeer(uid, true);
    const vs = useVoice.getState();
    if (vs.muted || vs.deafened) rpc('voice:state', { muted: vs.muted, deafened: vs.deafened }).catch(() => {});
    useVoice.setState({ connecting: false });
    if (s.sounds) playSound('join');
    if (video) toggleCamera(true);
  } catch (e) {
    cleanup();
    const msg = e.name === 'NotAllowedError' ? 'Нет доступа к микрофону' : e.name === 'NotFoundError' ? 'Микрофон не найден' : e.message;
    useVoice.setState({ error: msg });
    useStore.getState().snack(msg, { icon: 'mic_off' });
  }
}

export function cleanup() {
  for (const uid of [...peers.keys()]) closePeer(uid);
  localStream?.getTracks().forEach((t) => t.stop());
  localStream = null;
  camTrack?.stop(); camTrack = null;
  analysers.clear();
  clearInterval(meterTimer);
  meterTimer = null;
  lastMembers = [];
  useVoice.setState({ channelId: null, connecting: false, speaking: {}, camera: false, localVideo: null, videos: {} });
}

export async function leaveVoice() {
  if (!useVoice.getState().channelId) return;
  rpc('voice:leave').catch(() => {});
  cleanup();
  if (settings().sounds) playSound('leave');
}

function pushState() {
  const { muted, deafened, channelId, camera } = useVoice.getState();
  if (channelId) rpc('voice:state', { muted, deafened, video: camera }).catch(() => {});
}

/** Камера в звонке: включить/выключить (on — принудительно) */
export async function toggleCamera(on = !useVoice.getState().camera) {
  if (!useVoice.getState().channelId) return;
  if (!on) {
    camTrack?.stop(); camTrack = null;
    for (const p of peers.values()) p.vt?.sender.replaceTrack(null).catch(() => {});
    useVoice.setState({ camera: false, localVideo: null });
    pushState();
    return;
  }
  try {
    const s = settings();
    const cam = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: s.camId ? { exact: s.camId } : undefined, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: 'user' },
    });
    if (!useVoice.getState().channelId) { cam.getTracks().forEach((t) => t.stop()); return; }
    camTrack?.stop();
    camTrack = cam.getVideoTracks()[0];
    camTrack.onended = () => { if (useVoice.getState().camera) toggleCamera(false); };
    for (const p of peers.values()) p.vt?.sender.replaceTrack(camTrack).catch(() => {});
    useVoice.setState({ camera: true, localVideo: cam });
    pushState();
  } catch (e) {
    const msg = e.name === 'NotAllowedError' ? 'Нет доступа к камере' : e.name === 'NotFoundError' ? 'Камера не найдена' : 'Не удалось включить камеру';
    useStore.getState().snack(msg, { icon: 'videocam_off' });
  }
}

export function toggleMute() {
  const st = useVoice.getState();
  const muted = st.deafened ? false : !st.muted;
  const deafened = st.deafened ? false : st.deafened;
  useVoice.setState({ muted, deafened });
  localStream?.getAudioTracks().forEach((t) => { t.enabled = !muted; });
  for (const p of peers.values()) if (p.audio) p.audio.muted = deafened;
  if (settings().sounds) playSound(muted ? 'mute' : 'unmute');
  pushState();
}

export function toggleDeafen() {
  const st = useVoice.getState();
  const deafened = !st.deafened;
  const muted = deafened ? true : false;
  useVoice.setState({ deafened, muted });
  localStream?.getAudioTracks().forEach((t) => { t.enabled = !muted; });
  for (const p of peers.values()) if (p.audio) p.audio.muted = deafened;
  if (settings().sounds) playSound(deafened ? 'mute' : 'unmute');
  pushState();
}
