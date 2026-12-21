import { io } from 'socket.io-client';

const CFG_KEY = 'mg.config';
const TOKEN_KEY = 'mg.tokens';

export const config = {
  get() {
    try { return JSON.parse(localStorage.getItem(CFG_KEY)) || null; } catch { return null; }
  },
  set(cfg) { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); },
  clear() { localStorage.removeItem(CFG_KEY); },
};

let baseUrl = '';
export const setBaseUrl = (u) => { baseUrl = String(u || '').replace(/\/+$/, ''); };
export const getBaseUrl = () => baseUrl;

export function normalizeUrl(raw) {
  let u = String(raw || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
  try {
    const url = new URL(u);
    const local = url.hostname === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname);
    if (!url.port && url.protocol === 'http:' && local) url.port = '3210';
    return url.origin;
  } catch { return ''; }
}

export const tokens = {
  get() { try { return JSON.parse(localStorage.getItem(TOKEN_KEY))?.[baseUrl] || null; } catch { return null; } },
  set(t) {
    let all = {};
    try { all = JSON.parse(localStorage.getItem(TOKEN_KEY)) || {}; } catch { /* empty */ }
    if (t) all[baseUrl] = t; else delete all[baseUrl];
    localStorage.setItem(TOKEN_KEY, JSON.stringify(all));
  },
};

export function fileUrl(u) {
  if (!u) return null;
  if (u.startsWith('/uploads/')) return baseUrl + u;
  return u;
}

export async function http(path, { method = 'GET', body, headers = {}, timeout = 15000 } = {}) {
  let res;
  try {
    res = await fetch(baseUrl + path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(tokens.get() ? { Authorization: 'Bearer ' + tokens.get() } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new Error('Сервер недоступен. Проверьте адрес и подключение');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
  return data;
}

/** Общий бесплатный облачный сервер (Render). Можно переопределить при сборке через VITE_SERVER_URL. */
export const CLOUD_URL = (import.meta.env.VITE_SERVER_URL || 'https://messangego.onrender.com').replace(/\/+$/, '');
export const isCloud = (url) => String(url || '').replace(/\/+$/, '') === CLOUD_URL;
/** Пользователь сам выбрал «другой сервер» — тогда облако не подставляем автоматически. */
export const serverChoice = {
  get manual() { return localStorage.getItem('mg-server-manual') === '1'; },
  set manual(v) { v ? localStorage.setItem('mg-server-manual', '1') : localStorage.removeItem('mg-server-manual'); },
};

export async function checkServer(url, timeout = isCloud(url) ? 90000 : 4000) {
  // бесплатный облачный сервер после сна просыпается до минуты — ждём дольше
  const res = await fetch(url + '/api/health', { signal: AbortSignal.timeout(timeout) });
  const j = await res.json();
  if (j.app !== 'MessangeGo') throw new Error('Это не сервер MessangeGo');
  return j;
}

function imageSize(file) {
  return new Promise((resolve) => {
    if (!file.type.startsWith('image/')) return resolve({});
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { resolve({ width: img.naturalWidth, height: img.naturalHeight }); URL.revokeObjectURL(url); };
    img.onerror = () => { resolve({}); URL.revokeObjectURL(url); };
    img.src = url;
  });
}

/** Загрузка файлов с прогрессом. */
export function uploadFiles(files, { signupToken, onProgress } = {}) {
  return new Promise(async (resolve, reject) => {
    const list = [...files];
    const sizes = await Promise.all(list.map(imageSize));
    const fd = new FormData();
    for (const f of list) fd.append('files', f, f.name);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', baseUrl + '/api/upload');
    if (tokens.get()) xhr.setRequestHeader('Authorization', 'Bearer ' + tokens.get());
    if (signupToken) xhr.setRequestHeader('X-Signup-Token', signupToken);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* empty */ }
      if (xhr.status >= 400) return reject(new Error(data.error || 'Не удалось загрузить файл'));
      resolve(data.files.map((f, i) => ({ ...f, ...sizes[i] })));
    };
    xhr.onerror = () => reject(new Error('Не удалось загрузить файл'));
    xhr.send(fd);
  });
}

let socket = null;
export const getSocket = () => socket;

export function connectSocket(token) {
  socket?.disconnect();
  socket = io(baseUrl, { auth: { token }, transports: ['websocket'], reconnectionDelayMax: 5000 });
  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
}

export function rpc(event, payload = {}, timeout = 15000) {
  return new Promise((resolve, reject) => {
    if (!socket) return reject(new Error('Нет подключения'));
    socket.timeout(timeout).emit(event, payload, (err, res) => {
      if (err) return reject(new Error('Сервер не ответил'));
      if (!res?.ok) return reject(new Error(res?.error || 'Ошибка'));
      resolve(res.data);
    });
  });
}
