import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../lib/store.js';
import { rpc, uploadFiles, fileUrl, getBaseUrl } from '../lib/api.js';
import { Avatar, Button, ConfirmDialog, Dialog, GuildIcon, Icon, IconButton, Popover, Spinner, TextField, Flag, PRESENCE_LABEL, useMenu } from '../components/ui.jsx';
import { formatDate, plural } from '../lib/format.jsx';
import { SettingsDialog } from './Settings.jsx';
import { memberMenu, RoomIcon } from './Main.jsx';
import { roomParts } from '../lib/rooms.js';
import { usePhone } from '../lib/phone.jsx';

const ROOM_EMOJI = ['💬', '📢', '😂', '🎮', '📸', '🎵', '📚', '💡', '🍕', '⚽', '🎬', '🛠️'];
const VOICE_EMOJI = ['🎙️', '🎧', '🛋️', '🎉', '🎮', '🎓', '☕', '🌙'];
import { countryByCode } from '../lib/countries.js';
import { UserName, PlusFrame, bannerStyle } from '../components/plus.jsx';
import { PeopleResults } from '../components/people.jsx';
import { ChannelDialog as BroadcastDialog } from '../components/channels.jsx';

const GUILD_COLORS = ['#6750A4', '#0B57D0', '#00687A', '#146C2E', '#8C4A00', '#B3261E', '#984061', '#5B5D72'];

export function openProfile(userId, anchor, placement = 'right') {
  useStore.getState().openPopout('profile', { userId }, { rect: anchor, placement });
}

export function statusMenuItems() {
  const s = useStore.getState();
  const set = (status) => rpc('user:update', { status }).catch((e) => s.snack(e.message));
  const dot = (st) => st;
  return [
    { icon: 'circle', label: 'В сети', onClick: () => set('online'), hint: s.me.status === 'online' ? '✓' : '' },
    { icon: 'dark_mode', label: 'Неактивен', onClick: () => set('idle'), hint: s.me.status === 'idle' ? '✓' : '' },
    { icon: 'do_not_disturb_on', label: 'Не беспокоить', onClick: () => set('dnd'), hint: s.me.status === 'dnd' ? '✓' : '' },
    { icon: 'visibility_off', label: 'Невидимый', onClick: () => set(dot('invisible')), hint: s.me.status === 'invisible' ? '✓' : '' },
    'sep',
    { icon: 'add_reaction', label: s.me.customStatus ? 'Изменить статус' : 'Задать статус', onClick: () => s.openDialog('customStatus') },
    { icon: 'edit', label: 'Редактировать профиль', onClick: () => s.openDialog('settings', { section: 'profile' }) },
    { icon: 'alternate_email', label: 'Копировать имя пользователя', onClick: () => { navigator.clipboard.writeText('@' + s.me.username); s.snack('Скопировано', { icon: 'check' }); } },
  ];
}

export function DialogHost() {
  const dialog = useStore((s) => s.dialog);
  const close = useStore((s) => s.closeDialog);
  if (!dialog) return null;
  const p = { ...dialog.props, onClose: close };
  switch (dialog.type) {
    case 'createGuild': return <CreateGuildDialog {...p} />;
    case 'joinGuild': return <JoinGuildDialog {...p} />;
    case 'invite': return <InviteDialog {...p} />;
    case 'guildSettings': return <GuildSettingsDialog {...p} />;
    case 'channel': return <ChannelDialog {...p} />;
    case 'newDm': return <NewDmDialog {...p} />;
    case 'channel-bc': return <BroadcastDialog {...p} />;
    case 'confirm': return <ConfirmDialog {...p} />;
    case 'deleteMessage': return <DeleteMessageDialog {...p} />;
    case 'settings': return <SettingsDialog {...p} />;
    case 'customStatus': return <CustomStatusDialog {...p} />;
    case 'profile': return <ProfileDialog {...p} />;
    default: return null;
  }
}

