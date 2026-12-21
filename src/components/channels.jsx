/* Каналы MessangeGo: автор публикует посты, остальные подписываются и читают.
   Здесь — аватар канала, поиск каналов, окно «Создать канал» и «Настройки канала». */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../lib/store.js';
import { rpc, uploadFiles, fileUrl } from '../lib/api.js';
import { Button, Dialog, Icon, IconButton, Spinner, TextField } from './ui.jsx';
import { plural } from '../lib/format.jsx';

export const CHANNEL_COLORS = ['#6750A4', '#0B57D0', '#146C2E', '#B3261E', '#C2410C', '#8E24AA', '#00838F', '#5D4037'];

export function ChannelAvatar({ channel, size = 44 }) {
  const letter = [...(channel?.name || '?').trim()][0]?.toUpperCase() || '?';
  const bg = channel?.avatar ? `center / cover url("${fileUrl(channel.avatar)}")` : channel?.color || '#6750A4';
  return (
    <span className="ch-avatar" style={{ width: size, height: size }} aria-hidden="true">
      <span className="ch-face shape-cookie" style={{ background: bg, fontSize: size * 0.42 }}>{!channel?.avatar && letter}</span>
      <span className="ch-badge" style={{ width: Math.max(16, size * 0.4), height: Math.max(16, size * 0.4) }}><Icon name="campaign" filled size={Math.max(11, Math.round(size * 0.24))} /></span>
    </span>
  );
}

export const subsText = (n) => `${n || 0} ${plural(n || 0, 'подписчик', 'подписчика', 'подписчиков')}`;

