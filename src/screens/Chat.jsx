import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, forwardRef, useImperativeHandle } from 'react';
import { PhoneBack } from '../lib/phone.jsx';
import { createPortal } from 'react-dom';
import { useStore } from '../lib/store.js';
import { rpc, uploadFiles, fileUrl } from '../lib/api.js';
import { Avatar, Button, Icon, IconButton, Popover, Tip, useMenu, PRESENCE_LABEL } from '../components/ui.jsx';
import { renderMarkdown, formatTime, formatStamp, formatFull, formatDay, sameDay, formatSize, isEmojiOnly, plural } from '../lib/format.jsx';
import { EMOJI_CATEGORIES, QUICK_REACTIONS, getRecent, pushRecent } from '../lib/emoji.js';
import { openProfile } from './Dialogs.jsx';
import { UserName } from '../components/plus.jsx';
import { RoomIcon } from './Main.jsx';
import { roomParts } from '../lib/rooms.js';
import { accentFor } from '../lib/theme.js';
import { useVoice, joinVoice, leaveVoice, toggleMute, toggleCamera } from '../lib/voice.js';
import { personActions, toggleBlock, channelActions } from '../lib/chatActions.js';
import { ChannelAvatar, subsText } from '../components/channels.jsx';
import { VoiceButton, CircleButton, VoiceMessage, CircleMessage } from './Media.jsx';
import { playSound } from '../lib/sounds.js';
import { dustAway, wipeAway } from '../lib/vanish.js';

const EMPTY = [];
const GROUP_WINDOW = 5 * 60 * 1000;

