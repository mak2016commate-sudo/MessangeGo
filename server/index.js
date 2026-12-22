import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { Server } from 'socket.io';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { openDb, newId } from './db.js';
import { fileURLToPath } from 'node:url';
import { createSmsProvider } from './sms.js';
import { createTgBot } from './tgbot.js';
import { createIceProvider } from './ice.js';
import { createPlus, PLUS_FOREVER } from './plus.js';
import { createMailer } from './mail.js';
import { createConfigStore } from './config.js';
import { registerOta } from './ota.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const EMAIL_CODE_TTL = 10 * 60 * 1000;
const maskEmail = (e) => { const [n, d] = String(e).split('@'); return (n.length <= 2 ? n[0] + '•' : n.slice(0, 2) + '•'.repeat(Math.min(6, n.length - 2))) + '@' + d; };

export const APP_ID = 'MessangeGo';
export const SERVER_VERSION = '1.5.1';

const CODE_TTL = 5 * 60 * 1000;
const RESEND_AFTER = 30 * 1000;
const MAX_CODE_ATTEMPTS = 5;
const SIGNUP_TTL = 15 * 60 * 1000;
// Латинские буквы (заглавные и строчные) и цифры. Регистр сохраняется, но «Anna» и «anna» — одно имя (COLLATE NOCASE)
const USERNAME_RE = /^[A-Za-z0-9]{3,32}$/;

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const now = () => Date.now();

class UserError extends Error {}
const fail = (msg) => { throw new UserError(msg); };
const PLUS_FRAMES = ['wings', 'halo', 'none'];
const PLUS_GLOWS = ['aurora', 'sunset', 'neon', 'gold', 'none'];
const isAnimated = (url) => typeof url === 'string' && /\.(gif|apng)$/i.test(url);
const clean = (s, max) => String(s ?? '').trim().slice(0, max);

export function getLanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) out.push(a.address);
    }
  }
  return out;
}