export function useChannelSearch(q) {
  const [state, setState] = useState({ channels: [], loading: false });
  useEffect(() => {
    const query = q.trim().replace(/^@/, '');
    if (query.length < 2) { setState({ channels: [], loading: false }); return; }
    setState((st) => ({ ...st, loading: true }));
    let alive = true;
    const t = setTimeout(async () => {
      try { const r = await rpc('bc:search', { query }); if (alive) setState({ channels: r.channels, loading: false }); }
      catch { if (alive) setState({ channels: [], loading: false }); }
    }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [q]);
  return state;
}

export async function subscribe(channel) {
  const s = useStore.getState();
  try {
    const out = await rpc('bc:subscribe', { channelId: channel.id });
    s.goHome(out.id);
    s.snack(`Вы подписались на «${out.name}»`, { icon: 'campaign' });
  } catch (e) { s.snack(e.message); }
}

/** Блок «Каналы» в поиске чатов */
export function ChannelResults({ q }) {
  const { channels, loading } = useChannelSearch(q);
  const mine = useStore((s) => s.bchannels);
  const goHome = useStore((s) => s.goHome);
  if (q.trim().replace(/^@/, '').length < 2) return null;
  if (!loading && !channels.length) return null;
  return (
    <div className="people-results">
      <div className="label-l muted pr-title">Каналы{loading && <Spinner small />}</div>
      {channels.map((c) => {
        const joined = !!mine[c.id];
        return (
          <div key={c.id} className="people-row channel-row state" role="button" tabIndex={0} onClick={() => (joined ? goHome(c.id) : subscribe(c))}>
            <ChannelAvatar channel={c} size={44} />
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="body-l ellipsis">{c.name}</div>
              <div className="body-s muted ellipsis">@{c.handle} · {subsText(c.subscribers)}</div>
            </div>
            {joined ? <Icon name="check_circle" filled className="muted" /> : <Button variant="tonal" icon="add" onClick={(e) => { e.stopPropagation(); subscribe(c); }}>Подписаться</Button>}
          </div>
        );
      })}
    </div>
  );
}

/** Создать канал или изменить свой (channel — для изменения) */
export function ChannelDialog({ onClose, channel }) {
  const s = useStore();
  const edit = !!channel;
  const [name, setName] = useState(channel?.name || '');
  const [handle, setHandle] = useState(channel?.handle || '');
  const [about, setAbout] = useState(channel?.topic || '');
  const [color, setColor] = useState(channel?.color || CHANNEL_COLORS[0]);
  const [avatar, setAvatar] = useState(channel?.avatar || null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef();
  const pick = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    if (!f.type.startsWith('image/')) { setError('Выберите картинку'); return; }
    setUploading(true);
    try { const [up] = await uploadFiles([f]); setAvatar(up.url); } catch (er) { setError(er.message); } finally { setUploading(false); }
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true); setError('');
    try {
      if (edit) { await rpc('bc:update', { channelId: channel.id, name, description: about, color, avatar }); s.snack('Канал обновлён', { icon: 'check' }); }
      else { const out = await rpc('bc:create', { name, handle, description: about, color, avatar }); s.goHome(out.id); s.snack(`Канал «${out.name}» создан — поделитесь ссылкой @${out.handle}`, { icon: 'campaign' }); }
      onClose();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const remove = () => s.openDialog('confirm', {
    title: `Удалить канал «${channel.name}»?`, text: 'Все посты пропадут у всех подписчиков. Это нельзя отменить.',
    confirm: 'Удалить канал', danger: true, icon: 'delete',
    onConfirm: () => rpc('bc:delete', { channelId: channel.id }).catch((e) => s.snack(e.message)),
  });
  return (
    <Dialog onClose={onClose} size="sm">
      <div className="dialog-head">
        <div className="row"><div className="headline-s grow">{edit ? 'Настройки канала' : 'Новый канал'}</div><IconButton icon="close" onClick={onClose} /></div>
        {!edit && <div className="body-m muted">Канал — это лента ваших постов. Подписчики читают и ставят реакции, а писать можете только вы.</div>}
      </div>
      <div className="dialog-body col" style={{ gap: 16, paddingBottom: 8 }}>
        <div className="row" style={{ gap: 16, alignItems: 'center' }}>
          <button type="button" className="ch-pick state" onClick={() => fileRef.current.click()} aria-label="Картинка канала">
            <ChannelAvatar channel={{ name: name || 'К', color, avatar }} size={72} />
            <span className="ch-pick-ov shape-cookie">{uploading ? <Spinner small /> : <Icon name="add_photo_alternate" />}</span>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={pick} />
          </button>
          <div className="col" style={{ gap: 8 }}>
          <div className="body-s muted">{avatar ? 'Картинка канала' : 'Картинка или цвет'}{avatar && <button type="button" className="ch-rm" onClick={() => setAvatar(null)}>убрать</button>}</div>
          <div className="ch-colors">
            {CHANNEL_COLORS.map((c) => <button key={c} className={'ch-color' + (c === color ? ' selected' : '')} style={{ background: c }} aria-label="Цвет канала" onClick={() => setColor(c)}>{c === color && <Icon name="check" size={18} />}</button>)}
          </div>
          </div>
        </div>
        <TextField label="Название" value={name} onChange={setName} maxLength={64} autoFocus />
        {!edit && <TextField label="Ссылка" lead={<b className="ch-at">@</b>} value={handle} onChange={(v) => setHandle(v.replace(/[^A-Za-z0-9_]/g, ''))} maxLength={32} support="По ней канал найдут в поиске: 4–32 латинские буквы, цифры, «_»" />}
        {edit && <div className="body-m muted">Ссылка: <b>@{channel.handle}</b></div>}
        <TextField label="Описание" value={about} onChange={setAbout} maxLength={500} multiline support="О чём канал — видно в поиске и в начале ленты" />
        {error && <div className="body-m" style={{ color: 'var(--md-sys-color-error)' }}>{error}</div>}
      </div>
      <div className="dialog-actions">
        {edit && channel.role === 'owner' && <Button variant="text" className="danger-text" icon="delete" onClick={remove} style={{ marginRight: 'auto' }}>Удалить канал</Button>}
        <Button variant="text" onClick={onClose}>Отмена</Button>
        <Button icon={edit ? 'check' : 'campaign'} loading={busy} disabled={uploading || !name.trim() || (!edit && handle.length < 4)} onClick={save}>{edit ? 'Сохранить' : 'Создать канал'}</Button>
      </div>
    </Dialog>
  );
}