export function ChatView({ channel, guild }) {
  const s = useStore();
  const isBc = channel.type === 'broadcast'; // канал MessangeGo
  const isDm = !channel.guildId && !isBc;
  const bcAdmin = isBc && (channel.role === 'owner' || channel.role === 'admin');
  const recipient = isDm ? s.users[channel.recipients?.[0]] : null;
  const [pinsAnchor, setPinsAnchor] = useState(null);
  const [search, setSearch] = useState(null); // { query, results, open }
  const [dragging, setDragging] = useState(false);
  const composerRef = useRef();
  const { title } = isBc ? { title: channel.name } : isDm ? { title: recipient?.displayName } : roomParts(channel.name);
  const typing = useStore((st) => st.typing[channel.id]);
  const typers = Object.keys(typing || {}).filter((id) => id !== s.me.id);
  const presence = recipient ? s.presence[recipient.id] || 'offline' : null;
  const online = guild ? guild.members.filter((m) => (s.presence[m.userId] || 'offline') !== 'offline').length : 0;

  const doSearch = async (query) => {
    if (!query.trim()) { setSearch({ query, results: null, open: true }); return; }
    try {
      const r = await rpc('messages:search', { channelId: channel.id, query });
      setSearch({ query, results: r.messages, open: true });
    } catch (e) { s.snack(e.message); }
  };

  let subtitle;
  if (isBc) subtitle = `${subsText(channel.subscribers)} · @${channel.handle}`;
  else if (typers.length) subtitle = <span className="typing-sub">{isDm ? 'печатает' : `${s.users[typers[0]]?.displayName?.split(' ')[0]} печатает`}<span className="mini-dots"><i /><i /><i /></span></span>;
  else if (isDm) subtitle = recipient?.customStatus || PRESENCE_LABEL[presence];
  else subtitle = `${guild?.name} · ${guild?.members.length} ${plural(guild?.members.length || 0, 'участник', 'участника', 'участников')}, ${online} в сети`;

  return (
    <div
      className="chat"
      onDragEnter={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
    >
      <div className="chat-bar">
        <PhoneBack />
        <button className="cb-who state" onClick={(e) => (isBc ? (bcAdmin && s.openDialog('channel-bc', { channel })) : s.toggleMembers())}>
          {isBc ? <ChannelAvatar channel={channel} size={44} />
            : isDm
              ? <Avatar user={recipient} size={44} presence={presence} ring="var(--md-sys-color-surface)" />
              : <RoomIcon channel={channel} size={44} />}
          <div className="cb-text">
            <div className="title-l ellipsis">{title}</div>
            <div className={'body-s ellipsis cb-sub' + (presence === 'online' && !typers.length ? ' online' : '')}>{subtitle}</div>
          </div>
        </button>
        <span className="grow" />
        {search?.open ? (
          <div className="cb-search">
            <Icon name="search" />
            <input
              autoFocus
              placeholder="Поиск в чате"
              value={search.query}
              onChange={(e) => setSearch({ ...search, query: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') doSearch(e.currentTarget.value); if (e.key === 'Escape') setSearch(null); }}
            />
            <IconButton icon="close" size="xs" onClick={() => setSearch(null)} />
          </div>
        ) : <IconButton icon="search" tip="Поиск" onClick={() => setSearch({ query: '', results: null, open: true })} />}
        {isDm && <DmCallButton channel={channel} />}
        {isDm && <DmVideoButton channel={channel} />}
        <IconButton icon="keep" tip="Закреплённые" onClick={(e) => setPinsAnchor(e.currentTarget.getBoundingClientRect())} />
        {!isBc && <IconButton icon={isDm ? 'person' : 'group'} filled={s.showMembers} tip={isDm ? 'О собеседнике' : 'Участники'} className={s.showMembers ? 'selected' : ''} onClick={s.toggleMembers} />}
        {isBc && <IconButton icon="more_vert" tip="Ещё" onClick={(e) => useMenu.getState().open(e, channelActions(channel), { alignRight: true })} />}
        {isDm && recipient && <IconButton icon="more_vert" tip="Ещё" onClick={(e) => useMenu.getState().open(e, personActions(recipient.id, channel), { alignRight: true })} />}
      </div>
      {isDm && <DmCallBar channel={channel} />}
      {!isDm && !isBc && channel.topic && <div className="topic-strip body-s"><Icon name="info" size={16} />{channel.topic}</div>}
      <div className={"chat-body" + (s.settings.chatPattern !== false ? " pattern" : "")}>
        <MessageList channel={channel} guild={guild} recipient={recipient} composerRef={composerRef} />
        {search?.results && <SearchResults results={search.results} query={search.query} onClose={() => setSearch(null)} />}
      </div>
      {isDm && recipient && s.blocked[recipient.id] ? (
        <div className="blocked-bar">
          <Icon name="block" /><span className="body-m grow">Вы заблокировали {recipient.displayName}. Этот человек не может писать и звонить вам.</span>
          <Button variant="tonal" icon="lock_open" onClick={() => toggleBlock(recipient.id)}>Разблокировать</Button>
        </div>
      ) : isBc && !bcAdmin ? (
        <div className="blocked-bar bc-bar">
          <Icon name="campaign" /><span className="body-m grow">Вы подписаны на канал. Ставьте реакции на посты — двойной щелчок по посту ставит ❤️</span>
          <Button variant="text" icon="link" onClick={() => { navigator.clipboard.writeText('@' + channel.handle); s.snack('Ссылка скопирована', { icon: 'link' }); }}>Поделиться</Button>
        </div>
      ) : <Composer channel={channel} guild={guild} placeholder={isBc ? 'Новый пост в канале…' : isDm ? 'Напишите сообщение…' : `Написать в «${title}»`} ref={composerRef} />}
      {dragging && (
        <div className="drop-overlay"
          onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); setDragging(false); composerRef.current?.addFiles(e.dataTransfer.files); }}>
          <div className="drop-card">
            <div className="drop-art shape-cookie"><Icon name="upload_file" filled size={48} /></div>
            <div className="headline-s">Отпустите, чтобы прикрепить</div>
            <div className="body-m muted">До 10 файлов по 25 МБ — {isDm ? recipient?.displayName : `в «${title}»`}</div>
          </div>
        </div>
      )}
      {pinsAnchor && <PinsPopover channel={channel} anchor={pinsAnchor} onClose={() => setPinsAnchor(null)} />}
    </div>
  );
}

function DmCallButton({ channel }) {
  const inCall = useVoice((v) => v.channelId === channel.id);
  return <IconButton icon={inCall ? 'call_end' : 'call'} variant={inCall ? 'danger' : ''} tip={inCall ? 'Завершить звонок' : 'Позвонить'} onClick={() => (inCall ? leaveVoice() : joinVoice(channel.id))} />;
}

function DmVideoButton({ channel }) {
  const inCall = useVoice((v) => v.channelId === channel.id);
  const camera = useVoice((v) => v.camera);
  return <IconButton icon="videocam" filled={inCall && camera} className={inCall && camera ? 'selected' : ''} tip={inCall ? (camera ? 'Выключить камеру' : 'Включить камеру') : 'Видеозвонок'}
    onClick={() => (inCall ? toggleCamera() : joinVoice(channel.id, { video: true }))} />;
}

/* видео: поток в <video>; звук идёт отдельно, поэтому здесь без звука */
function VideoTile({ stream, mirror, className = '' }) {
  const ref = useRef();
  useEffect(() => { const el = ref.current; if (el && el.srcObject !== stream) { el.srcObject = stream; el.play?.().catch(() => {}); } }, [stream]);
  return <video ref={ref} className={'vtile ' + (mirror ? 'mirror ' : '') + className} autoPlay playsInline muted />;
}

function VideoStage({ channel, members }) {
  const users = useStore((s) => s.users);
  const meId = useStore((s) => s.me.id);
  const localVideo = useVoice((v) => v.localVideo);
  const videos = useVoice((v) => v.videos);
  const [big, setBig] = useState(false);
  const remote = members.filter((m) => m.userId !== meId && m.video && videos[m.userId]);
  if (!remote.length && !localVideo) return null;
  return (
    <div className={'video-stage' + (big ? ' big' : '')}>
      {remote.length ? remote.map((m) => (
        <div key={m.userId} className="vs-main"><VideoTile stream={videos[m.userId]} /><span className="vs-name">{users[m.userId]?.displayName}</span></div>
      )) : (
        <div className="vs-main vs-wait">
          <Avatar user={users[members.find((m) => m.userId !== meId)?.userId]} size={88} deco={false} />
          <span className="body-m">{members.length > 1 ? 'Камера собеседника выключена' : 'Ждём ответа…'}</span>
        </div>
      )}
      {localVideo && <div className="vs-self"><VideoTile stream={localVideo} mirror /></div>}
      <IconButton icon={big ? 'close_fullscreen' : 'open_in_full'} className="vs-size" tip={big ? 'Уменьшить' : 'Крупнее'} onClick={() => setBig(!big)} />
    </div>
  );
}

function DmCallBar({ channel }) {
  const members = useStore((s) => s.voice[channel.id] || EMPTY);
  const users = useStore((s) => s.users);
  const inCall = useVoice((v) => v.channelId === channel.id);
  const speaking = useVoice((v) => v.speaking);
  const muted = useVoice((v) => v.muted);
  const camera = useVoice((v) => v.camera);
  if (!members.length) return null;
  const withVideo = members.some((m) => m.video);
  return (
    <>
    {inCall && <VideoStage channel={channel} members={members} />}
    <div className="call-card">
      <div className="cc-people">
        {members.map((m) => <div key={m.userId} className={'cc-person shape-cookie' + (speaking[m.userId] && !m.muted ? ' talking' : '')}><Avatar user={users[m.userId]} size={50} className="shape-cookie" deco={false} /></div>)}
      </div>
      <div className="grow">
        <div className="title-m">{inCall ? (members.length > 1 ? (withVideo ? 'Идёт видеозвонок' : 'Идёт звонок') : 'Вызываем собеседника…') : `${users[members[0].userId]?.displayName} ${withVideo ? 'звонит по видео' : 'звонит'}`}</div>
        <div className="body-s">{members.length} {plural(members.length, 'участник', 'участника', 'участников')}</div>
      </div>
      {inCall ? (
        <>
          <IconButton icon={muted ? 'mic_off' : 'mic'} variant={muted ? 'danger' : 'tonal'} onClick={toggleMute} tip="Микрофон" />
          <IconButton icon={camera ? 'videocam' : 'videocam_off'} variant={camera ? 'tonal' : ''} onClick={() => toggleCamera()} tip={camera ? 'Выключить камеру' : 'Включить камеру'} />
          <Button variant="danger" icon="call_end" onClick={leaveVoice}>Завершить</Button>
        </>
      ) : (
        <>
          <Button variant="tonal" icon="videocam" onClick={() => joinVoice(channel.id, { video: true })}>С видео</Button>
          <Button icon="call" onClick={() => joinVoice(channel.id)}>Ответить</Button>
        </>
      )}
    </div>
    </>
  );
}

/* ───────────────────────── Лента сообщений ───────────────────────── */
function grouped(a, b) {
  return a && b && a.authorId === b.authorId && a.type === 'default' && b.type === 'default'
    && b.createdAt - a.createdAt < GROUP_WINDOW && sameDay(a.createdAt, b.createdAt);
}

/* одна галочка — доставлено, две — собеседник прочитал */
function ReadTicks({ msg }) {
  const read = useStore((s) => !msg.pending && !msg.failed && (s.peerReads[msg.channelId] || '') >= msg.id);
  if (msg.failed) return <Icon name="error" size={14} />;
  if (msg.pending) return <Icon name="schedule" size={14} />;
  return <span className={'ticks' + (read ? ' read' : '')} title={read ? 'Прочитано' : 'Доставлено'}><Icon name={read ? 'done_all' : 'done'} size={14} /></span>;
}

function MessageList({ channel, guild, recipient, composerRef }) {
  const data = useStore((s) => s.messages[channel.id]);
  const loadMessages = useStore((s) => s.loadMessages);
  const markRead = useStore((s) => s.markRead);
  const lastMessage = useStore((s) => s.lastMessages[channel.id]);
  const typing = useStore((s) => s.typing[channel.id]);
  const scroller = useRef();
  const stick = useRef(true);
  const prevHeight = useRef(0);
  const prevFirst = useRef(null);
  const [showJump, setShowJump] = useState(false);
  const initialRead = useRef(useStore.getState().readStates[channel.id] || '');

  useEffect(() => {
    if (!data?.loaded || data.stale) loadMessages(channel.id);
  }, [channel.id, data?.loaded, data?.stale, loadMessages]);

  useEffect(() => { if (document.hasFocus()) markRead(channel.id); }, [channel.id, lastMessage, markRead]);

  const list = data?.list || [];

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const first = list[0]?.id;
    if (prevFirst.current && first !== prevFirst.current && prevHeight.current) {
      el.scrollTop += el.scrollHeight - prevHeight.current;
    } else if (stick.current) {
      el.scrollTop = el.scrollHeight;
    }
    prevFirst.current = first;
    prevHeight.current = el.scrollHeight;
  }, [list]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { if (stick.current) el.scrollTop = el.scrollHeight; });
    ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, []);

  const onScroll = () => {
    const el = scroller.current;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setShowJump(el.scrollHeight - el.scrollTop - el.clientHeight > 600);
    prevHeight.current = el.scrollHeight;
    if (el.scrollTop < 400 && data?.hasMore && !data.loading) loadMessages(channel.id, true);
  };

  const meId = useStore.getState().me.id;
  const items = [];
  let unreadShown = false;
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const prev = list[i - 1];
    const next = list[i + 1];
    if (!prev || !sameDay(prev.createdAt, m.createdAt)) items.push(<div key={'d' + m.id} className="day-chip"><span className="label-m">{formatDay(m.createdAt)}</span></div>);
    let newBlock = false;
    if (!unreadShown && initialRead.current && m.id > initialRead.current && !m.pending && m.authorId !== meId) {
      unreadShown = true;
      newBlock = true;
      items.push(<div key="unread" className="unread-chip"><span className="label-m"><Icon name="arrow_downward" size={14} />Непрочитанные</span></div>);
    }
    const first = newBlock || !grouped(prev, m);
    const last = !grouped(m, next) || (next && !unreadShown && initialRead.current && next.id > initialRead.current && next.authorId !== meId);
    items.push(<Message key={m.nonce || m.id} msg={m} first={first} last={!!last} guild={guild} composerRef={composerRef} />);
  }

  const typers = Object.keys(typing || {}).filter((id) => id !== meId);

  return (
    <div className="messages" ref={scroller} onScroll={onScroll}>
      <div className="messages-inner">
        {data && !data.hasMore && <ChannelWelcome channel={channel} guild={guild} recipient={recipient} />}
        {data?.loading && <div className="center" style={{ padding: 24 }}><div className="loading-shape small" /></div>}
        {items}
        <div className="typing-row">{typers.length > 0 && <TypingIndicator ids={typers} />}</div>
      </div>
      {showJump && <button className="jump-fab state" onClick={() => { const el = scroller.current; el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); }}><Icon name="keyboard_double_arrow_down" /></button>}
    </div>
  );
}

