import { useEffect, useRef, useState } from 'react';
import { useStore } from '../lib/store.js';
import { osName } from '../lib/device.js';
import { rpc, uploadFiles, fileUrl, getBaseUrl, config } from '../lib/api.js';
import { Avatar, Button, Dialog, Icon, IconButton, Switch, TextField, Flag, LogoBubbles } from '../components/ui.jsx';
import { SEED_COLORS, SCHEME_VARIANTS, buildScheme } from '../lib/theme.js';
import { formatInternational, countryByCode } from '../lib/countries.js';
import { formatDate } from '../lib/format.jsx';
import { leaveVoice } from '../lib/voice.js';
import { OtpInput } from './Auth.jsx';
import { usePhone } from '../lib/phone.jsx';
import { PlusSection, PlusProfileTeaser } from './Plus.jsx';
import { UserName, PlusFrame, bannerStyle } from '../components/plus.jsx';
import { previewRing } from '../lib/ringer.js';

const SECTIONS = [
  ['plus', 'diamond', 'MessangeGo Plus', 'Подписка, крылья, баннер', 'c-plus'],
  ['account', 'person', 'Аккаунт', 'Телефон, сеансы', 'c1'],
  ['profile', 'badge', 'Профиль', 'Имя, фото, защита', 'c2'],
  ['appearance', 'palette', 'Оформление', 'Цвета, тема, размер', 'c3'],
  ['notifications', 'notifications', 'Уведомления', 'Звуки и оповещения', 'c4'],
  ['voice', 'mic', 'Голос и звук', 'Микрофон, динамики', 'c5'],
  ['server', 'dns', 'Сервер', 'Адреса, SMS, почта', 'c6'],
  ['about', 'info', 'О приложении', 'Версия, клавиши', 'c7'],
];

export function SettingsDialog({ onClose, section: initial }) {
  const phone = usePhone();
  const [section, setSection] = useState(initial || (phone ? null : 'account'));
  const s = useStore();
  // настройки уже открыты, а кнопка просит другой раздел (например, плашка Plus в «Профиле») — переключаемся
  const asked = useStore((st) => st.dialog?.props);
  useEffect(() => { if (asked?.section) setSection(asked.section); }, [asked]);
  const cur = SECTIONS.find((x) => x[0] === section);
  return (
    <Dialog onClose={onClose} size="lg" className={'settings-dialog' + (phone ? (section ? ' ph-section' : ' ph-nav') : '')}>
      {phone && !section && <div className="ph-settings-top"><IconButton icon="arrow_back" tip="Назад" onClick={onClose} /></div>}
      <div className="settings-layout">
        <nav className="settings-nav">
          <button className="sn-head state" onClick={() => setSection('profile')}><Avatar user={s.me} size={48} /><div className="grow" style={{ minWidth: 0 }}><div className="title-m ellipsis"><UserName user={s.me} badgeSize={16} /></div><div className="body-s muted ellipsis">@{s.me.username}</div></div><Icon name="chevron_right" /></button>
          <div className="sn-title display-s">Настройки</div>
          {SECTIONS.map(([id, ic, label, desc, c]) => (
            <button key={id} className={'set-item state' + (section === id ? ' selected' : '')} onClick={() => setSection(id)}>
              <span className={'set-ic ' + c}><Icon name={ic} filled /></span>
              <span className="grow" style={{ minWidth: 0 }}><span className="title-s">{label}</span><span className="body-s muted ellipsis">{desc}</span></span>
            </button>
          ))}
          <span className="grow" />
          <button className="set-item state danger" onClick={() => s.openDialog('confirm', { title: 'Выйти из аккаунта?', text: 'Чтобы войти снова, понадобится код подтверждения по номеру.', confirm: 'Выйти', danger: true, icon: 'logout', onConfirm: async () => { await leaveVoice(); await s.logout(); } })}><span className="set-ic danger"><Icon name="logout" /></span><span className="title-s">Выйти</span></button>
        </nav>
        <div className="settings-content">
          {cur && <div className="row sc-head">{phone && <IconButton icon="arrow_back" tip="Назад" onClick={() => setSection(null)} />}<div className="headline-m grow">{cur[2]}</div>{!phone && <IconButton icon="close" tip="Закрыть (Esc)" onClick={onClose} />}</div>}
          <div className="sc-body" key={section}>
            {section === 'plus' && <PlusSection />}
            {section === 'account' && <AccountSection go={setSection} />}
            {section === 'profile' && <ProfileSection />}
            {section === 'appearance' && <AppearanceSection />}
            {section === 'notifications' && <NotificationsSection />}
            {section === 'voice' && <VoiceSection />}
            {section === 'server' && <ServerSection />}
            {section === 'about' && <AboutSection />}
          </div>
        </div>
      </div>
    </Dialog>
  );
}

function Row({ icon, title, text, children, onClick }) {
  return (
    <div className={'settings-row' + (onClick ? ' state clickable' : '')} onClick={onClick}>
      {icon && <Icon name={icon} />}
      <div className="grow"><div className="title-s">{title}</div>{text && <div className="body-s muted">{text}</div>}</div>
      {children}
    </div>
  );
}