export async function startServer({ port = 3210, host = '0.0.0.0', dataDir, downloadsDir: dlDir, log = console.log, cloud = null } = {}) {
  dataDir = dataDir || path.resolve('data');
  const uploadsDir = path.join(dataDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });

  const { db, q, tx } = openDb(dataDir, { onWrite: cloud?.onWrite });
  cloud?.attachDb(db);
  const cfgStore = createConfigStore(dataDir);
  const sms = createSmsProvider(() => cfgStore.get().sms, log);
  const mailer = createMailer(() => cfgStore.get().mail, log);

  // ───────────────────────── serializers ─────────────────────────
  const plusOf = (u) => {
    if (!u.plus_until || u.plus_until < now()) return null;
    let st = {};
    try { st = JSON.parse(u.plus_style || '{}') || {}; } catch { /* */ }
    return {
      since: u.plus_since, until: u.plus_until, forever: u.plus_until >= PLUS_FOREVER,
      frame: PLUS_FRAMES.includes(st.frame) ? st.frame : 'wings',
      glow: PLUS_GLOWS.includes(st.glow) ? st.glow : 'aurora',
    };
  };
  const publicUser = (u) => u && ({
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    avatar: isAnimated(u.avatar) && !plusOf(u) ? null : u.avatar, // GIF-аватарка живёт только с Plus
    bannerColor: u.banner_color,
    banner: u.banner && plusOf(u) ? u.banner : null,
    plus: plusOf(u),
    bio: u.bio,
    customStatus: u.custom_status,
    country: u.country,
    createdAt: u.created_at,
  });
  const privateUser = (u) => u && ({ ...publicUser(u), phone: u.phone, status: u.status, email: u.email || null, twofa: !!u.twofa, freeGifts: plus.isOwner(u.id) });

  const channelOut = (c) => ({
    id: c.id, guildId: c.guild_id, type: c.type, name: c.name, topic: c.topic,
    category: c.category, position: c.position, createdAt: c.created_at,
  });

  const getUser = (id) => q('SELECT * FROM users WHERE id = ?').get(id);
  const getChannel = (id) => q('SELECT * FROM channels WHERE id = ?').get(id);
  const getMember = (gid, uid) => q('SELECT * FROM guild_members WHERE guild_id = ? AND user_id = ?').get(gid, uid);

  function guildOut(g) {
    const channels = q('SELECT * FROM channels WHERE guild_id = ? ORDER BY position, created_at').all(g.id).map(channelOut);
    const members = q('SELECT user_id, role, joined_at FROM guild_members WHERE guild_id = ? ORDER BY joined_at').all(g.id)
      .map((m) => ({ userId: m.user_id, role: m.role, joinedAt: m.joined_at }));
    return {
      id: g.id, name: g.name, icon: g.icon, color: g.color, description: g.description,
      ownerId: g.owner_id, createdAt: g.created_at, channels, members,
    };
  }

  function messageOut(m) {
    const rows = q('SELECT emoji, user_id FROM reactions WHERE message_id = ? ORDER BY created_at').all(m.id);
    const map = new Map();
    for (const r of rows) {
      if (!map.has(r.emoji)) map.set(r.emoji, []);
      map.get(r.emoji).push(r.user_id);
    }
    let reply = null;
    if (m.reply_to) {
      const r = q('SELECT id, author_id, content, attachments FROM messages WHERE id = ?').get(m.reply_to);
      reply = r ? { id: r.id, authorId: r.author_id, content: r.content.slice(0, 200), hasAttachments: r.attachments !== '[]', media: r.attachments.includes('"kind":"voice"') ? 'voice' : r.attachments.includes('"kind":"circle"') ? 'circle' : undefined } : { id: m.reply_to, deleted: true };
    }
    return {
      id: m.id, channelId: m.channel_id, authorId: m.author_id, content: m.content,
      replyTo: m.reply_to, reply, attachments: JSON.parse(m.attachments || '[]'),
      reactions: [...map].map(([emoji, users]) => ({ emoji, users })),
      pinned: !!m.pinned, editedAt: m.edited_at, createdAt: m.created_at, type: m.type,
    };
  }

  function previewOf(r) {
    let media; let mediaDur;
    try { const k = JSON.parse(r.attachments || '[]').find((a) => a.kind); media = k?.kind; mediaDur = k?.duration; } catch { /* */ }
    return { id: r.id, authorId: r.author_id, content: (r.content || '').slice(0, 140), hasAttachments: r.attachments !== '[]', media, mediaDur, type: r.type, createdAt: r.created_at };
  }

  function dmOut(c, uid) {
    const recipients = q('SELECT user_id FROM dm_members WHERE channel_id = ?').all(c.id).map((r) => r.user_id).filter((id) => id !== uid);
    const last = q('SELECT MAX(id) AS id FROM messages WHERE channel_id = ?').get(c.id);
    const mine = q('SELECT archived, pinned FROM dm_members WHERE channel_id = ? AND user_id = ?').get(c.id, uid);
    return { ...channelOut(c), recipients, lastMessageId: last?.id || null, archived: !!mine?.archived, pinned: mine?.pinned || 0 };
  }
  // канал MessangeGo: публичные поля + роль и закрепление для конкретного человека
  function bcOut(c, uid) {
    const m = q('SELECT * FROM bc_meta WHERE channel_id = ?').get(c.id) || {};
    const sub = uid ? q('SELECT role, pinned FROM bc_subs WHERE channel_id = ? AND user_id = ?').get(c.id, uid) : null;
    const subscribers = q('SELECT COUNT(*) AS n FROM bc_subs WHERE channel_id = ?').get(c.id).n;
    const last = q('SELECT MAX(id) AS id FROM messages WHERE channel_id = ?').get(c.id);
    return { ...channelOut(c), handle: m.handle, color: m.color, avatar: m.avatar || null, ownerId: m.owner_id, subscribers, role: sub?.role || null, pinned: sub?.pinned || 0, lastMessageId: last?.id || null };
  }
  const bcRole = (cid, uid) => q('SELECT role FROM bc_subs WHERE channel_id = ? AND user_id = ?').get(cid, uid)?.role;
  const canPost = (cid, uid) => ['owner', 'admin'].includes(bcRole(cid, uid));

  // чёрный список: a заблокировал b
  const blocked = (a, b) => !!q('SELECT 1 FROM blocks WHERE user_id = ? AND blocked_id = ?').get(a, b);
  const dmPeer = (ch, uid) => q('SELECT user_id FROM dm_members WHERE channel_id = ? AND user_id != ?').get(ch.id, uid)?.user_id;

  // ───────────────────────── access helpers ─────────────────────────
  function canAccess(uid, ch) {
    if (!ch) return false;
    if (ch.type === 'broadcast') return !!q('SELECT 1 FROM bc_subs WHERE channel_id = ? AND user_id = ?').get(ch.id, uid);
    if (ch.guild_id) return !!getMember(ch.guild_id, uid);
    return !!q('SELECT 1 FROM dm_members WHERE channel_id = ? AND user_id = ?').get(ch.id, uid);
  }
  function requireChannel(uid, channelId) {
    const ch = getChannel(channelId);
    if (!canAccess(uid, ch)) fail('Нет доступа к комнате');
    return ch;
  }
  function requireAdmin(uid, gid) {
    const m = getMember(gid, uid);
    if (!m || (m.role !== 'owner' && m.role !== 'admin')) fail('Недостаточно прав');
    return m;
  }
  function relatedUserIds(uid) {
    const ids = new Set([uid]);
    for (const r of q(`SELECT DISTINCT m2.user_id FROM guild_members m1 JOIN guild_members m2 ON m1.guild_id = m2.guild_id WHERE m1.user_id = ?`).all(uid)) ids.add(r.user_id);
    for (const r of q(`SELECT DISTINCT d2.user_id FROM dm_members d1 JOIN dm_members d2 ON d1.channel_id = d2.channel_id WHERE d1.user_id = ?`).all(uid)) ids.add(r.user_id);
    for (const r of q(`SELECT requester_id AS a, addressee_id AS b FROM friends WHERE requester_id = ? OR addressee_id = ?`).all(uid, uid)) { ids.add(r.a); ids.add(r.b); }
    return [...ids];
  }

  // ───────────────────────── presence & voice state ─────────────────────────
  const online = new Map(); // userId -> Set(socketId)
  const voice = new Map(); // channelId -> Map(userId -> { socketId, muted, deafened, video })
  const userVoice = new Map(); // userId -> channelId

  const presenceOf = (uid) => {
    if (!online.get(uid)?.size) return 'offline';
    const st = q('SELECT status FROM users WHERE id = ?').get(uid)?.status || 'online';
    return st === 'invisible' ? 'offline' : st;
  };
  const voiceMembers = (cid) => [...(voice.get(cid) || new Map())].map(([userId, v]) => ({ userId, muted: v.muted, deafened: v.deafened, video: !!v.video }));

  // ───────────────────────── HTTP ─────────────────────────
  const app = express();
  app.disable('x-powered-by');
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));
  // установка на iPhone из MessangeGo Hub (подписанный на телефоне .ipa → ссылка itms-services)
  registerOta(app, { log, publicUrl: process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL });
  // Коды на номер через своего Telegram-бота (бесплатно) — если задан TELEGRAM_BOT_TOKEN
  const tgBot = process.env.TELEGRAM_BOT_TOKEN
    ? createTgBot({ token: process.env.TELEGRAM_BOT_TOKEN.trim(), issueCode: (e164) => issuePhoneCode(e164), publicUrl: process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL, q, app, log, codeTtl: CODE_TTL })
    : null;
  tgBot?.init();
  // если бот настроен, коды идут только через него — даже когда Telegram временно недоступен
  const ice = createIceProvider({ log });
  ice.get(); // заранее получаем пароли ретранслятора, чтобы вход в эфир не ждал
  const phoneMode = () => (tgBot ? 'tgbot' : sms.mode);
  app.use('/uploads', express.static(uploadsDir, { maxAge: '30d', immutable: true }));
  // на хостинге файла может не быть на временном диске — берём его из облака
  if (cloud) app.get('/uploads/:name', async (req, res, next) => {
    const name = path.basename(req.params.name);
    try { if (await cloud.fetchUpload(name, path.join(uploadsDir, name))) return res.sendFile(path.join(uploadsDir, name), { maxAge: '30d', immutable: true }); }
    catch (e) { log('[cloud]', e.message); }
    next();
  });

  const authUser = (req) => {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) return null;
    const s = q('SELECT user_id FROM sessions WHERE token_hash = ?').get(sha(token));
    return s ? getUser(s.user_id) : null;
  };
  const handler = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); }
    catch (e) {
      if (!(e instanceof UserError)) log('[server] error', e);
      res.status(400).json({ error: e instanceof UserError ? e.message : 'Внутренняя ошибка сервера' });
    }
  };

  app.get('/api/health', (req, res) => res.json({ app: APP_ID, version: SERVER_VERSION, smsMode: phoneMode(), mailMode: mailer.mode, storage: cloud ? 'cloud' : 'local', voiceRelay: ice.mode, plus: plus.mode }));

  // На публичном сервере (Render или задан PUBLIC_URL) тестовый режим запрещён:
  // показ кода прямо в приложении позволил бы войти в чужой аккаунт. Разрешить можно ALLOW_DEV_CODES=1.
  const publicServer = !!(process.env.RENDER || process.env.PUBLIC_URL) && process.env.ALLOW_DEV_CODES !== '1';

  // ── MessangeGo Plus: подписка и оплата (server/plus.js) ──
  const plus = createPlus({
    q, app, log, publicServer, authUser, getUser,
    publicUrl: process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL,
    onChange: (userId) => {
      const u = getUser(userId);
      broadcastToRelated(userId, 'user:update', publicUser(u));
      io.to('u:' + userId).emit('me:update', privateUser(u));
    },
    onGift: (fromId, toId) => io.to('u:' + toId).emit('plus:gift', { from: publicUser(getUser(fromId)) }),
  });

  // ── коды и билеты входа без хранения ──
  // Код вычисляется из «назначения» (номер, почта), минуты и секрета сервера (HMAC) и так же проверяется.
  // Поэтому код, который ушёл в Telegram или на почту, подходит, даже если бесплатный хостинг
  // успел перезапуститься, уснуть или обновиться между отправкой и вводом.
  const codeSecret = (() => {
    if (process.env.CODE_SECRET) return process.env.CODE_SECRET;
    const env = [process.env.TELEGRAM_BOT_TOKEN, process.env.SUPABASE_KEY, process.env.MAIL_WEBHOOK_SECRET].filter(Boolean).join('|');
    if (env) return crypto.createHash('sha256').update('mg-codes|' + env).digest('hex');
    const f = path.join(dataDir, 'code-secret');
    try { const s = fs.readFileSync(f, 'utf8').trim(); if (s) return s; } catch {}
    const s = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(f, s);
    return s;
  })();
  const STEP = 60 * 1000;
  const hmac = (s) => crypto.createHmac('sha256', codeSecret).update(s).digest();
  const codeAt = (purpose, w) => String(hmac(`code|${purpose}|${w}`).readUInt32BE(0) % 1_000_000).padStart(6, '0');
  // использованные коды: в памяти и в базе (чтобы код нельзя было ввести второй раз и после перезапуска)
  const usedMem = new Map();
  const usedCodes = {
    get: (k) => usedMem.get(k) ?? q('SELECT expires_at FROM used_codes WHERE key = ?').get(k)?.expires_at,
    set: (k, exp) => { usedMem.set(k, exp); q('INSERT OR REPLACE INTO used_codes (key, expires_at) VALUES (?, ?)').run(k, exp); },
  };
  const codeFails = new Map(); // назначение -> { n, until }
  /** Код для назначения: в пределах минуты — тот же самый (повторная отправка не сбивает с толку). */
  function newCode(purpose) {
    const w = Math.floor(now() / STEP);
    for (let k = 0; k < 3; k++) if (!(usedCodes.get(purpose + '|' + codeAt(purpose, w + k)) > now())) return codeAt(purpose, w + k);
    return codeAt(purpose, w + 3);
  }
  function checkCode(purpose, code, ttl) {
    const c = String(code || '').replace(/\D/g, '');
    const f = codeFails.get(purpose);
    if (f && f.until > now() && f.n >= MAX_CODE_ATTEMPTS) fail('Слишком много неверных попыток. Подождите 10 минут и запросите новый код');
    const w = Math.floor(now() / STEP);
    const match = (k) => c.length === 6 && crypto.timingSafeEqual(Buffer.from(codeAt(purpose, w - k)), Buffer.from(c));
    const live = Math.ceil(ttl / STEP);
    for (let k = -3; k <= live; k++) {
      if (!match(k)) continue;
      const key = purpose + '|' + c;
      if (usedCodes.get(key) > now()) fail('Этот код уже использован. Запросите новый');
      usedCodes.set(key, now() + ttl + 5 * STEP);
      codeFails.delete(purpose);
      return;
    }
    for (let k = live + 1; k <= live + 60; k++) if (match(k)) fail('Срок действия кода истёк. Запросите новый');
    codeFails.set(purpose, { n: (f && f.until > now() ? f.n : 0) + 1, until: now() + 10 * STEP });
    fail('Неверный код. Проверьте цифры — или запросите новый');
  }
  setInterval(() => {
    const t = now();
    for (const [k, v] of usedMem) if (v < t) usedMem.delete(k);
    if (q('SELECT 1 FROM used_codes WHERE expires_at < ? LIMIT 1').get(t)) q('DELETE FROM used_codes WHERE expires_at < ?').run(t);
    for (const [k, v] of codeFails) if (v.until < t) codeFails.delete(k);
  }, 10 * STEP).unref();
  /** Подписанный билет (шаг с почтой, регистрация) — сервер ничего не хранит, проверяет подпись и срок. */
  const signTicket = (obj) => {
    const b = Buffer.from(JSON.stringify(obj)).toString('base64url');
    return b + '.' + hmac('ticket|' + b).toString('base64url').slice(0, 32);
  };
  const readTicket = (t, kind) => {
    const [b, s] = String(t || '').split('.');
    if (!b || !s) return null;
    const good = hmac('ticket|' + b).toString('base64url').slice(0, 32);
    if (s.length !== good.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(good))) return null;
    try { const o = JSON.parse(Buffer.from(b, 'base64url').toString('utf8')); return o.k === kind && o.e > now() ? o : null; } catch { return null; }
  };

  // ── коды на почту ──
  async function issueEmailCode(key, userId, email, purpose) {
    if (publicServer && mailer.mode === 'dev') fail('Отправка писем на сервере не настроена. Сообщите владельцу сервера');
    const ex = q('SELECT sent_at FROM email_codes WHERE key = ?').get(key);
    if (ex && now() - ex.sent_at < RESEND_AFTER) fail(`Повторно отправить письмо можно через ${Math.ceil((RESEND_AFTER - (now() - ex.sent_at)) / 1000)} с`);
    const code = newCode(`mail|${key}|${String(email).toLowerCase()}`);
    const { devCode } = await mailer.sendCode(email, code, purpose);
    q(`INSERT INTO email_codes (key, user_id, email, code_hash, expires_at, attempts, sent_at) VALUES (?, ?, ?, ?, ?, 0, ?)
       ON CONFLICT(key) DO UPDATE SET user_id = excluded.user_id, email = excluded.email, code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at`)
      .run(key, userId, email, sha(key + ':' + code), now() + EMAIL_CODE_TTL, now());
    return { devCode, email: maskEmail(email), resendIn: RESEND_AFTER / 1000, mailMode: mailer.mode };
  }
  /** email — адрес, куда ушло письмо; если не передан, берётся из записи (привязка новой почты). */
  function checkEmailCode(key, code, email) {
    const row = q('SELECT * FROM email_codes WHERE key = ?').get(key);
    const to = email || row?.email;
    if (!to) fail('Код истёк. Отправьте новый');
    checkCode(`mail|${key}|${String(to).toLowerCase()}`, code, EMAIL_CODE_TTL);
    q('DELETE FROM email_codes WHERE key = ?').run(key);
    return { ...(row || {}), email: to };
  }

  // ── сайт и загрузки ──
  const websiteDir = path.join(ROOT_DIR, 'website');
  const downloadsDir = dlDir || process.env.DOWNLOADS_DIR || path.join(ROOT_DIR, 'release');
  const listDownloads = () => {
    try {
      return fs.readdirSync(downloadsDir).filter((n) => /\.(exe|apk|ipa|dmg|zip)$/i.test(n) && !/uninstaller/i.test(n)).map((n) => {
        const st = fs.statSync(path.join(downloadsDir, n));
        return { name: n, size: st.size, updatedAt: st.mtimeMs, url: '/download/' + encodeURIComponent(n), kind: /setup/i.test(n) ? 'setup' : /portable/i.test(n) ? 'portable' : 'other' };
      });
    } catch { return []; }
  };
  // github — «логин/репозиторий» из package.json: если своих файлов нет, сайт возьмёт их из GitHub Releases
  const githubRepo = (() => {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')).repository;
      const url = typeof r === 'string' ? r : r?.url;
      return url?.match(/github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/)?.[1] || null;
    } catch { return null; }
  })();
  app.get('/api/downloads', (req, res) => res.json({ version: SERVER_VERSION, files: listDownloads(), github: githubRepo }));
  app.get('/download/:file', (req, res) => {
    const file = listDownloads().find((x) => x.name === req.params.file);
    if (!file) return res.status(404).send('Файл не найден');
    res.download(path.join(downloadsDir, file.name));
  });
  if (fs.existsSync(websiteDir)) app.use(express.static(websiteDir, { maxAge: 0 }));

  function parsePhone(phone, country) {
    const p = parsePhoneNumberFromString(String(phone || ''), country || undefined);
    if (!p || !p.isValid()) fail('Некорректный номер телефона');
    return { e164: p.number, country: p.country || country };
  }

  /** Код на номер (вычисляемый, см. newCode). В базе — только время отправки, для паузы «повторить через 30 с». */
  function issuePhoneCode(e164) {
    const code = newCode('phone|' + e164);
    q(`INSERT INTO codes (phone, code_hash, expires_at, attempts, sent_at) VALUES (?, ?, ?, 0, ?)
       ON CONFLICT(phone) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at`)
      .run(e164, sha(e164 + ':' + code), now() + CODE_TTL, now());
    return code;
  }

  app.post('/api/auth/request-code', handler(async (req) => {
    const { e164, country } = parsePhone(req.body.phone, req.body.country);
    const existing = q('SELECT sent_at FROM codes WHERE phone = ?').get(e164);
    if (existing && now() - existing.sent_at < RESEND_AFTER) {
      fail(`Повторно запросить код можно через ${Math.ceil((RESEND_AFTER - (now() - existing.sent_at)) / 1000)} с`);
    }
    const code = issuePhoneCode(e164);
    const isNew = !q('SELECT 1 FROM users WHERE phone = ?').get(e164);
    if (tgBot) {
      let tg;
      try { tg = await tgBot.send(e164); }
      catch (e) {
        // код не доставлен — не держим паузу «повторить через 30 с» и показываем понятную причину
        q('DELETE FROM codes WHERE phone = ?').run(e164);
        log('[tgbot]', e.message);
        fail(e.message.startsWith('Telegram') || e.message.startsWith('Не удалось') ? e.message : 'Не удалось отправить код в Telegram. Попробуйте ещё раз');
      }
      return { phone: e164, country, isNew, resendIn: RESEND_AFTER / 1000, devCode: null, smsMode: 'tgbot', ...tg };
    }
    if (publicServer && sms.mode === 'dev') {
      q('DELETE FROM codes WHERE phone = ?').run(e164);
      fail('Отправка кодов на сервере не настроена. Сообщите владельцу сервера');
    }
    const { devCode } = await sms.send(e164, code);
    return { phone: e164, country, isNew, resendIn: RESEND_AFTER / 1000, devCode, smsMode: sms.mode };
  }));

  function createSession(uid, device) {
    const token = crypto.randomBytes(32).toString('hex');
    q('INSERT INTO sessions (token_hash, user_id, device, created_at, last_seen) VALUES (?, ?, ?, ?, ?)')
      .run(sha(token), uid, clean(device, 100), now(), now());
    return token;
  }

  app.post('/api/auth/verify', handler(async (req) => {
    const { e164, country } = parsePhone(req.body.phone, req.body.country);
    checkCode('phone|' + e164, req.body.code, CODE_TTL);
    q('DELETE FROM codes WHERE phone = ?').run(e164);
    const user = q('SELECT * FROM users WHERE phone = ?').get(e164);
    if (user && user.twofa && user.email) {
      const t = signTicket({ k: 'login', u: user.id, e: now() + 2 * EMAIL_CODE_TTL });
      // письмо могли уже отправить минуту назад — тогда просто ждём его, без ошибки «повторно через…»
      let sent;
      try { sent = await issueEmailCode('login:' + user.id, user.id, user.email, 'login'); }
      catch (e) { if (!(e instanceof UserError) || !/Повторно/.test(e.message)) throw e; sent = { email: maskEmail(user.email), resendIn: RESEND_AFTER / 1000, mailMode: mailer.mode }; }
      return { needs2fa: true, loginTicket: t, ...sent };
    }
    if (user) return { token: createSession(user.id, req.body.device), user: privateUser(user) };
    return { needsProfile: true, signupToken: signTicket({ k: 'signup', p: e164, c: country, e: now() + SIGNUP_TTL }) };
  }));

  app.post('/api/auth/verify-2fa', handler(async (req) => {
    const t = readTicket(req.body.loginTicket, 'login');
    if (!t) fail('Время входа истекло. Начните заново');
    const user = getUser(t.u);
    if (!user || !user.email) fail('Аккаунт не найден');
    checkEmailCode('login:' + user.id, req.body.code, user.email);
    return { token: createSession(user.id, req.body.device), user: privateUser(user) };
  }));

  app.post('/api/auth/resend-2fa', handler(async (req) => {
    const t = readTicket(req.body.loginTicket, 'login');
    if (!t) fail('Время входа истекло. Начните заново');
    const user = getUser(t.u);
    if (!user || !user.email) fail('Аккаунт не найден');
    return issueEmailCode('login:' + user.id, user.id, user.email, 'login');
  }));

  app.get('/api/auth/username-available', handler(async (req) => {
    const u = String(req.query.u || '').trim();
    if (!USERNAME_RE.test(u)) return { available: false, reason: 'От 3 до 32 символов: латинские буквы и цифры' };
    const taken = !!q('SELECT 1 FROM users WHERE username = ?').get(u);
    return { available: !taken, reason: taken ? 'Это имя пользователя уже занято' : null };
  }));

  app.post('/api/auth/register', handler(async (req) => {
    const tk = readTicket(req.body.signupToken, 'signup');
    if (!tk) fail('Сессия регистрации истекла. Начните заново');
    const t = { phone: tk.p, country: tk.c };
    const username = String(req.body.username || '').trim();
    const displayName = clean(req.body.displayName, 32);
    if (!displayName) fail('Введите имя');
    if (!USERNAME_RE.test(username)) fail('Имя пользователя: от 3 до 32 символов — только латинские буквы (заглавные и строчные) и цифры');
    if (q('SELECT 1 FROM users WHERE username = ?').get(username)) fail('Это имя пользователя уже занято');
    if (q('SELECT 1 FROM users WHERE phone = ?').get(t.phone)) fail('Этот номер уже зарегистрирован');
    const palette = ['#6750A4', '#0B57D0', '#146C2E', '#B3261E', '#7D5260', '#006A6A', '#8C4A00', '#4355B9'];
    const id = newId();
    q(`INSERT INTO users (id, phone, country, username, display_name, avatar, banner_color, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, t.phone, t.country || '', username, displayName, req.body.avatar || null, palette[crypto.randomInt(0, palette.length)], now());
    return { token: createSession(id, req.body.device), user: privateUser(getUser(id)) };
  }));

  app.post('/api/auth/logout', handler(async (req) => {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    q('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
    return { ok: true };
  }));

  const upload = multer({
    storage: multer.diskStorage({
      destination: uploadsDir,
      filename: (req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10);
        cb(null, crypto.randomBytes(16).toString('hex') + ext);
      },
    }),
    limits: { fileSize: 25 * 1024 * 1024, files: 10 },
  });

  app.post('/api/upload', (req, res, next) => {
    // Загрузка аватара во время регистрации разрешена по signup-токену
    const ticket = req.headers['x-signup-token'];
    req.uploader = authUser(req) || (ticket && readTicket(ticket, 'signup') ? { id: 'signup' } : null);
    if (!req.uploader) return res.status(401).json({ error: 'Требуется вход' });
    next();
  }, upload.array('files', 10), async (req, res) => {
    if (cloud) {
      try { await Promise.all((req.files || []).map((f) => cloud.onUpload(f.path))); }
      catch (e) { log('[cloud]', e.message); return res.status(502).json({ error: 'Не удалось сохранить файл, попробуйте ещё раз' }); }
    }
    res.json({
      files: (req.files || []).map((f) => ({
        url: '/uploads/' + f.filename,
        name: Buffer.from(f.originalname, 'latin1').toString('utf8'),
        size: f.size,
        mime: f.mimetype,
      })),
    });
  });

  app.use((err, req, res, next) => {
    if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Файл больше 25 МБ' });
    log('[server] http error', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  });

  // ───────────────────────── Socket.IO ─────────────────────────
  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: '*' }, maxHttpBufferSize: 2e6 });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    const s = token && q('SELECT user_id FROM sessions WHERE token_hash = ?').get(sha(token));
    if (!s) return next(new Error('unauthorized'));
    q('UPDATE sessions SET last_seen = ? WHERE token_hash = ?').run(now(), sha(token));
    socket.data.userId = s.user_id;
    socket.data.tokenHash = sha(token);
    next();
  });

  const roomsForChannel = (ch) => ch.type === 'broadcast' ? ['c:' + ch.id] : ch.guild_id
    ? ['g:' + ch.guild_id]
    : q('SELECT user_id FROM dm_members WHERE channel_id = ?').all(ch.id).map((r) => 'u:' + r.user_id);

  const broadcastToRelated = (uid, event, payload) => {
    io.to(relatedUserIds(uid).map((id) => 'u:' + id)).emit(event, payload);
  };

  function buildReady(uid) {
    const me = getUser(uid);
    const guilds = q('SELECT g.* FROM guilds g JOIN guild_members m ON m.guild_id = g.id WHERE m.user_id = ? ORDER BY m.joined_at').all(uid).map(guildOut);
    const dms = q(`SELECT c.* FROM channels c JOIN dm_members d ON d.channel_id = c.id WHERE d.user_id = ? AND COALESCE(d.hidden, 0) = 0`).all(uid).map((c) => dmOut(c, uid));
    const blockedIds = q('SELECT blocked_id FROM blocks WHERE user_id = ?').all(uid).map((r) => r.blocked_id);
    const broadcasts = q('SELECT c.* FROM channels c JOIN bc_subs s ON s.channel_id = c.id WHERE s.user_id = ?').all(uid).map((c) => bcOut(c, uid));
    const friends = q(`SELECT * FROM friends WHERE requester_id = ? OR addressee_id = ?`).all(uid, uid).map((f) => {
      const other = f.requester_id === uid ? f.addressee_id : f.requester_id;
      return { userId: other, status: f.status === 'accepted' ? 'accepted' : (f.requester_id === uid ? 'outgoing' : 'incoming'), since: f.created_at };
    });
    const userIds = new Set(relatedUserIds(uid));
    const users = {};
    const presence = {};
    for (const id of userIds) { const u = getUser(id); if (u) { users[id] = publicUser(u); presence[id] = presenceOf(id); } }
    const channelIds = [...guilds.flatMap((g) => g.channels.map((c) => c.id)), ...dms.map((d) => d.id), ...broadcasts.map((b) => b.id)];
    const lastMessages = {};
    const readStates = {};
    for (const r of q('SELECT channel_id, last_read_id FROM read_states WHERE user_id = ?').all(uid)) readStates[r.channel_id] = r.last_read_id;
    const previews = {};
    const unreadCounts = {};
    for (const cid of channelIds) {
      const r = q('SELECT id, author_id, content, attachments, type, created_at FROM messages WHERE channel_id = ? AND id NOT IN (SELECT message_id FROM hidden_messages WHERE user_id = ?) ORDER BY id DESC LIMIT 1').get(cid, uid);
      if (!r?.id) continue;
      lastMessages[cid] = r.id;
      previews[cid] = previewOf(r);
      const read = readStates[cid] || '';
      const n = q('SELECT COUNT(*) AS n FROM messages WHERE channel_id = ? AND id > ? AND author_id != ?').get(cid, read, uid).n;
      if (n) unreadCounts[cid] = n;
    }
    // до какого сообщения дочитали другие участники — для двух галочек «прочитано»
    const peerReads = {};
    for (const cid of channelIds) {
      const m = q('SELECT MAX(last_read_id) AS m FROM read_states WHERE channel_id = ? AND user_id != ?').get(cid, uid)?.m;
      if (m) peerReads[cid] = m;
    }
    const voiceStates = {};
    for (const g of guilds) for (const c of g.channels) if (voice.get(c.id)?.size) voiceStates[c.id] = voiceMembers(c.id);
    return { me: privateUser(me), users, presence, guilds, dms, broadcasts, blocked: blockedIds, friends, lastMessages, previews, unreadCounts, readStates, peerReads, voice: voiceStates, smsMode: phoneMode(), mailMode: mailer.mode };
  }

  function sendGuildToUser(uid, gid) {
    const g = guildOut(q('SELECT * FROM guilds WHERE id = ?').get(gid));
    const users = {};
    const presence = {};
    for (const m of g.members) { users[m.userId] = publicUser(getUser(m.userId)); presence[m.userId] = presenceOf(m.userId); }
    io.to('u:' + uid).emit('guild:create', { guild: g, users, presence, voice: Object.fromEntries(g.channels.filter((c) => voice.get(c.id)?.size).map((c) => [c.id, voiceMembers(c.id)])) });
    return g;
  }

  function insertMessage(channelId, authorId, content, extra = {}) {
    const id = newId();
    q(`INSERT INTO messages (id, channel_id, author_id, content, reply_to, attachments, type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, channelId, authorId, content, extra.replyTo || null, JSON.stringify(extra.attachments || []), extra.type || 'default', now());
    return messageOut(q('SELECT * FROM messages WHERE id = ?').get(id));
  }

  function leaveVoice(uid, socketId) {
    const cid = userVoice.get(uid);
    if (!cid) return;
    const map = voice.get(cid);
    const st = map?.get(uid);
    if (socketId && st && st.socketId !== socketId) return;
    map?.delete(uid);
    if (map && !map.size) voice.delete(cid);
    userVoice.delete(uid);
    const ch = getChannel(cid);
    if (ch) io.to(roomsForChannel(ch)).emit('voice:update', { channelId: cid, members: voiceMembers(cid) });
  }

  io.on('connection', (socket) => {
    const uid = socket.data.userId;
    socket.join('u:' + uid);
    for (const g of q('SELECT guild_id FROM guild_members WHERE user_id = ?').all(uid)) socket.join('g:' + g.guild_id);
    for (const b of q('SELECT channel_id FROM bc_subs WHERE user_id = ?').all(uid)) socket.join('c:' + b.channel_id);

    if (!online.has(uid)) online.set(uid, new Set());
    const wasOffline = online.get(uid).size === 0;
    online.get(uid).add(socket.id);
    if (wasOffline) broadcastToRelated(uid, 'presence', { userId: uid, status: presenceOf(uid) });

    const on = (event, fn) => socket.on(event, async (payload, ack) => {
      try {
        const data = await fn(payload || {});
        if (typeof ack === 'function') ack({ ok: true, data });
      } catch (e) {
        if (!(e instanceof UserError)) log('[socket]', event, e);
        if (typeof ack === 'function') ack({ ok: false, error: e instanceof UserError ? e.message : 'Внутренняя ошибка сервера' });
      }
    });

    on('ready', () => buildReady(uid));

    // ── пользователь ──
    on('user:update', (p) => {
      const u = getUser(uid);
      const displayName = p.displayName !== undefined ? clean(p.displayName, 32) : u.display_name;
      if (!displayName) fail('Имя не может быть пустым');
      let username = u.username;
      if (p.username !== undefined && String(p.username).trim() !== u.username) {
        username = String(p.username).trim();
        if (!USERNAME_RE.test(username)) fail('Имя пользователя: от 3 до 32 символов — только латинские буквы (заглавные и строчные) и цифры');
        if (q('SELECT 1 FROM users WHERE username = ? AND id != ?').get(username, uid)) fail('Это имя пользователя уже занято');
      }
      const status = ['online', 'idle', 'dnd', 'invisible'].includes(p.status) ? p.status : u.status;
      const plus = !!plusOf(u);
      const fileOk = (v) => v === null || (typeof v === 'string' && v.startsWith('/uploads/') && v.length < 80);
      if (p.avatar !== undefined && p.avatar !== u.avatar) {
        if (!fileOk(p.avatar)) fail('Неверный файл аватара');
        if (isAnimated(p.avatar) && !plus) fail('Анимированные аватарки доступны с MessangeGo Plus');
      }
      if (p.banner !== undefined && p.banner !== u.banner) {
        if (!fileOk(p.banner)) fail('Неверный файл баннера');
        if (p.banner && !plus) fail('Свой баннер доступен с MessangeGo Plus');
        q('UPDATE users SET banner = ? WHERE id = ?').run(p.banner, uid);
      }
      if (p.plusStyle && typeof p.plusStyle === 'object') {
        if (!plus) fail('Оформление профиля доступно с MessangeGo Plus');
        let st = {}; try { st = JSON.parse(u.plus_style || '{}') || {}; } catch { /* */ }
        if (PLUS_FRAMES.includes(p.plusStyle.frame)) st.frame = p.plusStyle.frame;
        if (PLUS_GLOWS.includes(p.plusStyle.glow)) st.glow = p.plusStyle.glow;
        q('UPDATE users SET plus_style = ? WHERE id = ?').run(JSON.stringify(st), uid);
      }
      q(`UPDATE users SET display_name = ?, username = ?, avatar = ?, banner_color = ?, bio = ?, custom_status = ?, status = ? WHERE id = ?`).run(
        displayName, username,
        p.avatar !== undefined ? p.avatar : u.avatar,
        p.bannerColor !== undefined ? clean(p.bannerColor, 9) : u.banner_color,
        p.bio !== undefined ? clean(p.bio, 190) : u.bio,
        p.customStatus !== undefined ? clean(p.customStatus, 64) : u.custom_status,
        status, uid,
      );
      const fresh = getUser(uid);
      broadcastToRelated(uid, 'user:update', publicUser(fresh));
      io.to('u:' + uid).emit('me:update', privateUser(fresh));
      if (status !== u.status) broadcastToRelated(uid, 'presence', { userId: uid, status: presenceOf(uid) });
      return privateUser(fresh);
    });

    on('user:get', ({ userId }) => {
      const u = getUser(userId);
      if (!u) fail('Пользователь не найден');
      const mutualGuilds = q(`SELECT m1.guild_id FROM guild_members m1 JOIN guild_members m2 ON m1.guild_id = m2.guild_id WHERE m1.user_id = ? AND m2.user_id = ?`).all(uid, userId).map((r) => r.guild_id);
      return { user: publicUser(u), presence: presenceOf(userId), mutualGuilds };
    });

    // ── почта и двухэтапная проверка ──
    const pushMe = () => io.to('u:' + uid).emit('me:update', privateUser(getUser(uid)));

    on('email:bind', async ({ email }) => {
      email = String(email || '').trim().toLowerCase();
      if (!EMAIL_RE.test(email) || email.length > 254) fail('Некорректный адрес почты');
      if (q('SELECT 1 FROM users WHERE email = ? AND id != ?').get(email, uid)) fail('Эта почта уже привязана к другому аккаунту');
      const u = getUser(uid);
      if (u.twofa && u.email && u.email !== email) fail('Сначала выключите двухэтапную проверку');
      return issueEmailCode('bind:' + uid, uid, email, 'bind');
    });

    on('email:confirm', ({ code }) => {
      const row = checkEmailCode('bind:' + uid, code);
      if (row.user_id !== uid) fail('Неверный код');
      q('UPDATE users SET email = ? WHERE id = ?').run(row.email, uid);
      pushMe();
      return privateUser(getUser(uid));
    });

    on('email:remove', () => {
      if (getUser(uid).twofa) fail('Сначала выключите двухэтапную проверку');
      q('UPDATE users SET email = NULL WHERE id = ?').run(uid);
      pushMe();
      return privateUser(getUser(uid));
    });

    on('twofa:enable', () => {
      if (!getUser(uid).email) fail('Сначала привяжите и подтвердите почту');
      q('UPDATE users SET twofa = 1 WHERE id = ?').run(uid);
      pushMe();
      return privateUser(getUser(uid));
    });

    // Выключение защищено кодом с почты
    on('twofa:requestDisable', async () => {
      const u = getUser(uid);
      if (!u.twofa || !u.email) fail('Двухэтапная проверка не включена');
      return issueEmailCode('disable:' + uid, uid, u.email, 'login');
    });

    on('twofa:disable', ({ code }) => {
      checkEmailCode('disable:' + uid, code);
      q('UPDATE users SET twofa = 0 WHERE id = ?').run(uid);
      pushMe();
      return privateUser(getUser(uid));
    });

    on('sessions:logoutAll', () => {
      q('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(uid, socket.data.tokenHash);
      return { ok: true };
    });

    // ── серверы (гильдии) ──
    on('guild:create', (p) => {
      const name = clean(p.name, 64);
      if (!name) fail('Введите название сообщества');
      const gid = newId();
      tx(() => {
        q('INSERT INTO guilds (id, name, icon, color, description, owner_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(gid, name, p.icon || null, clean(p.color, 9) || null, clean(p.description, 300), uid, now());
        q('INSERT INTO guild_members (guild_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(gid, uid, 'owner', now());
        const template = p.template || 'default';
        const channels = template === 'gaming'
          ? [['text', '💬 Болталка', 'Разговоры'], ['text', '📸 Скриншоты', 'Разговоры'], ['text', '🎮 Ищу команду', 'Разговоры'], ['voice', '🛋️ Лобби', 'Эфир'], ['voice', '🎧 В игре', 'Эфир']]
          : template === 'study'
            ? [['text', '📢 Объявления', 'Важное'], ['text', '💬 Общая', 'Разговоры'], ['text', '📚 Домашка', 'Разговоры'], ['text', '📎 Материалы', 'Разговоры'], ['voice', '🎓 Учимся вместе', 'Эфир']]
            : template === 'friends'
              ? [['text', '💬 Общая', 'Разговоры'], ['text', '😂 Мемы', 'Разговоры'], ['text', '🗓️ Планы', 'Разговоры'], ['voice', '🎉 Тусовка', 'Эфир']]
              : [['text', '💬 Общая', 'Разговоры'], ['voice', '🎙️ Эфир', 'Эфир']];
        channels.forEach(([type, cname, cat], i) => {
          q('INSERT INTO channels (id, guild_id, type, name, category, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(newId(), gid, type, cname, cat, i, now());
        });
      });
      io.in('u:' + uid).socketsJoin('g:' + gid);
      return sendGuildToUser(uid, gid);
    });

    on('guild:update', (p) => {
      requireAdmin(uid, p.guildId);
      const g = q('SELECT * FROM guilds WHERE id = ?').get(p.guildId);
      const name = p.name !== undefined ? clean(p.name, 64) : g.name;
      if (!name) fail('Введите название сообщества');
      q('UPDATE guilds SET name = ?, icon = ?, color = ?, description = ? WHERE id = ?').run(
        name, p.icon !== undefined ? p.icon : g.icon, p.color !== undefined ? clean(p.color, 9) : g.color,
        p.description !== undefined ? clean(p.description, 300) : g.description, g.id);
      const fresh = q('SELECT * FROM guilds WHERE id = ?').get(g.id);
      const out = { id: fresh.id, name: fresh.name, icon: fresh.icon, color: fresh.color, description: fresh.description, ownerId: fresh.owner_id };
      io.to('g:' + g.id).emit('guild:update', out);
      return out;
    });

    on('guild:delete', ({ guildId }) => {
      const g = q('SELECT * FROM guilds WHERE id = ?').get(guildId);
      if (!g || g.owner_id !== uid) fail('Удалить сообщество может только владелец');
      for (const c of q('SELECT id FROM channels WHERE guild_id = ?').all(guildId)) {
        for (const userId of [...(voice.get(c.id)?.keys() || [])]) leaveVoice(userId);
      }
      q('DELETE FROM guilds WHERE id = ?').run(guildId);
      io.to('g:' + guildId).emit('guild:delete', { guildId });
      io.in('g:' + guildId).socketsLeave('g:' + guildId);
      return { ok: true };
    });

    function removeMember(gid, userId) {
      const vc = userVoice.get(userId);
      if (vc && getChannel(vc)?.guild_id === gid) leaveVoice(userId);
      q('DELETE FROM guild_members WHERE guild_id = ? AND user_id = ?').run(gid, userId);
      io.in('u:' + userId).socketsLeave('g:' + gid);
      io.to('u:' + userId).emit('guild:delete', { guildId: gid });
      io.to('g:' + gid).emit('guild:memberRemove', { guildId: gid, userId });
    }

    on('guild:leave', ({ guildId }) => {
      const m = getMember(guildId, uid);
      if (!m) fail('Вы не участник сообщества');
      if (m.role === 'owner') fail('Владелец не может покинуть сообщество. Передайте права или удалите его');
      removeMember(guildId, uid);
      return { ok: true };
    });

    on('guild:kick', ({ guildId, userId }) => {
      const me = requireAdmin(uid, guildId);
      const target = getMember(guildId, userId);
      if (!target) fail('Пользователь не состоит в сообществе');
      if (target.role === 'owner' || (target.role === 'admin' && me.role !== 'owner')) fail('Недостаточно прав');
      removeMember(guildId, userId);
      return { ok: true };
    });

    on('guild:setRole', ({ guildId, userId, role }) => {
      const g = q('SELECT * FROM guilds WHERE id = ?').get(guildId);
      if (!g || g.owner_id !== uid) fail('Менять роли может только владелец');
      if (userId === uid) fail('Нельзя изменить свою роль');
      if (role === 'owner') {
        tx(() => {
          q('UPDATE guilds SET owner_id = ? WHERE id = ?').run(userId, guildId);
          q('UPDATE guild_members SET role = ? WHERE guild_id = ? AND user_id = ?').run('owner', guildId, userId);
          q('UPDATE guild_members SET role = ? WHERE guild_id = ? AND user_id = ?').run('admin', guildId, uid);
        });
        io.to('g:' + guildId).emit('guild:update', { id: guildId, ownerId: userId });
        io.to('g:' + guildId).emit('guild:memberUpdate', { guildId, userId: uid, role: 'admin' });
      } else {
        if (!['admin', 'member'].includes(role)) fail('Неизвестная роль');
        q('UPDATE guild_members SET role = ? WHERE guild_id = ? AND user_id = ?').run(role, guildId, userId);
      }
      io.to('g:' + guildId).emit('guild:memberUpdate', { guildId, userId, role });
      return { ok: true };
    });

    on('invite:create', ({ guildId }) => {
      if (!getMember(guildId, uid)) fail('Вы не участник сообщества');
      const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let code = '';
      for (let i = 0; i < 8; i++) code += alphabet[crypto.randomInt(0, alphabet.length)];
      q('INSERT INTO invites (code, guild_id, creator_id, created_at) VALUES (?, ?, ?, ?)').run(code, guildId, uid, now());
      return { code };
    });

    const inviteCode = (raw) => String(raw || '').trim().split('/').pop();

    on('invite:info', ({ code }) => {
      const inv = q('SELECT * FROM invites WHERE code = ?').get(inviteCode(code));
      if (!inv) fail('Приглашение недействительно');
      const g = q('SELECT * FROM guilds WHERE id = ?').get(inv.guild_id);
      const count = q('SELECT COUNT(*) AS n FROM guild_members WHERE guild_id = ?').get(g.id).n;
      const onlineCount = q('SELECT user_id FROM guild_members WHERE guild_id = ?').all(g.id).filter((m) => presenceOf(m.user_id) !== 'offline').length;
      return { guild: { id: g.id, name: g.name, icon: g.icon, color: g.color, description: g.description }, memberCount: count, onlineCount, joined: !!getMember(g.id, uid) };
    });

    on('guild:join', ({ code }) => {
      const inv = q('SELECT * FROM invites WHERE code = ?').get(inviteCode(code));
      if (!inv) fail('Приглашение недействительно');
      const gid = inv.guild_id;
      if (getMember(gid, uid)) return { guildId: gid, already: true };
      q('INSERT INTO guild_members (guild_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(gid, uid, 'member', now());
      q('UPDATE invites SET uses = uses + 1 WHERE code = ?').run(inv.code);
      io.to('g:' + gid).emit('guild:memberAdd', { guildId: gid, member: { userId: uid, role: 'member', joinedAt: now() }, user: publicUser(getUser(uid)), presence: presenceOf(uid) });
      io.in('u:' + uid).socketsJoin('g:' + gid);
      sendGuildToUser(uid, gid);
      const firstText = q(`SELECT id FROM channels WHERE guild_id = ? AND type = 'text' ORDER BY position LIMIT 1`).get(gid);
      if (firstText) {
        const msg = insertMessage(firstText.id, uid, '', { type: 'join' });
        io.to('g:' + gid).emit('message:new', { message: msg });
      }
      return { guildId: gid };
    });

    // ── каналы ──
    on('channel:create', (p) => {
      requireAdmin(uid, p.guildId);
      const type = p.type === 'voice' ? 'voice' : 'text';
      let name = clean(p.name, 48);
      if (!name) fail('Введите название комнаты');
      const pos = (q('SELECT MAX(position) AS p FROM channels WHERE guild_id = ?').get(p.guildId)?.p ?? -1) + 1;
      const id = newId();
      q('INSERT INTO channels (id, guild_id, type, name, topic, category, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, p.guildId, type, name, clean(p.topic, 300), clean(p.category, 48) || (type === 'voice' ? 'Эфир' : 'Разговоры'), pos, now());
      const out = channelOut(getChannel(id));
      io.to('g:' + p.guildId).emit('channel:create', out);
      return out;
    });

    on('channel:update', (p) => {
      const ch = getChannel(p.channelId);
      if (!ch?.guild_id) fail('Комната не найдена');
      requireAdmin(uid, ch.guild_id);
      let name = p.name !== undefined ? clean(p.name, 48) : ch.name;
      if (!name) fail('Введите название комнаты');
      q('UPDATE channels SET name = ?, topic = ?, category = ? WHERE id = ?').run(
        name, p.topic !== undefined ? clean(p.topic, 300) : ch.topic, p.category !== undefined ? clean(p.category, 48) : ch.category, ch.id);
      const out = channelOut(getChannel(ch.id));
      io.to('g:' + ch.guild_id).emit('channel:update', out);
      return out;
    });

    on('channel:delete', ({ channelId }) => {
      const ch = getChannel(channelId);
      if (!ch?.guild_id) fail('Комната не найдена');
      requireAdmin(uid, ch.guild_id);
      for (const userId of [...(voice.get(ch.id)?.keys() || [])]) leaveVoice(userId);
      q('DELETE FROM channels WHERE id = ?').run(ch.id);
      io.to('g:' + ch.guild_id).emit('channel:delete', { channelId: ch.id, guildId: ch.guild_id });
      return { ok: true };
    });

    // ── сообщения ──
    on('messages:list', ({ channelId, before, limit }) => {
      requireChannel(uid, channelId);
      const n = Math.min(Math.max(Number(limit) || 50, 1), 100);
      const rows = before
        ? q('SELECT * FROM messages WHERE channel_id = ? AND id < ? AND id NOT IN (SELECT message_id FROM hidden_messages WHERE user_id = ?) ORDER BY id DESC LIMIT ?').all(channelId, before, uid, n)
        : q('SELECT * FROM messages WHERE channel_id = ? AND id NOT IN (SELECT message_id FROM hidden_messages WHERE user_id = ?) ORDER BY id DESC LIMIT ?').all(channelId, uid, n);
      return { messages: rows.reverse().map(messageOut), hasMore: rows.length === n };
    });

    on('messages:search', ({ channelId, query }) => {
      requireChannel(uid, channelId);
      const s = clean(query, 100);
      if (!s) return { messages: [] };
      const like = '%' + s.replace(/[%_\\]/g, (m) => '\\' + m) + '%';
      const rows = q(`SELECT * FROM messages WHERE channel_id = ? AND content LIKE ? ESCAPE '\\' AND id NOT IN (SELECT message_id FROM hidden_messages WHERE user_id = ?) ORDER BY id DESC LIMIT 50`).all(channelId, like, uid);
      return { messages: rows.map(messageOut) };
    });

    on('messages:pinned', ({ channelId }) => {
      requireChannel(uid, channelId);
      return { messages: q('SELECT * FROM messages WHERE channel_id = ? AND pinned = 1 AND id NOT IN (SELECT message_id FROM hidden_messages WHERE user_id = ?) ORDER BY id DESC').all(channelId, uid).map(messageOut) };
    });

    on('message:send', (p) => {
      const ch = requireChannel(uid, p.channelId);
      if (ch.type === 'voice') fail('Это голосовая комната');
      const content = String(p.content ?? '').slice(0, 4000).replace(/^\s+$/, '');
      const attachments = Array.isArray(p.attachments)
        ? p.attachments.slice(0, 10).filter((a) => typeof a?.url === 'string' && a.url.startsWith('/uploads/'))
          .map((a) => {
            const out = { url: a.url, name: clean(a.name, 200), size: Number(a.size) || 0, mime: clean(a.mime, 100), width: Number(a.width) || undefined, height: Number(a.height) || undefined };
            if (a.kind === 'voice' || a.kind === 'circle') {
              out.kind = a.kind;
              out.duration = Math.min(3600, Math.max(0, Number(a.duration) || 0));
              if (Array.isArray(a.waveform)) out.waveform = a.waveform.slice(0, 64).map((v) => Math.round(Math.min(1, Math.max(0, Number(v) || 0)) * 100) / 100);
            }
            return out;
          })
        : [];
      if (!content.trim() && !attachments.length) fail('Пустое сообщение');
      let replyTo = null;
      if (p.replyTo) {
        const r = q('SELECT channel_id FROM messages WHERE id = ?').get(p.replyTo);
        if (r?.channel_id === ch.id) replyTo = p.replyTo;
      }
      if (ch.type === 'broadcast' && !canPost(ch.id, uid)) fail('Публиковать в канале может только его автор');
      if (ch.type === 'dm') {
        const peer = dmPeer(ch, uid);
        if (peer && blocked(uid, peer)) fail('Вы заблокировали этого человека. Разблокируйте, чтобы написать');
        if (peer && blocked(peer, uid)) fail('Сообщение не доставлено: человек ограничил круг тех, кто может ему писать');
        q('UPDATE dm_members SET hidden = 0 WHERE channel_id = ?').run(ch.id); // удалённый чат вернётся с новым сообщением
      }
      const msg = insertMessage(ch.id, uid, content.trim(), { replyTo, attachments });
      msg.nonce = p.nonce;
      q(`INSERT INTO read_states (user_id, channel_id, last_read_id) VALUES (?, ?, ?) ON CONFLICT(user_id, channel_id) DO UPDATE SET last_read_id = excluded.last_read_id`).run(uid, ch.id, msg.id);
      io.to(roomsForChannel(ch)).emit('peer:read', { channelId: ch.id, userId: uid, messageId: msg.id });
      const payload = { message: msg };
      if (ch.type === 'broadcast') {
        io.to('c:' + ch.id).emit('message:new', { ...payload, users: { [uid]: publicUser(getUser(uid)) } });
      } else if (!ch.guild_id) {
        for (const r of q('SELECT user_id FROM dm_members WHERE channel_id = ?').all(ch.id)) {
          io.to('u:' + r.user_id).emit('message:new', { ...payload, channel: dmOut(ch, r.user_id), users: { [uid]: publicUser(getUser(uid)) } });
        }
      } else {
        io.to('g:' + ch.guild_id).emit('message:new', payload);
      }
      return msg;
    });

    on('message:edit', ({ messageId, content }) => {
      const m = q('SELECT * FROM messages WHERE id = ?').get(messageId);
      if (!m || m.author_id !== uid) fail('Можно редактировать только свои сообщения');
      const text = String(content ?? '').slice(0, 4000).trim();
      if (!text && m.attachments === '[]') fail('Пустое сообщение');
      q('UPDATE messages SET content = ?, edited_at = ? WHERE id = ?').run(text, now(), messageId);
      const out = messageOut(q('SELECT * FROM messages WHERE id = ?').get(messageId));
      io.to(roomsForChannel(getChannel(m.channel_id))).emit('message:update', out);
      return out;
    });

    // forAll: true — «Удалить у всех» (автор или модератор), false — «Удалить у меня» (скрыть только для себя)
    on('message:delete', ({ messageId, forAll = true }) => {
      const m = q('SELECT * FROM messages WHERE id = ?').get(messageId);
      if (!m) fail('Сообщение не найдено');
      const ch = getChannel(m.channel_id);
      if (!forAll) {
        requireChannel(uid, ch.id);
        q('INSERT OR IGNORE INTO hidden_messages (user_id, message_id) VALUES (?, ?)').run(uid, messageId);
        io.to('u:' + uid).emit('message:delete', { messageId, channelId: ch.id, forAll: false });
        return { ok: true };
      }
      if (m.author_id !== uid) {
        if (ch.type === 'broadcast') { if (!canPost(ch.id, uid)) fail('Нельзя удалить чужой пост'); } else
        if (!ch.guild_id) fail('Нельзя удалить чужое сообщение');
        else
        requireAdmin(uid, ch.guild_id);
      }
      q('DELETE FROM messages WHERE id = ?').run(messageId);
      io.to(roomsForChannel(ch)).emit('message:delete', { messageId, channelId: ch.id, forAll: true });
      return { ok: true };
    });

    on('message:react', ({ messageId, emoji }) => {
      const m = q('SELECT * FROM messages WHERE id = ?').get(messageId);
      if (!m) fail('Сообщение не найдено');
      const ch = requireChannel(uid, m.channel_id);
      const e = String(emoji || '').slice(0, 16);
      if (!e) fail('Пустая реакция');
      const has = q('SELECT 1 FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').get(messageId, uid, e);
      if (has) q('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(messageId, uid, e);
      else q('INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(messageId, uid, e, now());
      const out = messageOut(m);
      io.to(roomsForChannel(ch)).emit('message:update', out);
      return out;
    });

    on('message:pin', ({ messageId, pinned }) => {
      const m = q('SELECT * FROM messages WHERE id = ?').get(messageId);
      if (!m) fail('Сообщение не найдено');
      const ch = requireChannel(uid, m.channel_id);
      if (ch.type === 'broadcast') { if (!canPost(ch.id, uid)) fail('Закреплять посты может только автор канала'); } else
      if (ch.guild_id) requireAdmin(uid, ch.guild_id);
      q('UPDATE messages SET pinned = ? WHERE id = ?').run(pinned ? 1 : 0, messageId);
      const out = messageOut(q('SELECT * FROM messages WHERE id = ?').get(messageId));
      io.to(roomsForChannel(ch)).emit('message:update', out);
      return out;
    });

    on('typing', ({ channelId }) => {
      const ch = requireChannel(uid, channelId);
      io.to(roomsForChannel(ch)).except('u:' + uid).emit('typing', { channelId, userId: uid });
      return { ok: true };
    });

    on('read', ({ channelId, messageId }) => {
      requireChannel(uid, channelId);
      q(`INSERT INTO read_states (user_id, channel_id, last_read_id) VALUES (?, ?, ?) ON CONFLICT(user_id, channel_id) DO UPDATE SET last_read_id = excluded.last_read_id`).run(uid, channelId, messageId);
      socket.to('u:' + uid).emit('read', { channelId, messageId });
      io.to(roomsForChannel(getChannel(channelId))).emit('peer:read', { channelId, userId: uid, messageId });
      return { ok: true };
    });

    // ── личные сообщения ──
    on('dm:open', ({ userId }) => {
      if (userId === uid) fail('Нельзя написать самому себе');
      if (!getUser(userId)) fail('Пользователь не найден');
      let c = q(`SELECT c.* FROM channels c
                 JOIN dm_members a ON a.channel_id = c.id AND a.user_id = ?
                 JOIN dm_members b ON b.channel_id = c.id AND b.user_id = ?
                 WHERE c.type = 'dm'`).get(uid, userId);
      if (!c) {
        const id = newId();
        tx(() => {
          q(`INSERT INTO channels (id, guild_id, type, name, created_at) VALUES (?, NULL, 'dm', NULL, ?)`).run(id, now());
          q('INSERT INTO dm_members (channel_id, user_id) VALUES (?, ?)').run(id, uid);
          q('INSERT INTO dm_members (channel_id, user_id) VALUES (?, ?)').run(id, userId);
        });
        c = getChannel(id);
      }
      q('UPDATE dm_members SET hidden = 0 WHERE channel_id = ? AND user_id = ?').run(c.id, uid);
      const out = dmOut(c, uid);
      io.to('u:' + uid).emit('dm:create', { channel: out, users: { [userId]: publicUser(getUser(userId)) }, presence: { [userId]: presenceOf(userId) } });
      return out;
    });

    // ── закрепление чатов и каналов (вверху списка, до 10) ──
    on('chat:pin', ({ channelId, pinned }) => {
      const ch = requireChannel(uid, channelId);
      if (ch.type !== 'dm' && ch.type !== 'broadcast') fail('Закрепить можно личный чат или канал');
      const table = ch.type === 'dm' ? 'dm_members' : 'bc_subs';
      if (pinned) {
        const n = q('SELECT (SELECT COUNT(*) FROM dm_members WHERE user_id = ? AND pinned > 0) + (SELECT COUNT(*) FROM bc_subs WHERE user_id = ? AND pinned > 0) AS n').get(uid, uid).n;
        if (n >= 10) fail('Можно закрепить не больше 10 чатов');
      }
      q(`UPDATE ${table} SET pinned = ? WHERE channel_id = ? AND user_id = ?`).run(pinned ? now() : 0, ch.id, uid);
      if (ch.type === 'dm') io.to('u:' + uid).emit('dm:create', { channel: dmOut(ch, uid), users: {}, presence: {} });
      else io.to('u:' + uid).emit('bc:update', { channel: bcOut(ch, uid) });
      return { ok: true };
    });

    // ── каналы MessangeGo ──
    const HANDLE = /^[A-Za-z0-9_]{4,32}$/;
    const bcPatch = (ch) => { const o = bcOut(ch, null); delete o.role; delete o.pinned; io.to('c:' + ch.id).emit('bc:patch', o); };
    const bcAvatarOk = (v) => v === null || v === undefined || (typeof v === 'string' && v.startsWith('/uploads/') && v.length < 80);
    on('bc:create', ({ name, handle, description, color, avatar }) => {
      if (!bcAvatarOk(avatar)) fail('Неверный файл картинки');
      const title = clean(name, 64);
      if (!title) fail('Введите название канала');
      const h = String(handle || '').trim().replace(/^@/, '');
      if (!HANDLE.test(h)) fail('Ссылка канала: 4–32 символа — латинские буквы, цифры и «_»');
      if (q('SELECT 1 FROM bc_meta WHERE handle = ? COLLATE NOCASE').get(h) || q('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').get(h)) fail('Эта ссылка уже занята');
      if (q("SELECT COUNT(*) AS n FROM bc_meta WHERE owner_id = ?").get(uid).n >= 20) fail('Можно создать не больше 20 каналов');
      const id = newId();
      tx(() => {
        q(`INSERT INTO channels (id, guild_id, type, name, topic, created_at) VALUES (?, NULL, 'broadcast', ?, ?, ?)`).run(id, title, clean(description, 500) || '', now());
        q('INSERT INTO bc_meta (channel_id, owner_id, handle, color, avatar, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, uid, h, /^#[0-9a-f]{6}$/i.test(color || '') ? color : '#6750A4', avatar || null, now());
        q("INSERT INTO bc_subs (channel_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)").run(id, uid, now());
      });
      io.in('u:' + uid).socketsJoin('c:' + id);
      const out = bcOut(getChannel(id), uid);
      io.to('u:' + uid).emit('bc:update', { channel: out });
      return out;
    });
    on('bc:update', ({ channelId, name, description, color, avatar }) => {
      const ch = requireChannel(uid, channelId);
      if (ch.type !== 'broadcast' || !canPost(ch.id, uid)) fail('Менять канал может только его автор');
      if (name !== undefined) { const t = clean(name, 64); if (!t) fail('Введите название канала'); q('UPDATE channels SET name = ? WHERE id = ?').run(t, ch.id); }
      if (description !== undefined) q('UPDATE channels SET topic = ? WHERE id = ?').run(clean(description, 500) || '', ch.id);
      if (color && /^#[0-9a-f]{6}$/i.test(color)) q('UPDATE bc_meta SET color = ? WHERE channel_id = ?').run(color, ch.id);
      if (avatar !== undefined) { if (!bcAvatarOk(avatar)) fail('Неверный файл картинки'); q('UPDATE bc_meta SET avatar = ? WHERE channel_id = ?').run(avatar, ch.id); }
      bcPatch(getChannel(ch.id));
      return bcOut(getChannel(ch.id), uid);
    });
    on('bc:delete', ({ channelId }) => {
      const ch = requireChannel(uid, channelId);
      if (ch.type !== 'broadcast' || bcRole(ch.id, uid) !== 'owner') fail('Удалить канал может только его владелец');
      io.to('c:' + ch.id).emit('bc:remove', { channelId: ch.id, deleted: true });
      io.in('c:' + ch.id).socketsLeave('c:' + ch.id);
      q('DELETE FROM channels WHERE id = ?').run(ch.id);
      return { ok: true };
    });
    on('bc:search', ({ query }) => {
      const raw = String(query || '').trim().replace(/^@/, '').slice(0, 40);
      if (raw.length < 2) return { channels: [] };
      const like = '%' + raw.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
      const rows = q(`SELECT c.* FROM channels c JOIN bc_meta m ON m.channel_id = c.id
        WHERE m.handle LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\'
        ORDER BY (m.handle = ? COLLATE NOCASE) DESC, (SELECT COUNT(*) FROM bc_subs s WHERE s.channel_id = c.id) DESC LIMIT 20`)
        .all(like, like, like.toLowerCase(), '%' + raw[0].toUpperCase() + raw.slice(1).toLowerCase() + '%', raw);
      return { channels: rows.map((c) => bcOut(c, uid)) };
    });
    on('bc:subscribe', ({ channelId, handle }) => {
      const ch = channelId ? getChannel(channelId) : getChannel(q('SELECT channel_id FROM bc_meta WHERE handle = ? COLLATE NOCASE').get(String(handle || '').replace(/^@/, ''))?.channel_id);
      if (!ch || ch.type !== 'broadcast') fail('Канал не найден');
      q("INSERT OR IGNORE INTO bc_subs (channel_id, user_id, role, joined_at) VALUES (?, ?, 'sub', ?)").run(ch.id, uid, now());
      io.in('u:' + uid).socketsJoin('c:' + ch.id);
      const out = bcOut(ch, uid);
      const last = q('SELECT id FROM messages WHERE channel_id = ? ORDER BY id DESC LIMIT 1').get(ch.id);
      if (last) q(`INSERT INTO read_states (user_id, channel_id, last_read_id) VALUES (?, ?, ?) ON CONFLICT(user_id, channel_id) DO NOTHING`).run(uid, ch.id, last.id);
      io.to('u:' + uid).emit('bc:update', { channel: out, preview: last ? previewOf(q('SELECT * FROM messages WHERE id = ?').get(last.id)) : null });
      bcPatch(ch);
      return out;
    });
    on('bc:leave', ({ channelId }) => {
      const ch = requireChannel(uid, channelId);
      if (ch.type !== 'broadcast') fail('Это не канал');
      if (bcRole(ch.id, uid) === 'owner') fail('Владелец не может отписаться — канал можно удалить');
      q('DELETE FROM bc_subs WHERE channel_id = ? AND user_id = ?').run(ch.id, uid);
      io.in('u:' + uid).socketsLeave('c:' + ch.id);
      io.to('u:' + uid).emit('bc:remove', { channelId: ch.id });
      bcPatch(ch);
      return { ok: true };
    });

    // ── архив, удаление чата у себя, чёрный список ──
    on('dm:archive', ({ channelId, archived }) => {
      const ch = requireChannel(uid, channelId);
      if (ch.type !== 'dm') fail('Архив — только для личных чатов');
      q('UPDATE dm_members SET archived = ? WHERE channel_id = ? AND user_id = ?').run(archived ? 1 : 0, ch.id, uid);
      const out = dmOut(ch, uid);
      io.to('u:' + uid).emit('dm:create', { channel: out, users: {}, presence: {} });
      return out;
    });
    on('dm:delete', ({ channelId }) => {
      const ch = requireChannel(uid, channelId);
      if (ch.type !== 'dm') fail('Удалить можно только личный чат');
      tx(() => {
        // у собеседника переписка остаётся; у вас — пропадает вся история до этого момента
        q('INSERT OR IGNORE INTO hidden_messages (user_id, message_id) SELECT ?, id FROM messages WHERE channel_id = ?').run(uid, ch.id);
        q('UPDATE dm_members SET hidden = 1, archived = 0 WHERE channel_id = ? AND user_id = ?').run(ch.id, uid);
      });
      io.to('u:' + uid).emit('dm:remove', { channelId: ch.id });
      return { ok: true };
    });
    on('user:block', ({ userId, blocked: on }) => {
      if (!userId || userId === uid) fail('Нельзя заблокировать самого себя');
      if (!getUser(userId)) fail('Пользователь не найден');
      if (on) {
        q('INSERT OR IGNORE INTO blocks (user_id, blocked_id, created_at) VALUES (?, ?, ?)').run(uid, userId, now());
        q('DELETE FROM friends WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)').run(uid, userId, userId, uid);
        friendNotify(uid, userId);
      } else q('DELETE FROM blocks WHERE user_id = ? AND blocked_id = ?').run(uid, userId);
      io.to('u:' + uid).emit('block:update', { userId, blocked: !!on });
      return { ok: true };
    });

    // ── друзья ──
    function friendNotify(a, b) {
      for (const [x, y] of [[a, b], [b, a]]) {
        const f = q('SELECT * FROM friends WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)').get(x, y, y, x);
        const status = !f ? 'none' : f.status === 'accepted' ? 'accepted' : (f.requester_id === x ? 'outgoing' : 'incoming');
        io.to('u:' + x).emit('friend:update', { userId: y, status, user: publicUser(getUser(y)), presence: presenceOf(y) });
      }
    }

    // Поиск людей по всему MessangeGo: по нику (@username) или по имени
    on('users:search', ({ query }) => {
      const raw = String(query || '').trim().replace(/^@/, '').slice(0, 40);
      if (raw.length < 2) return { users: [] };
      const like = raw.replace(/[\\%_]/g, (c) => '\\' + c);
      const rows = q(`SELECT * FROM users WHERE id != ? AND (username = ? COLLATE NOCASE OR username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\')
        ORDER BY (username = ? COLLATE NOCASE) DESC, (username LIKE ? ESCAPE '\\') DESC, length(username) LIMIT 20`)
        // LIKE в SQLite не различает регистр только у латиницы — для кириллицы пробуем «как ввели», «строчными» и «с заглавной»
        .all(uid, raw, like + '%', '%' + like + '%', '%' + like.toLowerCase() + '%', '%' + like[0].toUpperCase() + like.slice(1).toLowerCase() + '%', raw, like + '%');
      return { users: rows.map(publicUser), presence: Object.fromEntries(rows.map((r) => [r.id, presenceOf(r.id)])) };
    });

    on('friend:request', ({ username, userId }) => {
      const target = userId ? getUser(userId) : q('SELECT * FROM users WHERE username = ?').get(String(username || '').toLowerCase().replace(/^@/, '').trim());
      if (!target) fail('Пользователь с таким именем не найден');
      if (target.id === uid) fail('Нельзя добавить в контакты самого себя');
      if (blocked(uid, target.id)) fail('Вы заблокировали этого человека. Сначала разблокируйте');
      if (blocked(target.id, uid)) fail('Не удалось отправить заявку');
      const ex = q('SELECT * FROM friends WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)').get(uid, target.id, target.id, uid);
      if (ex?.status === 'accepted') fail('Этот человек уже в ваших контактах');
      if (ex && ex.requester_id === uid) fail('Заявка уже отправлена');
      if (ex) q(`UPDATE friends SET status = 'accepted' WHERE requester_id = ? AND addressee_id = ?`).run(target.id, uid);
      else q(`INSERT INTO friends (requester_id, addressee_id, status, created_at) VALUES (?, ?, 'pending', ?)`).run(uid, target.id, now());
      friendNotify(uid, target.id);
      return { ok: true, accepted: !!ex };
    });

    on('friend:accept', ({ userId }) => {
      const r = q(`UPDATE friends SET status = 'accepted' WHERE requester_id = ? AND addressee_id = ? AND status = 'pending'`).run(userId, uid);
      if (!r.changes) fail('Заявка не найдена');
      friendNotify(uid, userId);
      return { ok: true };
    });

    on('friend:remove', ({ userId }) => {
      q('DELETE FROM friends WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)').run(uid, userId, userId, uid);
      friendNotify(uid, userId);
      return { ok: true };
    });

    // ── голос (WebRTC signaling) ──
    on('voice:join', async ({ channelId }) => {
      const ch = requireChannel(uid, channelId);
      if (ch.type !== 'voice' && ch.type !== 'dm') fail('Это не голосовая комната');
      if (ch.type === 'dm') { const peer = dmPeer(ch, uid); if (peer && (blocked(uid, peer) || blocked(peer, uid))) fail('Звонок недоступен: один из вас в чёрном списке'); }
      leaveVoice(uid);
      if (!voice.has(ch.id)) voice.set(ch.id, new Map());
      const peers = [...voice.get(ch.id).keys()];
      voice.get(ch.id).set(uid, { socketId: socket.id, muted: false, deafened: false, video: false });
      userVoice.set(uid, ch.id);
      io.to(roomsForChannel(ch)).emit('voice:update', { channelId: ch.id, members: voiceMembers(ch.id) });
      return { peers, iceServers: await ice.get() };
    });

    on('voice:leave', () => { leaveVoice(uid, socket.id); return { ok: true }; });

    on('voice:state', ({ muted, deafened, video }) => {
      const cid = userVoice.get(uid);
      const st = cid && voice.get(cid)?.get(uid);
      if (!st) return { ok: false };
      st.muted = !!muted; st.deafened = !!deafened; if (video !== undefined) st.video = !!video;
      io.to(roomsForChannel(getChannel(cid))).emit('voice:update', { channelId: cid, members: voiceMembers(cid) });
      return { ok: true };
    });

    on('voice:signal', ({ to, data }) => {
      const cid = userVoice.get(uid);
      const target = cid && voice.get(cid)?.get(to);
      if (!target) return { ok: false };
      io.to(target.socketId).emit('voice:signal', { from: uid, data });
      return { ok: true };
    });

    socket.on('disconnect', () => {
      leaveVoice(uid, socket.id);
      const set = online.get(uid);
      set?.delete(socket.id);
      if (set && !set.size) broadcastToRelated(uid, 'presence', { userId: uid, status: 'offline' });
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => { server.off('error', reject); resolve(); });
  });
  const actualPort = server.address().port;
  log(`[MessangeGo] Сервер запущен на порту ${actualPort} (SMS: ${sms.mode === 'dev' ? 'тестовый режим' : sms.mode}, почта: ${mailer.mode === 'dev' ? 'тестовый режим' : 'SMTP'})`);

  return {
    port: actualPort,
    get smsMode() { return sms.mode; },
    get mailMode() { return mailer.mode; },
    getConfig: () => cfgStore.getPublic(),
    setConfig: (patch) => { cfgStore.set(patch); return cfgStore.getPublic(); },
    async testSms(phone, country) {
      const { e164 } = parsePhone(phone, country);
      const r = await sms.send(e164, String(crypto.randomInt(0, 1_000_000)).padStart(6, '0'));
      return { mode: sms.mode, devCode: r.devCode, to: e164 };
    },
    async testMail(to) {
      if (!EMAIL_RE.test(String(to || ''))) fail('Некорректный адрес почты');
      const r = await mailer.sendCode(to, String(crypto.randomInt(0, 1_000_000)).padStart(6, '0'), 'bind');
      return { mode: mailer.mode, devCode: r.devCode, to };
    },
    addresses: getLanAddresses().map((a) => `http://${a}:${actualPort}`),
    close: () => new Promise((r) => { io.close(); server.close(() => r()); }),
  };
}