function TypingIndicator({ ids }) {
  const users = useStore((s) => s.users);
  const names = ids.map((id) => users[id]?.displayName?.split(' ')[0] || 'Кто-то');
  const text = names.length === 1 ? `${names[0]} печатает` : names.length <= 3 ? `${names.join(', ')} печатают` : 'Несколько человек печатают';
  return (
    <div className="typing">
      <Avatar user={users[ids[0]]} size={28} />
      <span className="typing-bubble"><i /><i /><i /></span>
      <span className="body-s muted">{text}</span>
    </div>
  );
}

function ChannelWelcome({ channel, guild, recipient }) {
  const openDialog = useStore((s) => s.openDialog);
  if (recipient) {
    return (
      <div className="welcome">
        <div className="welcome-art shape-cookie has-avatar"><Avatar user={recipient} size={120} deco={false} /></div>
        <div className="headline-s"><UserName user={recipient} badgeSize={20} /></div>
        <div className="body-m muted">@{recipient.username}</div>
        <div className="welcome-note body-m">Это начало вашей переписки. Скажите «привет» 👋</div>
      </div>
    );
  }
  if (channel.type === 'broadcast') {
    const admin = channel.role === 'owner' || channel.role === 'admin';
    return (
      <div className="welcome">
        <div className="welcome-bc"><ChannelAvatar channel={channel} size={120} /></div>
        <div className="headline-s">{channel.name}</div>
        <div className="body-m muted">@{channel.handle} · {subsText(channel.subscribers)}</div>
        <div className="welcome-note body-m">{channel.topic || (admin ? 'Это ваш канал. Напишите первый пост — его увидят все подписчики.' : 'Здесь будут посты канала.')}</div>
        {admin && <Button variant="tonal" icon="link" onClick={() => { navigator.clipboard.writeText('@' + channel.handle); useStore.getState().snack('Ссылка скопирована — отправьте её друзьям', { icon: 'link' }); }}>Скопировать ссылку @{channel.handle}</Button>}
      </div>
    );
  }
  const { title } = roomParts(channel.name);
  return (
    <div className="welcome">
      <div className="welcome-art shape-flower"><RoomIcon channel={channel} size={104} /></div>
      <div className="headline-s">{title}</div>
      <div className="body-m muted">Комната сообщества «{guild?.name}»</div>
      <div className="welcome-note body-m">{channel.topic || 'Здесь начинается история этой комнаты.'}</div>
      {guild && <Button variant="tonal" icon="person_add" onClick={() => openDialog('invite', { guildId: guild.id })}>Позвать людей</Button>}
    </div>
  );
}

