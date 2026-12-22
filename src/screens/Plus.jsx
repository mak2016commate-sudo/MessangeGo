/* Экран подписки MessangeGo Plus и настройки оформления профиля для подписчиков. */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../lib/store.js';
import { http, rpc, uploadFiles, fileUrl } from '../lib/api.js';
import { Avatar, Button, Icon, Spinner, TextField } from '../components/ui.jsx';
import { sendGift } from '../lib/chatActions.js';
import { formatDate } from '../lib/format.jsx';
import { PlusGem, PlusFrame, UserName, GLOWS, FRAMES, PLUS_PRICE, bannerStyle } from '../components/plus.jsx';

const PERKS = [
  ['animated_images', 'Анимированная аватарка', 'Ставьте GIF — аватарка оживёт в чатах и профиле'],
  ['wallpaper', 'Свой баннер', 'Загрузите картинку или анимированный GIF вместо цвета'],
  ['diamond', 'Значок-кристалл', 'Переливается рядом с ником. Нажмёшь — «Пользователь поддержал MessangeGo»'],
  ['auto_awesome', 'Светящийся ник', 'Ник мягко светится и переливается: аврора, закат, неон или золото'],
  ['flutter_dash', 'Рамка с небесными крыльями', 'Крылья машут, а вокруг аватарки ездит сияющее кольцо'],
];

/** Подставить «как будто Plus», чтобы показать превью тем, у кого подписки ещё нет. */
const demoPlus = (me) => ({ ...me, plus: me.plus || { since: Date.now(), frame: 'wings', glow: 'aurora' } });

