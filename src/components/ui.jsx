import { cloneElement, useEffect, useLayoutEffect, useRef, useState, useId } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { fileUrl } from '../lib/api.js';
import { colorFromString, tonePair } from '../lib/theme.js';
import { useStore } from '../lib/store.js';

export const Icon = ({ name, filled, size, className = '', style }) => (
  <span className={`icon ${filled ? 'filled' : ''} ${className}`} style={size ? { fontSize: size, ...style } : style} aria-hidden="true">{name}</span>
);

/* Глобальный ripple для всех .state элементов */
export function installRipple() {
  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest?.('.state');
    if (!el || el.disabled) return;
    const r = el.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 2.2;
    const span = document.createElement('span');
    span.className = 'ripple';
    span.style.width = span.style.height = size + 'px';
    span.style.left = e.clientX - r.left - size / 2 + 'px';
    span.style.top = e.clientY - r.top - size / 2 + 'px';
    el.appendChild(span);
    setTimeout(() => span.remove(), 600);
  }, { passive: true });
}

/* ───────── Tooltip ───────── */
export function Tip({ text, side = 'top', rich, children, delay = 350 }) {
  const [pos, setPos] = useState(null);
  const timer = useRef();
  const ref = useRef();
  if (!text) return children;
  const show = (e) => {
    const el = e.currentTarget;
    ref.current = el;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (!el.isConnected) return;
      setPos(el.getBoundingClientRect());
    }, delay);
  };
  const hide = () => { clearTimeout(timer.current); setPos(null); };
  return (
    <>
      {cloneElement(children, {
        onMouseEnter: (e) => { show(e); children.props.onMouseEnter?.(e); },
        onMouseLeave: (e) => { hide(); children.props.onMouseLeave?.(e); },
        onPointerDown: (e) => { hide(); children.props.onPointerDown?.(e); },
      })}
      {pos && createPortal(<TipBox text={text} side={side} anchor={pos} rich={rich} />, document.body)}
    </>
  );
}

function TipBox({ text, side, anchor, rich }) {
  const ref = useRef();
  const [style, setStyle] = useState({ opacity: 0 });
  useLayoutEffect(() => {
    const b = { width: ref.current.offsetWidth, height: ref.current.offsetHeight };
    let left, top;
    if (side === 'right') { left = anchor.right + 12; top = anchor.top + anchor.height / 2 - b.height / 2; }
    else if (side === 'bottom') { left = anchor.left + anchor.width / 2 - b.width / 2; top = anchor.bottom + 8; }
    else if (side === 'left') { left = anchor.left - b.width - 12; top = anchor.top + anchor.height / 2 - b.height / 2; }
    else { left = anchor.left + anchor.width / 2 - b.width / 2; top = anchor.top - b.height - 8; }
    left = Math.max(8, Math.min(left, window.innerWidth - b.width - 8));
    top = Math.max(8, Math.min(top, window.innerHeight - b.height - 8));
    setStyle({ left, top });
  }, [anchor, side]);
  return <div ref={ref} className={'tooltip' + (rich ? ' rich' : '')} style={style}>{text}</div>;
}