/* ───────── Удаление сообщения: у всех или только у себя ───────── */
function DeleteMessageDialog({ msg, canAll, dmName, onClose }) {
  const s = useStore();
  const [busy, setBusy] = useState(null);
  const run = async (forAll) => {
    setBusy(forAll ? 'all' : 'me');
    try { await rpc('message:delete', { messageId: msg.id, forAll }); onClose(); s.snack(forAll ? 'Удалено у всех' : 'Удалено у вас', { icon: 'delete' }); }
    catch (e) { s.snack(e.message); setBusy(null); }
  };
  const preview = msg.content || (msg.attachments?.some((a) => a.kind === 'voice') ? '🎤 Голосовое сообщение' : msg.attachments?.some((a) => a.kind === 'circle') ? '⭕ Видеосообщение' : '📎 Вложение');
  return (
    <Dialog onClose={onClose} size="sm" className="del-dialog">
      <div className="dialog-head centered">
        <div className="del-art shape-cookie"><Icon name="delete" filled size={34} /></div>
        <div className="headline-s">Удалить сообщение?</div>
      </div>
      <div className="del-preview body-m">{preview}</div>
      <div className="del-options">
        {canAll && (
          <button className="del-opt danger state" disabled={!!busy} onClick={() => run(true)}>
            <span className="del-ic">{busy === 'all' ? <Spinner small /> : <Icon name="delete_sweep" filled />}</span>
            <span className="grow"><span className="title-s">Удалить у всех</span><span className="body-s">{dmName ? 'Пропадёт и у вас, и у собеседника' : 'Пропадёт у всех участников чата'}</span></span>
          </button>
        )}
        <button className="del-opt state" disabled={!!busy} onClick={() => run(false)}>
          <span className="del-ic">{busy === 'me' ? <Spinner small /> : <Icon name="visibility_off" filled />}</span>
          <span className="grow"><span className="title-s">Удалить у меня</span><span className="body-s">{canAll ? 'Остальные его по-прежнему увидят' : 'Скроется только у вас — удалить у всех может автор'}</span></span>
        </button>
      </div>
      <div className="dialog-actions"><Button variant="text" onClick={onClose}>Отмена</Button></div>
    </Dialog>
  );
}

export function PopoutHost() {
  const popout = useStore((s) => s.popout);
  const close = useStore((s) => s.closePopout);
  if (!popout) return null;
  if (popout.type === 'profile') {
    return (
      <Popover anchor={popout.anchor.rect} placement={popout.anchor.placement} onClose={close} className="profile-popout" key={popout.props.userId + JSON.stringify(popout.anchor.rect)}>
        <ProfileCard userId={popout.props.userId} onClose={close} />
      </Popover>
    );
  }
  return null;
}

