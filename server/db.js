import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import crypto from 'node:crypto';

let lastTs = 0;
let seq = 0;
/** Sortable unique id: time (base36) + sequence + random. */
export function newId() {
  const now = Date.now();
  if (now === lastTs) seq++;
  else { lastTs = now; seq = 0; }
  return now.toString(36).padStart(9, '0') + seq.toString(36).padStart(2, '0') + crypto.randomBytes(3).toString('hex');
}

export function openDb(dataDir, { onWrite } = {}) {
  const db = new DatabaseSync(path.join(dataDir, 'messangego.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      phone TEXT UNIQUE NOT NULL,
      country TEXT NOT NULL,
      username TEXT UNIQUE NOT NULL COLLATE NOCASE,
      display_name TEXT NOT NULL,
      avatar TEXT,
      banner_color TEXT,
      bio TEXT DEFAULT '',
      status TEXT DEFAULT 'online',
      custom_status TEXT DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS codes (
      phone TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER DEFAULT 0,
      sent_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device TEXT,
      created_at INTEGER NOT NULL,
      last_seen INTEGER
    );

    CREATE TABLE IF NOT EXISTS guilds (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      icon TEXT,
      color TEXT,
      description TEXT DEFAULT '',
      owner_id TEXT NOT NULL REFERENCES users(id),
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guild_members (
      guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member',
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY,
      guild_id TEXT REFERENCES guilds(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      name TEXT,
      topic TEXT DEFAULT '',
      category TEXT DEFAULT '',
      position INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dm_members (
      channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (channel_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
      author_id TEXT NOT NULL REFERENCES users(id),
      content TEXT NOT NULL DEFAULT '',
      reply_to TEXT,
      attachments TEXT DEFAULT '[]',
      type TEXT DEFAULT 'default',
      pinned INTEGER DEFAULT 0,
      edited_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_id, id);

    CREATE TABLE IF NOT EXISTS hidden_messages (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, message_id)
    );
    CREATE TABLE IF NOT EXISTS tg_links (
      phone TEXT PRIMARY KEY,         -- номер в формате +79991234567
      chat_id INTEGER NOT NULL,       -- чат с Telegram-ботом, куда слать коды
      tg_user_id INTEGER,
      created_at INTEGER NOT NULL,
      last_msg_id INTEGER             -- последнее сообщение с кодом (старое помечаем «устарел»)
    );
    CREATE TABLE IF NOT EXISTS used_codes (
      key TEXT PRIMARY KEY,           -- назначение|код — уже использованный код входа
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tg_tickets (
      ticket TEXT PRIMARY KEY,        -- из ссылки t.me/<бот>?start=<билет>
      phone TEXT NOT NULL,            -- +79991234567
      chat_id INTEGER,                -- чат, открывший ссылку (ждём «Поделиться номером»)
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reactions (
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      emoji TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id, emoji)
    );

    CREATE TABLE IF NOT EXISTS friends (
      requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      addressee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      PRIMARY KEY (requester_id, addressee_id)
    );

    CREATE TABLE IF NOT EXISTS invites (
      code TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
      creator_id TEXT NOT NULL REFERENCES users(id),
      uses INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS read_states (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
      last_read_id TEXT,
      PRIMARY KEY (user_id, channel_id)
    );

    CREATE TABLE IF NOT EXISTS email_codes (
      key TEXT PRIMARY KEY,           -- "bind:<userId>" или "login:<ticket>"
      user_id TEXT NOT NULL,
      email TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER DEFAULT 0,
      sent_at INTEGER NOT NULL
    );
  `);

  // Миграции для баз, созданных старыми версиями
  const userCols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  const tgCols = new Set(db.prepare('PRAGMA table_info(tg_links)').all().map((c) => c.name));
  if (!tgCols.has('last_msg_id')) db.exec('ALTER TABLE tg_links ADD COLUMN last_msg_id INTEGER');
  if (!userCols.has('email')) db.exec('ALTER TABLE users ADD COLUMN email TEXT');
  if (!userCols.has('twofa')) db.exec('ALTER TABLE users ADD COLUMN twofa INTEGER DEFAULT 0');
  // MessangeGo Plus: срок подписки, свой баннер (картинка или GIF), стиль профиля (рамка, свечение ника)
  for (const [c, t] of [['plus_until', 'INTEGER'], ['plus_since', 'INTEGER'], ['banner', 'TEXT'], ['plus_style', 'TEXT']]) {
    if (!userCols.has(c)) db.exec(`ALTER TABLE users ADD COLUMN ${c} ${t}`);
  }

  // 1.4.1: архив и «удалить чат у себя» для личных чатов, чёрный список
  const dmCols = new Set(db.prepare('PRAGMA table_info(dm_members)').all().map((c) => c.name));
  if (!dmCols.has('archived')) db.exec('ALTER TABLE dm_members ADD COLUMN archived INTEGER DEFAULT 0');
  if (!dmCols.has('hidden')) db.exec('ALTER TABLE dm_members ADD COLUMN hidden INTEGER DEFAULT 0');
  db.exec(`CREATE TABLE IF NOT EXISTS blocks (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, blocked_id)
  )`);

  // 1.5: закрепление чатов и каналы MessangeGo (автор публикует посты, остальные подписываются)
  if (!dmCols.has('pinned')) db.exec('ALTER TABLE dm_members ADD COLUMN pinned INTEGER DEFAULT 0');
  db.exec(`CREATE TABLE IF NOT EXISTS bc_meta (
    channel_id TEXT PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    handle TEXT NOT NULL UNIQUE COLLATE NOCASE,
    color TEXT DEFAULT '#6750A4',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS bc_subs (
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'sub',
    pinned INTEGER DEFAULT 0,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (channel_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_bc_subs_user ON bc_subs(user_id);`);
  const bcCols = new Set(db.prepare('PRAGMA table_info(bc_meta)').all().map((c) => c.name));
  if (!bcCols.has('avatar')) db.exec('ALTER TABLE bc_meta ADD COLUMN avatar TEXT');

  const cache = new Map();
  /** Prepared statement cache: q(sql).get/all/run */
  const q = (sql) => {
    let st = cache.get(sql);
    if (!st) {
      const raw = db.prepare(sql);
      // запись в базу -> облачный снимок (если сервер работает на хостинге)
      st = onWrite && !/^\s*(SELECT|PRAGMA|WITH\s[\s\S]*\)\s*SELECT)/i.test(sql)
        ? { get: (...a) => { const r = raw.get(...a); onWrite(); return r; }, all: (...a) => { const r = raw.all(...a); onWrite(); return r; }, run: (...a) => { const r = raw.run(...a); onWrite(); return r; } }
        : raw;
      cache.set(sql, st);
    }
    return st;
  };
  const tx = (fn) => {
    db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); return r; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  return { db, q, tx };
}
