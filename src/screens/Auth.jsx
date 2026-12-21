import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dialog, Flag, Icon, IconButton, TextField, Avatar, LogoBubbles } from '../components/ui.jsx';
import { COUNTRIES, POPULAR_COUNTRIES, countryByCode, guessCountry, formatNational, examplePlaceholder, validatePhone, formatInternational, detectFromInternational } from '../lib/countries.js';
import { deviceName } from '../lib/device.js';
import { http, tokens, config, checkServer, normalizeUrl, uploadFiles, fileUrl, getBaseUrl, CLOUD_URL, isCloud, serverChoice } from '../lib/api.js';
import { useStore } from '../lib/store.js';

/* Декоративные формы Material Expressive */
function HeroArt() {
  return (
    <div className="hero-art" aria-hidden="true">
      <div className="ha ha1 shape-cookie" />
      <div className="ha ha2" />
      <div className="ha ha3 shape-flower" />
      <div className="ha ha4" />
      <div className="ha ha5" />
      <div className="hero-logo">
        <div className="logo-mark shape-cookie"><LogoBubbles size={70} /></div>
      </div>
    </div>
  );
}

function AuthLayout({ children, title, subtitle, onBack }) {
  return (
    <div className="auth-screen">
      <div className="titlebar-drag" />
      <div className="auth-card">
        <div className="auth-hero">
          <HeroArt />
          <div className="auth-hero-text">
            <div className="display-s">MessangeGo</div>
            <div className="body-l">Чаты, сообщества с комнатами и эфир для живого разговора — всё в одном месте.</div>
          </div>
        </div>
        <div className="auth-form">
          {onBack && <IconButton icon="arrow_back" tip="Назад" onClick={onBack} className="auth-back" />}
          <div className="auth-form-inner" key={title}>
            <div className="headline-m">{title}</div>
            {subtitle && <div className="body-l muted">{subtitle}</div>}
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────── Выбор сервера ───────────────────── */
export function ServerSetup({ onDone }) {
  const isDesktop = !!window.desktop;
  const prev = config.get();
  const [mode, setMode] = useState(!prev || isCloud(prev.url) ? 'cloud' : prev.mode);
  const [url, setUrl] = useState(prev && !isCloud(prev.url) ? prev.url || '' : '');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    setError('');
    setLoading(true);
    try {
      if (mode === 'cloud') {
        await checkServer(CLOUD_URL).catch(() => { throw new Error('Облачный сервер сейчас недоступен, попробуйте через минуту'); });
        config.set({ mode: 'remote', url: CLOUD_URL });
        serverChoice.manual = false;
      } else if (mode === 'host') {
        config.set({ mode: 'host', port: 3210 });
        serverChoice.manual = true;
      } else {
        const u = normalizeUrl(url);
        if (!u) throw new Error('Введите адрес сервера');
        await checkServer(u).catch((e) => { throw new Error(e.message === 'Это не сервер MessangeGo' ? e.message : 'Сервер недоступен по этому адресу'); });
        config.set({ mode: 'remote', url: u });
        serverChoice.manual = !isCloud(u);
      }
      await onDone();
    } catch (e) {
      setError(e.message);
    } finally { setLoading(false); }
  };

  return (
    <AuthLayout title="Где будет ваш сервер?" subtitle={isDesktop ? 'Проще всего — облако MessangeGo. А ещё сервер можно запустить прямо на этом компьютере или подключиться к другому.' : 'Проще всего — облако MessangeGo. Или введите адрес своего сервера — его можно узнать у того, кто его запустил.'}>
      <div className="choice-list">
        <button className={'choice state' + (mode === 'cloud' ? ' selected' : '')} onClick={() => setMode('cloud')}>
          <div className="choice-icon"><Icon name="cloud" filled /></div>
          <div className="grow">
            <div className="title-m">Облако MessangeGo</div>
            <div className="body-m muted">Общий бесплатный сервер — ничего настраивать не нужно</div>
          </div>
          <Icon name={mode === 'cloud' ? 'radio_button_checked' : 'radio_button_unchecked'} className={mode === 'cloud' ? 'primary-text' : ''} />
        </button>
        {isDesktop && (
          <button className={'choice state' + (mode === 'host' ? ' selected' : '')} onClick={() => setMode('host')}>
            <div className="choice-icon"><Icon name="dns" filled /></div>
            <div className="grow">
              <div className="title-m">Запустить сервер на этом ПК</div>
              <div className="body-m muted">Друзья в вашей сети подключатся по адресу этого компьютера</div>
            </div>
            <Icon name={mode === 'host' ? 'radio_button_checked' : 'radio_button_unchecked'} className={mode === 'host' ? 'primary-text' : ''} />
          </button>
        )}
        <button className={'choice state' + (mode === 'remote' ? ' selected' : '')} onClick={() => setMode('remote')}>
          <div className="choice-icon"><Icon name="lan" filled /></div>
          <div className="grow">
            <div className="title-m">Подключиться к серверу</div>
            <div className="body-m muted">Введите адрес, например 192.168.0.10 или chat.example.com</div>
          </div>
          <Icon name={mode === 'remote' ? 'radio_button_checked' : 'radio_button_unchecked'} className={mode === 'remote' ? 'primary-text' : ''} />
        </button>
      </div>
      {mode === 'remote' && (
        <TextField label="Адрес сервера" value={url} onChange={setUrl} lead="link" autoFocus placeholder="http://192.168.0.10:3210" onKeyDown={(e) => e.key === 'Enter' && submit()} />
      )}
      {error && <div className="inline-error"><Icon name="error" filled size={20} />{error}</div>}
      <Button size="lg" className="block" icon="arrow_forward" loading={loading} onClick={submit}>Продолжить</Button>
    </AuthLayout>
  );
}

/* ───────────────────── Выбор страны ───────────────────── */
export function CountryPicker({ value, onSelect, onClose }) {
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/^\+/, '');
    if (!s) return null;
    return COUNTRIES.filter((c) => c.name.toLowerCase().includes(s) || c.dial.slice(1).startsWith(s) || c.code.toLowerCase() === s);
  }, [q]);
  const Row = (c) => (
    <button key={c.code} className={'country-row state' + (c.code === value ? ' selected' : '')} onClick={() => { onSelect(c.code); onClose(); }}>
      <Flag code={c.code} />
      <span className="grow ellipsis">{c.name}</span>
      <span className="muted">{c.dial}</span>
      {c.code === value && <Icon name="check" className="primary-text" />}
    </button>
  );
  return (
    <Dialog onClose={onClose} className="country-dialog">
      <div className="dialog-head">
        <div className="row">
          <div className="headline-s grow">Страна</div>
          <IconButton icon="close" onClick={onClose} tip="Закрыть" />
        </div>
        <div className="search lg">
          <Icon name="search" />
          <input autoFocus placeholder="Поиск страны или кода" value={q} onChange={(e) => setQ(e.target.value)} />
          {q && <IconButton icon="close" size="xs" onClick={() => setQ('')} />}
        </div>
      </div>
      <div className="country-list">
        {list ? (
          list.length ? list.map(Row) : <div className="empty-state body-m">Ничего не найдено</div>
        ) : (
          <>
            <div className="list-sub label-l">Популярные</div>
            {POPULAR_COUNTRIES.map(Row)}
            <div className="list-sub label-l">Все страны</div>
            {COUNTRIES.map(Row)}
          </>
        )}
      </div>
    </Dialog>
  );
}