/* ───────── Кнопки ───────── */
export function Button({ variant = 'filled', icon, children, className = '', loading, size, ...rest }) {
  return (
    <button className={`btn state ${variant} ${size || ''} ${className}`} disabled={loading || rest.disabled} {...rest}>
      {loading ? <span className="spinner sm" style={{ borderTopColor: 'currentColor' }} /> : icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

export function IconButton({ icon, tip, tipSide, variant = '', size = '', filled, className = '', ...rest }) {
  const btn = (
    <button className={`icon-btn state ${variant} ${size} ${className}`} aria-label={typeof tip === 'string' ? tip : undefined} {...rest}>
      <Icon name={icon} filled={filled} />
    </button>
  );
  return tip ? <Tip text={tip} side={tipSide}>{btn}</Tip> : btn;
}

export function Switch({ checked, onChange, disabled }) {
  return <button type="button" role="switch" aria-checked={checked} disabled={disabled} className={'switch' + (checked ? ' on' : '')} onClick={() => onChange(!checked)} />;
}

export function Spinner({ small }) { return <div className={'spinner' + (small ? ' sm' : '')} />; }

/* ───────── TextField ───────── */
export function TextField({ label, value, onChange, error, support, lead, trail, multiline, rounded, maxLength, inputRef, className = '', onKeyDown, autoFocus, ...rest }) {
  const [focus, setFocus] = useState(false);
  const id = useId();
  const floating = focus || (value !== '' && value != null) || rest.placeholder;
  const Tag = multiline ? 'textarea' : 'input';
  return (
    <div className={`field ${focus ? 'focused' : ''} ${error ? 'error' : ''} ${floating ? 'floating' : ''} ${lead ? 'has-lead' : ''} ${multiline ? 'textarea' : ''} ${rounded ? 'rounded' : ''} ${className}`}>
      <div className="field-box" onClick={(e) => e.currentTarget.querySelector('input,textarea')?.focus()}>
        {lead && <span className="lead">{typeof lead === 'string' ? <Icon name={lead} /> : lead}</span>}
        {label && <label htmlFor={id}>{label}</label>}
        <Tag
          id={id}
          ref={inputRef}
          value={value}
          maxLength={maxLength}
          autoFocus={autoFocus}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocus(true)}
          onBlur={() => setFocus(false)}
          onKeyDown={onKeyDown}
          spellCheck={false}
          {...rest}
        />
        {trail && <span className="trail">{typeof trail === 'string' ? <Icon name={trail} /> : trail}</span>}
      </div>
      {(error || support || maxLength) && (
        <div className="field-support">
          <span>{error || support}</span>
          {maxLength && focus ? <span>{String(value || '').length}/{maxLength}</span> : null}
        </div>
      )}
    </div>
  );
}

/* ───────── Dialog ───────── */
export function Dialog({ onClose, children, size = '', className = '', dismissable = true }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && dismissable && onClose?.();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, dismissable]);
  return createPortal(
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget && dismissable) onClose?.(); }}>
      <div className={`dialog ${size} ${className}`} role="dialog">{children}</div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({ title, text, confirm = 'Подтвердить', danger, icon, onConfirm, onClose }) {
  const [loading, setLoading] = useState(false);
  return (
    <Dialog onClose={onClose} size="sm">
      <div className="dialog-head centered">
        {icon && <Icon name={icon} className="hero-icon" />}
        <div className="headline-s">{title}</div>
      </div>
      <div className="dialog-body body-m">{text}</div>
      <div className="dialog-actions">
        <Button variant="text" onClick={onClose}>Отмена</Button>
        <Button variant={danger ? 'danger' : 'filled'} loading={loading} onClick={async () => {
          setLoading(true);
          try { await onConfirm(); onClose(); } catch (e) { useStore.getState().snack(e.message); setLoading(false); }
        }}>{confirm}</Button>
      </div>
    </Dialog>
  );
}

/* ───────── Меню ───────── */
export const useMenu = create((set) => ({
  menu: null,
  open: (e, items, opts = {}) => {
    e.preventDefault?.();
    e.stopPropagation?.();
    const r = e.currentTarget?.getBoundingClientRect?.();
    const at = opts.atCursor || !r || e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : { x: opts.alignRight ? r.right : r.left, y: r.bottom + 4, alignRight: opts.alignRight };
    set({ menu: { items: items.filter(Boolean), at } });
  },
  close: () => set({ menu: null }),
}));

export function MenuHost() {
  const { menu, close } = useMenu();
  const ref = useRef();
  const [style, setStyle] = useState({ visibility: 'hidden' });
  useLayoutEffect(() => {
    if (!menu) return;
    const b = { width: ref.current.offsetWidth, height: ref.current.offsetHeight };
    let x = menu.at.alignRight ? menu.at.x - b.width : menu.at.x;
    let y = menu.at.y;
    if (x + b.width > window.innerWidth - 8) x = window.innerWidth - b.width - 8;
    if (y + b.height > window.innerHeight - 8) y = Math.max(8, menu.at.y - b.height);
    setStyle({ left: Math.max(8, x), top: y });
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const onDown = (e) => { if (!ref.current?.contains(e.target)) close(); };
    const onKey = (e) => e.key === 'Escape' && close();
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', close);
    return () => { window.removeEventListener('mousedown', onDown, true); window.removeEventListener('keydown', onKey); window.removeEventListener('blur', close); };
  }, [menu, close]);
  if (!menu) return null;
  return createPortal(
    <div className="menu" ref={ref} style={style} onContextMenu={(e) => e.preventDefault()}>
      {menu.items.map((it, i) => it === 'sep'
        ? <div key={i} className="menu-sep" />
        : (
          <button key={i} className={'menu-item state' + (it.danger ? ' danger' : '')} onClick={() => { close(); it.onClick?.(); }}>
            {it.icon && <Icon name={it.icon} />}
            <span className="grow ellipsis">{it.label}</span>
            {it.hint && <span className="body-s muted">{it.hint}</span>}
          </button>
        ))}
    </div>,
    document.body,
  );
}