/* ───────────────────────── Сообщение-пузырь ───────────────────────── */
const Message = memo(function Message({ msg, first, last, guild, composerRef }) {
  const me = useStore((s) => s.me);
  const author = useStore((s) => s.users[msg.authorId]);
  const editing = useStore((s) => s.editing === msg.id);
  const bc = useStore((s) => s.bchannels[msg.channelId]); // пост в канале MessangeGo
  const member = guild?.members.find((m) => m.userId === msg.authorId);
  const myMember = guild?.members.find((m) => m.userId === me.id);
  const author_ = msg.authorId === me.id;
  const mine = author_ && !bc; // в канале все посты слева — от имени канала
  const bcAdmin = !!bc && (bc.role === 'owner' || bc.role === 'admin');
  const canManage = author_ || bcAdmin || (myMember && myMember.role !== 'member');
  const canPin = bc ? bcAdmin : !guild || (myMember && myMember.role !== 'member');
  const recipientName = useStore((s) => (guild ? null : s.users[s.dms[msg.channelId]?.recipients?.find((id) => id !== s.me.id)]?.displayName || null));
  const [emojiAnchor, setEmojiAnchor] = useState(null);
  const [lightbox, setLightbox] = useState(null);
  const findUser = useCallback((name) => Object.values(useStore.getState().users).find((u) => u.username.toLowerCase() === name), []);
  const mentioned = msg.content && (msg.content.includes('@' + me.username) || msg.content.includes('@everyone')) && !mine;
  const ctx = { findUser, meId: me.id, onMention: (u, e) => openProfile(u.id, e.currentTarget.getBoundingClientRect()) };
  const dark = document.documentElement.dataset.theme === 'dark';

  if (msg.type === 'join') {
    return (
      <div className="sys-chip" data-id={msg.id}>
        <span className="body-s"><span className="emoji">👋</span> <b onClick={(e) => openProfile(msg.authorId, e.currentTarget.getBoundingClientRect())}>{author?.displayName}</b> теперь с нами · {formatTime(msg.createdAt)}</span>
      </div>
    );
  }

  const react = (emoji) => { pushRecent(emoji); rpc('message:react', { messageId: msg.id, emoji }).catch((e) => useStore.getState().snack(e.message)); };
  const s = useStore.getState();
  const reply = () => { s.setReply(msg.channelId, msg); composerRef.current?.focus(); };
  const moreMenu = (e) => useMenu.getState().open(e, [
    (!bc || bcAdmin) && { icon: 'reply', label: 'Ответить', onClick: reply },
    bc && { icon: 'link', label: 'Копировать ссылку на канал', onClick: () => { navigator.clipboard.writeText('@' + bc.handle); s.snack('Ссылка скопирована', { icon: 'link' }); } },
    author_ && { icon: 'edit', label: 'Изменить', onClick: () => s.setEditing(msg.id) },
    msg.content && { icon: 'content_copy', label: 'Копировать текст', onClick: () => navigator.clipboard.writeText(msg.content) },
    canPin && { icon: msg.pinned ? 'keep_off' : 'keep', label: msg.pinned ? 'Открепить' : 'Закрепить', onClick: () => rpc('message:pin', { messageId: msg.id, pinned: !msg.pinned }).catch((er) => s.snack(er.message)) },
    'sep',
    canManage && { icon: 'delete_sweep', label: 'Удалить у всех', danger: true, onClick: () => (e.shiftKey ? rpc('message:delete', { messageId: msg.id, forAll: true }) : s.openDialog('deleteMessage', { msg, canAll: true, dmName: !guild ? recipientName : null })) },
    { icon: 'visibility_off', label: 'Удалить у меня', danger: !canManage, onClick: () => s.openDialog('deleteMessage', { msg, canAll: canManage, dmName: !guild ? recipientName : null }) },
  ], { atCursor: e.type === 'contextmenu', alignRight: !mine });

  const emojiOnly = isEmojiOnly(msg.content) && !msg.attachments?.length && !msg.reply;
  const media = msg.attachments?.find((a) => a.kind);
  const circleOnly = media?.kind === 'circle' && !msg.content && !msg.reply;
  const [fresh] = useState(() => Date.now() - (msg.createdAt || 0) < 2500);
  const rowRef = useRef(null);
  useEffect(() => {
    if (!msg.leaving || !rowRef.current) return;
    if (msg.leaving === 'dust') { dustAway(rowRef.current); if (useStore.getState().settings.sounds !== false) playSound('dust'); }
    else { wipeAway(rowRef.current); if (useStore.getState().settings.sounds !== false) playSound('erase'); }
  }, [msg.leaving]);
  const images = msg.attachments?.filter((a) => a.mime?.startsWith('image/')) || [];
  const mediaOnly = !msg.content && !msg.reply && images.length === msg.attachments?.length && images.length > 0;
  const showName = first && !mine && (!!guild || !!bc);

  return (
    <div
      className={`msg ${mine ? 'mine' : 'theirs'} ${first ? 'first' : ''} ${last ? 'last' : ''} ${msg.pending ? 'pending' : ''} ${msg.failed ? 'failed' : ''} ${mentioned ? 'mentioned' : ''} ${editing ? 'editing' : ''} ${emojiAnchor ? 'active' : ''} ${fresh ? 'fresh' : ''} ${msg.leaving ? 'leaving' : ''}`}
      ref={rowRef}
      onContextMenu={(e) => !msg.pending && moreMenu(e)}
      onDoubleClick={(e) => { if (!msg.pending && !editing && !e.target.closest('a,button,img,video,audio,textarea')) react('❤️'); }}
      data-id={msg.id}
    >
      {!mine && <div className="msg-av">{last && (bc ? <ChannelAvatar channel={bc} size={34} /> : <Avatar user={author} size={34} onClick={(e) => openProfile(msg.authorId, e.currentTarget.getBoundingClientRect())} />)}</div>}
      <div className="msg-col">
        {showName && bc && <div className="msg-name" style={{ color: bc.color }}>{bc.name}</div>}
        {showName && !bc && (
          <div className="msg-name" style={{ color: accentFor(msg.authorId, dark) }} onClick={(e) => openProfile(msg.authorId, e.currentTarget.getBoundingClientRect())}>
            <UserName user={author} fallback="Удалённый пользователь" badgeSize={14} />
            {member?.role === 'owner' && <span className="name-tag">автор</span>}
            {member?.role === 'admin' && <span className="name-tag">модер</span>}
          </div>
        )}
        <div className="bubble-line">
          <div className={'bubble' + (emojiOnly ? ' jumbo' : '') + (mediaOnly ? ' media' : '') + (circleOnly ? ' circle' : '') + (media?.kind === 'voice' ? ' voice' : '')}>
            {msg.reply && (
              <div className="quote" onClick={() => !msg.reply.deleted && jumpTo(msg.reply.id)}>
                {msg.reply.deleted ? <span className="body-s"><i>Сообщение удалено</i></span> : (
                  <>
                    <b className="body-s" style={{ color: mine ? undefined : accentFor(msg.reply.authorId, dark) }}>{s.users[msg.reply.authorId]?.displayName}</b>
                    <span className="body-s ellipsis">{msg.reply.content || (msg.reply.media === 'voice' ? '🎤 Голосовое сообщение' : msg.reply.media === 'circle' ? '⭕ Видеосообщение' : msg.reply.hasAttachments ? '📎 Вложение' : '')}</span>
                  </>
                )}
              </div>
            )}
            {msg.attachments?.length > 0 && (
              <div className={'attachments' + (images.length > 1 ? ' grid' : '')}>
                {msg.attachments.map((a, i) => a.kind === 'voice' ? (
                  <VoiceMessage key={i} att={a} pending={msg.pending} />
                ) : a.kind === 'circle' ? (
                  <CircleMessage key={i} att={a} pending={msg.pending} />
                ) : a.mime?.startsWith('image/') ? (
                  <img
                    key={i}
                    className="att-image"
                    src={a.local || fileUrl(a.url)}
                    alt={a.name}
                    style={images.length === 1 && a.width ? { aspectRatio: `${a.width} / ${a.height}`, width: Math.min(a.width, 360 * Math.min(1, (a.width / a.height) || 1), 360) } : undefined}
                    onClick={() => setLightbox(a)}
                  />
                ) : a.mime?.startsWith('video/') ? (
                  <video key={i} className="att-video" src={fileUrl(a.url)} controls preload="metadata" />
                ) : a.mime?.startsWith('audio/') ? (
                  <div key={i} className="att-file"><div className="att-icon"><Icon name="music_note" filled /></div><div className="grow"><div className="title-s ellipsis">{a.name}</div><audio src={fileUrl(a.url)} controls preload="none" /></div></div>
                ) : (
                  <a key={i} className="att-file state" href={fileUrl(a.url)} download={a.name} target="_blank" rel="noreferrer">
                    <div className="att-icon"><Icon name={fileIcon(a.name)} filled /></div>
                    <div className="grow" style={{ minWidth: 0 }}><div className="title-s ellipsis">{a.name}</div><div className="body-s">{formatSize(a.size)}</div></div>
                    <Icon name="download" />
                  </a>
                ))}
              </div>
            )}
            {editing ? <EditBox msg={msg} /> : msg.content && (
              <div className="msg-content selectable">{renderMarkdown(msg.content, ctx)}</div>
            )}
            {!editing && (
              <Tip text={formatFull(msg.createdAt) + (msg.editedAt ? ` · изменено ${formatStamp(msg.editedAt)}` : '')}>
                <span className="meta">
                  {msg.pinned && <Icon name="keep" filled size={12} />}
                  {msg.editedAt && <span>изм.</span>}
                  {formatTime(msg.createdAt)}
                  {mine && <ReadTicks msg={msg} />}
                </span>
              </Tip>
            )}
          </div>
          {!msg.pending && !editing && (
            <div className="msg-actions">
              <button className="ma-emoji state" onClick={() => react(QUICK_REACTIONS[0])}>{QUICK_REACTIONS[0]}</button>
              <IconButton icon="add_reaction" size="xs" tip="Реакция" onClick={(e) => setEmojiAnchor(e.currentTarget.getBoundingClientRect())} />
              <IconButton icon="reply" size="xs" tip="Ответить" onClick={reply} />
              <IconButton icon="more_vert" size="xs" tip="Ещё" onClick={moreMenu} />
            </div>
          )}
        </div>
        {msg.reactions?.length > 0 && (
          <div className="reactions">
            {msg.reactions.map((r) => (
              <Tip key={r.emoji} text={r.users.map((id) => s.users[id]?.displayName || '…').slice(0, 6).join(', ') + (r.users.length > 6 ? ` и ещё ${r.users.length - 6}` : '')}>
                <button className={'reaction state' + (r.users.includes(me.id) ? ' mine' : '')} onClick={() => react(r.emoji)}>
                  <span className="emoji">{r.emoji}</span>{r.users.length > 1 && <span className="label-m">{r.users.length}</span>}
                </button>
              </Tip>
            ))}
          </div>
        )}
        {msg.failed && (
          <div className="msg-failed body-s">
            Не отправлено ·
            <button className="link-btn" onClick={() => { s.removeLocalMessage(msg.channelId, msg.id); s.sendMessage(msg.channelId, msg.content, msg.attachments); }}>Повторить</button>
            <button className="link-btn" onClick={() => s.removeLocalMessage(msg.channelId, msg.id)}>Убрать</button>
          </div>
        )}
      </div>
      {emojiAnchor && <EmojiPicker anchor={emojiAnchor} placement={mine ? 'left' : 'right'} onPick={(e) => { react(e); setEmojiAnchor(null); }} onClose={() => setEmojiAnchor(null)} />}
      {lightbox && <Lightbox att={lightbox} onClose={() => setLightbox(null)} />}
    </div>
  );
});