/* ───────────────────── OTP ───────────────────── */
export function OtpInput({ value, onChange, disabled, error }) {
  const refs = useRef([]);
  const cur = useRef(value);
  cur.current = value;
  const digits = value.padEnd(6, ' ').slice(0, 6).split('');
  // Пишем в ref сразу, чтобы быстрый ввод (автозаполнение, вставка) не терял цифры
  const set = (i, ch) => {
    const arr = cur.current.padEnd(6, ' ').split('');
    arr[i] = ch;
    const next = arr.join('').replace(/\s+$/, '').replace(/ /g, '');
    cur.current = next;
    onChange(next);
  };
  const fill = (i, str) => {
    let pos = i;
    for (const ch of str) { if (pos > 5) break; set(pos, ch); pos++; }
    refs.current[Math.min(pos, 5)]?.focus();
  };
  return (
    <div className={'otp' + (error ? ' error' : '')} onPaste={(e) => {
      const t = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
      if (t) { e.preventDefault(); onChange(t); refs.current[Math.min(t.length, 5)]?.focus(); }
    }}>
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => { refs.current[i] = el; }}
          className={'otp-cell' + (d.trim() ? ' filled' : '')}
          inputMode="numeric"
          disabled={disabled}
          value={d.trim()}
          autoFocus={i === 0}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const old = d.trim();
            let str = e.target.value.replace(/\D/g, '');
            if (old && str.length > 1 && str.startsWith(old)) { fill(i + 1, str.slice(1)); return; }
            if (str) fill(i, str);
          }}
          onKeyDown={(e) => {
            if (/^\d$/.test(e.key)) { e.preventDefault(); fill(i, e.key); return; }
            if (e.key === 'Backspace') {
              e.preventDefault();
              if (d.trim()) set(i, ' ');
              else if (i > 0) { set(i - 1, ' '); refs.current[i - 1]?.focus(); }
            } else if (e.key === 'ArrowLeft') refs.current[i - 1]?.focus();
            else if (e.key === 'ArrowRight') refs.current[i + 1]?.focus();
          }}
        />
      ))}
    </div>
  );
}

