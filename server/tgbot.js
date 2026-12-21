/* Бесплатные коды на номер телефона через своего Telegram-бота.
   1) Приложение запрашивает код → сервер даёт ссылку t.me/<бот>?start=<билет>.
   2) Человек открывает бота и нажимает «Поделиться номером» — Telegram сам подтверждает,
      что номер принадлежит этому аккаунту (contact.user_id === from.id).
   3) Бот сверяет номер с введённым в приложении и присылает код; связка номер↔чат
      запоминается, и в следующий раз код приходит сразу.
   Включается переменной TELEGRAM_BOT_TOKEN (токен от @BotFather).
   На хостинге с публичным адресом (Render: RENDER_EXTERNAL_URL) бот работает через вебхук,
   иначе — через опрос getUpdates. */
import crypto from 'node:crypto';

const digits = (s) => String(s || '').replace(/\D/g, '');

export function createTgBot({ token, publicUrl, q, app, issueCode, log = console.log, codeTtl = 10 * 60 * 1000, apiBase = process.env.TELEGRAM_API_BASE || 'https://api.telegram.org' }) {
  const api = async (method, body) => {
    const r = await fetch(`${apiBase}/bot${token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(method === 'getUpdates' ? 40000 : 15000),
    });
    const j = await r.json().catch(() => ({ ok: false, description: 'HTTP ' + r.status }));
    if (!j.ok) { const e = new Error(j.description || 'Telegram API error'); e.code = j.error_code; throw e; }
    return j.result;
  };

  // Всё состояние — в базе (tg_links, tg_tickets, codes), а не в памяти: бесплатный хостинг
  // засыпает и перезапускается, и код/ссылка не должны от этого «теряться».
  // Код создаётся в момент отправки (issueCode) — в Telegram всегда приходит ровно тот код, что ждёт сервер.
  let username = null;
  let ready = null;

  setInterval(() => { try { q('DELETE FROM tg_tickets WHERE expires_at < ?').run(Date.now()); } catch {} }, 10 * 60000).unref();

  const codeText = (code) => `🔐 Ваш код MessangeGo: <b>${code}</b>\n\nВведите его в приложении. Код действует ${Math.round(codeTtl / 60000)} минут.\nНикому его не сообщайте — даже если вам пишут «от поддержки».`;

  /** Новый код в чат; предыдущее сообщение с кодом помечаем как устаревшее. */
  async function sendCodeTo(chatId, phone) {
    const code = issueCode('+' + phone);
    const prev = q('SELECT last_msg_id FROM tg_links WHERE phone = ?').get('+' + phone)?.last_msg_id;
    const msg = await api('sendMessage', { chat_id: chatId, text: codeText(code), parse_mode: 'HTML', reply_markup: { remove_keyboard: true } });
    q('UPDATE tg_links SET last_msg_id = ? WHERE phone = ?').run(msg.message_id, '+' + phone);
    if (prev && prev !== msg.message_id) {
      api('editMessageText', { chat_id: chatId, message_id: prev, text: '⌛ Этот код больше не действует — используйте новый, он ниже.' }).catch(() => {});
    }
  }

  const askContact = (chatId, phone) => api('sendMessage', {
    chat_id: chatId,
    text: `Чтобы получить код для входа в MessangeGo, подтвердите номер +${phone}.\n\nНажмите кнопку ниже — Telegram передаст только ваш номер телефона.`,
    reply_markup: { keyboard: [[{ text: '📱 Поделиться номером', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true },
  });

  async function onUpdate(u) {
    const m = u.message;
    if (!m || m.chat?.type !== 'private') return;
    const chatId = m.chat.id;
    if (m.contact) {
      if (m.contact.user_id !== m.from?.id) {
        return api('sendMessage', { chat_id: chatId, text: 'Нужен именно ваш номер — нажмите кнопку «📱 Поделиться номером» ниже.' });
      }
      const phone = digits(m.contact.phone_number);
      const tickets = q('SELECT phone FROM tg_tickets WHERE chat_id = ? AND expires_at > ?').all(chatId, Date.now()).map((r) => digits(r.phone));
      const own = q('SELECT 1 FROM tg_tickets WHERE phone = ? AND expires_at > ?').get('+' + phone);
      if (!tickets.includes(phone) && !own) {
        return api('sendMessage', {
          chat_id: chatId, reply_markup: { remove_keyboard: true },
          text: tickets.length
            ? `Номер вашего Telegram (+${phone}) не совпадает с номером, который вы ввели в приложении (+${tickets[0]}). Войдите с номером, к которому привязан Telegram.`
            : 'Сначала запросите код в приложении MessangeGo, а потом нажмите там «Открыть Telegram».',
        });
      }
      q(`INSERT INTO tg_links (phone, chat_id, tg_user_id, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(phone) DO UPDATE SET chat_id = excluded.chat_id, tg_user_id = excluded.tg_user_id`).run('+' + phone, chatId, m.from.id, Date.now());
      q('DELETE FROM tg_tickets WHERE phone = ? OR chat_id = ?').run('+' + phone, chatId);
      await sendCodeTo(chatId, phone);
      return;
    }
    const text = String(m.text || '');
    if (text.startsWith('/start')) {
      const ticket = text.split(/\s+/)[1];
      const row = ticket && q('SELECT phone FROM tg_tickets WHERE ticket = ? AND expires_at > ?').get(ticket, Date.now());
      if (ticket && !row) {
        return api('sendMessage', { chat_id: chatId, text: 'Ссылка устарела. Запросите код в приложении ещё раз.' });
      }
      if (!row) {
        return api('sendMessage', { chat_id: chatId, text: '👋 Это бот кодов MessangeGo.\nЗапросите код в приложении — он придёт сюда.' });
      }
      const phone = digits(row.phone);
      // номер уже привязан к этому чату — сразу присылаем код
      const link = q('SELECT chat_id FROM tg_links WHERE phone = ?').get('+' + phone);
      if (link && link.chat_id === chatId) { q('DELETE FROM tg_tickets WHERE phone = ?').run('+' + phone); return sendCodeTo(chatId, phone); }
      q('UPDATE tg_tickets SET chat_id = ? WHERE ticket = ?').run(chatId, ticket);
      return askContact(chatId, phone);
    }
    return api('sendMessage', { chat_id: chatId, text: 'Я присылаю только коды для входа в MessangeGo. Запросите код в приложении.' });
  }

  const handle = (u) => onUpdate(u).catch((e) => log('[tgbot]', e.message));
  const secret = crypto.createHash('sha256').update('mg-tg:' + token).digest('hex').slice(0, 48);
  const hookUrl = publicUrl && /^https:\/\//.test(publicUrl) ? publicUrl.replace(/\/+$/, '') + '/api/tg/webhook' : null;
  if (hookUrl) app.post('/api/tg/webhook', (req, res) => {
    if (req.get('x-telegram-bot-api-secret-token') !== secret) return res.sendStatus(401);
    res.sendStatus(200);
    handle(req.body);
  });

  let polling = false;
  async function start() {
    const me = await api('getMe');
    if (hookUrl) {
      await api('setWebhook', { url: hookUrl, secret_token: secret, allowed_updates: ['message'], drop_pending_updates: false });
      username = me.username;
      log(`[tgbot] @${username} работает через вебхук`);
    } else {
      await api('deleteWebhook', {});
      username = me.username;
      log(`[tgbot] @${username} работает через опрос`);
      if (polling) return;
      polling = true;
      (async () => {
        let offset = 0;
        for (;;) {
          try {
            const ups = await api('getUpdates', { offset, timeout: 30, allowed_updates: ['message'] });
            for (const u of ups) { offset = u.update_id + 1; handle(u); }
          } catch (e) { log('[tgbot]', e.message); await new Promise((r) => setTimeout(r, 5000)); }
        }
      })();
    }
  }

  return {
    mode: 'tgbot',
    get username() { return username; },
    /** Запускает бота и повторяет попытки, пока Telegram не ответит (сеть после сна хостинга, сбои). */
    init() {
      let delay = 3000;
      const attempt = () => start().catch((e) => {
        log(`[tgbot] не запустился (${e.message}), повтор через ${Math.round(delay / 1000)} с`);
        setTimeout(() => { ready = attempt(); }, delay).unref?.();
        delay = Math.min(delay * 2, 60000);
      });
      ready = attempt();
      return ready;
    },
    get active() { return !!username; },
    /**
     * Запрос кода на номер (в том числе «Отправить снова»):
     * - номер уже привязан к чату → новый код приходит сразу;
     * - человек уже открывал бота по ссылке → бот снова присылает кнопку «Поделиться номером»;
     * - иначе — ссылка на бота (та же, пока не истекла, чтобы открытый чат продолжал работать).
     */
    async send(e164) {
      await ready;
      if (!username) await start().catch(() => {});
      // бот настроен, но Telegram недоступен — код НЕ показываем в приложении, просим повторить
      if (!username) throw new Error('Не удалось связаться с Telegram. Попробуйте через минуту');
      const phone = digits(e164);
      const link = q('SELECT chat_id FROM tg_links WHERE phone = ?').get('+' + phone);
      if (link) {
        try { await sendCodeTo(link.chat_id, phone); return { tgSent: true, tgLink: `https://t.me/${username}` }; }
        catch (e) {
          // бот заблокирован или чат удалён — заново через «поделиться номером»
          if (e.code === 403 || e.code === 400) q('DELETE FROM tg_links WHERE phone = ?').run('+' + phone);
          else throw new Error('Telegram: ' + e.message);
        }
      }
      const exp = Date.now() + codeTtl;
      let t = q('SELECT ticket, chat_id FROM tg_tickets WHERE phone = ? AND expires_at > ? ORDER BY expires_at DESC').get('+' + phone, Date.now());
      if (t) q('UPDATE tg_tickets SET expires_at = ? WHERE ticket = ?').run(exp, t.ticket);
      else {
        t = { ticket: crypto.randomBytes(12).toString('base64url'), chat_id: null };
        q('INSERT INTO tg_tickets (ticket, phone, chat_id, expires_at) VALUES (?, ?, NULL, ?)').run(t.ticket, '+' + phone, exp);
      }
      let tgPrompted = false;
      if (t.chat_id) { try { await askContact(t.chat_id, phone); tgPrompted = true; } catch {} }
      return { tgSent: false, tgPrompted, tgLink: `https://t.me/${username}?start=${t.ticket}` };
    },
  };
}