export function PlusSection() {
  const s = useStore();
  const me = s.me;
  const [info, setInfo] = useState(null);
  const [waiting, setWaiting] = useState(null); // { paymentId, url, started }
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const untilRef = useRef(me.plus?.until || 0);

  useEffect(() => { http('/api/plus/info').then(setInfo).catch(() => setInfo({ mode: 'off', price: PLUS_PRICE })); }, []);

  const check = async (manual) => {
    if (!waiting) return;
    if (manual) setChecking(true);
    try {
      const r = await http('/api/plus/check', { method: 'POST', body: { paymentId: waiting.paymentId } });
      if (r.status === 'succeeded') {
        setWaiting(null);
        s.snack('MessangeGo Plus включена — спасибо за поддержку! 💜', { icon: 'diamond' });
      } else if (r.status === 'canceled') {
        setWaiting(null);
        s.snack('Оплата отменена — деньги не списаны');
      } else if (manual) s.snack('Оплата ещё не пришла. Если вы оплатили — подождите минуту');
    } catch (e) { if (manual) s.snack(e.message); }
    finally { if (manual) setChecking(false); }
  };

  // пока открыта страница оплаты — тихо проверяем каждые 4 секунды (до 15 минут)
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => { if (Date.now() - waiting.started > 15 * 60e3) { clearInterval(t); return; } check(false); }, 4000);
    return () => clearInterval(t);
  }, [waiting]);

  useEffect(() => { // подписка включилась (в том числе с другого устройства)
    if ((me.plus?.until || 0) > untilRef.current) { untilRef.current = me.plus.until; setWaiting(null); }
  }, [me.plus?.until]);

  const cancelPay = () => s.openDialog('confirm', {
    title: 'Отменить оплату?', text: 'Код оплаты перестанет действовать. Если вы уже заплатили — не отменяйте: подписка включится сама в течение минуты.',
    confirm: 'Отменить оплату', danger: true, icon: 'close',
    onConfirm: async () => {
      try { await http('/api/plus/cancel', { method: 'POST', body: { paymentId: waiting.paymentId } }); setWaiting(null); s.snack('Оплата отменена — деньги не списаны'); }
      catch (e) { s.snack(e.message); }
    },
  });

  const buy = async () => {
    setBusy(true);
    try {
      const r = await http('/api/plus/checkout', { method: 'POST', body: {} });
      setWaiting({ ...r, started: Date.now() });
      window.open(r.url, '_blank');
    } catch (e) { s.snack(e.message); }
    finally { setBusy(false); }
  };

  const active = !!me.plus;
  const off = info?.mode === 'off' || info?.ready === false;
  return (
    <div className="col plus-section" style={{ gap: 22 }}>
      <div className={'plus-hero' + (active ? ' active' : '')}>
        <div className="ph-stars" aria-hidden="true">{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ '--i': i }} />)}</div>
        <div className="ph-main">
          <PlusGem size={64} className="ph-gem" />
          <div className="grow">
            <div className="display-s ph-title">MessangeGo <span className="plus-glow glow-aurora" data-text="Plus">Plus</span></div>
            <div className="body-l ph-sub">{me.plus?.forever ? 'У вас Plus навсегда' : active ? `Подписка активна до ${formatDate(me.plus.until)}` : 'Поддержите MessangeGo и сделайте профиль особенным'}</div>
          </div>
        </div>
        {!me.plus?.forever && <div className="ph-buy">
          <div className="ph-price"><b>{info?.price || PLUS_PRICE} ₽</b><span>за 30 дней</span></div>
          {waiting ? (
            <div className="ph-wait">
              <Spinner small />
              <span className="body-m grow">{waiting.code
                ? <>Ваш код <button className="plus-code" title="Скопировать" onClick={() => { navigator.clipboard?.writeText(waiting.code); s.snack('Код скопирован', { icon: 'check' }); }}>{waiting.code}</button> — впишите его в сообщение к оплате</>
                : 'Ждём оплату на открывшейся странице…'}</span>
              <Button variant="text" onClick={() => window.open(waiting.url, '_blank')}>Открыть снова</Button>
              <Button variant="tonal" loading={checking} onClick={() => check(true)}>Я оплатил</Button>
              <Button variant="text" icon="close" onClick={cancelPay}>Отменить оплату</Button>
            </div>
          ) : (
            <Button className="ph-btn" icon={active ? 'autorenew' : 'diamond'} loading={busy} disabled={off || !info} onClick={buy}>
              {active ? `Продлить на 30 дней — ${info?.price || PLUS_PRICE} ₽` : `Оформить за ${info?.price || PLUS_PRICE} ₽`}
            </Button>
          )}
        </div>}
      </div>

      {me.freeGifts && <GiftBox />}

      <div className="plus-grid">
        <div className="plus-perks">
          {PERKS.map(([ic, t, d]) => (
            <div key={t} className="plus-perk">
              <span className="pp-ic"><Icon name={ic} filled /></span>
              <div><div className="title-s">{t}</div><div className="body-s muted">{d}</div></div>
            </div>
          ))}
        </div>
        <div className="plus-preview">
          <div className="label-l muted">{active ? 'Так вас видят другие' : 'Так будет выглядеть ваш профиль'}</div>
          <MiniProfile user={demoPlus(me)} />
        </div>
      </div>

      {!me.plus?.forever && <div className="plus-note body-s muted">
        <Icon name="lock" size={16} />
        <span>
          {info?.mode?.startsWith('yookassa')
            ? 'Оплата только в рублях через ЮKassa — банковской картой, через СБП или SberPay. Данные карты вводятся на защищённой странице ЮKassa и не попадают в MessangeGo.'
            : 'Оплата только в рублях через DonationAlerts — банковской картой или через СБП. Вы получите код: впишите его в сообщение к оплате. Данные карты вводятся на защищённой странице DonationAlerts и не попадают в MessangeGo.'}
          {' '}Подписка включается сама сразу после оплаты и не продлевается без вас. Купить можно и на сайте — по вашему @нику.
          {off && <b> Оплата на этом сервере пока не подключена.</b>}
          {info?.mode === 'demo' && <b> Это тестовый сервер: настоящие деньги не списываются.</b>}
          {info?.mode === 'yookassa-test' && <b> Включён тестовый магазин ЮKassa: используйте тестовые карты.</b>}
        </span>
      </div>}
      {active && <PlusStyleOptions />}
    </div>
  );
}

