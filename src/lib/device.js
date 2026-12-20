// Определение телефона: узкий экран или нативное приложение (Capacitor на iOS/Android)
const mq = typeof window !== 'undefined' ? window.matchMedia('(max-width: 760px)') : null;
export const isNative = () => !!window.Capacitor?.isNativePlatform?.();
export const platform = () => window.Capacitor?.getPlatform?.() || (window.desktop ? 'desktop' : 'web');
export const isPhone = () => isNative() || !!mq?.matches;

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
