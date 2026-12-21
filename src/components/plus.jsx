/* MessangeGo Plus: значок «Звезда», светящийся ник, рамка с небесными крыльями. */
import { useState } from 'react';
import { Popover, Button } from './ui.jsx';
import { useStore } from '../lib/store.js';
import { formatDate } from '../lib/format.jsx';

export const PLUS_PRICE = 200;
export const GLOWS = [
  ['aurora', 'Аврора'],
  ['sunset', 'Закат'],
  ['neon', 'Неон'],
  ['gold', 'Золото'],
  ['none', 'Без свечения'],
];
export const FRAMES = [
  ['wings', 'Небесные крылья'],
  ['halo', 'Сияющее кольцо'],
  ['none', 'Без рамки'],
];

/** Значок подписчика: кристалл со звездой, который переливается и поблёскивает. */
export function PlusGem({ size = 18, className = '' }) {
  return (
    <svg className={'plus-gem ' + className} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id="pg-fill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#B69DFF" />
          <stop offset=".55" stopColor="#FF8FCB" />
          <stop offset="1" stopColor="#FFC56E" />
        </linearGradient>
        <linearGradient id="pg-shine" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset=".5" stopColor="#fff" stopOpacity=".85" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id="pg-clip"><path d="M12 1.2 20.6 6v12L12 22.8 3.4 18V6Z" /></clipPath>
      </defs>
      <g className="pg-body">
        <path d="M12 1.2 20.6 6v12L12 22.8 3.4 18V6Z" fill="url(#pg-fill)" />
        <path d="M12 1.2 20.6 6 12 11.2 3.4 6Z" fill="#fff" opacity=".28" />
        <g clipPath="url(#pg-clip)"><rect className="pg-shine" x="-14" y="-4" width="9" height="32" fill="url(#pg-shine)" transform="rotate(20 12 12)" /></g>
        <path className="pg-star" d="M12 6.2c.5 3 2.6 5.1 5.6 5.6-3 .5-5.1 2.6-5.6 5.6-.5-3-2.6-5.1-5.6-5.6 3-.5 5.1-2.6 5.6-5.6Z" fill="#fff" />
      </g>
      <path className="pg-twinkle" d="M20.5 1.5c.2 1.1.9 1.8 2 2-1.1.2-1.8.9-2 2-.2-1.1-.9-1.8-2-2 1.1-.2 1.8-.9 2-2Z" fill="#FFE9A8" />
    </svg>
  );
}

/** Значок рядом с ником. По нажатию — «Пользователь поддержал MessangeGo». */
export function PlusBadge({ user, size = 18 }) {
  const [anchor, setAnchor] = useState(null);
  const s = useStore();
  if (!user?.plus) return null;
  const isMe = user.id === s.me?.id;
  return (
    <>
      <button type="button" className="plus-badge" title="MessangeGo Plus" onClick={(e) => { e.stopPropagation(); setAnchor(e.currentTarget.getBoundingClientRect()); }}>
        <PlusGem size={size} />
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} placement="bottom" className="plus-pop">
          <div className="plus-pop-art"><PlusGem size={54} /></div>
          <div className="title-m">Пользователь поддержал MessangeGo</div>
          <div className="body-m muted">{user.plus.since ? `Поддерживает с ${formatDate(user.plus.since)}` : 'Подписчик MessangeGo Plus'}</div>
          {isMe
            ? <Button variant="tonal" size="sm" onClick={() => { setAnchor(null); s.openDialog('settings', { section: 'plus' }); }}>Моя подписка</Button>
            : <Button variant="tonal" size="sm" onClick={() => { setAnchor(null); s.openDialog('settings', { section: 'plus' }); }}>Узнать о Plus</Button>}
        </Popover>
      )}
    </>
  );
}

/** Ник со свечением (у подписчиков) и значком. */
export function UserName({ user, fallback = 'Пользователь', badge = true, className = '', badgeSize = 16, onClick }) {
  const glow = user?.plus?.glow;
  const name = user?.displayName || fallback;
  return (
    <span className={'user-name ' + className} onClick={onClick}>
      <span className={'un-text' + (glow && glow !== 'none' ? ' plus-glow glow-' + glow : '')} data-text={name}>{name}</span>
      {badge && <PlusBadge user={user} size={badgeSize} />}
    </span>
  );
}

const WING = 'M2 52C14 30 40 10 98 6c-12 9-20 13-27 18 15-1 23 2 27 7-14 3-23 5-31 8 13 2 21 6 23 12-15-1-24-1-32 1 9 4 14 10 14 16-13-5-23-7-32-7-14 0-28-4-39-9Z';
const FEATHERS = 'M20 46C38 34 56 24 84 14M24 52c18-8 38-14 62-15M28 58c16-3 32-4 50-1M30 63c12 1 24 3 36 8';

/** Рамка вокруг большой аватарки: кольцо со «звёздочкой», которая ездит по кругу, и небесные крылья. */
export function PlusFrame({ user, size, wings = true }) {
  const frame = user?.plus?.frame;
  if (!frame || frame === 'none') return null;
  return (
    <div className={'plus-frame frame-' + frame} style={{ '--pf': size + 'px' }} aria-hidden="true">
      {frame === 'wings' && wings && ['l', 'r'].map((side) => (
        <svg key={side} className={'pf-wing ' + side} viewBox="0 0 100 80">
          <defs>
            <linearGradient id={'pfw-' + side} x1="0" y1="1" x2="1" y2="0">
              <stop offset="0" stopColor="#FFFFFF" />
              <stop offset=".5" stopColor="#E3DAFF" />
              <stop offset="1" stopColor="#A9D8FF" />
            </linearGradient>
          </defs>
          <path d={WING} fill={`url(#pfw-${side})`} stroke="#FFE7A3" strokeWidth="1.6" strokeLinejoin="round" />
          <path d={FEATHERS} fill="none" stroke="#B9A6F5" strokeWidth="1.4" strokeLinecap="round" opacity=".75" />
        </svg>
      ))}
      <span className="pf-ring" />
      <span className="pf-comet" />
      <i className="pf-spark s1" /><i className="pf-spark s2" /><i className="pf-spark s3" />
    </div>
  );
}

/** Фон баннера профиля: своя картинка/GIF у подписчика или градиент из выбранного цвета. */
export function bannerStyle(user, color, fileUrl) {
  const c = color || user?.bannerColor || 'var(--md-sys-color-primary)';
  if (user?.banner) return { backgroundImage: `url("${fileUrl(user.banner)}")`, backgroundSize: 'cover', backgroundPosition: 'center' };
  return { background: `linear-gradient(135deg, ${c}, color-mix(in srgb, ${c} 55%, var(--md-sys-color-tertiary)))` };
}
