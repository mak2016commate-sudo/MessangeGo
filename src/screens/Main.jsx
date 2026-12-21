import { useMemo, useState, useEffect } from 'react';
import { useStore } from '../lib/store.js';
import { useVoice, joinVoice, leaveVoice, toggleMute, toggleDeafen } from '../lib/voice.js';
import { rpc } from '../lib/api.js';
import { Avatar, Button, GuildIcon, Icon, IconButton, Tip, useMenu, PRESENCE_LABEL, TextField, Flag } from '../components/ui.jsx';
import { ChatView } from './Chat.jsx';
import { DialogHost, PopoutHost, openProfile, statusMenuItems } from './Dialogs.jsx';
import { formatDate, plural } from '../lib/format.jsx';
import { roomParts, previewText, shortTime } from '../lib/rooms.js';
import { countryByCode } from '../lib/countries.js';
import { UserName, PlusFrame } from '../components/plus.jsx';
import { PeopleResults } from '../components/people.jsx';
import { usePhone, PhoneBack } from '../lib/phone.jsx';
import { personActions, channelActions } from '../lib/chatActions.js';
import { ChannelAvatar, ChannelResults } from '../components/channels.jsx';

const EMPTY = [];
const ROLE_ORDER = { owner: 0, admin: 1, member: 2 };

export function RoomIcon({ channel, size = 44, className = '' }) {
  const { emoji } = roomParts(channel?.name);
  return (
    <div className={'room-icon ' + (channel?.type === 'voice' ? 'voice ' : '') + className} style={{ width: size, height: size, fontSize: size * 0.48 }}>
      {emoji ? <span className="emoji">{emoji}</span> : <Icon name={channel?.type === 'voice' ? 'graphic_eq' : 'forum'} filled size={size * 0.5} />}
    </div>
  );
}

function navOf(view) {
  if (view.type === 'guild' || view.type === 'spaces') return 'spaces';
  if (view.type === 'contacts') return 'contacts';
  return 'chats';
}