function AccountSection({ go }) {
  const s = useStore();
  const me = s.me;
  const country = countryByCode(me.country);
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="account-card">
        <div className={'ac-banner' + (me.banner ? ' has-img' : '')} style={me.banner ? bannerStyle(me, null, fileUrl) : { background: me.bannerColor || 'var(--md-sys-color-primary)' }} />
        <div className="ac-main">
          <div className="plus-host ac-host"><div className="ac-avatar shape-cookie"><Avatar user={me} size={86} className="shape-cookie" /></div><PlusFrame user={me} size={86} wings={false} /></div>
          <div className="grow"><div className="headline-s"><UserName user={me} badgeSize={22} /></div><div className="body-m muted">@{me.username}</div></div>
          <Button variant="tonal" icon="edit" onClick={() => go('profile')}>Редактировать профиль</Button>
        </div>
        <div className="ac-fields">
          <Row icon="badge" title="Отображаемое имя" text={me.displayName} />
          <Row icon="alternate_email" title="Имя пользователя" text={'@' + me.username} />
          <Row icon="call" title="Номер телефона" text={formatInternational(me.phone)}>
            {country && <span className="row body-s muted"><Flag code={country.code} />{country.name}</span>}
          </Row>
          <Row icon="calendar_month" title="Аккаунт создан" text={formatDate(me.createdAt)} />
        </div>
      </div>
      <div className="label-l muted">Безопасность</div>
      <Row icon="devices" title="Выйти на других устройствах" text="Завершит все сеансы, кроме текущего">
        <Button variant="outlined" onClick={() => s.openDialog('confirm', { title: 'Завершить другие сеансы?', text: 'На всех остальных устройствах потребуется снова войти по коду.', confirm: 'Завершить', icon: 'devices', onConfirm: async () => { await rpc('sessions:logoutAll'); s.snack('Остальные сеансы завершены', { icon: 'check' }); } })}>Завершить</Button>
      </Row>
    </div>
  );
}

function ProfileSection() {
  const s = useStore();
  const me = s.me;
  const [displayName, setDisplayName] = useState(me.displayName);
  const [username, setUsername] = useState(me.username);
  const [bio, setBio] = useState(me.bio || '');
  const [avatar, setAvatar] = useState(me.avatar);
  const [banner, setBanner] = useState(me.bannerColor || '#6750A4');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef();
  const dirty = displayName !== me.displayName || username !== me.username || bio !== (me.bio || '') || avatar !== me.avatar || banner !== (me.bannerColor || '#6750A4');

  const save = async () => {
    setSaving(true);
    try { await rpc('user:update', { displayName, username, bio, avatar, bannerColor: banner }); s.snack('Профиль обновлён', { icon: 'check' }); }
    catch (e) { s.snack(e.message); }
    finally { setSaving(false); }
  };
  const reset = () => { setDisplayName(me.displayName); setUsername(me.username); setBio(me.bio || ''); setAvatar(me.avatar); setBanner(me.bannerColor || '#6750A4'); };

  return (
    <div className="col" style={{ gap: 28 }}>
    <div className="profile-editor">
      <div className="col grow" style={{ gap: 18 }}>
        <div className="label-l muted">Аватар</div>
        <div className="row">
          <Button variant="filled" icon="photo_camera" loading={uploading} onClick={() => fileRef.current.click()}>Сменить аватар</Button>
          {avatar && <Button variant="text" onClick={() => setAvatar(null)}>Удалить</Button>}
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={async (e) => {
            const f = e.target.files[0]; e.target.value = '';
            if (!f) return;
            setUploading(true);
            try { const [up] = await uploadFiles([f]); setAvatar(up.url); } catch (er) { s.snack(er.message); } finally { setUploading(false); }
          }} />
        </div>
        <TextField label="Отображаемое имя" value={displayName} onChange={setDisplayName} maxLength={32} />
        <TextField label="Имя пользователя" value={username} onChange={(v) => setUsername(v.replace(/[^A-Za-z0-9]/g, ''))} support="Латинские буквы (можно заглавные) и цифры" lead={<span className="dial-code">@</span>} maxLength={32} />
        <TextField label="О себе" value={bio} onChange={setBio} multiline maxLength={190} />
        <div className="label-l muted">Цвет баннера</div>
        <div className="color-row">
          {['#6750A4', '#0B57D0', '#00687A', '#146C2E', '#8C4A00', '#B3261E', '#984061', '#1D1B20'].map((c) => (
            <button key={c} className={'color-dot' + (c === banner ? ' selected' : '')} style={{ background: c }} onClick={() => setBanner(c)}>{c === banner && <Icon name="check" size={18} />}</button>
          ))}
          <label className="color-dot custom" title="Свой цвет"><Icon name="colorize" size={18} /><input type="color" value={banner} onChange={(e) => setBanner(e.target.value)} /></label>
        </div>
        <PlusProfileTeaser />
      </div>
      <div className="profile-preview">
        <div className="label-l muted">Предпросмотр</div>
        <div className="profile-card">
          <div className={'pc-banner' + (me.banner ? ' has-img' : '')} style={bannerStyle(me, banner, fileUrl)} />
          <div className="pc-avatar-wrap"><div className="pc-avatar shape-cookie"><Avatar user={{ ...me, avatar, displayName }} size={92} className="shape-cookie" /></div><PlusFrame user={me} size={92} /></div>
          <div className="pc-body">
            <div className="headline-s"><UserName user={{ ...me, displayName: displayName || ' ' }} badgeSize={22} /></div>
            <div className="body-m muted">@{username}</div>
            {me.customStatus && <div className="pc-status body-m">{me.customStatus}</div>}
            {bio && <div className="pc-section"><div className="label-l muted">О себе</div><div className="body-m pc-bio">{bio}</div></div>}
          </div>
        </div>
      </div>
      <div className={'save-bar' + (dirty ? ' show' : '')}>
        <span className="body-m grow">Есть несохранённые изменения</span>
        <Button variant="text" onClick={reset}>Сбросить</Button>
        <Button loading={saving} disabled={!displayName.trim()} onClick={save}>Сохранить</Button>
      </div>
    </div>
    <SecurityCard />
    </div>
  );
}

