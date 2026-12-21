// Определение телефона: узкий экран или нативное приложение (Capacitor на iOS/Android)
const mq = typeof window !== 'undefined' ? window.matchMedia('(max-width: 760px)') : null;
export const isNative = () => !!window.Capacitor?.isNativePlatform?.();
export const platform = () => window.Capacitor?.getPlatform?.() || (window.desktop ? 'desktop' : 'web');
export const isPhone = () => isNative() || !!mq?.matches;
/** Название системы для людей: «Windows», «Linux», «iPhone»… */
export const osName = () => {
  const p = window.desktop?.platform;
  if (p) return p === 'win32' ? 'Windows' : p === 'linux' ? 'Linux' : p === 'darwin' ? 'macOS' : p;
  const ua = navigator.userAgent;
  return /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : 'веб';
};
export const deviceName = () => (window.desktop || isNative() ? 'MessangeGo для ' + osName() : 'Браузер');

const listeners = new Set();
const apply = () => {
  const root = document.documentElement;
  root.classList.toggle('is-phone', isPhone());
  root.classList.toggle('is-native', isNative());
  root.dataset.platform = platform();
  listeners.forEach((fn) => fn(isPhone()));
};
if (mq) { mq.addEventListener('change', apply); apply(); }
export const onPhoneChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
