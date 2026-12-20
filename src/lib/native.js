// Настройка нативной оболочки (iPhone / Android через Capacitor). На ПК и в браузере ничего не делает.
import { Capacitor } from '@capacitor/core';

export async function initNative() {
  if (!Capacitor.isNativePlatform()) return;
  const [{ StatusBar, Style }, { Keyboard }] = await Promise.all([import('@capacitor/status-bar'), import('@capacitor/keyboard')]);
  StatusBar.setOverlaysWebView({ overlay: true }).catch(() => {});
  const sync = () => StatusBar.setStyle({ style: document.documentElement.dataset.theme === 'light' ? Style.Light : Style.Dark }).catch(() => {});
  sync();
  new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  // Пока открыта клавиатура, нижние отступы под «полоску» iPhone не нужны
  Keyboard.addListener('keyboardWillShow', () => document.documentElement.classList.add('kb-open'));
  Keyboard.addListener('keyboardWillHide', () => document.documentElement.classList.remove('kb-open'));
}