/* ───────────── Почта и двухэтапная проверка ───────────── */
function DevCodeNote({ code, what = 'Письмо' }) {
  if (!code) return null;
  return (
    <div className="dev-card">
      <Icon name="science" filled />
      <div className="grow body-m">{what} не отправлено — на сервере не настроена отправка. Тестовый код: <b className="mono">{code}</b></div>
    </div>
  );
}

function SecurityCard() {
  const s = useStore();
  const me = s.me;
  const [mode, setMode] = useState(null); // null | 'bind' | 'disable'
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const reset = () => { setMode(null); setSent(null); setCode(''); setErr(''); setEmail(''); };
  const run = async (fn) => {
    setBusy(true); setErr('');
    try { await fn(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const sendBind = () => run(async () => {
    const r = await rpc('email:bind', { email });
    setSent(r); setCode(''); setCooldown(r.resendIn);
  });
  const confirmBind = (v = code) => v.length === 6 && run(async () => {
    try { await rpc('email:confirm', { code: v }); }
    catch (e) { setCode(''); throw e; }
    s.snack('Почта подтверждена', { icon: 'mark_email_read' });
    reset();
  });
  const enable2fa = () => run(async () => {
    await rpc('twofa:enable');
    s.snack('Двухэтапная проверка включена', { icon: 'verified_user' });
  });
  const askDisable = () => run(async () => {
    const r = await rpc('twofa:requestDisable');
    setMode('disable'); setSent(r); setCode(''); setCooldown(r.resendIn);
  });
  const confirmDisable = (v = code) => v.length === 6 && run(async () => {
    try { await rpc('twofa:disable', { code: v }); }
    catch (e) { setCode(''); throw e; }
    s.snack('Двухэтапная проверка выключена', { icon: 'remove_moderator' });
    reset();
  });
  const removeEmail = () => s.openDialog('confirm', {
    title: 'Отвязать почту?', text: `Адрес ${me.email} больше не будет связан с аккаунтом.`, confirm: 'Отвязать', danger: true, icon: 'unsubscribe',
    onConfirm: async () => { await rpc('email:remove'); s.snack('Почта отвязана', { icon: 'check' }); },
  });

  const codeStep = (onDone, onResend) => (
    <div className="sec-step">
      <div className="body-m">Мы отправили код на <b>{sent.email}</b>. Письмо приходит за минуту — загляните и в «Спам».</div>
      <DevCodeNote code={sent.devCode} />
      <OtpInput value={code} onChange={(v) => { setCode(v); setErr(''); if (v.length === 6) onDone(v); }} disabled={busy} error={!!err} />
      {err && <div className="inline-error"><Icon name="error" filled size={20} />{err}</div>}
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <Button variant="text" onClick={reset}>Отмена</Button>
        <div className="row">
          <Button variant="text" icon="refresh" disabled={cooldown > 0 || busy} onClick={onResend}>{cooldown > 0 ? `Ещё раз через ${cooldown} с` : 'Отправить ещё раз'}</Button>
          <Button loading={busy} disabled={code.length !== 6} onClick={() => onDone()}>Подтвердить</Button>
        </div>
      </div>
    </div>
  );

  return (
    <section className="sec-card">
      <div className="sec-hero">
        <div className={'sec-shield shape-cookie' + (me.twofa ? ' on' : '')}><Icon name={me.twofa ? 'verified_user' : 'shield'} filled size={34} /></div>
        <div className="grow">
          <div className="title-l">Защита аккаунта</div>
          <div className="body-m muted">{me.twofa ? 'Включена двухэтапная проверка: после кода по номеру нужен ещё код с почты.' : 'Привяжите почту и включите двухэтапную проверку — так аккаунт не украдут, даже если узнают код для входа.'}</div>
        </div>
        <span className={'status-pill ' + (me.twofa ? 'ok' : 'warn')}>{me.twofa ? 'Надёжно' : 'Базовая'}</span>
      </div>

      <div className="sec-row">
        <span className="sec-ic"><Icon name="mail" filled /></span>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="title-s">Почта</div>
          <div className="body-s muted ellipsis">{me.email ? <><Icon name="check_circle" filled size={14} className="ok-text" /> {me.email}</> : 'Не привязана'}</div>
        </div>
        {mode !== 'bind' && (me.email
          ? <div className="row"><Button variant="outlined" size="sm" disabled={me.twofa} onClick={() => { reset(); setMode('bind'); }}>Сменить</Button><IconButton icon="link_off" tip={me.twofa ? 'Сначала выключите двухэтапную проверку' : 'Отвязать'} disabled={me.twofa} onClick={removeEmail} /></div>
          : <Button variant="tonal" icon="add" onClick={() => { reset(); setMode('bind'); }}>Привязать</Button>)}
      </div>
      {mode === 'bind' && (sent ? codeStep(confirmBind, sendBind) : (
        <div className="sec-step">
          <TextField label="Адрес почты" value={email} onChange={(v) => { setEmail(v.trim()); setErr(''); }} type="email" autoFocus error={err || undefined}
            lead={<Icon name="alternate_email" />} onKeyDown={(e) => e.key === 'Enter' && email && sendBind()} />
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button variant="text" onClick={reset}>Отмена</Button>
            <Button icon="send" loading={busy} disabled={!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)} onClick={sendBind}>Отправить код</Button>
          </div>
        </div>
      ))}

      <div className={'sec-row' + (!me.email ? ' dim' : '')}>
        <span className="sec-ic"><Icon name="password" filled /></span>
        <div className="grow">
          <div className="title-s">Двухэтапная проверка</div>
          <div className="body-s muted">{me.email ? 'При входе на новом устройстве код придёт на почту' : 'Станет доступна после привязки почты'}</div>
        </div>
        <Switch checked={!!me.twofa} disabled={!me.email || busy || mode === 'disable'} onChange={(v) => (v ? enable2fa() : askDisable())} />
      </div>
      {mode === 'disable' && sent && codeStep(confirmDisable, askDisable)}
      {!mode && err && <div className="inline-error"><Icon name="error" filled size={20} />{err}</div>}
    </section>
  );
}

/* ───────────── Отправка SMS и почты (только сервер на этом ПК) ───────────── */
const SMS_OPTIONS = [
  ['dev', 'Тестовый', 'science'],
  ['smsru', 'SMS.ru', 'sms'],
  ['smsc', 'SMSC', 'sms'],
  ['twilio', 'Twilio', 'public'],
  ['telegram', 'Telegram', 'send'],
];
const SMTP_PRESETS = {
  gmail: { label: 'Gmail', host: 'smtp.gmail.com', port: 465, secure: true },
  yandex: { label: 'Яндекс', host: 'smtp.yandex.ru', port: 465, secure: true },
  mailru: { label: 'Mail.ru', host: 'smtp.mail.ru', port: 465, secure: true },
};

function DeliverySettings() {
  const s = useStore();
  const [cfg, setCfg] = useState(null);
  const [saved, setSaved] = useState(null);
  const [saving, setSaving] = useState('');
  const [testing, setTesting] = useState('');
  const [testTo, setTestTo] = useState(s.me.email || '');

  useEffect(() => { window.desktop.getServerConfig().then((r) => { if (r.ok) { setCfg(r.data); setSaved(r.data); } }); }, []);
  if (!cfg) return null;

  const setSms = (p) => setCfg({ ...cfg, sms: { ...cfg.sms, ...p } });
  const setMail = (p) => setCfg({ ...cfg, mail: { ...cfg.mail, ...p } });
  const refreshModes = () => fetch(getBaseUrl() + '/api/health').then((r) => r.json()).then((h) => useStore.setState((st) => ({ server: { ...st.server, smsMode: h.smsMode, mailMode: h.mailMode } }))).catch(() => {});
  const save = async (section) => {
    setSaving(section);
    const r = await window.desktop.setServerConfig({ [section]: cfg[section] });
    setSaving('');
    if (!r.ok) return s.snack(r.error);
    setCfg(r.data); setSaved(r.data); refreshModes();
    s.snack('Настройки сохранены', { icon: 'check' });
  };
  const test = async (kind) => {
    setTesting(kind);
    const r = kind === 'sms' ? await window.desktop.testSms(s.me.phone) : await window.desktop.testMail(testTo);
    setTesting('');
    if (!r.ok) return s.snack(r.error, { icon: 'error' });
    s.snack(r.data.devCode ? `Тестовый режим: код ${r.data.devCode} не отправлялся` : `Отправлено на ${r.data.to}`, { icon: r.data.devCode ? 'science' : 'send' });
  };
  const preset = Object.entries(SMTP_PRESETS).find(([, p]) => p.host === cfg.mail.host)?.[0] || (cfg.mail.host ? 'custom' : '');
  const sms = cfg.sms;

  return (
    <>
      <div className="label-l muted" style={{ marginTop: 8 }}>Доставка кодов</div>
      <section className="dl-card">
        <div className="dl-head">
          <span className="sec-ic sms"><Icon name="sms" filled /></span>
          <div className="grow"><div className="title-m">SMS для входа</div><div className="body-s muted">Кому отправлять коды подтверждения по номеру телефона</div></div>
          <span className={'status-pill ' + (saved.sms.provider !== 'dev' ? 'ok' : 'warn')}>{saved.sms.provider !== 'dev' ? 'Настоящие SMS' : 'Тестовый режим'}</span>
        </div>
        {cfg.lockedByEnv?.sms && <div className="body-s muted">Часть настроек задана переменными окружения — они важнее того, что указано здесь.</div>}
        <div className="dl-providers">
          {SMS_OPTIONS.map(([id, label, ic]) => (
            <button key={id} className={'dl-provider state' + (sms.provider === id ? ' selected' : '')} onClick={() => setSms({ provider: id })}>
              <Icon name={sms.provider === id ? 'check_circle' : ic} filled={sms.provider === id} /><span>{label}</span>
            </button>
          ))}
        </div>
        {sms.provider === 'dev' && <div className="dl-hint body-s">Коды никуда не отправляются — приложение показывает их прямо на экране входа. Подходит, пока тестируете с друзьями.</div>}
        {sms.provider === 'smsru' && <>
          <div className="dl-hint body-s">Зарегистрируйтесь на <b>sms.ru</b>, пополните баланс и скопируйте <b>api_id</b> в разделе «Программистам». Для России и СНГ.</div>
          <TextField label="API-ключ (api_id)" value={sms.smsruKey} onChange={(v) => setSms({ smsruKey: v })} />
        </>}
        {sms.provider === 'smsc' && <>
          <div className="dl-hint body-s">Аккаунт на <b>smsc.ru</b>: логин и пароль (или API-пароль из настроек кабинета).</div>
          <div className="dl-grid"><TextField label="Логин" value={sms.smscLogin} onChange={(v) => setSms({ smscLogin: v })} /><TextField label="Пароль" type="password" value={sms.smscPassword} onChange={(v) => setSms({ smscPassword: v })} /></div>
        </>}
        {sms.provider === 'twilio' && <>
          <div className="dl-hint body-s">Аккаунт на <b>twilio.com</b>: Account SID и Auth Token с главной страницы консоли, плюс купленный номер Twilio. Работает почти во всех странах.</div>
          <div className="dl-grid"><TextField label="Account SID" value={sms.twilioSid} onChange={(v) => setSms({ twilioSid: v })} /><TextField label="Auth Token" type="password" value={sms.twilioToken} onChange={(v) => setSms({ twilioToken: v })} /></div>
          <TextField label="Номер отправителя (+1…)" value={sms.twilioFrom} onChange={(v) => setSms({ twilioFrom: v })} />
        </>}
        {sms.provider === 'telegram' && <>
          <div className="dl-hint body-s">Код придёт не по SMS, а сообщением от Telegram — в любой стране, где у человека есть Telegram, примерно за 0,01 $. Войдите на <b>gateway.telegram.org</b> своим номером, пополните баланс и скопируйте токен API.</div>
          <TextField label="Токен API" type="password" value={sms.telegramToken} onChange={(v) => setSms({ telegramToken: v })} />
        </>}
        {(sms.provider === 'smsru' || sms.provider === 'smsc') && <TextField label="Имя отправителя (необязательно)" support="Нужно заранее согласовать с провайдером, иначе оставьте пустым" value={sms.sender} onChange={(v) => setSms({ sender: v })} maxLength={11} />}
        <div className="dl-actions">
          <Button variant="outlined" icon="send_to_mobile" loading={testing === 'sms'} onClick={() => test('sms')}>Тест на мой номер</Button>
          <Button icon="save" loading={saving === 'sms'} onClick={() => save('sms')}>Сохранить</Button>
        </div>
      </section>

      <section className="dl-card">
        <div className="dl-head">
          <span className="sec-ic mail"><Icon name="forward_to_inbox" filled /></span>
          <div className="grow"><div className="title-m">Почта (SMTP)</div><div className="body-s muted">С этого ящика уходят письма с кодами двухэтапной проверки</div></div>
          <span className={'status-pill ' + (saved.mail.host ? 'ok' : 'warn')}>{saved.mail.host ? 'Подключена' : 'Тестовый режим'}</span>
        </div>
        <div className="dl-providers">
          {Object.entries(SMTP_PRESETS).map(([id, p]) => (
            <button key={id} className={'dl-provider state' + (preset === id ? ' selected' : '')} onClick={() => setMail({ host: p.host, port: p.port, secure: p.secure })}>
              <Icon name={preset === id ? 'check_circle' : 'mail'} filled={preset === id} /><span>{p.label}</span>
            </button>
          ))}
          <button className={'dl-provider state' + (preset === 'custom' ? ' selected' : '')} onClick={() => setMail({ host: preset === 'custom' ? cfg.mail.host : 'smtp.', port: 587, secure: false })}>
            <Icon name={preset === 'custom' ? 'check_circle' : 'dns'} filled={preset === 'custom'} /><span>Свой сервер</span>
          </button>
        </div>
        {preset && preset !== 'custom' && <div className="dl-hint body-s">
          {preset === 'gmail' && <>В Google-аккаунте включите двухэтапную аутентификацию и создайте <b>пароль приложения</b> (Безопасность → Пароли приложений). Обычный пароль Gmail не подойдёт.</>}
          {preset === 'yandex' && <>В Яндекс ID откройте «Безопасность → Пароли приложений», создайте пароль для «Почты», а в настройках почты разрешите доступ по IMAP/SMTP.</>}
          {preset === 'mailru' && <>В настройках Mail.ru откройте «Безопасность → Пароли для внешних приложений» и создайте пароль.</>}
        </div>}
        {preset && <>
          {preset === 'custom' && <div className="dl-grid"><TextField label="SMTP-сервер" value={cfg.mail.host} onChange={(v) => setMail({ host: v })} /><TextField label="Порт" value={String(cfg.mail.port)} onChange={(v) => setMail({ port: v.replace(/\D/g, ''), secure: v === '465' })} /></div>}
          <div className="dl-grid">
            <TextField label="Почта (логин)" value={cfg.mail.user} onChange={(v) => setMail({ user: v, from: cfg.mail.from || '' })} />
            <TextField label="Пароль приложения" type="password" value={cfg.mail.pass} onChange={(v) => setMail({ pass: v })} />
          </div>
          <TextField label="От кого (необязательно)" support={'Например: MessangeGo <' + (cfg.mail.user || 'you@mail.ru') + '>'} value={cfg.mail.from} onChange={(v) => setMail({ from: v })} />
        </>}
        {!preset && <div className="dl-hint body-s">Сейчас письма не отправляются — код показывается прямо в приложении. Выберите почтовый сервис, чтобы коды приходили по-настоящему.</div>}
        <div className="dl-actions">
          {preset && <Button variant="text" onClick={() => setMail({ host: '', user: '', pass: '', from: '' })}>Отключить</Button>}
          <span className="grow" />
          <TextField className="dl-test" label="Тестовое письмо на" value={testTo} onChange={setTestTo} />
          <Button variant="outlined" icon="outgoing_mail" loading={testing === 'mail'} disabled={!testTo} onClick={() => test('mail')}>Тест</Button>
          <Button icon="save" loading={saving === 'mail'} onClick={() => save('mail')}>Сохранить</Button>
        </div>
      </section>
    </>
  );
}

function Swatch({ seed, selected, onClick, title, variant, dark }) {
  const c = buildScheme(seed, dark, variant);
  return (
    <button className={'swatch' + (selected ? ' selected' : '')} onClick={onClick} title={title} style={{ background: c['surface-container-high'] }}>
      <span className="sw-q" style={{ background: c.primary }} />
      <span className="sw-q" style={{ background: c['secondary-container'] }} />
      <span className="sw-q" style={{ background: c.tertiary }} />
      <span className="sw-q" style={{ background: c['primary-container'] }} />
      {selected && <span className="sw-check"><Icon name="check" size={18} /></span>}
    </button>
  );
}

function AppearanceSection() {
  const s = useStore();
  const st = s.settings;
  const dark = document.documentElement.dataset.theme === 'dark';
  return (
    <div className="col" style={{ gap: 24 }}>
      <div className="theme-preview">
        <div className="tp-rail"><span /><span /><span /><span /></div>
        <div className="tp-side"><span /><span /><span /><span /></div>
        <div className="tp-main">
          <div className="tp-b in" />
          <div className="tp-b in short" />
          <div className="tp-b out" />
          <div className="tp-composer"><i /><span /></div>
        </div>
      </div>

      <div className="col">
        <div className="label-l muted">Тема</div>
        <div className="segmented">
          {[['light', 'light_mode', 'Светлая'], ['dark', 'dark_mode', 'Тёмная'], ['black', 'brightness_1', 'Чёрная'], ['system', 'contrast', 'Как в системе']].map(([id, ic, label]) => (
            <button key={id} className={st.mode === id ? 'selected' : ''} onClick={() => s.updateSettings({ mode: id })}><Icon name={st.mode === id ? 'check' : ic} />{label}</button>
          ))}
        </div>
      </div>

      <Row icon="texture" title="Узор на фоне чата" text="Лёгкие рисунки за сообщениями — в цвете оформления">
        <Switch checked={st.chatPattern !== false} onChange={(v) => s.updateSettings({ chatPattern: v })} />
      </Row>

      <div className="col">
        <div className="label-l muted">Цвет оформления</div>
        <Row icon="wallpaper" title="Цвета из аватара" text="Material You: палитра подбирается по вашему аватару">
          <Switch checked={st.fromAvatar} disabled={!s.me.avatar} onChange={(v) => s.updateSettings({ fromAvatar: v })} />
        </Row>
        <div className={'swatches' + (st.fromAvatar && s.me.avatar ? ' disabled' : '')}>
          {SEED_COLORS.map((c) => <Swatch key={c.hex} seed={c.hex} title={c.name} variant={st.variant} dark={dark} selected={st.seed.toLowerCase() === c.hex.toLowerCase()} onClick={() => s.updateSettings({ seed: c.hex, fromAvatar: false })} />)}
          <label className="swatch custom" title="Свой цвет">
            <Icon name="colorize" />
            <input type="color" value={st.seed} onChange={(e) => s.updateSettings({ seed: e.target.value, fromAvatar: false })} />
          </label>
        </div>
      </div>

      <div className="col">
        <div className="label-l muted">Стиль палитры</div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {Object.entries(SCHEME_VARIANTS).map(([id, v]) => (
            <button key={id} className={'chip state' + (st.variant === id ? ' selected' : '')} onClick={() => s.updateSettings({ variant: id })}>{st.variant === id && <Icon name="check" />}{v.name}</button>
          ))}
        </div>
      </div>

      <div className="col">
        <div className="label-l muted">Размер текста — {Math.round(st.fontScale * 100)}%</div>
        <input type="range" className="slider" min="0.85" max="1.25" step="0.05" value={st.fontScale} style={{ '--p': ((st.fontScale - 0.85) / 0.4) * 100 + '%' }} onChange={(e) => s.updateSettings({ fontScale: Number(e.target.value) })} />
      </div>

      <Row icon="density_small" title="Компактный режим" text="Меньше отступов между сообщениями">
        <Switch checked={st.compact} onChange={(v) => s.updateSettings({ compact: v })} />
      </Row>
    </div>
  );
}

function NotificationsSection() {
  const s = useStore();
  const st = s.settings;
  const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'denied');
  return (
    <div className="col" style={{ gap: 8 }}>
      <Row icon="notifications_active" title="Уведомления на рабочем столе" text="Личные сообщения и упоминания, когда окно неактивно">
        <Switch checked={st.notifications} onChange={(v) => { s.updateSettings({ notifications: v }); if (v && perm === 'default') Notification.requestPermission().then(setPerm); }} />
      </Row>
      <Row icon="volume_up" title="Звуки" text="Новые сообщения, подключение к голосу, микрофон">
        <Switch checked={st.sounds} onChange={(v) => s.updateSettings({ sounds: v })} />
      </Row>
      <Row icon="ring_volume" title="Звук звонка" text="Мелодия, когда вам звонят, и гудки, пока вы ждёте ответа">
        <Button variant="text" icon="play_arrow" onClick={() => previewRing('ring')}>Послушать</Button>
        <Switch checked={st.ringtone !== false} onChange={(v) => s.updateSettings({ ringtone: v })} />
      </Row>
      <Row icon="keyboard_return" title="Отправка по Enter" text={st.enterToSend ? 'Enter — отправить, Shift+Enter — новая строка' : 'Ctrl+Enter — отправить, Enter — новая строка'}>
        <Switch checked={st.enterToSend} onChange={(v) => s.updateSettings({ enterToSend: v })} />
      </Row>
      <Row icon="science" title="Проверить уведомление">
        <Button variant="tonal" onClick={() => { try { new Notification('MessangeGo', { body: 'Так будут выглядеть уведомления 👋' }); } catch { s.snack('Уведомления недоступны'); } }}>Показать</Button>
      </Row>
      <div className="card filled body-s row" style={{ marginTop: 8 }}>
        <Icon name="do_not_disturb_on" className="primary-text" size={20} />
        В статусе «Не беспокоить» уведомления и звуки не показываются.
      </div>
    </div>
  );
}

function VoiceSection() {
  const s = useStore();
  const st = s.settings;
  const [devices, setDevices] = useState({ inputs: [], outputs: [] });
  const [testing, setTesting] = useState(false);
  const [level, setLevel] = useState(0);
  const testRef = useRef();

  // Список устройств (после разрешения на микрофон появляются их названия)
  useEffect(() => {
    navigator.mediaDevices?.enumerateDevices().then((list) => setDevices({
      inputs: list.filter((d) => d.kind === 'audioinput'),
      outputs: list.filter((d) => d.kind === 'audiooutput'),
    })).catch(() => {});
  }, [testing]);
  // Остановить проверку только при закрытии раздела
  useEffect(() => () => stopTest(), []);

  const stopTest = () => {
    const t = testRef.current;
    if (!t) return;
    cancelAnimationFrame(t.raf);
    t.stream.getTracks().forEach((x) => x.stop());
    t.ctx.close().catch(() => {});
    testRef.current = null;
  };

  const toggleTest = async () => {
    if (testing) { stopTest(); setTesting(false); setLevel(0); return; }
    const ctx = new AudioContext(); // создаём сразу по нажатию, иначе браузер может «усыпить» звук
    try {
      const audio = { echoCancellation: true, noiseSuppression: st.noiseSuppression, autoGainControl: true };
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: st.micId ? { ...audio, deviceId: { exact: st.micId } } : audio });
      } catch (e) {
        if (!st.micId || e?.name === 'NotAllowedError') throw e;
        // выбранный микрофон отключили — берём микрофон по умолчанию
        stream = await navigator.mediaDevices.getUserMedia({ audio });
        s.updateSettings({ micId: '' });
      }
      if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
      const an = ctx.createAnalyser();
      an.fftSize = 1024;
      an.smoothingTimeConstant = 0.6;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Float32Array(an.fftSize);
      const t = { stream, ctx, smooth: 0 };
      const tick = () => {
        an.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const db = 20 * Math.log10(Math.sqrt(sum / buf.length) + 1e-8); // тишина ≈ −70 дБ, голос −40…−10 дБ
        const target = Math.max(0, Math.min(1, (db + 62) / 50));
        t.smooth = target > t.smooth ? target : t.smooth * 0.9 + target * 0.1; // быстро вверх, плавно вниз
        setLevel(t.smooth);
        t.raf = requestAnimationFrame(tick);
      };
      testRef.current = t;
      tick();
      setTesting(true);
    } catch (e) {
      ctx.close().catch(() => {});
      s.snack(e?.name === 'NotAllowedError' ? 'Нет разрешения на микрофон' : e?.name === 'NotFoundError' ? 'Микрофон не найден' : 'Не удалось включить микрофон', { icon: 'mic_off' });
    }
  };

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="two-col">
        <div className="col">
          <div className="label-l muted">Микрофон</div>
          <select className="m3-select" value={st.micId} onChange={(e) => s.updateSettings({ micId: e.target.value })}>
            <option value="">По умолчанию</option>
            {devices.inputs.filter((d) => d.deviceId && d.deviceId !== 'default').map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Микрофон'}</option>)}
          </select>
        </div>
        <div className="col">
          <div className="label-l muted">Динамики</div>
          <select className="m3-select" value={st.speakerId} onChange={(e) => s.updateSettings({ speakerId: e.target.value })}>
            <option value="">По умолчанию</option>
            {devices.outputs.filter((d) => d.deviceId && d.deviceId !== 'default').map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Динамики'}</option>)}
          </select>
        </div>
      </div>
      <div className="card filled col">
        <div className="row">
          <div className="grow"><div className="title-s">Проверка микрофона</div><div className="body-s muted">Скажите что-нибудь — полоса покажет уровень громкости</div></div>
          <Button variant={testing ? 'danger-tonal' : 'tonal'} icon={testing ? 'stop' : 'mic'} onClick={toggleTest}>{testing ? 'Стоп' : 'Проверить'}</Button>
        </div>
        <div className="mic-meter">{Array.from({ length: 32 }, (_, i) => <span key={i} className={i / 32 < level ? 'on' : ''} />)}</div>
      </div>
      <Row icon="noise_aware" title="Шумоподавление" text="Убирает фоновый шум (вентилятор, клавиатура)">
        <Switch checked={st.noiseSuppression} onChange={(v) => s.updateSettings({ noiseSuppression: v })} />
      </Row>
    </div>
  );
}