function fileIcon(name = '') {
  const ext = name.split('.').pop().toLowerCase();
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return 'folder_zip';
  if (['pdf'].includes(ext)) return 'picture_as_pdf';
  if (['doc', 'docx', 'txt', 'rtf', 'odt', 'md'].includes(ext)) return 'description';
  if (['xls', 'xlsx', 'csv'].includes(ext)) return 'table_chart';
  if (['ppt', 'pptx'].includes(ext)) return 'slideshow';
  if (['js', 'ts', 'py', 'cpp', 'c', 'cs', 'java', 'json', 'html', 'css', 'go', 'rs'].includes(ext)) return 'code';
  if (['exe', 'msi', 'apk'].includes(ext)) return 'install_desktop';
  return 'draft';
}

function EditBox({ msg }) {
  const [text, setText] = useState(msg.content);
  const ref = useRef();
  const setEditing = useStore((s) => s.setEditing);
  useEffect(() => {
    const el = ref.current;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  useLayoutEffect(() => { const el = ref.current; el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; }, [text]);
  const save = async () => {
    if (text.trim() === msg.content) { setEditing(null); return; }
    if (!text.trim() && !msg.attachments?.length) {
      useStore.getState().openDialog('confirm', { title: 'Удалить сообщение?', text: 'Сообщение стало пустым.', confirm: 'Удалить', danger: true, icon: 'delete', onConfirm: () => rpc('message:delete', { messageId: msg.id }) });
      setEditing(null);
      return;
    }
    try { await rpc('message:edit', { messageId: msg.id, content: text }); setEditing(null); }
    catch (e) { useStore.getState().snack(e.message); }
  };
  return (
    <div className="edit-box">
      <textarea ref={ref} value={text} rows={1} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); }
        if (e.key === 'Escape') setEditing(null);
      }} />
      <div className="body-s muted">Esc — <button className="link-btn" onClick={() => setEditing(null)}>отмена</button> · Enter — <button className="link-btn" onClick={save}>сохранить</button></div>
    </div>
  );
}

