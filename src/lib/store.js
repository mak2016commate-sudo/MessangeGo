import { create } from 'zustand';
import { isPhone } from './device.js';
import { rpc, connectSocket, disconnectSocket, tokens, http } from './api.js';
import { playSound } from './sounds.js';

const SETTINGS_KEY = 'mg.settings';
const defaultSettings = {
  seed: '#6750A4', mode: 'system', variant: 'tonal', fromAvatar: false,
  notifications: true, sounds: true, ringtone: true, chatPattern: true, compact: false, fontScale: 1, enterToSend: true,
  micId: '', speakerId: '', noiseSuppression: true,
};
function loadSettings() {
  try { return { ...defaultSettings, ...JSON.parse(localStorage.getItem(SETTINGS_KEY)) }; } catch { return { ...defaultSettings }; }
}

let snackId = 0;

export const useStore = create((set, get) => ({
  phase: 'boot', // boot | setup | auth | loading | app
  server: null, // { url, hosted, addresses, smsMode }
  connection: 'connected',
  settings: loadSettings(),

  me: null,
  users: {},
  presence: {},
  guilds: {},
  guildOrder: [],
  dms: {},
  blocked: {}, // userId -> true: кого вы заблокировали
  bchannels: {}, // каналы MessangeGo, на которые вы подписаны (и ваши собственные)
  friends: {},
  messages: {}, // channelId -> { list, hasMore, loading }
  lastMessages: {},
  previews: {}, // channelId -> { id, authorId, content, hasAttachments, type, createdAt }
  unreadCounts: {}, // channelId -> n
  readStates: {},
  peerReads: {}, // channelId -> до какого сообщения дочитали другие (две галочки)
  typing: {}, // channelId -> { userId: ts }
  voice: {}, // channelId -> [{ userId, muted, deafened }]

  view: { type: 'home', channelId: null },
  lastChannelByGuild: JSON.parse(localStorage.getItem('mg.lastChannels') || '{}'),
  showMembers: false,
  replyTo: {}, // channelId -> message
  editing: null, // messageId
  snacks: [],
  dialog: null, // { type, props }
  popout: null, // { type, props, anchor }

  // ───────── UI helpers ─────────
  snack(text, opts = {}) {
    const id = ++snackId;
    set((s) => ({ snacks: [...s.snacks, { id, text, ...opts }] }));
    setTimeout(() => set((s) => ({ snacks: s.snacks.filter((x) => x.id !== id) })), opts.duration || 4500);
  },
  openDialog(type, props = {}) { set({ dialog: { type, props }, popout: null }); },
  closeDialog() { set({ dialog: null }); },
  openPopout(type, props, anchor) { set({ popout: { type, props, anchor } }); },
  closePopout() { set({ popout: null }); },
  updateSettings(patch) {
    const settings = { ...get().settings, ...patch };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    set({ settings });
  },
  setPhase(phase) { set({ phase }); },
  setServer(server) { set({ server }); },

  // ───────── навигация ─────────
  goContacts(userId = null) {
    set({ view: { type: 'contacts', userId } });
    localStorage.setItem('mg.view', JSON.stringify({ type: 'contacts' }));
  },
  goSpaces() {
    set({ view: { type: 'spaces', channelId: null } });
    localStorage.setItem('mg.view', JSON.stringify({ type: 'spaces' }));
  },
  goHome(channelId = null) {
    set({ view: { type: 'home', channelId } });
    localStorage.setItem('mg.view', JSON.stringify({ type: 'home', channelId }));
    if (channelId) get().markRead(channelId);
  },
  /** Телефон: закрыть открытый экран и вернуться к списку */
  closeDetail() {
    const v = get().view;
    set({ showMembers: false });
    if (v.type === 'home') get().goHome(null);
    else if (v.type === 'contacts') get().goContacts();
    else if (v.type === 'guild') set({ view: { ...v, channelId: null } });
  },
  goGuild(guildId, channelId) {
    const g = get().guilds[guildId];
    if (!g) return;
    if (!channelId && isPhone()) { // на телефоне сначала показываем список комнат
      set({ view: { type: 'guild', guildId, channelId: null } });
      localStorage.setItem('mg.view', JSON.stringify({ type: 'guild', guildId, channelId: null }));
      return;
    }
    const textChannels = g.channels.filter((c) => c.type === 'text');
    let cid = channelId || get().lastChannelByGuild[guildId];
    const target = g.channels.find((c) => c.id === cid);
    if (!target || (target.type !== 'text' && !channelId)) cid = textChannels[0]?.id || null;
    const isText = g.channels.find((c) => c.id === cid)?.type === 'text';
    const lastChannelByGuild = isText ? { ...get().lastChannelByGuild, [guildId]: cid } : get().lastChannelByGuild;
    localStorage.setItem('mg.lastChannels', JSON.stringify(lastChannelByGuild));
    set({ view: { type: 'guild', guildId, channelId: cid }, lastChannelByGuild });
    localStorage.setItem('mg.view', JSON.stringify({ type: 'guild', guildId, channelId: isText ? cid : null }));
    if (cid) get().markRead(cid);
  },

  channelById(id) {
    const s = get();
    if (s.dms[id]) return s.dms[id];
    if (s.bchannels[id]) return s.bchannels[id];
    for (const g of Object.values(s.guilds)) {
      const c = g.channels.find((x) => x.id === id);
      if (c) return c;
    }
    return null;
  },

  isUnread(channelId) {
    const s = get();
    const last = s.lastMessages[channelId];
    if (!last) return false;
    const read = s.readStates[channelId];
    return !read || read < last;
  },

  markRead(channelId) {
    const s = get();
    const last = s.lastMessages[channelId];
    if (!last || s.readStates[channelId] >= last) { if (s.unreadCounts[channelId]) set({ unreadCounts: { ...s.unreadCounts, [channelId]: 0 } }); return; }
    set({ readStates: { ...s.readStates, [channelId]: last }, unreadCounts: { ...s.unreadCounts, [channelId]: 0 } });
    rpc('read', { channelId, messageId: last }).catch(() => {});
  },

  // ───────── сессия ─────────
  async connect() {
    const token = tokens.get();
    if (!token) { set({ phase: 'auth' }); return; }
    set({ phase: 'loading' });
    const socket = connectSocket(token);
    bindSocket(socket, set, get);
  },

  async logout() {
    try { await http('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    tokens.set(null);
    disconnectSocket();
    set({ phase: 'auth', me: null, users: {}, guilds: {}, guildOrder: [], dms: {}, friends: {}, messages: {}, previews: {}, unreadCounts: {}, view: { type: 'home', channelId: null }, dialog: null });
  },

  // ───────── сообщения ─────────
  async loadMessages(channelId, older = false) {
    const cur = get().messages[channelId];
    if (cur?.loading) return;
    if (older && (!cur?.hasMore || !cur.list.length)) return;
    set((s) => ({ messages: { ...s.messages, [channelId]: { list: cur?.list || [], hasMore: cur?.hasMore ?? true, loading: true, loaded: cur?.loaded } } }));
    try {
      const res = await rpc('messages:list', { channelId, before: older ? cur.list[0].id : undefined });
      set((s) => {
        const existing = s.messages[channelId]?.list || [];
        const list = older ? [...res.messages, ...existing] : mergeMessages(res.messages, existing.filter((m) => m.pending));
        return { messages: { ...s.messages, [channelId]: { list, hasMore: res.hasMore, loading: false, loaded: true } } };
      });
    } catch (e) {
      set((s) => ({ messages: { ...s.messages, [channelId]: { ...(s.messages[channelId] || { list: [] }), loading: false } } }));
      get().snack(e.message);
    }
  },

  // opts.upload — догрузить файлы в фоне (голосовые, кружки): сообщение видно сразу
  async sendMessage(channelId, content, attachments = [], opts = {}) {
    const me = get().me;
    const nonce = 'n' + Date.now() + Math.random().toString(36).slice(2, 6);
    const reply = get().replyTo[channelId];
    const pending = {
      id: 'zzzz' + nonce, nonce, pending: true, channelId, authorId: me.id, content, attachments,
      replyTo: reply?.id || null, reply: reply ? { id: reply.id, authorId: reply.authorId, content: reply.content } : null,
      reactions: [], createdAt: Date.now(), type: 'default',
    };
    set((s) => ({
      replyTo: { ...s.replyTo, [channelId]: null },
      messages: { ...s.messages, [channelId]: { ...(s.messages[channelId] || { hasMore: false }), list: [...(s.messages[channelId]?.list || []), pending] } },
    }));
    try {
      if (opts.upload) attachments = await opts.upload();
      await rpc('message:send', { channelId, content, attachments: attachments.map(({ local, ...a }) => a), replyTo: reply?.id, nonce });
    } catch (e) {
      set((s) => ({
        messages: { ...s.messages, [channelId]: { ...s.messages[channelId], list: s.messages[channelId].list.map((m) => (m.nonce === nonce && m.pending ? { ...m, failed: true } : m)) } },
      }));
      get().snack(e.message);
    }
  },

  removeLocalMessage(channelId, id) {
    set((s) => ({ messages: { ...s.messages, [channelId]: { ...s.messages[channelId], list: s.messages[channelId].list.filter((m) => m.id !== id) } } }));
  },

  setReply(channelId, msg) { set((s) => ({ replyTo: { ...s.replyTo, [channelId]: msg }, editing: null })); },
  setEditing(id) { set({ editing: id }); },
  toggleMembers() { set((s) => ({ showMembers: !s.showMembers })); },

  async openDm(userId) {
    try {
      const ch = await rpc('dm:open', { userId });
      get().goHome(ch.id);
      set({ dialog: null, popout: null });
    } catch (e) { get().snack(e.message); }
  },
}));

function previewOf(m) {
  return { id: m.id, authorId: m.authorId, content: (m.content || '').slice(0, 140), hasAttachments: !!m.attachments?.length, media: m.attachments?.find((a) => a.kind)?.kind, mediaDur: m.attachments?.find((a) => a.kind)?.duration, type: m.type, createdAt: m.createdAt };
}

function mergeMessages(a, b) {
  const map = new Map();
  for (const m of [...a, ...b]) map.set(m.id, m);
  return [...map.values()].sort((x, y) => (x.id < y.id ? -1 : 1));
}

function upsertMessage(s, msg) {
  const cur = s.messages[msg.channelId];
  if (!cur) return s.messages;
  let list = cur.list;
  const idx = list.findIndex((m) => m.id === msg.id || (msg.nonce && m.nonce === msg.nonce && m.pending));
  if (idx >= 0) { list = [...list]; list[idx] = msg; }
  else list = [...list, msg];
  return { ...s.messages, [msg.channelId]: { ...cur, list } };
}

function notifyMessage(get, msg, channel) {
  const s = get();
  if (msg.authorId === s.me.id || !s.settings.notifications) return;
  if (s.me.status === 'dnd') return;
  const viewing = s.view.channelId === msg.channelId && document.hasFocus();
  if (viewing) return;
  const isDm = !channel?.guildId;
  const mentioned = msg.content.toLowerCase().includes('@' + s.me.username.toLowerCase()) || msg.content.includes('@everyone');
  if (!isDm && !mentioned) return;
  const author = s.users[msg.authorId];
  const guild = channel?.guildId ? s.guilds[channel.guildId] : null;
  const title = channel?.type === 'broadcast' ? `📣 ${channel.name}` : guild ? `${author?.displayName || 'Кто-то'} · ${channel.name} · ${guild.name}` : author?.displayName || 'Новое сообщение';
  const body = msg.content || (msg.attachments?.length ? '📎 Вложение' : '');
  if (s.settings.sounds) playSound('message');
  try {
    const n = new Notification(title, { body: body.slice(0, 200), silent: true });
    n.onclick = () => {
      window.desktop?.focus();
      window.focus();
      if (guild) get().goGuild(guild.id, channel.id); else get().goHome(channel.id);
    };
  } catch { /* notifications unavailable */ }
}

let restoredView = false;

function bindSocket(socket, set, get) {
  socket.on('connect', async () => {
    try {
      const r = await rpc('ready');
      const guilds = {};
      for (const g of r.guilds) guilds[g.id] = g;
      const dms = {};
      for (const d of r.dms) dms[d.id] = d;
      const friends = {};
      for (const f of r.friends) friends[f.userId] = f.status;
      set((s) => ({
        phase: 'app', connection: 'connected', me: r.me, users: r.users, presence: r.presence, guilds,
        guildOrder: r.guilds.map((g) => g.id), dms, bchannels: Object.fromEntries((r.broadcasts || []).map((b) => [b.id, b])), blocked: Object.fromEntries((r.blocked || []).map((id) => [id, true])), friends, lastMessages: r.lastMessages, previews: r.previews || {}, unreadCounts: r.unreadCounts || {}, readStates: r.readStates, peerReads: r.peerReads || {}, voice: r.voice,
        server: { ...s.server, smsMode: r.smsMode, mailMode: r.mailMode },
        // после переподключения перезагружаем открытые каналы
        messages: Object.fromEntries(Object.entries(s.messages).map(([k, v]) => [k, { ...v, stale: true }])),
      }));
      let v = get().view;
      if (!restoredView) {
        restoredView = true;
        try {
          const saved = JSON.parse(localStorage.getItem('mg.view'));
          if (saved?.type === 'guild' && guilds[saved.guildId]) get().goGuild(saved.guildId, saved.channelId || undefined);
          else if (saved?.type === 'home' && saved.channelId && dms[saved.channelId]) get().goHome(saved.channelId);
          else if (saved?.type === 'contacts') get().goContacts();
          else if (saved?.type === 'spaces') get().goSpaces();
        } catch { /* ignore */ }
        v = get().view;
      }
      if (v.type === 'guild' && !guilds[v.guildId]) get().goHome();
      else if (v.channelId) get().loadMessages(v.channelId);
    } catch (e) {
      get().snack(e.message);
    }
  });

  socket.on('connect_error', (err) => {
    if (err.message === 'unauthorized') {
      tokens.set(null);
      disconnectSocket();
      set({ phase: 'auth' });
      get().snack('Сессия завершена. Войдите снова');
    } else if (get().phase === 'loading' || get().phase === 'app') {
      set({ connection: 'reconnecting' });
    }
  });
  socket.on('disconnect', () => {
    set({ connection: 'reconnecting' });
    import('./voice.js').then((v) => v.cleanup());
  });

  socket.on('me:update', (me) => set((s) => ({ me, users: { ...s.users, [me.id]: { ...s.users[me.id], ...me } } })));
  socket.on('plus:gift', ({ from }) => {
    get().snack(`${from.displayName} дарит вам MessangeGo Plus на 30 дней 🎁`, { icon: 'redeem' });
    if (get().settings.sounds) playSound('notify');
  });
  socket.on('user:update', (u) => set((s) => ({ users: { ...s.users, [u.id]: u }, me: s.me?.id === u.id ? { ...s.me, ...u } : s.me })));
  socket.on('presence', ({ userId, status }) => set((s) => ({ presence: { ...s.presence, [userId]: status } })));

  socket.on('guild:create', ({ guild, users, presence, voice }) => set((s) => ({
    guilds: { ...s.guilds, [guild.id]: guild },
    guildOrder: s.guildOrder.includes(guild.id) ? s.guildOrder : [...s.guildOrder, guild.id],
    users: { ...s.users, ...users }, presence: { ...s.presence, ...presence }, voice: { ...s.voice, ...voice },
  })));
  socket.on('guild:update', (g) => set((s) => s.guilds[g.id] ? ({ guilds: { ...s.guilds, [g.id]: { ...s.guilds[g.id], ...g } } }) : {}));
  socket.on('guild:delete', ({ guildId }) => {
    const wasViewing = get().view.guildId === guildId;
    set((s) => {
      const guilds = { ...s.guilds };
      delete guilds[guildId];
      return { guilds, guildOrder: s.guildOrder.filter((id) => id !== guildId) };
    });
    if (wasViewing) get().goSpaces();
  });
  socket.on('guild:memberAdd', ({ guildId, member, user, presence }) => set((s) => {
    const g = s.guilds[guildId];
    if (!g || g.members.some((m) => m.userId === member.userId)) return {};
    return { guilds: { ...s.guilds, [guildId]: { ...g, members: [...g.members, member] } }, users: { ...s.users, [user.id]: user }, presence: { ...s.presence, [user.id]: presence } };
  }));
  socket.on('guild:memberRemove', ({ guildId, userId }) => set((s) => {
    const g = s.guilds[guildId];
    if (!g) return {};
    return { guilds: { ...s.guilds, [guildId]: { ...g, members: g.members.filter((m) => m.userId !== userId) } } };
  }));
  socket.on('guild:memberUpdate', ({ guildId, userId, role }) => set((s) => {
    const g = s.guilds[guildId];
    if (!g) return {};
    return { guilds: { ...s.guilds, [guildId]: { ...g, members: g.members.map((m) => (m.userId === userId ? { ...m, role } : m)) } } };
  }));

  const patchChannels = (guildId, fn) => set((s) => {
    const g = s.guilds[guildId];
    if (!g) return {};
    return { guilds: { ...s.guilds, [guildId]: { ...g, channels: fn(g.channels) } } };
  });
  socket.on('channel:create', (c) => patchChannels(c.guildId, (list) => [...list, c]));
  socket.on('channel:update', (c) => patchChannels(c.guildId, (list) => list.map((x) => (x.id === c.id ? c : x))));
  socket.on('channel:delete', ({ channelId, guildId }) => {
    patchChannels(guildId, (list) => list.filter((x) => x.id !== channelId));
    if (get().view.channelId === channelId) get().goGuild(guildId);
  });

  socket.on('dm:create', ({ channel, users, presence }) => set((s) => ({
    dms: { ...s.dms, [channel.id]: { ...s.dms[channel.id], ...channel } },
    users: { ...s.users, ...users }, presence: { ...s.presence, ...presence },
  })));

  socket.on('dm:remove', ({ channelId }) => {
    set((s) => {
      const dms = { ...s.dms }; delete dms[channelId];
      const messages = { ...s.messages }; delete messages[channelId];
      const previews = { ...s.previews }; delete previews[channelId];
      const unreadCounts = { ...s.unreadCounts }; delete unreadCounts[channelId];
      return { dms, messages, previews, unreadCounts };
    });
    if (get().view.channelId === channelId) get().goHome(null);
  });
  // каналы MessangeGo
  socket.on('bc:update', ({ channel, preview }) => set((s) => ({
    bchannels: { ...s.bchannels, [channel.id]: { ...s.bchannels[channel.id], ...channel } },
    ...(preview ? { previews: { ...s.previews, [channel.id]: preview } } : {}),
  })));
  socket.on('bc:patch', (patch) => set((s) => (s.bchannels[patch.id] ? { bchannels: { ...s.bchannels, [patch.id]: { ...s.bchannels[patch.id], ...patch } } } : {})));
  socket.on('bc:remove', ({ channelId, deleted }) => {
    const name = get().bchannels[channelId]?.name;
    set((s) => {
      const bchannels = { ...s.bchannels }; delete bchannels[channelId];
      const messages = { ...s.messages }; delete messages[channelId];
      const previews = { ...s.previews }; delete previews[channelId];
      const unreadCounts = { ...s.unreadCounts }; delete unreadCounts[channelId];
      return { bchannels, messages, previews, unreadCounts };
    });
    if (get().view.channelId === channelId) get().goHome(null);
    if (deleted && name) get().snack(`Канал «${name}» удалён`, { icon: 'campaign' });
  });

  socket.on('block:update', ({ userId, blocked }) => set((s) => {
    const b = { ...s.blocked }; if (blocked) b[userId] = true; else delete b[userId];
    return { blocked: b };
  }));

  socket.on('message:new', ({ message, channel, users }) => {
    set((s) => {
      const patch = {
        messages: upsertMessage(s, message),
        lastMessages: { ...s.lastMessages, [message.channelId]: message.id },
        previews: { ...s.previews, [message.channelId]: previewOf(message) },
      };
      if (message.authorId !== s.me.id && !(s.view.channelId === message.channelId && document.hasFocus())) {
        patch.unreadCounts = { ...s.unreadCounts, [message.channelId]: (s.unreadCounts[message.channelId] || 0) + 1 };
      }
      const typing = s.typing[message.channelId];
      if (typing?.[message.authorId]) {
        const t = { ...typing };
        delete t[message.authorId];
        patch.typing = { ...s.typing, [message.channelId]: t };
      }
      if (channel) patch.dms = { ...s.dms, [channel.id]: { ...s.dms[channel.id], ...channel, lastMessageId: message.id } };
      if (s.bchannels[message.channelId]) patch.bchannels = { ...s.bchannels, [message.channelId]: { ...s.bchannels[message.channelId], lastMessageId: message.id } };
      if (users) patch.users = { ...s.users, ...users };
      if (message.authorId === s.me.id) patch.readStates = { ...s.readStates, [message.channelId]: message.id };
      return patch;
    });
    const s = get();
    if (s.view.channelId === message.channelId && document.hasFocus()) s.markRead(message.channelId);
    if (message.type === 'default') notifyMessage(get, message, channel || s.channelById(message.channelId));
  });
  socket.on('message:update', (m) => set((s) => {
    const patch = {};
    if (s.previews[m.channelId]?.id === m.id) patch.previews = { ...s.previews, [m.channelId]: previewOf(m) };
    const cur = s.messages[m.channelId];
    if (cur) patch.messages = { ...s.messages, [m.channelId]: { ...cur, list: cur.list.map((x) => (x.id === m.id ? m : x)) } };
    return patch;
  }));
  socket.on('message:delete', ({ messageId, channelId, forAll = true }) => {
    // сначала пузырь плавно исчезает, потом сообщение убирается из списка
    set((s) => { const cur = s.messages[channelId]; return cur ? { messages: { ...s.messages, [channelId]: { ...cur, list: cur.list.map((x) => (x.id === messageId ? { ...x, leaving: forAll ? 'dust' : 'wipe' } : x)) } } } : {}; });
    // ждём, пока доиграет анимация (пыль или ластик) и строка схлопнется
    const visible = document.querySelector(`.msg[data-id="${messageId}"]`);
    setTimeout(() => removeDeleted(messageId, channelId), visible ? (forAll ? 1250 : 1180) : 0);
  });
  const removeDeleted = (messageId, channelId) => set((s) => {
    const patch = {};
    const cur = s.messages[channelId];
    if (cur) {
      const list = cur.list.filter((x) => x.id !== messageId);
      patch.messages = { ...s.messages, [channelId]: { ...cur, list } };
      if (s.previews[channelId]?.id === messageId) {
        const last = [...list].reverse().find((x) => !x.pending);
        patch.previews = { ...s.previews, [channelId]: last ? previewOf(last) : { id: messageId, deleted: true, createdAt: s.previews[channelId].createdAt } };
      }
    } else if (s.previews[channelId]?.id === messageId) {
      patch.previews = { ...s.previews, [channelId]: { ...s.previews[channelId], deleted: true, content: '' } };
    }
    return patch;
  });
  socket.on('read', ({ channelId, messageId }) => set((s) => ({ readStates: { ...s.readStates, [channelId]: messageId }, unreadCounts: { ...s.unreadCounts, [channelId]: 0 } })));

  socket.on('peer:read', ({ channelId, userId, messageId }) => set((s) => {
    if (!s.me || userId === s.me.id || !messageId || (s.peerReads[channelId] || '') >= messageId) return {};
    return { peerReads: { ...s.peerReads, [channelId]: messageId } };
  }));

  socket.on('typing', ({ channelId, userId }) => {
    set((s) => ({ typing: { ...s.typing, [channelId]: { ...s.typing[channelId], [userId]: Date.now() } } }));
    setTimeout(() => set((s) => {
      const t = s.typing[channelId];
      if (!t?.[userId] || Date.now() - t[userId] < 7500) return {};
      const copy = { ...t };
      delete copy[userId];
      return { typing: { ...s.typing, [channelId]: copy } };
    }), 8000);
  });

  socket.on('friend:update', ({ userId, status, user, presence }) => {
    const prev = get().friends[userId];
    set((s) => {
      const friends = { ...s.friends };
      if (status === 'none') delete friends[userId]; else friends[userId] = status;
      return { friends, users: { ...s.users, [user.id]: user }, presence: { ...s.presence, [user.id]: presence } };
    });
    if (status === 'incoming' && prev !== 'incoming') {
      get().snack(`${user.displayName} хочет добавить вас в контакты`, { icon: 'person_add' });
      if (get().settings.sounds) playSound('notify');
    }
    if (status === 'accepted' && prev === 'outgoing') get().snack(`${user.displayName} теперь в ваших контактах`, { icon: 'contacts' });
  });

  socket.on('voice:update', ({ channelId, members }) => {
    set((s) => ({ voice: { ...s.voice, [channelId]: members } }));
    import('./voice.js').then((v) => v.onVoiceUpdate(channelId, members));
  });
  socket.on('voice:signal', ({ from, data }) => import('./voice.js').then((v) => v.onSignal(from, data)));
}