/* ───────────────────────── Профиль ───────────────────────── */
function ProfileCard({ userId, onClose, full }) {
  const s = useStore();
  const u = s.users[userId] || (s.me.id === userId ? s.me : null);
  const [msg, setMsg] = useState('');
  const p = s.presence[userId] || 'offline';
  const isMe = userId === s.me.id;
  const friend = s.friends[userId];
  const guild = s.view.type === 'guild' ? s.guilds[s.view.guildId] : null;
  const member = guild?.members.find((m) => m.userId === userId);
  const mutual = Object.values(s.guilds).filter((g) => g.members.some((m) => m.userId === userId));
  const country = u?.country && countryByCode(u.country);
  if (!u) return <div style={{ padding: 32 }}><Spinner /></div>;

  const sendQuick = async () => {
    if (!msg.trim()) return;
    try {
      const ch = await rpc('dm:open', { userId });
      s.goHome(ch.id);
      s.sendMessage(ch.id, msg.trim());
      onClose?.();
    } catch (e) { s.snack(e.message); }
  };

  return (
    <div className={'profile-card' + (full ? ' full' : '')}>
      <div className={'pc-banner' + (u.banner ? ' has-img' : '')} style={bannerStyle(u, null, fileUrl)}>
        {!isMe && (
          <IconButton icon="more_vert" size="sm" className="pc-more" onClick={(e) => memberMenu(e, guild, userId)} />
        )}
      </div>
      <div className="pc-avatar-wrap">
        <div className="pc-avatar shape-cookie"><Avatar user={u} size={92} className="shape-cookie" /></div>
        <PlusFrame user={u} size={92} />
        <span className={`pc-presence presence ${p}`} title={PRESENCE_LABEL[p]} />
      </div>
      <div className="pc-body">
        <div className="headline-s selectable"><UserName user={u} badgeSize={22} /></div>
        <div className="row body-m muted" style={{ gap: 6 }}>
          <span className="selectable">@{u.username}</span>
          {country && <><span>·</span><Flag code={country.code} /></>}
        </div>
        {u.customStatus && <div className="pc-status body-m">{u.customStatus}</div>}
        <div className="pc-section">
          {u.bio && (<><div className="label-l muted">О себе</div><div className="body-m selectable pc-bio">{u.bio}</div></>)}
          <div className="label-l muted">В MessangeGo с</div>
          <div className="body-m">{formatDate(u.createdAt)}</div>
          {member && (
            <>
              <div className="label-l muted">Роль в сообществе</div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span className={'role-chip role-' + member.role}><Icon name={member.role === 'owner' ? 'star' : member.role === 'admin' ? 'shield' : 'person'} filled size={14} />{member.role === 'owner' ? 'Автор' : member.role === 'admin' ? 'Модератор' : 'Участник'}</span>
                <span className="body-s muted">с {formatDate(member.joinedAt)}</span>
              </div>
            </>
          )}
          {!isMe && mutual.length > 0 && (
            <>
              <div className="label-l muted">Общие сообщества · {mutual.length}</div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {mutual.slice(0, 8).map((g) => <button key={g.id} className="pc-guild" title={g.name} onClick={() => { s.goGuild(g.id); onClose?.(); }}><GuildIcon guild={g} size={28} /></button>)}
              </div>
            </>
          )}
        </div>
        {isMe ? (
          <Button variant="tonal" icon="edit" className="block" onClick={() => s.openDialog('settings', { section: 'profile' })}>Редактировать профиль</Button>
        ) : (
          <>
            <div className="row">
              {friend === 'accepted' && <Button variant="tonal" icon="chat_bubble" className="grow" onClick={() => s.openDm(userId)}>Написать</Button>}
              {!friend && <Button variant="tonal" icon="person_add" className="grow" onClick={() => rpc('friend:request', { userId }).then(() => s.snack('Запрос отправлен', { icon: 'send' })).catch((e) => s.snack(e.message))}>В контакты</Button>}
              {friend === 'outgoing' && <Button variant="outlined" icon="schedule" className="grow" disabled>Запрос отправлен</Button>}
              {friend === 'incoming' && <Button icon="check" className="grow" onClick={() => rpc('friend:accept', { userId })}>Принять запрос</Button>}
              {friend !== 'accepted' && <IconButton icon="chat" variant="tonal" tip="Написать" onClick={() => s.openDm(userId)} />}
            </div>
            <div className="search pc-quick">
              <input placeholder={`Быстрое сообщение…`} value={msg} onChange={(e) => setMsg(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && sendQuick()} />
              <IconButton icon="send" size="xs" disabled={!msg.trim()} onClick={sendQuick} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ProfileDialog({ userId, onClose }) {
  return <Dialog onClose={onClose} size="sm" className="profile-dialog"><ProfileCard userId={userId} onClose={onClose} full /></Dialog>;
}

function CustomStatusDialog({ onClose }) {
  const me = useStore((s) => s.me);
  const [text, setText] = useState(me.customStatus || '');
  const [loading, setLoading] = useState(false);
  const presets = ['💻 Работаю', '🎮 Играю', '📚 Учусь', '🍕 Обедаю', '😴 Сплю', '🚗 В дороге'];
  const save = async (value) => {
    setLoading(true);
    try { await rpc('user:update', { customStatus: value }); onClose(); }
    catch (e) { useStore.getState().snack(e.message); setLoading(false); }
  };
  return (
    <Dialog onClose={onClose} size="sm">
      <div className="dialog-head centered"><Icon name="add_reaction" className="hero-icon" /><div className="headline-s">Ваш статус</div></div>
      <div className="dialog-body">
        <TextField label="Чем вы заняты?" value={text} onChange={setText} maxLength={64} autoFocus onKeyDown={(e) => e.key === 'Enter' && save(text)} trail={text ? <IconButton icon="close" size="xs" onClick={() => setText('')} /> : null} />
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {presets.map((p) => <button key={p} className="chip state" onClick={() => setText(p)}>{p}</button>)}
        </div>
      </div>
      <div className="dialog-actions">
        {me.customStatus && <Button variant="text" className="danger-text" onClick={() => save('')}>Очистить</Button>}
        <span className="grow" />
        <Button variant="text" onClick={onClose}>Отмена</Button>
        <Button loading={loading} onClick={() => save(text)}>Сохранить</Button>
      </div>
    </Dialog>
  );
}

/* ───────────────────────── Сообщества ───────────────────────── */
function IconPicker({ value, onChange, fallback, shape = 'circle' }) {
  const [busy, setBusy] = useState(false);
  const ref = useRef();
  return (
    <button className={'icon-picker state ' + shape} onClick={() => ref.current.click()} type="button">
      {value ? <img src={fileUrl(value)} alt="" /> : fallback}
      <span className="ip-overlay">{busy ? <span className="spinner sm" /> : <Icon name="add_photo_alternate" />}</span>
      {value && <span className="ip-remove" onClick={(e) => { e.stopPropagation(); onChange(null); }}><Icon name="close" size={16} /></span>}
      <input ref={ref} type="file" accept="image/*" hidden onChange={async (e) => {
        const f = e.target.files[0];
        e.target.value = '';
        if (!f) return;
        setBusy(true);
        try { const [up] = await uploadFiles([f]); onChange(up.url); }
        catch (er) { useStore.getState().snack(er.message); }
        finally { setBusy(false); }
      }} />
    </button>
  );
}

const TEMPLATES = [
  { id: 'default', icon: 'auto_awesome', title: 'С чистого листа', text: 'Общая комната и эфир — дальше как захотите' },
  { id: 'gaming', icon: 'sports_esports', title: 'Игровая компания', text: 'Болталка, скриншоты, поиск команды, эфир' },
  { id: 'friends', icon: 'celebration', title: 'Друзья', text: 'Мемы, планы на выходные и тусовка в эфире' },
  { id: 'study', icon: 'school', title: 'Учёба', text: 'Объявления, домашка, материалы' },
];

function CreateGuildDialog({ onClose }) {
  const s = useStore();
  const [step, setStep] = useState(0);
  const [template, setTemplate] = useState('default');
  const [name, setName] = useState(`Компания ${s.me.displayName.split(' ')[0]}`);
  const [icon, setIcon] = useState(null);
  const [color, setColor] = useState(GUILD_COLORS[0]);
  const [loading, setLoading] = useState(false);

  const create = async () => {
    setLoading(true);
    try {
      const g = await rpc('guild:create', { name, icon, color, template });
      onClose();
      setTimeout(() => s.goGuild(g.id), 50);
    } catch (e) { s.snack(e.message); setLoading(false); }
  };

  if (step === 0) {
    return (
      <Dialog onClose={onClose}>
        <div className="dialog-head centered">
          <div className="hero-shape shape-flower"><Icon name="diversity_2" filled size={40} /></div>
          <div className="headline-s">Новое сообщество</div>
          <div className="body-m muted">Сообщество — это ваше пространство: комнаты для переписки и эфир для голоса. С чего начнём?</div>
        </div>
        <div className="dialog-body">
          <div className="template-list">
            {TEMPLATES.map((t) => (
              <button key={t.id} className="template state" onClick={() => { setTemplate(t.id); setStep(1); }}>
                <div className="tpl-icon"><Icon name={t.icon} filled /></div>
                <div className="grow"><div className="title-m">{t.title}</div><div className="body-s muted">{t.text}</div></div>
                <Icon name="chevron_right" />
              </button>
            ))}
          </div>
        </div>
        <div className="dialog-actions create-join">
          <div className="title-m">Уже есть приглашение?</div>
          <Button variant="tonal" icon="key" onClick={() => s.openDialog('joinGuild')}>Войти по приглашению</Button>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog onClose={onClose} size="sm">
      <div className="dialog-head centered">
        <div className="headline-s">Как назовём?</div>
        <div className="body-m muted">Придумайте название и выберите значок — их можно изменить позже.</div>
      </div>
      <div className="dialog-body">
        <div className="center"><IconPicker value={icon} onChange={setIcon} fallback={<GuildIcon guild={{ name, color }} size={96} />} /></div>
        <TextField label="Название сообщества" value={name} onChange={setName} maxLength={64} autoFocus onKeyDown={(e) => e.key === 'Enter' && name.trim() && create()} />
        <div className="label-l">Цвет</div>
        <div className="color-row">
          {GUILD_COLORS.map((c) => <button key={c} className={'color-dot' + (c === color ? ' selected' : '')} style={{ background: c }} onClick={() => setColor(c)}>{c === color && <Icon name="check" size={18} />}</button>)}
        </div>
      </div>
      <div className="dialog-actions">
        <Button variant="text" onClick={() => setStep(0)}>Назад</Button>
        <span className="grow" />
        <Button icon="rocket_launch" loading={loading} disabled={!name.trim()} onClick={create}>Создать</Button>
      </div>
    </Dialog>
  );
}

function JoinGuildDialog({ onClose }) {
  const s = useStore();
  const [code, setCode] = useState('');
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setInfo(null);
    setError('');
    const c = code.trim();
    if (c.length < 6) return;
    const t = setTimeout(() => rpc('invite:info', { code: c }).then(setInfo).catch((e) => setError(e.message)), 350);
    return () => clearTimeout(t);
  }, [code]);

  const join = async () => {
    setLoading(true);
    try {
      const r = await rpc('guild:join', { code: code.trim() });
      onClose();
      setTimeout(() => s.goGuild(r.guildId), 80);
    } catch (e) { setError(e.message); setLoading(false); }
  };

  return (
    <Dialog onClose={onClose} size="sm">
      <div className="dialog-head centered">
        <div className="hero-shape shape-cookie"><Icon name="key" filled size={40} /></div>
        <div className="headline-s">Вход по приглашению</div>
        <div className="body-m muted">Вставьте код или весь текст приглашения, который вам прислали.</div>
      </div>
      <div className="dialog-body">
        <TextField label="Код приглашения" value={code} onChange={setCode} autoFocus lead="key" placeholder="например, hTKzmak9" error={error} onKeyDown={(e) => e.key === 'Enter' && info && join()} />
        {info && (
          <div className="invite-preview">
            <GuildIcon guild={info.guild} size={56} />
            <div className="grow">
              <div className="title-l ellipsis">{info.guild.name}</div>
              <div className="row body-s muted">
                <span className="dot online" /> {info.onlineCount} в сети
                <span className="dot" /> {info.memberCount} {plural(info.memberCount, 'участник', 'участника', 'участников')}
              </div>
            </div>
          </div>
        )}
      </div>
      <div className="dialog-actions">
        <Button variant="text" onClick={onClose}>Отмена</Button>
        <Button icon="login" loading={loading} disabled={!info || info.joined} onClick={join}>{info?.joined ? 'Вы уже внутри' : 'Войти'}</Button>
      </div>
    </Dialog>
  );
}

function InviteDialog({ guildId, onClose }) {
  const s = useStore();
  const guild = s.guilds[guildId];
  const [code, setCode] = useState(null);
  const [copied, setCopied] = useState(false);
  const [friendsQ, setFriendsQ] = useState('');
  const [sentTo, setSentTo] = useState({});
  useEffect(() => { rpc('invite:create', { guildId }).then((r) => setCode(r.code)).catch((e) => s.snack(e.message)); }, [guildId]);
  const address = s.server?.hosted ? (s.server.addresses?.[0] || getBaseUrl()) : getBaseUrl();
  const friends = Object.entries(s.friends).filter(([id, st]) => st === 'accepted' && !guild?.members.some((m) => m.userId === id))
    .map(([id]) => s.users[id]).filter((u) => u && (!friendsQ || u.displayName.toLowerCase().includes(friendsQ.toLowerCase())));

  const inviteText = code ? `Залетай в «${guild?.name}» в MessangeGo!\nАдрес сервера: ${address}\nКод приглашения: ${code}` : '';
  const sendToFriend = async (u) => {
    try {
      const ch = await rpc('dm:open', { userId: u.id });
      await rpc('message:send', { channelId: ch.id, content: inviteText });
      setSentTo((x) => ({ ...x, [u.id]: true }));
    } catch (e) { s.snack(e.message); }
  };
  if (!guild) return null;
  return (
    <Dialog onClose={onClose} size="sm">
      <div className="dialog-head">
        <div className="row">
          <div className="headline-s grow">Позвать в «{guild.name}»</div>
          <IconButton icon="close" onClick={onClose} />
        </div>
      </div>
      <div className="dialog-body">
        {friends.length > 0 && (
          <>
            <div className="search"><Icon name="search" /><input placeholder="Найти в контактах" value={friendsQ} onChange={(e) => setFriendsQ(e.target.value)} /></div>
            <div className="invite-friends">
              {friends.map((u) => (
                <div key={u.id} className="row invite-friend">
                  <Avatar user={u} size={36} presence={s.presence[u.id] || 'offline'} ring="var(--md-sys-color-surface-container-high)" />
                  <span className="grow body-l ellipsis">{u.displayName}</span>
                  <Button size="sm" variant={sentTo[u.id] ? 'outlined' : 'tonal'} disabled={sentTo[u.id] || !code} onClick={() => sendToFriend(u)}>{sentTo[u.id] ? 'Отправлено' : 'Позвать'}</Button>
                </div>
              ))}
            </div>
            <div className="divider" />
          </>
        )}
        <div className="label-l">Код приглашения</div>
        <div className="invite-code">
          {code ? <span className="mono selectable">{code}</span> : <Spinner small />}
          <Button icon={copied ? 'check' : 'content_copy'} variant={copied ? 'tonal' : 'filled'} disabled={!code} onClick={() => { navigator.clipboard.writeText(inviteText); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>{copied ? 'Скопировано' : 'Копировать'}</Button>
        </div>
        <div className="card filled row body-s" style={{ alignItems: 'flex-start' }}>
          <Icon name="info" size={20} className="primary-text" />
          <span>Чтобы войти, нужно подключиться к тому же серверу MessangeGo: <b className="selectable">{address}</b>. Адрес уже есть в тексте приглашения.</span>
        </div>
      </div>
      <div className="dialog-actions"><Button variant="text" onClick={onClose}>Готово</Button></div>
    </Dialog>
  );
}

const GS_SECTIONS = [
  ['overview', 'tune', 'Основное', 'Название, значок, цвет', 'c1'],
  ['channels', 'forum', 'Комнаты', 'Порядок и названия', 'c5'],
  ['members', 'group', 'Участники', 'Люди и роли', 'c2'],
];

function GuildSettingsDialog({ guildId, onClose, section: initial }) {
  const s = useStore();
  const phone = usePhone();
  const guild = s.guilds[guildId];
  const [section, setSection] = useState(initial || (phone ? null : 'overview'));
  const [name, setName] = useState(guild?.name || '');
  const [description, setDescription] = useState(guild?.description || '');
  const [icon, setIcon] = useState(guild?.icon || null);
  const [color, setColor] = useState(guild?.color || GUILD_COLORS[0]);
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState('');
  if (!guild) return null;
  const isOwner = guild.ownerId === s.me.id;
  const dirty = name !== guild.name || description !== (guild.description || '') || icon !== (guild.icon || null) || color !== (guild.color || GUILD_COLORS[0]);

  const save = async () => {
    setSaving(true);
    try { await rpc('guild:update', { guildId, name, description, icon, color }); s.snack('Изменения сохранены', { icon: 'check' }); }
    catch (e) { s.snack(e.message); }
    finally { setSaving(false); }
  };

  const members = guild.members.map((m) => ({ ...m, user: s.users[m.userId] }))
    .filter((m) => !q || m.user?.displayName.toLowerCase().includes(q.toLowerCase()) || m.user?.username.toLowerCase().includes(q.toLowerCase()));

  return (
    <Dialog onClose={onClose} size="lg" className={'settings-dialog guild-settings' + (phone ? (section ? ' ph-section' : ' ph-nav') : '')}>
      {phone && !section && <div className="ph-settings-top"><IconButton icon="arrow_back" tip="Назад" onClick={onClose} /></div>}
      <div className="settings-layout">
        <nav className="settings-nav">
          <div className="sn-head gs-head"><GuildIcon guild={guild} size={48} className="shape-cookie" /><div className="grow" style={{ minWidth: 0 }}><div className="title-m ellipsis">{guild.name}</div><div className="body-s muted">{guild.members.length} {plural(guild.members.length, 'участник', 'участника', 'участников')}</div></div></div>
          <div className="sn-title display-s">Сообщество</div>
          {GS_SECTIONS.map(([id, ic, label, desc, c]) => (
            <button key={id} className={'set-item state' + (section === id ? ' selected' : '')} onClick={() => setSection(id)}>
              <span className={'set-ic ' + c}><Icon name={ic} filled /></span>
              <span className="grow" style={{ minWidth: 0 }}><span className="title-s">{label}</span><span className="body-s muted ellipsis">{desc}</span></span>
            </button>
          ))}
          <span className="grow" />
          {isOwner && <button className="set-item state danger" onClick={() => s.openDialog('confirm', { title: `Удалить «${guild.name}»?`, text: 'Сообщество, все комнаты и сообщения будут удалены безвозвратно.', confirm: 'Удалить', danger: true, icon: 'delete_forever', onConfirm: () => rpc('guild:delete', { guildId }) })}><span className="set-ic danger"><Icon name="delete" /></span><span className="title-s">Удалить сообщество</span></button>}
        </nav>
        <div className="settings-content">
          {section && <div className="row sc-head">{phone && <IconButton icon="arrow_back" tip="Назад" onClick={() => setSection(null)} />}<div className="headline-m grow">{GS_SECTIONS.find((x) => x[0] === section)?.[2]}</div>{!phone && <IconButton icon="close" tip="Закрыть (Esc)" onClick={onClose} />}</div>}
          {section === 'overview' && (
            <div className="col sc-body" style={{ gap: 20 }}>
              <div className="row" style={{ gap: 24, alignItems: 'flex-start' }}>
                <IconPicker value={icon} onChange={setIcon} fallback={<GuildIcon guild={{ name, color }} size={96} />} />
                <div className="col grow" style={{ gap: 16 }}>
                  <TextField label="Название" value={name} onChange={setName} maxLength={64} />
                  <TextField label="Описание" value={description} onChange={setDescription} maxLength={300} multiline />
                </div>
              </div>
              <div className="label-l">Цвет сообщества</div>
              <div className="color-row">
                {GUILD_COLORS.map((c) => <button key={c} className={'color-dot' + (c === color ? ' selected' : '')} style={{ background: c }} onClick={() => setColor(c)}>{c === color && <Icon name="check" size={18} />}</button>)}
              </div>
              <div className={'save-bar' + (dirty ? ' show' : '')}>
                <span className="body-m grow">Есть несохранённые изменения</span>
                <Button variant="text" onClick={() => { setName(guild.name); setDescription(guild.description || ''); setIcon(guild.icon || null); setColor(guild.color || GUILD_COLORS[0]); }}>Сбросить</Button>
                <Button loading={saving} disabled={!name.trim()} onClick={save}>Сохранить</Button>
              </div>
            </div>
          )}
          {section === 'channels' && (
            <div className="col sc-body">
              <Button variant="tonal" icon="add" onClick={() => s.openDialog('channel', { guildId })} style={{ alignSelf: 'flex-start' }}>Новая комната</Button>
              {[...guild.channels].sort((a, b) => a.position - b.position).map((c) => (
                <div key={c.id} className="settings-row">
                  <RoomIcon channel={c} size={40} />
                  <div className="grow"><div className="title-s">{roomParts(c.name).title}</div><div className="body-s muted">{c.category || 'Без категории'}{c.topic ? ' · ' + c.topic : ''}</div></div>
                  <IconButton icon="edit" size="sm" tip="Изменить" onClick={() => s.openDialog('channel', { guildId, channel: c })} />
                  <IconButton icon="delete" size="sm" tip="Удалить" onClick={() => s.openDialog('confirm', { title: `Удалить «${roomParts(c.name).title}»?`, text: 'Комната и её сообщения будут удалены.', confirm: 'Удалить', danger: true, icon: 'delete', onConfirm: () => rpc('channel:delete', { channelId: c.id }) })} />
                </div>
              ))}
            </div>
          )}
          {section === 'members' && (
            <div className="col sc-body">
              <div className="search"><Icon name="search" /><input placeholder="Поиск участников" value={q} onChange={(e) => setQ(e.target.value)} /></div>
              <div className="body-s muted">{guild.members.length} {plural(guild.members.length, 'участник', 'участника', 'участников')}</div>
              {members.map((m) => (
                <div key={m.userId} className="settings-row">
                  <Avatar user={m.user} size={36} />
                  <div className="grow"><div className="title-s">{m.user?.displayName}</div><div className="body-s muted">@{m.user?.username} · с {formatDate(m.joinedAt)}</div></div>
                  <span className={'role-chip role-' + m.role}><Icon name={m.role === 'owner' ? 'star' : m.role === 'admin' ? 'shield' : 'person'} filled size={14} />{m.role === 'owner' ? 'Автор' : m.role === 'admin' ? 'Модер' : 'Участник'}</span>
                  {m.userId !== s.me.id && <IconButton icon="more_vert" size="sm" onClick={(e) => memberMenu(e, guild, m.userId)} />}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}

function ChannelDialog({ guildId, channel, category: initialCat, type: initialType, onClose }) {
  const s = useStore();
  const guild = s.guilds[guildId];
  const editing = !!channel;
  const [type, setType] = useState(channel?.type || initialType || 'text');
  const [name, setName] = useState(channel?.name || '');
  const [topic, setTopic] = useState(channel?.topic || '');
  const [category, setCategory] = useState(channel?.category ?? initialCat ?? '');
  const [loading, setLoading] = useState(false);
  const cats = useMemo(() => [...new Set(guild?.channels.map((c) => c.category).filter(Boolean))], [guild]);

  const submit = async () => {
    setLoading(true);
    try {
      if (editing) await rpc('channel:update', { channelId: channel.id, name, topic, category });
      else {
        const c = await rpc('channel:create', { guildId, type, name, topic, category: category || (type === 'voice' ? 'Эфир' : 'Разговоры') });
        if (c.type === 'text') setTimeout(() => s.goGuild(guildId, c.id), 50);
      }
      onClose();
    } catch (e) { s.snack(e.message); setLoading(false); }
  };

  return (
    <Dialog onClose={onClose} size="sm">
      <div className="dialog-head">
        <div className="headline-s">{editing ? 'Комната' : 'Новая комната'}</div>
      </div>
      <div className="dialog-body">
        {!editing && (
          <div className="type-choice">
            {[['text', 'forum', 'Для переписки', 'Сообщения, фото, реакции и файлы'], ['voice', 'graphic_eq', 'Эфир', 'Заходите и говорите голосом, когда удобно']].map(([id, ic, t, d]) => (
              <button key={id} className={'choice state' + (type === id ? ' selected' : '')} onClick={() => setType(id)}>
                <div className="choice-icon"><Icon name={ic} filled /></div>
                <div className="grow"><div className="title-s">{t}</div><div className="body-s muted">{d}</div></div>
                <Icon name={type === id ? 'radio_button_checked' : 'radio_button_unchecked'} className={type === id ? 'primary-text' : ''} />
              </button>
            ))}
          </div>
        )}
        <div className="row" style={{ gap: 14 }}>
          <RoomIcon channel={{ name, type }} size={56} />
          <TextField className="grow" label="Название" value={name} onChange={setName} maxLength={48} autoFocus onKeyDown={(e) => e.key === 'Enter' && name.trim() && submit()} />
        </div>
        <div className="room-emoji-row">
          {(type === 'voice' ? VOICE_EMOJI : ROOM_EMOJI).map((em) => (
            <button key={em} type="button" className={'ep-emoji state' + (roomParts(name).emoji === em ? ' picked' : '')} onClick={() => setName(em + ' ' + roomParts(name).title)}>{em}</button>
          ))}
        </div>
        {type === 'text' && <TextField label="Описание" value={topic} onChange={setTopic} maxLength={300} />}
        <TextField label="Раздел" value={category} onChange={setCategory} maxLength={48} lead="folder" list="mg-cats" />
        <datalist id="mg-cats">{cats.map((c) => <option key={c} value={c} />)}</datalist>
      </div>
      <div className="dialog-actions">
        <Button variant="text" onClick={onClose}>Отмена</Button>
        <Button loading={loading} disabled={!name.trim()} onClick={submit}>{editing ? 'Сохранить' : 'Создать'}</Button>
      </div>
    </Dialog>
  );
}

function NewDmDialog({ onClose }) {
  const s = useStore();
  const [q, setQ] = useState('');
  const friends = Object.entries(s.friends).filter(([, st]) => st === 'accepted').map(([id]) => s.users[id])
    .filter((u) => u && (!q || u.displayName.toLowerCase().includes(q.toLowerCase()) || u.username.toLowerCase().includes(q.toLowerCase())));
  return (
    <Dialog onClose={onClose} size="sm">
      <div className="dialog-head">
        <div className="row"><div className="headline-s grow">Новый чат</div><IconButton icon="close" onClick={onClose} /></div>
        <div className="search"><Icon name="search" /><input autoFocus placeholder="Кому напишем? Ник или имя" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      <div className="dialog-body" style={{ paddingBottom: 24 }}>
        {!q && (
          <button className="list-item state new-channel-item" onClick={() => s.openDialog('channel-bc')}>
            <span className="nci-ic shape-cookie"><Icon name="campaign" filled /></span>
            <div className="li-text"><span className="li-head">Создать канал</span><span className="li-sup">Публикуйте посты для подписчиков</span></div>
          </button>
        )}
        {friends.map((u) => (
          <button key={u.id} className="list-item state" onClick={() => s.openDm(u.id)}>
            <Avatar user={u} size={40} presence={s.presence[u.id] || 'offline'} ring="var(--md-sys-color-surface-container-high)" />
            <div className="li-text"><span className="li-head">{u.displayName}</span><span className="li-sup">@{u.username}</span></div>
          </button>
        ))}
        <PeopleResults q={q} exclude={friends.map((u) => u.id)} title={friends.length ? 'Другие люди' : 'Люди в MessangeGo'} onPick={(u) => { s.openDm(u.id); onClose(); }} />
        {!friends.length && (
          <div className="empty-state">
            <div className="es-art shape-cookie"><Icon name="person_search" /></div>
            <div className="body-m">{q ? 'Никого не найдено' : 'Контактов пока нет. Добавьте кого-нибудь по имени пользователя.'}</div>
            {!q && <Button variant="tonal" icon="person_add" onClick={() => { s.goContacts('add'); onClose(); }}>Добавить контакт</Button>}
          </div>
        )}
      </div>
    </Dialog>
  );
}