function ServerSection() {
  const s = useStore();
  const srv = s.server || {};
  const copy = (t) => { navigator.clipboard.writeText(t); s.snack('Скопировано', { icon: 'check' }); };
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="server-hero">
        <div className="srv-icon"><Icon name={srv.hosted ? 'dns' : 'lan'} filled size={32} /></div>
        <div className="grow">
          <div className="title-l">{srv.hosted ? 'Сервер работает на этом ПК' : 'Подключено к серверу'}</div>
          <div className="body-m muted selectable">{getBaseUrl()}</div>
        </div>
        <span className={'status-pill ' + (s.connection === 'connected' ? 'ok' : 'warn')}>{s.connection === 'connected' ? 'Подключено' : 'Переподключение'}</span>
      </div>
      {srv.hosted && (
        <>
          <div className="label-l muted">Адреса для подключения в вашей сети</div>
          {(srv.addresses || []).map((a) => (
            <Row key={a} icon="router" title={a} text="Отправьте этот адрес — в MessangeGo нужно выбрать «Подключиться к серверу»">
              <IconButton icon="content_copy" tip="Копировать" onClick={() => copy(a)} />
            </Row>
          ))}
          {!srv.addresses?.length && <div className="body-m muted">Сетевые адаптеры не найдены — доступно только на этом ПК.</div>}
          <div className="label-l muted" style={{ marginTop: 8 }}>Сайт для скачивания</div>
          <Row icon="language" title={(srv.addresses?.[0] || getBaseUrl()) + '/'} text="Откройте этот адрес в браузере — там красивый сайт MessangeGo с кнопкой «Скачать»">
            <IconButton icon="content_copy" tip="Копировать" onClick={() => copy((srv.addresses?.[0] || getBaseUrl()) + '/')} />
          </Row>
          {window.desktop?.openDownloads && (
            <Row icon="folder_open" title="Папка для сайта" text="Положите сюда MessangeGo-…-Setup.exe — и он появится на сайте для скачивания">
              <Button variant="outlined" icon="folder_open" onClick={async () => { const r = await window.desktop.openDownloads(); if (!r.ok) s.snack(r.error); }}>Открыть</Button>
            </Row>
          )}
          <div className="card filled body-s row" style={{ alignItems: 'flex-start' }}>
            <Icon name="info" className="primary-text" size={20} />
            <span>Чтобы подключались из интернета, а не только из локальной сети, откройте порт 3210 на роутере или запустите сервер на VPS командой <code className="md-code">npm run server</code>. Если система спросит разрешение для брандмауэра — разрешите доступ в частных сетях.</span>
          </div>
          <div className="card filled body-s row" style={{ alignItems: 'flex-start' }}>
            <Icon name="power_settings_new" className="primary-text" size={20} />
            <span>Сервер работает, пока открыто это окно MessangeGo. Если его закрыть, остальные отключатся.</span>
          </div>
        </>
      )}
      {srv.hosted && window.desktop?.getServerConfig ? <DeliverySettings /> : (
        <>
          <Row icon="sms" title="Коды для входа" text={srv.smsMode === 'tgbot' ? 'Коды приходят от бота MessangeGo в Telegram' : srv.smsMode && srv.smsMode !== 'dev' ? 'Сервер отправляет настоящие SMS' : 'Сервер в тестовом режиме — коды показываются в приложении'} />
          <Row icon="forward_to_inbox" title="Письма с кодами" text={srv.mailMode === 'smtp' ? 'Сервер отправляет письма' : 'Почта на сервере не настроена — коды показываются в приложении'} />
        </>
      )}
      <Row icon="swap_horiz" title="Сменить сервер" text="Выйти и подключиться к другому серверу">
        <Button variant="outlined" onClick={() => s.openDialog('confirm', { title: 'Сменить сервер?', text: 'Вы выйдете из аккаунта на этом сервере. Данные на нём сохранятся.', confirm: 'Сменить', icon: 'swap_horiz', onConfirm: async () => { await leaveVoice(); await s.logout(); config.clear(); localStorage.setItem('mg-server-manual', '1'); location.reload(); } })}>Сменить</Button>
      </Row>
    </div>
  );
}

function AboutSection() {
  return (
    <div className="about">
      <div className="about-logo shape-cookie"><LogoBubbles size={60} /></div>
      <div className="display-s">MessangeGo</div>
      <div className="body-l muted">Версия {__APP_VERSION__} · {osName()}</div>
      <div className="body-m muted" style={{ maxWidth: 460 }}>Чаты, сообщества с комнатами и эфиром, контакты и звонки — в своём сервере, без посредников. Оформление в духе Material You: цвета подстраиваются под вас.</div>
      <div className="about-keys">
        <div className="title-s">Горячие клавиши</div>
        {[['Enter', 'Отправить сообщение'], ['Shift + Enter', 'Новая строка'], ['↑', 'Изменить последнее сообщение'], ['Esc', 'Отменить ответ / закрыть окно'], ['Shift + Удалить', 'Удалить без подтверждения']].map(([k, d]) => (
          <div key={k} className="row body-m"><kbd>{k}</kbd><span className="muted">{d}</span></div>
        ))}
      </div>
    </div>
  );
}