/* ───────────────────── Авторизация ───────────────────── */
export function AuthFlow({ onChangeServer }) {
  const [step, setStep] = useState('phone');
  const [country, setCountry] = useState(guessCountry());
  const [digits, setDigits] = useState('');
  const [picker, setPicker] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(null); // { phone, isNew, devCode, resendIn }
  const [code, setCode] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [signupToken, setSignupToken] = useState(null);
  const [twofa, setTwofa] = useState(null); // { loginTicket, email, devCode }
  const [notice, setNotice] = useState('');
  const verifying = useRef(false); // не отправляем один и тот же код дважды (вставка + автоввод)
  const connect = useStore((s) => s.connect);
  const server = useStore((s) => s.server);

  const c = countryByCode(country);
  const valid = !!validatePhone(digits, country);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const requestCode = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await http('/api/auth/request-code', { method: 'POST', body: { phone: digits, country } });
      setNotice(step === 'code'
        ? (res.tgSent ? 'Код отправлен в Telegram — откройте чат с ботом'
          : res.tgPrompted ? 'Бот снова прислал кнопку «Поделиться номером» в Telegram'
          : res.smsMode === 'tgbot' ? 'Откройте Telegram и нажмите «Поделиться номером» — бот пришлёт код' : 'Новый код отправлен')
        : '');
      setSent(res);
      setCooldown(res.resendIn);
      setCode('');
      setStep('code');
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  };

  const verify = async (value = code) => {
    if (value.length !== 6 || verifying.current) return;
    verifying.current = true;
    setError('');
    setLoading(true);
    try {
      const res = await http('/api/auth/verify', { method: 'POST', body: { phone: sent.phone, code: value, device: deviceName() } });
      if (res.needs2fa) {
        setTwofa(res);
        setCooldown(res.resendIn);
        setCode('');
        setStep('email');
      } else if (res.needsProfile) {
        setSignupToken(res.signupToken);
        setStep('profile');
      } else {
        tokens.set(res.token);
        connect();
      }
    } catch (e) { setError(e.message); setCode(''); setNotice(''); }
    finally { setLoading(false); verifying.current = false; }
  };

  const onPhoneInput = (raw) => {
    if (raw.trim().startsWith('+')) {
      const det = detectFromInternational(raw.replace(/[^\d+]/g, ''));
      if (det) { setCountry(det.country); setDigits(det.national); return; }
    }
    setDigits(raw.replace(/\D/g, '').slice(0, 15));
  };

  if (step === 'code') {
    return (
      <AuthLayout
        title="Введите код"
        subtitle={sent.smsMode === 'tgbot'
          ? (sent.tgSent
            ? <>Бот MessangeGo прислал код в Telegram для номера <b>{formatInternational(sent.phone)}</b></>
            : <>Код для номера <b>{formatInternational(sent.phone)}</b> придёт в Telegram</>)
          : <>{sent.smsMode === 'telegram' ? 'Мы отправили код в Telegram на номер' : 'Мы отправили SMS с кодом на номер'} <b>{formatInternational(sent.phone)}</b></>}
        onBack={() => { setStep('phone'); setError(''); }}
      >
        {sent.tgLink && (
          <div className="tg-card">
            <div className="tg-logo"><svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path fill="#fff" d="M9.8 15.6 9.6 19c.4 0 .6-.2.8-.4l1.9-1.8 4 2.9c.7.4 1.3.2 1.5-.7l2.7-12.6c.3-1.1-.4-1.6-1.1-1.3L3.6 9.4c-1.1.4-1.1 1-.2 1.3l4.1 1.3 9.5-6c.4-.3.9-.1.6.2z"/></svg></div>
            <div className="grow">
              <div className="title-s">{sent.tgSent ? 'Код уже в Telegram' : 'Получите код в Telegram'}</div>
              <div className="body-m muted">{sent.tgSent
                ? 'Откройте чат с ботом MessangeGo — там сообщение с кодом.'
                : 'Откройте бота и нажмите «Поделиться номером» — так мы убедимся, что номер ваш.'}</div>
            </div>
            <a className="btn filled sm tg-open" href={sent.tgLink} target="_blank" rel="noreferrer">Открыть Telegram</a>
          </div>
        )}
        {sent.devCode && (
          <div className="dev-card">
            <Icon name="science" filled />
            <div className="grow">
              <div className="title-s">Тестовый режим сервера</div>
              <div className="body-m">SMS-провайдер не подключён, поэтому код показан здесь: <b className="mono">{sent.devCode}</b></div>
            </div>
            <Button variant="tonal" size="sm" onClick={() => { setCode(sent.devCode); verify(sent.devCode); }}>Вставить</Button>
          </div>
        )}
        <OtpInput value={code} onChange={(v) => { setCode(v); setError(''); if (v.length === 6) verify(v); }} disabled={loading} error={!!error} />
        {error && <div className="inline-error"><Icon name="error" filled size={20} />{error}</div>}
        {!error && notice && <div className="inline-note"><Icon name="check_circle" filled size={20} />{notice}</div>}
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <Button variant="text" icon="edit" onClick={() => { setStep('phone'); setNotice(''); }}>Изменить номер</Button>
          <Button variant="text" icon="refresh" disabled={cooldown > 0 || loading} onClick={requestCode}>
            {cooldown > 0 ? `Отправить снова через ${cooldown} с` : 'Отправить код снова'}
          </Button>
        </div>
        <Button size="lg" className="block" loading={loading} disabled={code.length !== 6} onClick={() => verify()}>Подтвердить</Button>
      </AuthLayout>
    );
  }

  if (step === 'email') {
    const device = deviceName();
    const verify2fa = async (value = code) => {
      if (value.length !== 6) return;
      setError('');
      setLoading(true);
      try {
        const res = await http('/api/auth/verify-2fa', { method: 'POST', body: { loginTicket: twofa.loginTicket, code: value, device } });
        tokens.set(res.token);
        connect();
      } catch (e) { setError(e.message); setCode(''); }
      finally { setLoading(false); }
    };
    const resend = async () => {
      setError('');
      try {
        const res = await http('/api/auth/resend-2fa', { method: 'POST', body: { loginTicket: twofa.loginTicket } });
        setTwofa({ ...twofa, ...res });
        setCooldown(res.resendIn);
      } catch (e) { setError(e.message); }
    };
    return (
      <AuthLayout
        title="Код с почты"
        subtitle={<>В аккаунте включена двухэтапная проверка. Мы отправили письмо с кодом на <b>{twofa.email}</b></>}
        onBack={() => { setStep('phone'); setError(''); setTwofa(null); }}
      >
        <div className="twofa-badge"><span className="shape-cookie"><Icon name="shield_lock" filled /></span><span className="body-m">Номер подтверждён ✓ Остался второй шаг — код из письма</span></div>
        {twofa.devCode && (
          <div className="dev-card">
            <Icon name="science" filled />
            <div className="grow">
              <div className="title-s">Почта сервера не настроена</div>
              <div className="body-m">Письмо не отправлено, код показан здесь: <b className="mono">{twofa.devCode}</b></div>
            </div>
            <Button variant="tonal" size="sm" onClick={() => { setCode(twofa.devCode); verify2fa(twofa.devCode); }}>Вставить</Button>
          </div>
        )}
        <OtpInput value={code} onChange={(v) => { setCode(v); setError(''); if (v.length === 6) verify2fa(v); }} disabled={loading} error={!!error} />
        {error && <div className="inline-error"><Icon name="error" filled size={20} />{error}</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button variant="text" icon="refresh" disabled={cooldown > 0 || loading} onClick={resend}>
            {cooldown > 0 ? `Отправить снова через ${cooldown} с` : 'Отправить письмо снова'}
          </Button>
        </div>
        <Button size="lg" className="block" loading={loading} disabled={code.length !== 6} onClick={() => verify2fa()}>Войти</Button>
      </AuthLayout>
    );
  }

  if (step === 'profile') {
    return <ProfileSetup signupToken={signupToken} phone={sent.phone} onBack={() => setStep('phone')} />;
  }

  return (
    <AuthLayout title="Вход по номеру телефона" subtitle={server?.smsMode === 'tgbot' || server?.smsMode === 'telegram' ? 'Выберите страну и введите номер. Код подтверждения придёт в Telegram — пароль не нужен.' : 'Выберите страну и введите номер. Мы отправим SMS с кодом подтверждения — пароль не нужен.'}>
      <div className="country-field">
        <span className="cs-label label-m">Страна</span>
        <button className="country-select state" onClick={() => setPicker(true)}>
          <Flag code={country} />
          <span className="grow ellipsis body-l">{c?.name}</span>
          <Icon name="arrow_drop_down" />
        </button>
      </div>
      <TextField
        label="Номер телефона"
        value={formatNational(digits, country)}
        onChange={onPhoneInput}
        lead={<span className="dial-code">{c?.dial}</span>}
        trail={valid ? <Icon name="check_circle" filled className="primary-text" /> : null}
        placeholder={examplePlaceholder(country)}
        autoFocus
        inputMode="tel"
        error={error}
        onKeyDown={(e) => e.key === 'Enter' && valid && requestCode()}
      />
      <Button size="lg" className="block" icon="sms" loading={loading} disabled={!valid} onClick={requestCode}>Получить код</Button>
      <div className="server-chip-row">
        <button className="server-chip state" onClick={onChangeServer}>
          <Icon name={server?.hosted ? 'dns' : 'lan'} size={18} />
          <span className="ellipsis">{server?.hosted ? 'Сервер на этом ПК' : getBaseUrl().replace(/^https?:\/\//, '')}</span>
          <Icon name="edit" size={16} />
        </button>
      </div>
      <div className="body-s muted auth-legal">Продолжая, вы соглашаетесь, что ваш номер телефона будет храниться на выбранном сервере и использоваться для входа.</div>
      {picker && <CountryPicker value={country} onSelect={(code) => { setCountry(code); setDigits(''); }} onClose={() => setPicker(false)} />}
    </AuthLayout>
  );
}

function ProfileSetup({ signupToken, phone, onBack }) {
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [touchedUser, setTouchedUser] = useState(false);
  const [avail, setAvail] = useState(null);
  const [avatar, setAvatar] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef();
  const connect = useStore((s) => s.connect);

  useEffect(() => {
    if (touchedUser) return;
    const tr = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
    // «Анна Смирнова» → «AnnaSmirnova»
    const base = displayName.trim().split(/\s+/).map((w) => { const lat = w.toLowerCase().split('').map((ch) => tr[ch] ?? ch).join('').replace(/[^a-z0-9]/g, ''); return lat.charAt(0).toUpperCase() + lat.slice(1); }).join('').slice(0, 24);
    setUsername(base);
  }, [displayName, touchedUser]);

  useEffect(() => {
    if (!username) { setAvail(null); return; }
    const t = setTimeout(async () => {
      try { setAvail(await http('/api/auth/username-available?u=' + encodeURIComponent(username))); } catch { /* ignore */ }
    }, 300);
    return () => clearTimeout(t);
  }, [username]);

  const pickAvatar = async (file) => {
    if (!file) return;
    setUploading(true);
    try {
      const [f] = await uploadFiles([file], { signupToken });
      setAvatar(f.url);
    } catch (e) { setError(e.message); }
    finally { setUploading(false); }
  };

  const submit = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await http('/api/auth/register', { method: 'POST', body: { signupToken, displayName, username, avatar, device: deviceName() } });
      tokens.set(res.token);
      connect();
    } catch (e) { setError(e.message); setLoading(false); }
  };

  const preview = { id: phone, displayName: displayName || '?', avatar };
  return (
    <AuthLayout title="Создайте профиль" subtitle="Так вас увидят собеседники. Всё это можно изменить позже в настройках." onBack={onBack}>
      <div className="profile-setup-avatar">
        <button className="avatar-pick state shape-cookie" onClick={() => fileRef.current.click()}>
          {avatar ? <img src={fileUrl(avatar)} alt="" /> : <Avatar user={preview} size={112} />}
          <span className="avatar-pick-overlay">{uploading ? <span className="spinner sm" /> : <Icon name="add_a_photo" />}</span>
        </button>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => pickAvatar(e.target.files[0])} />
      </div>
      <TextField label="Отображаемое имя" value={displayName} onChange={setDisplayName} maxLength={32} autoFocus lead="badge" />
      <TextField
        label="Имя пользователя"
        value={username}
        onChange={(v) => { setTouchedUser(true); setUsername(v.replace(/[^A-Za-z0-9]/g, '')); }}
        lead={<span className="dial-code">@</span>}
        maxLength={32}
        error={avail && !avail.available ? avail.reason : ''}
        support={avail?.available ? 'Имя свободно' : 'Латинские буквы (можно заглавные) и цифры'}
        trail={avail?.available ? <Icon name="check_circle" filled className="primary-text" /> : null}
      />
      {error && <div className="inline-error"><Icon name="error" filled size={20} />{error}</div>}
      <Button size="lg" className="block" icon="celebration" loading={loading} disabled={!displayName.trim() || !avail?.available || uploading} onClick={submit}>Создать аккаунт</Button>
    </AuthLayout>
  );
}

export function Splash({ text }) {
  return (
    <div className="splash">
      <div className="titlebar-drag" />
      <div className="loading-shape" />
      <div className="title-m muted">{text || 'Загрузка…'}</div>
    </div>
  );
}

export function BootError({ error, onRetry, onChangeServer }) {
  return (
    <div className="splash">
      <div className="titlebar-drag" />
      <div className="empty-state">
        <div className="es-art shape-cookie"><Icon name="cloud_off" /></div>
        <div className="headline-s" style={{ color: 'var(--md-sys-color-on-surface)' }}>Не удалось подключиться</div>
        <div className="body-m">{error}</div>
        <div className="row">
          <Button variant="outlined" icon="settings" onClick={onChangeServer}>Сменить сервер</Button>
          <Button icon="refresh" onClick={onRetry}>Повторить</Button>
        </div>
      </div>
    </div>
  );
}
