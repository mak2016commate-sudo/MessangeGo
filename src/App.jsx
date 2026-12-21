import { useCallback, useEffect, useState } from 'react';
import { useStore } from './lib/store.js';
import { config, setBaseUrl, checkServer, CLOUD_URL, isCloud, serverChoice } from './lib/api.js';
import { applyTheme, seedFromImage } from './lib/theme.js';
import { fileUrl } from './lib/api.js';
import { ServerSetup, AuthFlow, Splash, BootError } from './screens/Auth.jsx';
import { MainApp } from './screens/Main.jsx';
import { MenuHost, Snackbars } from './components/ui.jsx';
import { initRinger } from './lib/ringer.js';

function useTheme() {
  const settings = useStore((s) => s.settings);
  const avatar = useStore((s) => s.me?.avatar);
  const [seed, setSeed] = useState(settings.seed);
  useEffect(() => {
    let cancelled = false;
    if (settings.fromAvatar && avatar) {
      seedFromImage(fileUrl(avatar)).then((c) => !cancelled && setSeed(c)).catch(() => !cancelled && setSeed(settings.seed));
    } else setSeed(settings.seed);
    return () => { cancelled = true; };
  }, [settings.fromAvatar, settings.seed, avatar]);
  useEffect(() => {
    applyTheme({ seed, mode: settings.mode, variant: settings.variant });
    document.documentElement.style.setProperty('--font-scale', settings.fontScale);
    document.documentElement.dataset.compact = settings.compact ? '1' : '';
    if (settings.mode !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const fn = () => applyTheme({ seed, mode: settings.mode, variant: settings.variant });
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, [seed, settings.mode, settings.variant, settings.fontScale, settings.compact]);
}

export default function App() {
  useTheme();
  const phase = useStore((s) => s.phase);
  const setPhase = useStore((s) => s.setPhase);
  const setServer = useStore((s) => s.setServer);
  const connect = useStore((s) => s.connect);
  const [bootError, setBootError] = useState(null);

  const boot = useCallback(async () => {
    setBootError(null);
    // По умолчанию все (Windows, Linux, iPhone) подключаются к общему облачному серверу — без IP и настроек.
    // Сменить сервер можно в «Настройки → Сервер → Сменить»; такой выбор запоминается (serverChoice.manual).
    const builtIn = serverChoice.manual ? null : { mode: 'remote', url: CLOUD_URL };
    // Разовый переход для тех, кто ставил версию 1.0: старый выбор сервера заменяем облаком
    if (!serverChoice.manual && !localStorage.getItem('mg-cloud-default')) {
      if (config.get() && !isCloud(config.get().url)) config.set(builtIn);
      localStorage.setItem('mg-cloud-default', '1');
    }
    const cfg = config.get() || builtIn;
    if (!cfg) { setPhase('setup'); return; }
    setPhase('boot');
    try {
      if (cfg.mode === 'host') {
        if (!window.desktop) throw new Error('Запуск сервера доступен только в приложении для ПК');
        const res = await window.desktop.startServer({ port: cfg.port || 3210 });
        if (res.error) throw new Error(res.error);
        const url = `http://localhost:${res.port}`;
        setBaseUrl(url);
        setServer({ url, hosted: true, addresses: res.addresses, smsMode: res.smsMode });
      } else {
        setBaseUrl(cfg.url);
        if (isCloud(cfg.url)) setPhase('waking');
        const health = await checkServer(cfg.url).catch(() => { throw new Error(`Сервер ${cfg.url} недоступен`); });
        setServer({ url: cfg.url, hosted: false, smsMode: health.smsMode });
      }
      await connect();
    } catch (e) {
      setBootError(e.message);
    }
  }, [connect, setPhase, setServer]);

  useEffect(() => { boot(); }, [boot]);
  useEffect(() => { initRinger(); }, []);

  // Запрос разрешения на уведомления
  useEffect(() => {
    if (phase === 'app' && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  }, [phase]);

  let content;
  if (bootError) content = <BootError error={bootError} onRetry={boot} onChangeServer={() => { setBootError(null); setPhase('setup'); }} />;
  else if (phase === 'setup') content = <ServerSetup onDone={boot} />;
  else if (phase === 'auth') content = <AuthFlow onChangeServer={() => setPhase('setup')} />;
  else if (phase === 'app') content = <MainApp />;
  else content = <Splash text={phase === 'loading' ? 'Подключение…' : phase === 'waking' ? 'Подключаемся к облаку… Если сервер спал, это займёт до минуты' : 'Запуск…'} />;

  return (
    <>
      {content}
      <MenuHost />
      <Snackbars />
    </>
  );
}