function Lightbox({ att, onClose }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return createPortal(
    <div className="lightbox" onClick={onClose}>
      <img src={att.local || fileUrl(att.url)} alt={att.name} onClick={(e) => e.stopPropagation()} />
      <div className="lb-bar" onClick={(e) => e.stopPropagation()}>
        <span className="body-m ellipsis">{att.name}</span>
        <a className="icon-btn state" href={fileUrl(att.url)} target="_blank" rel="noreferrer" download={att.name}><Icon name="download" /></a>
        <IconButton icon="close" onClick={onClose} />
      </div>
    </div>,
    document.body,
  );
}

/* ───────────────────────── Эмодзи ───────────────────────── */
export function EmojiPicker({ anchor, onPick, onClose, placement = 'top' }) {
  const [cat, setCat] = useState(getRecent().length ? 'recent' : 'smileys');
  const recent = getRecent();
  const cats = [...(recent.length ? [{ id: 'recent', icon: 'schedule', name: 'Недавние', list: recent }] : []), ...EMOJI_CATEGORIES];
  const current = cats.find((c) => c.id === cat) || cats[0];
  return (
    <Popover anchor={anchor} onClose={onClose} placement={placement} className="emoji-picker">
      <div className="ep-tabs">
        {cats.map((c) => (
          <Tip key={c.id} text={c.name}>
            <button className={'ep-tab state' + (c.id === current.id ? ' selected' : '')} onClick={() => setCat(c.id)}><Icon name={c.icon} filled={c.id === current.id} size={20} /></button>
          </Tip>
        ))}
      </div>
      <div className="label-l ep-title">{current.name}</div>
      <div className="ep-grid">
        {current.list.map((e, i) => <button key={e + i} className="ep-emoji state" onClick={() => onPick(e)}>{e}</button>)}
      </div>
    </Popover>
  );
}