export function MainApp() {
  const view = useStore((s) => s.view);
  const guild = useStore((s) => (s.view.type === 'guild' ? s.guilds[s.view.guildId] : null));
  const channel = useStore((s) => (s.view.channelId ? s.channelById(s.view.channelId) : null));
  const showMembers = useStore((s) => s.showMembers);
  const nav = navOf(view);
  const phone = usePhone();
  const detailOpen = phone && (nav === 'chats' ? !!channel : nav === 'contacts' ? !!view.userId : !!(guild && channel));

  // Телефон: системная кнопка/жест «назад» закрывает открытый экран
  useEffect(() => {
    if (!phone || !detailOpen) return;
    history.pushState({ mgDetail: 1 }, '');
    const onPop = () => useStore.getState().closeDetail();
    window.addEventListener('popstate', onPop);
    return () => { window.removeEventListener('popstate', onPop); if (history.state?.mgDetail) history.back(); };
  }, [phone, detailOpen]);

  useEffect(() => {
    const onFocus = () => { const s = useStore.getState(); if (s.view.channelId) s.markRead(s.view.channelId); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  let pane;
  if (nav === 'chats') pane = <ChatsPane />;
  else if (nav === 'contacts') pane = <ContactsPane />;
  else if (guild) pane = <SpacePane guild={guild} key={guild.id} />;
  else pane = <SpacesPane />;

  let main;
  let side = null;
  if (nav === 'chats') {
    if (channel) {
      main = <ChatView channel={channel} key={channel.id} />;
      if (showMembers && channel.type !== 'broadcast') side = <DmProfilePanel userId={channel.recipients?.[0]} />;
    } else main = <ChatsEmpty />;
  } else if (nav === 'contacts') {
    main = view.userId === 'add' ? <AddContact /> : view.userId ? <ContactPage userId={view.userId} key={view.userId} /> : <ContactsEmpty />;
  } else if (guild) {
    if (!channel) main = <NoRooms guild={guild} />;
    else if (channel.type === 'voice') main = <VoiceStage channel={channel} guild={guild} key={channel.id} />;
    else {
      main = <ChatView channel={channel} guild={guild} key={channel.id} />;
      if (showMembers) side = <MembersPanel guild={guild} />;
    }
  } else main = <SpacesEmpty />;

  if (phone) {
    return (
      <div className={'shell phone-shell' + (detailOpen ? ' detail-open' : '')}>
        <section className="list-pane" key={nav} aria-hidden={detailOpen}>
          {pane}
          <VoiceDock />
        </section>
        {!detailOpen && <PhoneFab nav={nav} />}
        {!detailOpen && <BottomBar nav={nav} />}
        {detailOpen && <main className="detail-pane phone-detail" key={'d' + (channel?.id || view.userId)}>{main}</main>}
        {detailOpen && side && <aside className="info-sheet phone-sheet">{side}</aside>}
        <DialogHost />
        <PopoutHost />
      </div>
    );
  }

  return (
    <div className="shell">
      <TitleBar />
      <div className="shell-body">
        <NavRail nav={nav} />
        <section className="list-pane" key={nav}>
          {pane}
          <VoiceDock />
        </section>
        <main className="detail-pane">{main}</main>
        {side && <aside className="info-sheet">{side}</aside>}
      </div>
      <DialogHost />
      <PopoutHost />
    </div>
  );
}

function TitleBar() {
  const connection = useStore((s) => s.connection);
  const server = useStore((s) => s.server);
  return (
    <div className="titlebar">
      <div className="tb-logo shape-cookie"><span className="tb-logo-dot" /></div>
      <span className="tb-word">Messange<b>Go</b></span>
      {server?.hosted && <span className="tb-chip label-m"><Icon name="dns" size={14} />Сервер на этом ПК</span>}
      {connection !== 'connected' && <span className="tb-chip warn label-m"><span className="spinner sm" />Переподключение…</span>}
    </div>
  );
}

/* ───────────────────────── Навигационная рейка ───────────────────────── */
function NavRail({ nav }) {
  const s = useStore();
  const openMenu = useMenu((m) => m.open);
  const dmUnread = Object.keys(s.dms).reduce((n, id) => n + (s.unreadCounts[id] ? 1 : 0), 0);
  const spaceUnread = Object.values(s.guilds).some((g) => g.channels.some((c) => c.type === 'text' && s.unreadCounts[c.id]));
  const spaceLive = Object.values(s.guilds).some((g) => g.channels.some((c) => s.voice[c.id]?.length));
  const requests = Object.values(s.friends).filter((f) => f === 'incoming').length;
  const presence = s.presence[s.me.id];
  const status = s.me.status === 'invisible' ? 'offline' : (presence || s.me.status);

  const fab = nav === 'chats'
    ? { icon: 'edit_square', tip: 'Новый чат', onClick: () => s.openDialog('newDm') }
    : nav === 'spaces'
      ? { icon: 'add', tip: 'Создать сообщество', onClick: () => s.openDialog('createGuild') }
      : { icon: 'person_add', tip: 'Добавить контакт', onClick: () => s.goContacts('add') };

  const items = [
    { id: 'chats', icon: 'chat_bubble', label: 'Чаты', badge: dmUnread, onClick: () => s.goHome(s.view.type === 'home' ? s.view.channelId : (JSON.parse(localStorage.getItem('mg.lastDm') || 'null'))) },
    { id: 'spaces', icon: 'diversity_2', label: 'Сообщества', dot: spaceUnread, live: spaceLive, onClick: () => { const last = localStorage.getItem('mg.lastSpace'); if (nav !== 'spaces' && last && s.guilds[last]) s.goGuild(last); else s.goSpaces(); } },
    { id: 'contacts', icon: 'contacts', label: 'Контакты', badge: requests, onClick: () => s.goContacts() },
  ];

  return (
    <nav className="nav-rail">
      <Tip text={fab.tip} side="right"><button className="rail-fab state" onClick={fab.onClick}><Icon name={fab.icon} filled /></button></Tip>
      <div className="rail-dest">
        {items.map((it) => (
          <button key={it.id} className={'rail-item state-none' + (nav === it.id ? ' active' : '')} onClick={it.onClick}>
            <span className="rail-ind">
              <Icon name={it.icon} filled={nav === it.id} />
              {it.badge > 0 && <span className="badge rail-badge">{it.badge > 99 ? '99+' : it.badge}</span>}
              {!it.badge && it.dot && <span className="rail-dot" />}
              {it.live && <span className="rail-live" />}
            </span>
            <span className="rail-label">{it.label}</span>
          </button>
        ))}
      </div>
      <span className="grow" />
      <IconButton icon="settings" tip="Настройки" tipSide="right" onClick={() => s.openDialog('settings')} />
      <button className="rail-me" onClick={(e) => openMenu(e, [
        ...statusMenuItems(),
        'sep',
        { icon: 'settings', label: 'Настройки', onClick: () => s.openDialog('settings') },
      ], { atCursor: false })}>
        <Avatar user={s.me} size={44} presence={status} ring="var(--md-sys-color-surface-container)" />
      </button>
    </nav>
  );
}

/* ───────────────────────── Телефон: нижняя панель и FAB ───────────────────────── */
function useNavItems(nav) {
  const s = useStore();
  const dmUnread = Object.keys(s.dms).reduce((n, id) => n + (s.unreadCounts[id] ? 1 : 0), 0);
  const spaceUnread = Object.values(s.guilds).some((g) => g.channels.some((c) => c.type === 'text' && s.unreadCounts[c.id]));
  const spaceLive = Object.values(s.guilds).some((g) => g.channels.some((c) => s.voice[c.id]?.length));
  const requests = Object.values(s.friends).filter((f) => f === 'incoming').length;
  return [
    { id: 'chats', icon: 'chat_bubble', label: 'Чаты', badge: dmUnread, onClick: () => s.goHome(null) },
    { id: 'spaces', icon: 'diversity_2', label: 'Сообщества', dot: spaceUnread, live: spaceLive, onClick: () => { if (nav === 'spaces' && s.view.type === 'guild') s.goSpaces(); else { const last = localStorage.getItem('mg.lastSpace'); if (nav !== 'spaces' && last && s.guilds[last]) s.goGuild(last); else s.goSpaces(); } } },
    { id: 'contacts', icon: 'contacts', label: 'Контакты', badge: requests, onClick: () => s.goContacts() },
  ];
}

function BottomBar({ nav }) {
  const s = useStore();
  const items = useNavItems(nav);
  const presence = s.presence[s.me.id];
  const status = s.me.status === 'invisible' ? 'offline' : (presence || s.me.status);
  return (
    <nav className="bottom-bar">
      {items.map((it) => (
        <button key={it.id} className={'bb-item' + (nav === it.id ? ' active' : '')} onClick={it.onClick}>
          <span className="bb-ind">
            <Icon name={it.icon} filled={nav === it.id} />
            {it.badge > 0 && <span className="badge rail-badge">{it.badge > 99 ? '99+' : it.badge}</span>}
            {!it.badge && it.dot && <span className="rail-dot" />}
            {it.live && <span className="rail-live" />}
          </span>
          <span className="bb-label">{it.label}</span>
        </button>
      ))}
      <button className="bb-item" onClick={() => s.openDialog('settings')}>
        <span className="bb-ind bb-me"><Avatar user={s.me} size={28} presence={status} ring="var(--md-sys-color-surface-container)" /></span>
        <span className="bb-label">Профиль</span>
      </button>
    </nav>
  );
}

function PhoneFab({ nav }) {
  const s = useStore();
  if (nav === 'spaces' && s.view.type === 'guild') return null;
  const fab = nav === 'chats'
    ? { icon: 'edit_square', label: 'Новый чат', onClick: () => s.openDialog('newDm') }
    : nav === 'spaces'
      ? { icon: 'add', label: 'Сообщество', onClick: () => s.openDialog('createGuild') }
      : { icon: 'person_add', label: 'Добавить', onClick: () => s.goContacts('add') };
  return <button className="phone-fab state" onClick={fab.onClick}><Icon name={fab.icon} filled /><span>{fab.label}</span></button>;
}

function PaneHeader({ title, children, sub }) {
  return (
    <div className="pane-head">
      <div className="row">
        <div className="display-s grow pane-title">{title}</div>
        {children}
      </div>
      {sub}
    </div>
  );
}

function SearchBar({ value, onChange, placeholder }) {
  return (
    <div className="pane-search">
      <Icon name="search" />
      <input placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
      {value && <IconButton icon="close" size="xs" onClick={() => onChange('')} />}
    </div>
  );
}

/* ───────────────────────── Чаты ───────────────────────── */
function typingOthers(typing, meId) {
  return Object.keys(typing || {}).filter((id) => id !== meId);
}

function ChatsPane() {
  const s = useStore();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  // личные чаты и каналы вместе; закреплённые — сверху (в порядке закрепления), остальные — по последнему сообщению
  const dms = useMemo(() => [...Object.values(s.dms), ...Object.values(s.bchannels)]
    .filter((d) => d.type === 'broadcast' || d.lastMessageId || s.previews[d.id] || d.id === s.view.channelId)
    .sort((a, b) => {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      if (a.pinned && b.pinned) return a.pinned - b.pinned;
      return (s.previews[b.id]?.id || b.lastMessageId || b.id) > (s.previews[a.id]?.id || a.lastMessageId || a.id) ? 1 : -1;
    }), [s.dms, s.bchannels, s.previews, s.view.channelId]);
  const archivedCount = dms.filter((d) => d.archived).length;
  const list = dms.filter((d) => {
    if (!!d.archived !== (filter === 'archive')) return false;
    if (d.type === 'broadcast') {
      if (q && !(d.name.toLowerCase().includes(q.toLowerCase()) || d.handle?.toLowerCase().includes(q.toLowerCase().replace(/^@/, '')))) return false;
      if (filter === 'unread') return s.unreadCounts[d.id] > 0;
      return filter !== 'online';
    }
    const u = s.users[d.recipients?.[0]];
    if (q && !(u && (u.displayName.toLowerCase().includes(q.toLowerCase()) || u.username.toLowerCase().includes(q.toLowerCase())))) return false;
    if (filter === 'unread') return s.unreadCounts[d.id] > 0;
    if (filter === 'online') return (s.presence[u?.id] || 'offline') !== 'offline';
    return true;
  });

  return (
    <div className="pane-scroll">
      <PaneHeader title="Чаты" />
      <SearchBar value={q} onChange={setQ} placeholder="Поиск по чатам и людям" />
      <div className="pane-chips">
        {[['all', 'Все'], ['unread', 'Непрочитанные'], ['online', 'В сети']].map(([id, label]) => (
          <button key={id} className={'chip state' + (filter === id ? ' selected' : '')} onClick={() => setFilter(id)}>
            {filter === id && <Icon name="check" size={18} />}{label}
          </button>
        ))}
      </div>
      <div className="conv-list">
        {filter === 'archive' ? (
          <button className="conv-row archive-row state" onClick={() => setFilter('all')}>
            <span className="ar-ic"><Icon name="arrow_back" /></span><span className="title-s grow">Архив</span><span className="body-s muted">{archivedCount}</span>
          </button>
        ) : archivedCount > 0 && !q && (
          <button className="conv-row archive-row state" onClick={() => setFilter('archive')}>
            <span className="ar-ic"><Icon name="archive" /></span>
            <span className="grow conv-text"><span className="title-s">Архив</span><span className="body-s muted ellipsis">{archivedCount} {plural(archivedCount, 'чат', 'чата', 'чатов')}</span></span>
            {dms.some((d) => d.archived && s.unreadCounts[d.id]) && <span className="count-badge muted-badge">{dms.filter((d) => d.archived && s.unreadCounts[d.id]).length}</span>}
          </button>
        )}
        {list.map((d) => (d.type === 'broadcast' ? <BroadcastRow key={d.id} ch={d} /> : <ConversationRow key={d.id} dm={d} />))}
        <PeopleResults q={q} exclude={list.map((d) => d.recipients?.[0])} onPick={(u) => { s.openDm(u.id); setQ(''); }} />
        <ChannelResults q={q} />
        {!list.length && !(filter === 'all' && archivedCount && !q) && (
          <div className="pane-empty">
            <div className="pe-art shape-cookie"><Icon name={q || filter !== 'all' ? 'search_off' : 'forum'} filled /></div>
            <div className="title-m">{q ? 'Таких чатов нет' : filter === 'archive' ? 'Архив пуст' : filter !== 'all' ? 'Ничего не найдено' : 'Пока нет чатов'}</div>
            <div className="body-m muted">{q ? 'Если человек есть в MessangeGo, он появится выше — ищите по нику или имени (от 2 букв).' : filter !== 'all' ? 'Попробуйте другой фильтр.' : 'Начните разговор с кем-нибудь из контактов.'}</div>
            {!q && filter === 'all' && <Button variant="tonal" icon="edit_square" onClick={() => s.openDialog('newDm')}>Новый чат</Button>}
          </div>
        )}
      </div>
    </div>
  );
}

/* Строка канала MessangeGo в списке чатов */
function BroadcastRow({ ch }) {
  const preview = useStore((s) => s.previews[ch.id]);
  const unread = useStore((s) => s.unreadCounts[ch.id] || 0);
  const selected = useStore((s) => s.view.channelId === ch.id);
  const goHome = useStore((s) => s.goHome);
  const openMenu = useMenu((m) => m.open);
  const text = preview ? (preview.content || (preview.hasAttachments ? '📎 Вложение' : '')) : (ch.topic || 'Постов пока нет');
  return (
    <button className={`conv-row state ${selected ? 'selected' : ''} ${unread ? 'unread' : ''}`} onClick={() => goHome(ch.id)}
      onContextMenu={(e) => { e.preventDefault(); openMenu(e, channelActions(ch)); }}>
      <ChannelAvatar channel={ch} size={52} />
      <div className="grow conv-text">
        <div className="row conv-top">
          <span className="conv-name grow ellipsis"><Icon name="campaign" size={16} className="conv-kind" />{ch.name}</span>
          {ch.pinned > 0 && <Icon name="keep" size={16} className="conv-pin" />}
          <span className="conv-time">{shortTime(preview?.createdAt)}</span>
        </div>
        <div className="row conv-bottom">
          <span className="conv-preview grow ellipsis">{text}</span>
          {unread > 0 && <span className="count-badge">{unread > 99 ? '99+' : unread}</span>}
        </div>
      </div>
    </button>
  );
}

function ConversationRow({ dm }) {
  const uid = dm.recipients?.[0];
  const u = useStore((s) => s.users[uid]);
  const p = useStore((s) => s.presence[uid] || 'offline');
  const preview = useStore((s) => s.previews[dm.id]);
  const unread = useStore((s) => s.unreadCounts[dm.id] || 0);
  const selected = useStore((s) => s.view.channelId === dm.id);
  const typing = useStore((s) => s.typing[dm.id]);
  const meId = useStore((s) => s.me.id);
  const users = useStore((s) => s.users);
  const inCall = useStore((s) => (s.voice[dm.id] || EMPTY).length > 0);
  const goHome = useStore((s) => s.goHome);
  const openMenu = useMenu((m) => m.open);
  const typers = typingOthers(typing, meId);
  return (
    <button className={`conv-row state ${selected ? 'selected' : ''} ${unread ? 'unread' : ''}`} onClick={() => { goHome(dm.id); localStorage.setItem('mg.lastDm', JSON.stringify(dm.id)); }}
      onContextMenu={(e) => { e.preventDefault(); openMenu(e, personActions(uid, dm)); }}>
      <Avatar user={u} size={52} presence={p} />
      <div className="grow conv-text">
        <div className="row conv-top">
          <UserName user={u} className="conv-name grow" badgeSize={15} />
          {dm.pinned > 0 && <Icon name="keep" size={16} className="conv-pin" />}
          <span className="conv-time">{shortTime(preview?.createdAt)}</span>
        </div>
        <div className="row conv-bottom">
          {typers.length ? <span className="conv-typing grow ellipsis">печатает<span className="mini-dots"><i /><i /><i /></span></span>
            : inCall ? <span className="conv-call grow ellipsis"><Icon name="call" filled size={16} />Идёт звонок</span>
              : <span className="conv-preview grow ellipsis">{previewText(preview, users, meId, false) || (u?.customStatus || 'Новый чат')}</span>}
          {unread > 0 && <span className="count-badge">{unread > 99 ? '99+' : unread}</span>}
        </div>
      </div>
    </button>
  );
}

function ChatsEmpty() {
  const openDialog = useStore((s) => s.openDialog);
  const goContacts = useStore((s) => s.goContacts);
  const me = useStore((s) => s.me);
  return (
    <div className="detail-empty">
      <div className="de-art">
        <div className="de-blob b1 shape-cookie" />
        <div className="de-blob b2 shape-flower" />
        <div className="de-bubble l"><span /><span /><span /></div>
        <div className="de-bubble r"><Icon name="favorite" filled size={18} /></div>
      </div>
      <div className="display-s">Привет, {me.displayName.split(' ')[0]}!</div>
      <div className="body-l muted">Выберите чат слева или начните новый разговор.</div>
      <div className="row de-actions">
        <Button icon="edit_square" onClick={() => openDialog('newDm')}>Новый чат</Button>
        <Button variant="tonal" icon="campaign" onClick={() => openDialog('channel-bc')}>Создать канал</Button>
        <Button variant="tonal" icon="person_add" onClick={() => goContacts('add')}>Добавить контакт</Button>
      </div>
    </div>
  );
}

/* ───────────────────────── Сообщества ───────────────────────── */
function SpacesPane() {
  const s = useStore();
  const [q, setQ] = useState('');
  const list = s.guildOrder.map((id) => s.guilds[id]).filter((g) => g && (!q || g.name.toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="pane-scroll">
      <PaneHeader title="Сообщества" />
      <SearchBar value={q} onChange={setQ} placeholder="Найти сообщество" />
      <div className="space-cards">
        {list.map((g) => <SpaceCard key={g.id} guild={g} />)}
        <div className="space-actions">
          <button className="space-new state" onClick={() => s.openDialog('createGuild')}>
            <span className="sn-icon shape-flower"><Icon name="add" /></span>
            <span className="title-s">Создать</span>
          </button>
          <button className="space-new state" onClick={() => s.openDialog('joinGuild')}>
            <span className="sn-icon shape-cookie t"><Icon name="key" /></span>
            <span className="title-s">По приглашению</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function SpaceCard({ guild }) {
  const s = useStore();
  const unread = guild.channels.reduce((n, c) => n + (c.type === 'text' ? (s.unreadCounts[c.id] || 0) : 0), 0);
  const online = guild.members.filter((m) => (s.presence[m.userId] || 'offline') !== 'offline').length;
  const live = guild.channels.flatMap((c) => s.voice[c.id] || []);
  return (
    <button className="space-card state" style={{ '--gc': guild.color || 'var(--md-sys-color-primary)' }} onClick={() => { s.goGuild(guild.id); localStorage.setItem('mg.lastSpace', guild.id); }}>
      <div className="sc-icon shape-cookie"><GuildIcon guild={guild} size={56} /></div>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="title-m ellipsis">{guild.name}</div>
        <div className="body-s muted row" style={{ gap: 6 }}>
          <span className="dot online" />{online} в сети · {guild.members.length} {plural(guild.members.length, 'участник', 'участника', 'участников')}
        </div>
        {live.length > 0 && (
          <div className="sc-live">
            <div className="stack">{live.slice(0, 4).map((m) => <Avatar key={m.userId} user={s.users[m.userId]} size={22} />)}</div>
            <span className="label-m">в эфире</span>
          </div>
        )}
      </div>
      {unread > 0 && <span className="count-badge">{unread > 99 ? '99+' : unread}</span>}
    </button>
  );
}

function SpacesEmpty() {
  const openDialog = useStore((s) => s.openDialog);
  return (
    <div className="detail-empty">
      <div className="de-art spaces">
        <div className="de-blob b1 shape-flower" />
        <div className="de-orbit"><span /><span /><span /></div>
        <div className="de-center shape-cookie"><Icon name="diversity_2" filled size={44} /></div>
      </div>
      <div className="display-s">Сообщества</div>
      <div className="body-l muted" style={{ maxWidth: 440 }}>Место для своей компании: тематические комнаты для переписки и эфир, где можно просто поговорить голосом.</div>
      <div className="row de-actions">
        <Button icon="add" onClick={() => openDialog('createGuild')}>Создать сообщество</Button>
        <Button variant="tonal" icon="key" onClick={() => openDialog('joinGuild')}>Войти по приглашению</Button>
      </div>
    </div>
  );
}

function SpacePane({ guild }) {
  const s = useStore();
  const openMenu = useMenu((m) => m.open);
  const me = guild.members.find((m) => m.userId === s.me.id);
  const admin = me && me.role !== 'member';
  const voiceChannel = useVoice((v) => v.channelId);
  const speaking = useVoice((v) => v.speaking);
  const online = guild.members.filter((m) => (s.presence[m.userId] || 'offline') !== 'offline').length;

  const sections = useMemo(() => {
    const map = new Map();
    for (const c of [...guild.channels].sort((a, b) => (a.type === b.type ? a.position - b.position : a.type === 'voice' ? 1 : -1))) {
      const cat = c.category || (c.type === 'voice' ? 'Эфир' : 'Разговоры');
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat).push(c);
    }
    return [...map];
  }, [guild.channels]);

  const leave = () => s.openDialog('confirm', { title: `Покинуть «${guild.name}»?`, text: 'Вернуться можно будет только по новому приглашению.', confirm: 'Покинуть', danger: true, icon: 'logout', onConfirm: () => rpc('guild:leave', { guildId: guild.id }) });
  const moreMenu = (e) => openMenu(e, [
    { icon: 'done_all', label: 'Отметить всё прочитанным', onClick: () => guild.channels.forEach((c) => s.markRead(c.id)) },
    admin && { icon: 'add_comment', label: 'Новая комната', onClick: () => s.openDialog('channel', { guildId: guild.id }) },
    admin && { icon: 'tune', label: 'Настройки сообщества', onClick: () => s.openDialog('guildSettings', { guildId: guild.id }) },
    { icon: 'content_copy', label: 'Копировать ID', onClick: () => navigator.clipboard.writeText(guild.id) },
    me?.role !== 'owner' && 'sep',
    me?.role !== 'owner' && { icon: 'logout', label: 'Покинуть сообщество', danger: true, onClick: leave },
  ], { alignRight: true });

  const roomMenu = (e, c) => openMenu(e, [
    c.type === 'text' && { icon: 'done_all', label: 'Отметить прочитанным', onClick: () => s.markRead(c.id) },
    admin && { icon: 'edit', label: 'Изменить комнату', onClick: () => s.openDialog('channel', { guildId: guild.id, channel: c }) },
    { icon: 'content_copy', label: 'Копировать ID', onClick: () => navigator.clipboard.writeText(c.id) },
    admin && 'sep',
    admin && { icon: 'delete', label: 'Удалить комнату', danger: true, onClick: () => s.openDialog('confirm', { title: `Удалить «${roomParts(c.name).title}»?`, text: 'Все сообщения комнаты будут удалены навсегда.', confirm: 'Удалить', danger: true, icon: 'delete', onConfirm: () => rpc('channel:delete', { channelId: c.id }) }) },
  ]);

  const openRoom = (c) => {
    s.goGuild(guild.id, c.id);
    if (c.type === 'voice' && voiceChannel !== c.id) joinVoice(c.id);
  };

  return (
    <div className="pane-scroll">
      <div className="space-hero" style={{ '--gc': guild.color || 'var(--md-sys-color-primary)' }}>
        <div className="row sh-bar">
          <IconButton icon="arrow_back" tip="Все сообщества" onClick={() => s.goSpaces()} />
          <span className="grow" />
          <IconButton icon="more_vert" tip="Ещё" onClick={moreMenu} />
        </div>
        <div className="sh-icon shape-cookie"><GuildIcon guild={guild} size={76} /></div>
        <div className="headline-s sh-name">{guild.name}</div>
        <div className="body-m muted">{guild.members.length} {plural(guild.members.length, 'участник', 'участника', 'участников')} · {online} в сети</div>
        {guild.description && <div className="body-s muted sh-desc">{guild.description}</div>}
        <div className="sh-actions">
          <button className="sh-action state" onClick={() => s.openDialog('invite', { guildId: guild.id })}><span><Icon name="person_add" /></span>Позвать</button>
          <button className="sh-action state" onClick={() => s.openDialog('guildSettings', { guildId: guild.id, section: 'members' })}><span><Icon name="group" /></span>Люди</button>
          {admin && <button className="sh-action state" onClick={() => s.openDialog('channel', { guildId: guild.id })}><span><Icon name="add_comment" /></span>Комната</button>}
          {admin && <button className="sh-action state" onClick={() => s.openDialog('guildSettings', { guildId: guild.id })}><span><Icon name="tune" /></span>Настроить</button>}
        </div>
      </div>
      {sections.map(([cat, list]) => (
        <div key={cat} className="room-section">
          <div className="room-section-head label-l">{cat}</div>
          <div className="room-group">
            {list.map((c) => c.type === 'voice'
              ? <VoiceRoomRow key={c.id} c={c} guild={guild} connected={voiceChannel === c.id} speaking={speaking} onOpen={() => openRoom(c)} onMenu={(e) => roomMenu(e, c)} />
              : <TextRoomRow key={c.id} c={c} onOpen={() => openRoom(c)} onMenu={(e) => roomMenu(e, c)} />)}
          </div>
        </div>
      ))}
      {!guild.channels.length && <div className="pane-empty body-m muted">Здесь пока нет комнат.</div>}
    </div>
  );
}

function TextRoomRow({ c, onOpen, onMenu }) {
  const selected = useStore((s) => s.view.channelId === c.id);
  const unread = useStore((s) => s.unreadCounts[c.id] || 0);
  const preview = useStore((s) => s.previews[c.id]);
  const users = useStore((s) => s.users);
  const meId = useStore((s) => s.me.id);
  const typing = useStore((s) => s.typing[c.id]);
  const typers = typingOthers(typing, meId);
  const { title } = roomParts(c.name);
  return (
    <button className={`room-row state ${selected ? 'selected' : ''} ${unread ? 'unread' : ''}`} onClick={onOpen} onContextMenu={onMenu}>
      <RoomIcon channel={c} size={44} />
      <div className="grow conv-text">
        <div className="row conv-top">
          <span className="conv-name ellipsis grow">{title}</span>
          <span className="conv-time">{shortTime(preview?.createdAt)}</span>
        </div>
        <div className="row conv-bottom">
          {typers.length
            ? <span className="conv-typing grow ellipsis">{users[typers[0]]?.displayName?.split(' ')[0]} печатает<span className="mini-dots"><i /><i /><i /></span></span>
            : <span className="conv-preview grow ellipsis">{previewText(preview, users, meId, true) || c.topic || 'Пока тихо'}</span>}
          {unread > 0 && <span className="count-badge">{unread > 99 ? '99+' : unread}</span>}
        </div>
      </div>
    </button>
  );
}

function VoiceRoomRow({ c, connected, speaking, onOpen, onMenu }) {
  const members = useStore((s) => s.voice[c.id] || EMPTY);
  const users = useStore((s) => s.users);
  const selected = useStore((s) => s.view.channelId === c.id);
  const { title } = roomParts(c.name);
  return (
    <button className={`room-row voice state ${selected ? 'selected' : ''} ${connected ? 'connected' : ''} ${members.length ? 'live' : ''}`} onClick={onOpen} onContextMenu={onMenu}>
      <RoomIcon channel={c} size={44} />
      <div className="grow conv-text">
        <div className="row conv-top">
          <span className="conv-name ellipsis grow">{title}</span>
          {members.length > 0 && <span className="live-chip"><span className="live-dot" />ЭФИР</span>}
        </div>
        {members.length > 0 ? (
          <div className="row vr-people">
            <div className="stack">
              {members.slice(0, 5).map((m) => <Avatar key={m.userId} user={users[m.userId]} size={24} speaking={speaking[m.userId] && !m.muted} />)}
            </div>
            <span className="body-s muted ellipsis">{members.length === 1 ? users[members[0].userId]?.displayName : `${members.length} ${plural(members.length, 'человек', 'человека', 'человек')}`}</span>
          </div>
        ) : <div className="conv-preview body-s">{connected ? 'Вы в эфире' : 'Нажмите, чтобы войти в эфир'}</div>}
      </div>
    </button>
  );
}

function NoRooms({ guild }) {
  const openDialog = useStore((s) => s.openDialog);
  return (
    <div className="detail-empty">
      <div className="de-art spaces"><div className="de-center shape-flower"><Icon name="add_comment" filled size={44} /></div></div>
      <div className="headline-m">В «{guild.name}» пока нет комнат для переписки</div>
      <div className="body-l muted">Создайте первую комнату, чтобы начать общение.</div>
      <Button icon="add" onClick={() => openDialog('channel', { guildId: guild.id })}>Новая комната</Button>
    </div>
  );
}

/* ───────────────────────── Эфир (голос) ───────────────────────── */
function VoiceDock() {
  const channelId = useVoice((v) => v.channelId);
  const connecting = useVoice((v) => v.connecting);
  const muted = useVoice((v) => v.muted);
  const channel = useStore((s) => (channelId ? s.channelById(channelId) : null));
  const guild = useStore((s) => (channel?.guildId ? s.guilds[channel.guildId] : null));
  const peer = useStore((s) => (channel && !channel.guildId ? s.users[channel.recipients?.[0]] : null));
  const goGuild = useStore((s) => s.goGuild);
  const goHome = useStore((s) => s.goHome);
  if (!channelId || !channel) return null;
  return (
    <div className="voice-dock">
      <button className="vd-main" onClick={() => (guild ? goGuild(guild.id, channel.id) : goHome(channel.id))}>
        <span className={'vd-wave' + (connecting ? ' connecting' : '')}><i /><i /><i /><i /></span>
        <span className="grow" style={{ minWidth: 0 }}>
          <span className="title-s vd-status">{connecting ? 'Подключение…' : guild ? 'Вы в эфире' : 'Звонок'}</span>
          <span className="body-s ellipsis vd-where">{guild ? `${roomParts(channel.name).title} · ${guild.name}` : peer?.displayName}</span>
        </span>
      </button>
      <IconButton icon={muted ? 'mic_off' : 'mic'} size="sm" variant={muted ? 'danger' : 'tonal'} tip={muted ? 'Включить микрофон' : 'Выключить микрофон'} onClick={toggleMute} />
      <IconButton icon="call_end" size="sm" variant="danger" tip="Выйти" onClick={leaveVoice} />
    </div>
  );
}

function VoiceStage({ channel, guild }) {
  const members = useStore((s) => s.voice[channel.id] || EMPTY);
  const users = useStore((s) => s.users);
  const myChannel = useVoice((v) => v.channelId);
  const speaking = useVoice((v) => v.speaking);
  const muted = useVoice((v) => v.muted);
  const deafened = useVoice((v) => v.deafened);
  const connecting = useVoice((v) => v.connecting);
  const joined = myChannel === channel.id;
  const { title } = roomParts(channel.name);
  return (
    <div className="air" style={{ '--gc': guild.color || 'var(--md-sys-color-primary)' }}>
      <div className="air-head">
        <PhoneBack />
        <RoomIcon channel={channel} size={48} />
        <div className="grow">
          <div className="title-l">{title}</div>
          <div className="body-m muted">{guild.name} · {members.length ? `${members.length} в эфире` : 'никого нет'}</div>
        </div>
        {members.length > 0 && <span className="live-chip big"><span className="live-dot" />ЭФИР</span>}
      </div>
      <div className="air-stage">
        {members.map((m) => {
          const u = users[m.userId];
          const talk = speaking[m.userId] && !m.muted;
          return (
            <button key={m.userId} className={'air-person' + (talk ? ' talking' : '')} onClick={(e) => openProfile(m.userId, e.currentTarget.getBoundingClientRect())}>
              <div className="air-halo" />
              <div className="air-shape"><Avatar user={u} size={120} deco={false} /></div>
              <div className="air-name">
                <span className="title-s ellipsis">{u?.displayName}</span>
                {m.muted && !m.deafened && <Icon name="mic_off" size={16} />}
                {m.deafened && <Icon name="headset_off" size={16} />}
              </div>
            </button>
          );
        })}
        {!members.length && (
          <div className="air-empty">
            <div className="de-art spaces"><div className="de-center shape-cookie"><Icon name="graphic_eq" size={44} /></div></div>
            <div className="headline-s">В эфире тихо</div>
            <div className="body-m muted">Зайдите первым — остальные увидят, что вы на связи.</div>
          </div>
        )}
      </div>
      <div className="air-controls">
        {joined ? (
          <div className="air-bar">
            <button className={'air-btn state' + (muted ? ' off' : '')} onClick={toggleMute}><Icon name={muted ? 'mic_off' : 'mic'} filled /><span className="label-m">{muted ? 'Микр. выкл.' : 'Микрофон'}</span></button>
            <button className={'air-btn state' + (deafened ? ' off' : '')} onClick={toggleDeafen}><Icon name={deafened ? 'headset_off' : 'headphones'} filled /><span className="label-m">{deafened ? 'Звук выкл.' : 'Звук'}</span></button>
            <button className="air-btn leave state" onClick={leaveVoice}><Icon name="call_end" filled /><span className="label-m">Выйти</span></button>
          </div>
        ) : (
          <Button size="lg" icon="graphic_eq" loading={connecting} onClick={() => joinVoice(channel.id)}>Войти в эфир</Button>
        )}
      </div>
    </div>
  );
}

/* ───────────────────────── Участники / профиль справа ───────────────────────── */
export function memberMenu(e, guild, userId) {
  const s = useStore.getState();
  const me = guild?.members.find((m) => m.userId === s.me.id);
  const target = guild?.members.find((m) => m.userId === userId);
  const isSelf = userId === s.me.id;
  const canKick = guild && !isSelf && me && (me.role === 'owner' || (me.role === 'admin' && target?.role === 'member'));
  const isOwner = me?.role === 'owner';
  const friend = s.friends[userId];
  useMenu.getState().open(e, [
    { icon: 'account_circle', label: 'Профиль', onClick: () => s.openDialog('profile', { userId }) },
    !isSelf && { icon: 'chat_bubble', label: 'Написать', onClick: () => s.openDm(userId) },
    !isSelf && !friend && { icon: 'person_add', label: 'Добавить в контакты', onClick: () => rpc('friend:request', { userId }).then(() => s.snack('Запрос отправлен', { icon: 'send' })).catch((er) => s.snack(er.message)) },
    { icon: 'alternate_email', label: 'Копировать имя пользователя', onClick: () => navigator.clipboard.writeText('@' + s.users[userId]?.username) },
    (isOwner && !isSelf) && 'sep',
    (isOwner && !isSelf && target?.role === 'member') && { icon: 'shield_person', label: 'Сделать модератором', onClick: () => rpc('guild:setRole', { guildId: guild.id, userId, role: 'admin' }).catch((er) => s.snack(er.message)) },
    (isOwner && !isSelf && target?.role === 'admin') && { icon: 'remove_moderator', label: 'Снять модератора', onClick: () => rpc('guild:setRole', { guildId: guild.id, userId, role: 'member' }).catch((er) => s.snack(er.message)) },
    (isOwner && !isSelf) && { icon: 'workspace_premium', label: 'Передать сообщество', onClick: () => s.openDialog('confirm', { title: 'Передать сообщество?', text: `${s.users[userId]?.displayName} станет владельцем «${guild.name}», а вы — модератором.`, confirm: 'Передать', icon: 'workspace_premium', onConfirm: () => rpc('guild:setRole', { guildId: guild.id, userId, role: 'owner' }) }) },
    ...(!isSelf ? ['sep', ...personActions(userId, Object.values(s.dms).find((d) => d.recipients?.[0] === userId)).filter((x) => x !== 'sep')] : []),
    canKick && { icon: 'person_remove', label: 'Исключить', danger: true, onClick: () => s.openDialog('confirm', { title: `Исключить ${s.users[userId]?.displayName}?`, text: 'Человек сможет вернуться по новому приглашению.', confirm: 'Исключить', danger: true, icon: 'person_remove', onConfirm: () => rpc('guild:kick', { guildId: guild.id, userId }) }) },
  ]);
}

function MembersPanel({ guild }) {
  const users = useStore((s) => s.users);
  const presence = useStore((s) => s.presence);
  const toggle = useStore((s) => s.toggleMembers);
  const groups = useMemo(() => {
    const sorted = [...guild.members].sort((a, b) => (users[a.userId]?.displayName || '').localeCompare(users[b.userId]?.displayName || '', 'ru'));
    const online = sorted.filter((m) => (presence[m.userId] || 'offline') !== 'offline');
    const offline = sorted.filter((m) => (presence[m.userId] || 'offline') === 'offline');
    const staff = online.filter((m) => m.role !== 'member').sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);
    const rest = online.filter((m) => m.role === 'member');
    return [
      staff.length && ['Команда', staff],
      rest.length && ['В сети', rest],
      offline.length && ['Не в сети', offline],
    ].filter(Boolean);
  }, [guild.members, users, presence]);

  return (
    <div className="sheet">
      <div className="sheet-head"><div className="title-l grow">Участники</div><span className="count-chip">{guild.members.length}</span><IconButton icon="close" size="sm" onClick={toggle} /></div>
      <div className="sheet-scroll">
        {groups.map(([title, list]) => (
          <div key={title} className="sheet-group">
            <div className="room-section-head label-l">{title} · {list.length}</div>
            <div className="room-group">
              {list.map((m) => {
                const u = users[m.userId];
                const p = presence[m.userId] || 'offline';
                return (
                  <button
                    key={m.userId}
                    className={'member-row state' + (p === 'offline' ? ' offline' : '')}
                    onClick={(e) => openProfile(m.userId, e.currentTarget.getBoundingClientRect(), 'left')}
                    onContextMenu={(e) => memberMenu(e, guild, m.userId)}
                  >
                    <Avatar user={u} size={40} presence={p} />
                    <div className="grow" style={{ minWidth: 0 }}>
                      <UserName user={u} className="body-l member-name" badgeSize={15} />
                      <div className="body-s muted ellipsis">{u?.customStatus || PRESENCE_LABEL[p]}</div>
                    </div>
                    {m.role !== 'member' && <span className={'role-chip role-' + m.role}><Icon name={m.role === 'owner' ? 'star' : 'shield'} filled size={14} />{m.role === 'owner' ? 'Автор' : 'Модер'}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function DmProfilePanel({ userId }) {
  const toggle = useStore((s) => s.toggleMembers);
  return (
    <div className="sheet">
      <div className="sheet-head"><div className="title-l grow">О собеседнике</div><IconButton icon="close" size="sm" onClick={toggle} /></div>
      <div className="sheet-scroll"><ContactCard userId={userId} compact /></div>
    </div>
  );
}

/* ───────────────────────── Контакты ───────────────────────── */
function ContactsPane() {
  const s = useStore();
  const [q, setQ] = useState('');
  const entries = Object.entries(s.friends);
  const match = (u) => !q || (u && (u.displayName.toLowerCase().includes(q.toLowerCase()) || u.username.toLowerCase().includes(q.toLowerCase())));
  const requests = entries.filter(([id, st]) => st !== 'accepted' && match(s.users[id]));
  const accepted = entries.filter(([id, st]) => st === 'accepted' && match(s.users[id]))
    .map(([id]) => s.users[id]).filter(Boolean)
    .sort((a, b) => a.displayName.localeCompare(b.displayName, 'ru'));
  const online = accepted.filter((u) => (s.presence[u.id] || 'offline') !== 'offline');
  const letters = useMemo(() => {
    const map = new Map();
    for (const u of accepted) {
      const l = ([...u.displayName.trim()][0] || '#').toUpperCase();
      if (!map.has(l)) map.set(l, []);
      map.get(l).push(u);
    }
    return [...map];
  }, [accepted]);
  const selected = s.view.userId;

  return (
    <div className="pane-scroll">
      <PaneHeader title="Контакты">
        <IconButton icon="person_add" variant="tonal" tip="Добавить контакт" className={selected === 'add' ? 'selected' : ''} onClick={() => s.goContacts('add')} />
      </PaneHeader>
      <SearchBar value={q} onChange={setQ} placeholder="Поиск контактов" />
      {!q && online.length > 0 && (
        <div className="online-strip">
          {online.map((u) => (
            <button key={u.id} className="os-item" onClick={() => s.openDm(u.id)} title={`Написать ${u.displayName}`}>
              <Avatar user={u} size={56} presence="online" ring="var(--md-sys-color-surface-container-low)" />
              <span className="label-m ellipsis">{u.displayName.split(' ')[0]}</span>
            </button>
          ))}
        </div>
      )}
      {requests.length > 0 && (
        <div className="room-section">
          <div className="room-section-head label-l">Запросы · {requests.length}</div>
          <div className="room-group">
            {requests.map(([id, st]) => {
              const u = s.users[id];
              return (
                <div key={id} className={'contact-row request' + (selected === id ? ' selected' : '')} onClick={() => s.goContacts(id)}>
                  <Avatar user={u} size={44} />
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="body-l ellipsis">{u?.displayName}</div>
                    <div className="body-s muted">{st === 'incoming' ? 'Хочет добавить вас' : 'Ожидает ответа'}</div>
                  </div>
                  <div className="row" style={{ gap: 4 }} onClick={(e) => e.stopPropagation()}>
                    {st === 'incoming' && <IconButton icon="check" variant="filled" size="sm" tip="Принять" onClick={() => rpc('friend:accept', { userId: id }).catch((e) => s.snack(e.message))} />}
                    <IconButton icon="close" variant="tonal" size="sm" tip={st === 'incoming' ? 'Отклонить' : 'Отменить'} onClick={() => rpc('friend:remove', { userId: id })} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {letters.map(([l, list]) => (
        <div key={l} className="letter-group">
          <div className="letter">{l}</div>
          <div className="room-group grow">
            {list.map((u) => (
              <button key={u.id} className={'contact-row state' + (selected === u.id ? ' selected' : '')} onClick={() => s.goContacts(u.id)} onContextMenu={(e) => memberMenu(e, null, u.id)}>
                <Avatar user={u} size={44} presence={s.presence[u.id] || 'offline'} />
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="body-l ellipsis">{u.displayName}</div>
                  <div className="body-s muted ellipsis">{u.customStatus || '@' + u.username}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      ))}
      <PeopleResults q={q} exclude={entries.map(([id]) => id)} onPick={(u) => s.goContacts(u.id)} />
      {!accepted.length && !requests.length && (
        <div className="pane-empty">
          <div className="pe-art shape-cookie"><Icon name={q ? 'search_off' : 'contacts'} filled /></div>
          <div className="title-m">{q ? 'Никого не найдено' : 'Контактов пока нет'}</div>
          <div className="body-m muted">{q ? 'Проверьте имя.' : 'Добавьте человека по имени пользователя.'}</div>
          {!q && <Button variant="tonal" icon="person_add" onClick={() => s.goContacts('add')}>Добавить</Button>}
        </div>
      )}
    </div>
  );
}

function ContactsEmpty() {
  const goContacts = useStore((s) => s.goContacts);
  const me = useStore((s) => s.me);
  const snack = useStore((s) => s.snack);
  return (
    <div className="detail-empty">
      <div className="de-art spaces"><div className="de-blob b1 shape-cookie" /><div className="de-center shape-flower"><Icon name="contacts" filled size={44} /></div></div>
      <div className="display-s">Ваши контакты</div>
      <div className="body-l muted" style={{ maxWidth: 420 }}>Выберите человека слева, чтобы открыть его карточку, или добавьте нового по имени пользователя.</div>
      <div className="row de-actions">
        <Button icon="person_add" onClick={() => goContacts('add')}>Добавить контакт</Button>
        <Button variant="tonal" icon="content_copy" onClick={() => { navigator.clipboard.writeText('@' + me.username); snack('Ваше имя скопировано', { icon: 'check' }); }}>@{me.username}</Button>
      </div>
    </div>
  );
}

function ContactCard({ userId, compact }) {
  const s = useStore();
  const u = s.users[userId];
  const p = s.presence[userId] || 'offline';
  const friend = s.friends[userId];
  const mutual = Object.values(s.guilds).filter((g) => g.members.some((m) => m.userId === userId));
  const country = u?.country && countryByCode(u.country);
  if (!u) return null;

  const call = async () => {
    try {
      const ch = await rpc('dm:open', { userId });
      s.goHome(ch.id);
      joinVoice(ch.id);
    } catch (e) { s.snack(e.message); }
  };
  const remove = () => s.openDialog('confirm', { title: `Удалить ${u.displayName} из контактов?`, text: 'Переписка сохранится, а запрос можно будет отправить снова.', confirm: 'Удалить', danger: true, icon: 'person_remove', onConfirm: () => rpc('friend:remove', { userId }) });

  return (
    <div className={'contact-card' + (compact ? ' compact' : '')} style={{ '--bc': u.bannerColor || 'var(--md-sys-color-primary)' }}>
      <div className="cc-hero">
        <div className="cc-glow" />
        <div className="plus-host"><div className="cc-avatar shape-cookie"><Avatar user={u} size={compact ? 104 : 148} className="shape-cookie" /></div><PlusFrame user={u} size={compact ? 104 : 148} /></div>
        <span className={`cc-presence presence ${p}`} />
        <div className={(compact ? 'headline-s' : 'display-s') + ' selectable cc-name'}><UserName user={u} badgeSize={compact ? 22 : 28} /></div>
        <div className="row body-m muted" style={{ gap: 6, justifyContent: 'center' }}>
          <span className="selectable">@{u.username}</span>
          {country && <><span>·</span><Flag code={country.code} /></>}
          <span>·</span><span>{PRESENCE_LABEL[p]}</span>
        </div>
        {u.customStatus && <div className="cc-status body-m">{u.customStatus}</div>}
      </div>
      {userId !== s.me.id && (
        <div className="cc-actions">
          <button className="cc-act state" onClick={() => s.openDm(userId)}><span><Icon name="chat_bubble" filled /></span>Написать</button>
          <button className="cc-act state" onClick={call}><span><Icon name="call" filled /></span>Позвонить</button>
          {!friend && <button className="cc-act state" onClick={() => rpc('friend:request', { userId }).then(() => s.snack('Запрос отправлен', { icon: 'send' })).catch((e) => s.snack(e.message))}><span><Icon name="person_add" filled /></span>В контакты</button>}
          {friend === 'incoming' && <button className="cc-act primary state" onClick={() => rpc('friend:accept', { userId })}><span><Icon name="check" /></span>Принять</button>}
          {friend === 'outgoing' && <button className="cc-act state" disabled><span><Icon name="schedule" /></span>Ожидание</button>}
          <button className="cc-act state" onClick={(e) => memberMenu(e, null, userId)}><span><Icon name="more_horiz" /></span>Ещё</button>
        </div>
      )}
      <div className="cc-cards">
        {u.bio && <div className="cc-info"><Icon name="notes" /><div><div className="label-l muted">О себе</div><div className="body-m selectable pre">{u.bio}</div></div></div>}
        <div className="cc-info"><Icon name="cake" /><div><div className="label-l muted">В MessangeGo</div><div className="body-m">с {formatDate(u.createdAt)}</div></div></div>
        {mutual.length > 0 && (
          <div className="cc-info"><Icon name="diversity_2" /><div className="grow"><div className="label-l muted">Общие сообщества · {mutual.length}</div>
            <div className="cc-spaces">{mutual.map((g) => <button key={g.id} className="chip state" onClick={() => s.goGuild(g.id)}><GuildIcon guild={g} size={20} />{g.name}</button>)}</div>
          </div></div>
        )}
      </div>
      {!compact && friend === 'accepted' && <Button variant="text" icon="person_remove" className="danger-text cc-remove" onClick={remove}>Удалить из контактов</Button>}
    </div>
  );
}

function ContactPage({ userId }) {
  return <div className="contact-page"><div className="phone-top"><PhoneBack /></div><ContactCard userId={userId} /></div>;
}

function AddContact() {
  const s = useStore();
  const [name, setName] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);
  const send = async () => {
    setSending(true);
    setResult(null);
    try {
      const r = await rpc('friend:request', { username: name });
      setResult({ ok: true, text: r.accepted ? 'Готово — вы теперь в контактах друг у друга!' : `Запрос отправлен @${name.replace(/^@/, '')}` });
      setName('');
    } catch (e) { setResult({ ok: false, text: e.message }); }
    finally { setSending(false); }
  };
  return (
    <div className="add-contact">
      <div className="phone-top"><PhoneBack /></div>
      <div className="fa-hero">
        <div className="fa-art shape-cookie"><Icon name="person_add" filled size={52} /></div>
        <div className="display-s">Новый контакт</div>
        <div className="body-l muted">Введите имя пользователя — например, <b>@ivan_petrov</b>. Человек получит запрос и сможет его принять.</div>
      </div>
      <div className="fa-input">
        <TextField
          rounded
          label="Имя пользователя"
          value={name}
          onChange={(v) => { setName(v.replace(/\s/g, '')); setResult(null); }}
          lead={<span className="dial-code">@</span>}
          onKeyDown={(e) => e.key === 'Enter' && name && send()}
          autoFocus
          error={result && !result.ok ? result.text : ''}
          support={result?.ok ? result.text : ''}
        />
        <Button size="lg" icon="send" loading={sending} disabled={!name} onClick={send}>Отправить</Button>
      </div>
      <div className="fa-me">
        <div className="fa-me-icon shape-flower"><Icon name="badge" filled /></div>
        <div className="grow">
          <div className="title-s">Ваше имя пользователя</div>
          <div className="body-m muted">Поделитесь им, чтобы вас могли найти</div>
        </div>
        <Button variant="tonal" icon="content_copy" onClick={() => { navigator.clipboard.writeText('@' + s.me.username); s.snack('Скопировано', { icon: 'check' }); }}>@{s.me.username}</Button>
      </div>
    </div>
  );
}