/* ───────── Popover (привязанное окно) ───────── */
export function Popover({ anchor, onClose, children, placement = 'right', className = '', offset = 12 }) {
  const ref = useRef();
  const [style, setStyle] = useState({ visibility: 'hidden' });
  useLayoutEffect(() => {
    const b = { width: ref.current.offsetWidth, height: ref.current.offsetHeight };
    const a = anchor;
    let left, top;
    if (placement === 'right') { left = a.right + offset; top = a.top; }
    else if (placement === 'left') { left = a.left - b.width - offset; top = a.top; }
    else if (placement === 'top') { left = a.right - b.width; top = a.top - b.height - offset; }
    else if (placement === 'top-left') { left = a.left; top = a.top - b.height - offset; }
    else { left = a.left; top = a.bottom + offset; }
    if (left + b.width > window.innerWidth - 12) left = (placement === 'right' ? a.left - b.width - offset : window.innerWidth - b.width - 12);
    left = Math.max(12, left);
    top = Math.max(12, Math.min(top, window.innerHeight - b.height - 12));
    setStyle({ left, top });
  }, [anchor, placement, offset]);
  useEffect(() => {
    const onDown = (e) => { if (!ref.current?.contains(e.target) && !e.target.closest?.('.menu, .scrim')) onClose(); };
    const onKey = (e) => e.key === 'Escape' && onClose();
    const t = setTimeout(() => window.addEventListener('mousedown', onDown, true));
    window.addEventListener('keydown', onKey);
    return () => { clearTimeout(t); window.removeEventListener('mousedown', onDown, true); window.removeEventListener('keydown', onKey); };
  }, [onClose]);
  return createPortal(<div ref={ref} className={'popover ' + className} style={style}>{children}</div>, document.body);
}

/* ───────── Аватары ───────── */
export function Avatar({ user, size = 40, presence, speaking, className = '', onClick, ring, deco }) {
  // MessangeGo Plus: вокруг аватарки ездит сияющее кольцо (у больших аватарок рамку рисует PlusFrame)
  const frame = user?.plus?.frame;
  const showRing = frame && frame !== 'none' && (deco ?? (size >= 28 && !className.includes('shape-cookie')));
  const dark = document.documentElement.dataset.theme === 'dark';
  const name = user?.displayName || user?.username || '?';
  const { bg, fg } = tonePair(colorFromString(user?.id || name), dark);
  const src = fileUrl(user?.avatar);
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();
  return (
    <div className={`avatar ${speaking ? 'speaking' : ''} ${className}`} style={{ width: size, height: size, fontSize: size * 0.4, '--presence-ring': ring }} onClick={onClick}>
      {src
        ? <img className="av-img" src={src} alt="" draggable={false} />
        : <div className="av-img" style={{ background: bg, color: fg }}>{initials}</div>}
      {showRing && <span className="plus-ring" aria-hidden="true" />}
      {presence && <span className={`presence ${presence}`} />}
    </div>
  );
}

export function GuildIcon({ guild, size = 48, className = '' }) {
  const dark = document.documentElement.dataset.theme === 'dark';
  const { bg, fg } = tonePair(guild?.color || colorFromString(guild?.id || guild?.name), dark);
  const src = fileUrl(guild?.icon);
  const initials = (guild?.name || '?').split(/\s+/).slice(0, 3).map((w) => [...w][0]).join('').toUpperCase();
  return src
    ? <img className={'guild-icon-img ' + className} src={src} alt="" style={{ width: size, height: size }} draggable={false} />
    : <div className={'guild-icon-txt ' + className} style={{ width: size, height: size, background: bg, color: fg, fontSize: initials.length > 2 ? size * 0.28 : size * 0.36 }}>{initials}</div>;
}

export function Flag({ code }) {
  return <span className={`fi fi-${String(code || '').toLowerCase()} flag`} />;
}

export function Snackbars() {
  const snacks = useStore((s) => s.snacks);
  return createPortal(
    <div className="snackbars">
      {snacks.map((s) => (
        <div key={s.id} className="snackbar">
          {s.icon && <Icon name={s.icon} />}
          <span className="grow">{s.text}</span>
          {s.action && <button className="snack-action state" onClick={s.action.onClick}>{s.action.label}</button>}
        </div>
      ))}
    </div>,
    document.body,
  );
}

export const PRESENCE_LABEL = { online: 'В сети', idle: 'Неактивен', dnd: 'Не беспокоить', invisible: 'Невидимый', offline: 'Не в сети' };

/* Знак MessangeGo — два «пузыря» (как на иконке приложения) */
export function LogoBubbles({ size = 64 }) {
  return (
    <svg className="logo-bubbles" width={size} height={size} viewBox="96 120 320 320" aria-hidden="true">
      <path className="lb-back" d="M300 196h58c26 0 46 20 46 46v62c0 26-20 46-46 46h-8v40l-48-40h-2c-26 0-46-20-46-46v-62c0-26 20-46 46-46z" />
      <path className="lb-front" d="M160 132h132c30 0 54 24 54 54v76c0 30-24 54-54 54h-86l-58 48v-48h12c-30 0-54-24-54-54v-76c0-30 24-54 54-54z" />
      <circle className="lb-dot" cx="186" cy="224" r="17" /><circle className="lb-dot" cx="236" cy="224" r="17" /><circle className="lb-dot" cx="286" cy="224" r="17" />
    </svg>
  );
}