/* ───────────────────────── Закреплённые / поиск ───────────────────────── */
function MiniMessage({ m, onClick }) {
  const u = useStore((s) => s.users[m.authorId]);
  return (
    <button className="mini-msg state" onClick={onClick}>
      <Avatar user={u} size={32} />
      <div className="grow">
        <div className="row" style={{ gap: 6 }}><b className="body-m">{u?.displayName}</b><span className="body-s muted">{formatStamp(m.createdAt)}</span></div>
        <div className="body-m mini-text">{m.content || (m.attachments?.length ? '📎 Вложение' : '')}</div>
      </div>
    </button>
  );
}

const jumpTo = (id) => {
  const el = document.querySelector(`[data-id="${id}"]`);
  if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); }
  else useStore.getState().snack('Сообщение находится выше в истории — прокрутите вверх');
};

function PinsPopover({ channel, anchor, onClose }) {
  const [list, setList] = useState(null);
  useEffect(() => { rpc('messages:pinned', { channelId: channel.id }).then((r) => setList(r.messages)).catch(() => setList([])); }, [channel.id]);
  return (
    <Popover anchor={anchor} onClose={onClose} placement="bottom" className="pins-popover">
      <div className="title-l pp-title"><Icon name="push_pin" filled /> Закреплённые</div>
      <div className="pp-list">
        {!list ? <div className="center" style={{ padding: 24 }}><div className="spinner" /></div>
          : list.length ? list.map((m) => <MiniMessage key={m.id} m={m} onClick={() => { jumpTo(m.id); onClose(); }} />)
            : <div className="empty-state"><div className="es-art shape-cookie"><Icon name="push_pin" /></div><div className="body-m">Здесь пока ничего не закреплено.</div></div>}
      </div>
    </Popover>
  );
}

function SearchResults({ results, query, onClose }) {
  return (
    <div className="search-results">
      <div className="row sr-head">
        <div className="title-m grow">{results.length} {plural(results.length, 'результат', 'результата', 'результатов')} по «{query}»</div>
        <IconButton icon="close" size="sm" onClick={onClose} />
      </div>
      <div className="sr-list">
        {results.map((m) => <MiniMessage key={m.id} m={m} onClick={() => jumpTo(m.id)} />)}
        {!results.length && <div className="empty-state body-m">Ничего не найдено</div>}
      </div>
    </div>
  );
}