/** Бесплатные подарки: видит только владелец MessangeGo (право проверяет сервер). */
function GiftBox() {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const nick = name.trim().replace(/^@/, '');
  const send = async () => {
    if (!nick || busy) return;
    setBusy(true); setError('');
    try { await sendGift(nick); setName(''); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  return (
    <div className="plus-gift">
      <div className="title-m">Подарить Plus</div>
      <div className="body-m muted">Впишите @ник — Plus на 30 дней включится у человека сразу. Для вас бесплатно.</div>
      <div className="pg-row">
        <TextField className="grow" label="Имя пользователя" lead="alternate_email" value={name} error={error}
          onChange={(v) => { setName(v); setError(''); }} onKeyDown={(e) => { if (e.key === 'Enter') send(); }} autoCapitalize="none" autoCorrect="off" />
        <Button icon="redeem" loading={busy} disabled={!nick} onClick={send}>Подарить</Button>
      </div>
    </div>
  );
}

function MiniProfile({ user, banner, glow, frame }) {
  const u = { ...user, plus: { ...user.plus, ...(glow ? { glow } : {}), ...(frame ? { frame } : {}) }, ...(banner !== undefined ? { banner } : {}) };
  return (
    <div className="profile-card plus-mini">
      <div className={'pc-banner' + (u.banner ? ' has-img' : '')} style={bannerStyle(u, null, fileUrl)} />
      <div className="pc-avatar-wrap">
        <div className="pc-avatar shape-cookie"><Avatar user={u} size={92} className="shape-cookie" /></div>
        <PlusFrame user={u} size={92} />
      </div>
      <div className="pc-body">
        <div className="headline-s"><UserName user={u} badgeSize={22} /></div>
        <div className="body-m muted">@{u.username}</div>
      </div>
    </div>
  );
}

/** Оформление для подписчиков: рамка, свечение ника, баннер и анимированная аватарка. */
export function PlusStyleOptions() {
  const s = useStore();
  const me = s.me;
  const [uploading, setUploading] = useState(null);
  const bannerRef = useRef();
  const avatarRef = useRef();
  const active = !!me.plus;
  const save = async (patch, msg) => {
    try { await rpc('user:update', patch); if (msg) s.snack(msg, { icon: 'check' }); } catch (e) { s.snack(e.message); }
  };
  const upload = (kind) => async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) return s.snack('Файл больше 8 МБ — выберите поменьше');
    setUploading(kind);
    try {
      const [up] = await uploadFiles([f]);
      await save(kind === 'banner' ? { banner: up.url } : { avatar: up.url }, kind === 'banner' ? 'Баннер обновлён' : 'Аватарка обновлена');
    } catch (er) { s.snack(er.message); } finally { setUploading(null); }
  };
  if (!active) return null;
  return (
    <div className="col plus-style" style={{ gap: 16 }}>
      <div className="title-l">Оформление Plus</div>
      <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
        <Button variant="tonal" icon="wallpaper" loading={uploading === 'banner'} onClick={() => bannerRef.current.click()}>Загрузить баннер</Button>
        {me.banner && <Button variant="text" onClick={() => save({ banner: null }, 'Баннер убран')}>Убрать баннер</Button>}
        <Button variant="tonal" icon="animated_images" loading={uploading === 'avatar'} onClick={() => avatarRef.current.click()}>Анимированная аватарка (GIF)</Button>
        <input ref={bannerRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={upload('banner')} />
        <input ref={avatarRef} type="file" accept="image/gif,image/png,image/jpeg,image/webp" hidden onChange={upload('avatar')} />
      </div>
      <div className="label-l muted">Рамка аватарки</div>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {FRAMES.map(([id, label]) => (
          <button key={id} className={'chip state' + (me.plus.frame === id ? ' selected' : '')} onClick={() => save({ plusStyle: { frame: id } })}>
            {me.plus.frame === id && <Icon name="check" size={18} />}{label}
          </button>
        ))}
      </div>
      <div className="label-l muted">Свечение ника</div>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {GLOWS.map(([id, label]) => (
          <button key={id} className={'chip state glow-chip' + (me.plus.glow === id ? ' selected' : '')} onClick={() => save({ plusStyle: { glow: id } })}>
            <span className={id !== 'none' ? 'plus-glow glow-' + id : ''} data-text={label}>{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Строка в редакторе профиля: зовёт в Plus или открывает оформление. */
export function PlusProfileTeaser() {
  const s = useStore();
  if (s.me.plus) return <PlusStyleOptions />;
  return (
    <button className="plus-teaser state" onClick={() => s.openDialog('settings', { section: 'plus' })}>
      <PlusGem size={34} />
      <span className="grow"><span className="title-s">Анимированная аватарка, свой баннер, крылья и светящийся ник</span><span className="body-s muted">С MessangeGo Plus — {PLUS_PRICE} ₽ за 30 дней</span></span>
      <Icon name="chevron_right" />
    </button>
  );
}