/* ───────────────────────── Поле ввода ───────────────────────── */
const Composer = forwardRef(function Composer({ channel, guild, placeholder }, ref) {
  const drafts = useRef(Composer.drafts ||= {});
  const [text, setText] = useState(drafts.current[channel.id] || '');
  const [files, setFiles] = useState([]); // { id, file, preview, progress }
  const [emojiAnchor, setEmojiAnchor] = useState(null);
  const [mention, setMention] = useState(null); // { query, start, index }
  const taRef = useRef();
  const lastTyping = useRef(0);
  const replyTo = useStore((s) => s.replyTo[channel.id]);
  const users = useStore((s) => s.users);
  const settings = useStore((s) => s.settings);
  const sendMessage = useStore((s) => s.sendMessage);
  const setReply = useStore((s) => s.setReply);
  const setEditing = useStore((s) => s.setEditing);
  const me = useStore((s) => s.me);
  const [recording, setRecording] = useState(false);
  const [launch, setLaunch] = useState(0);

  useEffect(() => { drafts.current[channel.id] = text; }, [text, channel.id]);
  useLayoutEffect(() => {
    const el = taRef.current;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 240) + 'px';
  }, [text]);
  useEffect(() => { taRef.current?.focus(); }, [channel.id, replyTo]);

  const addFiles = (list) => {
    const arr = [...list].slice(0, 10 - files.length).map((file) => ({
      id: Math.random().toString(36).slice(2), file,
      preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
    }));
    if (arr.some((f) => f.file.size > 25 * 1024 * 1024)) { useStore.getState().snack('Файл больше 25 МБ — его нельзя отправить'); return; }
    setFiles((f) => [...f, ...arr]);
  };
  useImperativeHandle(ref, () => ({ focus: () => taRef.current?.focus(), addFiles }));

  const candidates = useMemo(() => {
    if (!mention) return [];
    const pool = guild ? guild.members.map((m) => users[m.userId]).filter(Boolean) : (channel.recipients || []).map((id) => users[id]).concat(me).filter(Boolean);
    const q = mention.query.toLowerCase();
    const list = pool.filter((u) => u.username.toLowerCase().includes(q) || u.displayName.toLowerCase().includes(q)).slice(0, 8);
    if (guild && 'everyone'.startsWith(q)) list.push({ id: '@everyone', username: 'everyone', displayName: 'Все участники' });
    return list;
  }, [mention, guild, users, channel.recipients, me]);

  const updateMention = (value, caret) => {
    const before = value.slice(0, caret);
    const m = before.match(/(^|\s)@([a-z0-9_.]{0,32})$/i);
    setMention(m ? { query: m[2], start: caret - m[2].length - 1, index: 0 } : null);
  };

  const insertMention = (u) => {
    const el = taRef.current;
    const caret = el.selectionStart;
    const next = text.slice(0, mention.start) + '@' + u.username + ' ' + text.slice(caret);
    setText(next);
    setMention(null);
    requestAnimationFrame(() => { const pos = mention.start + u.username.length + 2; el.setSelectionRange(pos, pos); el.focus(); });
  };

  const send = async () => {
    const content = text.trim();
    if (!content && !files.length) return;
    let attachments = [];
    if (files.length) {
      setFiles((f) => f.map((x) => ({ ...x, progress: 0 })));
      try {
        attachments = await uploadFiles(files.map((f) => f.file), { onProgress: (p) => setFiles((f) => f.map((x) => ({ ...x, progress: p }))) });
      } catch (e) {
        useStore.getState().snack(e.message);
        setFiles((f) => f.map((x) => ({ ...x, progress: undefined })));
        return;
      }
      files.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
      setFiles([]);
    }
    setText('');
    lastTyping.current = 0;
    setLaunch((n) => n + 1);
    if (settings.sounds !== false) playSound('send');
    sendMessage(channel.id, content, attachments);
  };

  const onKeyDown = (e) => {
    if (mention && candidates.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setMention({ ...mention, index: (mention.index + 1) % candidates.length }); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setMention({ ...mention, index: (mention.index - 1 + candidates.length) % candidates.length }); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insertMention(candidates[mention.index]); return; }
      if (e.key === 'Escape') { setMention(null); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && settings.enterToSend) { e.preventDefault(); send(); return; }
    if (e.key === 'Enter' && e.ctrlKey && !settings.enterToSend) { e.preventDefault(); send(); return; }
    if (e.key === 'Escape' && replyTo) { setReply(channel.id, null); return; }
    if (e.key === 'ArrowUp' && !text) {
      const list = useStore.getState().messages[channel.id]?.list || [];
      const mine = [...list].reverse().find((m) => m.authorId === me.id && !m.pending && m.type === 'default');
      if (mine) { e.preventDefault(); setEditing(mine.id); }
    }
  };

  const onChange = (e) => {
    setText(e.target.value);
    updateMention(e.target.value, e.target.selectionStart);
    if (e.target.value && Date.now() - lastTyping.current > 4000) {
      lastTyping.current = Date.now();
      rpc('typing', { channelId: channel.id }).catch(() => {});
    }
  };

  const uploading = files.some((f) => f.progress !== undefined);
  const canSend = (text.trim() || files.length) && !uploading;

  return (
    <div className="composer-wrap">
      {mention && candidates.length > 0 && (
        <div className="mention-popup">
          <div className="label-m muted mp-title">Упомянуть</div>
          {candidates.map((u, i) => (
            <button key={u.id} className={'mp-item state' + (i === mention.index ? ' active' : '')} onMouseDown={(e) => { e.preventDefault(); insertMention(u); }}>
              {u.id === '@everyone' ? <div className="mp-all"><Icon name="groups" size={18} /></div> : <Avatar user={u} size={28} />}
              <span className="body-m grow">{u.displayName}</span>
              <span className="body-s muted">@{u.username}</span>
            </button>
          ))}
        </div>
      )}
      {(replyTo || files.length > 0) && (
        <div className="composer-extra">
          {replyTo && (
            <div className="reply-bar">
              <div className="rb-line" />
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="label-l primary-text">Ответ {users[replyTo.authorId]?.displayName}</div>
                <div className="body-s muted ellipsis">{replyTo.content || 'Вложение'}</div>
              </div>
              <IconButton icon="close" size="xs" tip="Отменить ответ" onClick={() => setReply(channel.id, null)} />
            </div>
          )}
          {files.length > 0 && (
            <div className="pending-files">
              {files.map((f) => (
                <div key={f.id} className="pf-item">
                  {f.preview ? <img src={f.preview} alt="" /> : <div className="pf-icon"><Icon name={fileIcon(f.file.name)} filled size={36} /></div>}
                  <div className="pf-name body-s ellipsis">{f.file.name}</div>
                  {f.progress !== undefined && <div className="linear-progress pf-progress"><div style={{ width: Math.round(f.progress * 100) + '%' }} /></div>}
                  {!uploading && <button className="pf-remove state" onClick={() => setFiles((x) => x.filter((y) => y.id !== f.id))}><Icon name="close" size={16} /></button>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      <div className={'composer' + (recording ? ' recording' : '')}>
        <label className="cmp-attach state" title="Прикрепить файлы">
          <Icon name="add" />
          <input type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
        </label>
        <div className="cmp-field">
          <textarea
            ref={taRef}
            rows={1}
            value={text}
            placeholder={placeholder}
            onChange={onChange}
            onKeyDown={onKeyDown}
            onClick={(e) => updateMention(e.target.value, e.target.selectionStart)}
            onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } }}
            spellCheck
          />
          <IconButton icon="sentiment_satisfied" size="sm" tip="Эмодзи" onClick={(e) => setEmojiAnchor(e.currentTarget.getBoundingClientRect())} />
          {!canSend && !uploading && <CircleButton channelId={channel.id} />}
        </div>
        {canSend || uploading ? (
          <button key="send" className={'send-fab state' + (canSend ? ' ready' : '')} disabled={!canSend} onClick={send} aria-label="Отправить">
            {uploading ? <span className="spinner sm" style={{ borderTopColor: 'currentColor' }} /> : <Icon key={launch} name="arrow_upward" className={launch ? 'launch' : ''} />}
          </button>
        ) : (
          <VoiceButton key="mic" channelId={channel.id} onRecording={setRecording} />
        )}
      </div>
      {emojiAnchor && (
        <EmojiPicker anchor={emojiAnchor} placement="top" onClose={() => setEmojiAnchor(null)} onPick={(em) => {
          pushRecent(em);
          const el = taRef.current;
          const pos = el.selectionStart ?? text.length;
          setText(text.slice(0, pos) + em + text.slice(pos));
          requestAnimationFrame(() => { el.focus(); el.setSelectionRange(pos + em.length, pos + em.length); });
        }} />
      )}
    </div>
  );
});
