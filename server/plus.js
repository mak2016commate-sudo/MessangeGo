/* MessangeGo Plus — подписка за 200 ₽ на 30 дней.
   Способ 1 — ЮMoney (проще всего, без ИП): деньги приходят прямо на кошелёк ЮMoney владельца,
   а подписка выдаётся автоматически по HTTP-уведомлению ЮMoney (подпись проверяется секретом).
   Включается переменными YOOMONEY_WALLET (номер кошелька) и YOOMONEY_SECRET (секрет для уведомлений).
   Способ 2 — ЮKassa: приложение открывает защищённую страницу оплаты ЮKassa, где человек сам выбирает способ —
   банковская карта, СБП, SberPay, ЮMoney и т. д. Данные карты вводятся только на странице ЮKassa и не попадают
   ни в приложение, ни на наш сервер.
   Включается переменными окружения YOOKASSA_SHOP_ID и YOOKASSA_SECRET_KEY (из личного кабинета ЮKassa).
   Статус оплаты сервер всегда перепроверяет запросом к API ЮKassa — уведомлениям (webhook) на слово не верим.
   Без ключей на своём (не публичном) сервере работает тестовая оплата — кнопка без настоящих денег. */
import crypto from 'node:crypto';
import express from 'express';

const express_urlencoded = express.urlencoded({ extended: false, limit: '20kb' });

export const PLUS_PRICE_RUB = 200;
export const PLUS_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

export function createPlus({ q, app, log, publicServer, authUser, getUser, onChange, publicUrl }) {
  q(`CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,            -- id платежа у ЮKassa (или demo-…)
    user_id TEXT NOT NULL,
    provider TEXT NOT NULL,         -- yookassa | demo
    amount INTEGER NOT NULL,        -- рубли
    status TEXT NOT NULL,           -- pending | succeeded | canceled
    applied INTEGER DEFAULT 0,      -- подписка уже продлена этим платежом
    created_at INTEGER NOT NULL
  )`).run();

  const shopId = (process.env.YOOKASSA_SHOP_ID || '').trim();
  const secret = (process.env.YOOKASSA_SECRET_KEY || '').trim();
  const api = (process.env.YOOKASSA_API_URL || 'https://api.yookassa.ru/v3').replace(/\/+$/, '');
  const ymWallet = (process.env.YOOMONEY_WALLET || '').replace(/\D/g, '');
  const ymSecret = (process.env.YOOMONEY_SECRET || '').trim();
  const ymUrl = process.env.YOOMONEY_QUICKPAY_URL || 'https://yoomoney.ru/quickpay/confirm';
  const mode = shopId && secret ? (secret.startsWith('test_') ? 'yookassa-test' : 'yookassa')
    : ymWallet && ymSecret ? 'yoomoney' : publicServer ? 'off' : 'demo';
  const auth = 'Basic ' + Buffer.from(shopId + ':' + secret).toString('base64');
  const fail = (m) => { const e = new Error(m); e.user = true; throw e; };
  const send = (res, fn) => Promise.resolve().then(fn).then((d) => res.json(d)).catch((e) => {
    if (!e.user) log('[plus]', e);
    res.status(400).json({ error: e.user ? e.message : 'Платёжный сервис не ответил. Попробуйте ещё раз через минуту' });
  });

  /** Продлить подписку на 30 дней (от текущего конца, если она ещё идёт). */
  function grant(userId) {
    const u = getUser(userId);
    if (!u) return;
    const t = Date.now();
    const from = u.plus_until && u.plus_until > t ? u.plus_until : t;
    q('UPDATE users SET plus_until = ?, plus_since = COALESCE(plus_since, ?) WHERE id = ?').run(from + PLUS_DAYS * DAY, t, userId);
    log(`[plus] подписка продлена: ${u.username}`);
    onChange(userId);
  }

  /** Записать статус платежа; при первой успешной оплате — продлить подписку. Возвращает новый статус. */
  function settle(id, status) {
    const p = q('SELECT * FROM payments WHERE id = ?').get(id);
    if (!p) return null;
    if (status !== p.status) q('UPDATE payments SET status = ? WHERE id = ?').run(status, id);
    if (status === 'succeeded' && !p.applied) {
      const r = q('UPDATE payments SET applied = 1 WHERE id = ? AND applied = 0').run(id);
      if (r.changes) grant(p.user_id);
    }
    return status;
  }

  async function yk(method, path, body) {
    const r = await fetch(api + path, {
      method,
      headers: { Authorization: auth, 'Content-Type': 'application/json', ...(body ? { 'Idempotence-Key': crypto.randomUUID() } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      log('[plus] ЮKassa', r.status, j.code, j.description);
      if (r.status === 401) fail('Оплата на сервере настроена неверно (ключ ЮKassa не подходит). Сообщите владельцу сервера');
      fail('Платёжный сервис отказал: ' + (j.description || r.status));
    }
    return j;
  }

  /** Спросить у ЮKassa, чем закончились неоплаченные платежи пользователя. */
  async function refresh(userId) {
    const pending = q(`SELECT id, provider FROM payments WHERE user_id = ? AND status = 'pending' AND created_at > ?`).all(userId, Date.now() - DAY);
    for (const p of pending) {
      if (p.provider !== 'yookassa') continue;
      try { const j = await yk('GET', '/payments/' + encodeURIComponent(p.id)); settle(p.id, j.status === 'succeeded' ? 'succeeded' : j.status === 'canceled' ? 'canceled' : 'pending'); }
      catch (e) { log('[plus] проверка платежа', e.message); }
    }
  }

  const base = (req) => (publicUrl || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  const needUser = (req) => authUser(req) || fail('Требуется вход');

  app.get('/api/plus/info', (req, res) => res.json({ mode, price: PLUS_PRICE_RUB, days: PLUS_DAYS, currency: 'RUB' }));

  /** Создать платёж за Plus для пользователя u; вернуть ссылку на страницу оплаты. */
  async function createPayment(u, req) {
    if (mode === 'off') fail('Оплата на этом сервере пока не подключена');
    const add = (id, provider) => q('INSERT INTO payments (id, user_id, provider, amount, status, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, u.id, provider, PLUS_PRICE_RUB, 'pending', Date.now());
    if (mode === 'yoomoney') {
      const id = 'ym-' + crypto.randomBytes(9).toString('hex');
      add(id, 'yoomoney');
      return { paymentId: id, url: `${base(req)}/plus/pay/${id}`, mode };
    }
    const desc = `MessangeGo Plus на ${PLUS_DAYS} дней — @${u.username}`;
    if (mode === 'demo') {
      const id = 'demo-' + crypto.randomBytes(8).toString('hex');
      add(id, 'demo');
      return { paymentId: id, url: `${base(req)}/plus/demo-pay/${id}`, mode };
    }
    const j = await yk('POST', '/payments', {
      amount: { value: PLUS_PRICE_RUB.toFixed(2), currency: 'RUB' },
      capture: true,
      confirmation: { type: 'redirect', return_url: `${base(req)}/plus/return` },
      description: desc,
      metadata: { userId: u.id },
    });
    add(j.id, 'yookassa');
    if (!j.confirmation?.confirmation_url) fail('Платёжный сервис не выдал ссылку на оплату');
    return { paymentId: j.id, url: j.confirmation.confirmation_url, mode };
  }

  app.post('/api/plus/checkout', (req, res) => send(res, () => createPayment(needUser(req), req)));

  // ── покупка на сайте: по имени пользователя, без входа (оплатить можно и другу в подарок) ──
  const findByName = (name) => {
    const n = String(name || '').trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9]{3,32}$/.test(n)) fail('Введите имя пользователя: латинские буквы и цифры, например @mark');
    return q('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(n) || fail('Пользователь @' + n + ' не найден. Проверьте имя в приложении: Настройки → Аккаунт');
  };
  const webHits = new Map(); // ip → [время запросов] — не даём перебирать имена
  const limitWeb = (req) => {
    const ip = req.ip || 'x'; const t = Date.now();
    const arr = (webHits.get(ip) || []).filter((x) => t - x < 3600e3);
    if (arr.length >= 30) fail('Слишком много попыток. Попробуйте через час');
    arr.push(t); webHits.set(ip, arr);
    if (webHits.size > 5000) webHits.clear();
  };
  app.post('/api/plus/web/lookup', (req, res) => send(res, () => {
    limitWeb(req);
    const u = findByName(req.body?.username);
    return { username: u.username, displayName: u.display_name, avatar: u.avatar && !/\.(gif|apng)$/i.test(u.avatar) ? u.avatar : null, plusUntil: u.plus_until && u.plus_until > Date.now() ? u.plus_until : null, mode };
  }));
  app.post('/api/plus/web/checkout', (req, res) => send(res, async () => {
    limitWeb(req);
    return createPayment(findByName(req.body?.username), req);
  }));
  app.get('/api/plus/web/status/:id', (req, res) => send(res, () => {
    const p = q('SELECT status FROM payments WHERE id = ?').get(String(req.params.id));
    return { status: p?.status || null };
  }));

  app.post('/api/plus/check', (req, res) => send(res, async () => {
    const u = needUser(req);
    await refresh(u.id);
    const id = String(req.body?.paymentId || '');
    const p = id ? q('SELECT status FROM payments WHERE id = ? AND user_id = ?').get(id, u.id) : null;
    const fresh = getUser(u.id);
    return { status: p?.status || null, plusUntil: fresh.plus_until || null };
  }));

  // Уведомление от ЮKassa: берём из него только id и перепроверяем платёж через API
  app.post('/api/plus/yookassa', (req, res) => {
    const id = String(req.body?.object?.id || '');
    res.json({ ok: true });
    if (!id || !mode.startsWith('yookassa')) return;
    const p = q('SELECT id FROM payments WHERE id = ?').get(id);
    if (!p) return;
    yk('GET', '/payments/' + encodeURIComponent(id))
      .then((j) => settle(id, j.status === 'succeeded' ? 'succeeded' : j.status === 'canceled' ? 'canceled' : 'pending'))
      .catch((e) => log('[plus] webhook', e.message));
  });

  // Уведомление ЮMoney о переводе на кошелёк: проверяем подпись SHA-1 секретом, сумму и что перевод не «с протекцией»
  app.post('/api/plus/yoomoney', express_urlencoded, (req, res) => {
    const b = req.body || {};
    res.status(200).end();
    if (mode !== 'yoomoney') return;
    const str = [b.notification_type, b.operation_id, b.amount, b.currency, b.datetime, b.sender, b.codepro, ymSecret, b.label].map((x) => x ?? '').join('&');
    const hash = crypto.createHash('sha1').update(str, 'utf8').digest('hex');
    const ok = typeof b.sha1_hash === 'string' && b.sha1_hash.length === 40 && crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(b.sha1_hash.toLowerCase()));
    if (!ok) return log('[plus] ЮMoney: неверная подпись уведомления');
    if (String(b.codepro) === 'true' || String(b.unaccepted) === 'true') return log('[plus] ЮMoney: перевод ещё не зачислен', b.operation_id);
    const p = q('SELECT * FROM payments WHERE id = ?').get(String(b.label || ''));
    if (!p || p.provider !== 'yoomoney') return log('[plus] ЮMoney: перевод без нашей метки', b.operation_id);
    const paid = parseFloat(b.withdraw_amount || b.amount || '0');
    if (!(paid >= PLUS_PRICE_RUB - 0.01)) return log('[plus] ЮMoney: сумма меньше цены', paid);
    settle(p.id, 'succeeded');
  });

  // Страница оплаты через ЮMoney: человек выбирает карту или кошелёк ЮMoney и уходит на страницу ЮMoney
  app.get('/plus/pay/:id', (req, res) => {
    if (mode !== 'yoomoney') return res.status(404).end();
    const p = q('SELECT * FROM payments WHERE id = ?').get(req.params.id);
    if (!p) return res.status(404).end();
    if (p.status === 'succeeded') return res.redirect('/plus/return');
    const u = getUser(p.user_id);
    const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const form = (type, label, primary) => `<form method="post" action="${esc(ymUrl)}">
      <input type="hidden" name="receiver" value="${esc(ymWallet)}"><input type="hidden" name="quickpay-form" value="button">
      <input type="hidden" name="sum" value="${PLUS_PRICE_RUB}"><input type="hidden" name="label" value="${esc(p.id)}">
      <input type="hidden" name="targets" value="MessangeGo Plus на ${PLUS_DAYS} дней для @${esc(u?.username || '')}">
      <input type="hidden" name="paymentType" value="${type}"><input type="hidden" name="successURL" value="${esc(base(req) + '/plus/return')}">
      <button${primary ? '' : ' class="alt"'}>${label}</button></form>`;
    res.type('html').send(page('MessangeGo Plus — ' + PLUS_PRICE_RUB + ' ₽',
      `Подписка на ${PLUS_DAYS} дней для <b>@${esc(u?.username || '')}</b>. Выберите, чем оплатить:`,
      `<div class="ch">${form('AC', '💳 Банковской картой', true)}${form('PC', '👛 Кошельком ЮMoney')}</div><small>Оплата на защищённой странице ЮMoney. Только рубли. Подписка включится сама сразу после оплаты.</small>`));
  });

  const page = (title, text, extra = '') => `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#141218;color:#E6E0E9;font-family:system-ui,'Segoe UI',Roboto,sans-serif}
.c{max-width:420px;padding:36px 32px;border-radius:32px;background:#211F26;text-align:center}h1{font-size:26px;margin:0 0 10px}p{color:#CAC4D0;line-height:1.5;margin:0 0 22px}
button{font:inherit;font-weight:600;border:0;border-radius:24px;padding:14px 28px;background:#D0BCFF;color:#381E72;cursor:pointer;width:100%}button.alt{background:#4A4458;color:#E8DEF8}.ch{display:flex;flex-direction:column;gap:10px}small{display:block;margin-top:16px;color:#938F99}</style></head>
<body><div class="c"><h1>${title}</h1><p>${text}</p>${extra}</div></body></html>`;

  app.get('/plus/return', (req, res) => res.type('html').send(page('Спасибо! 💜', 'Платёж обрабатывается. Вернитесь в MessangeGo — подписка Plus включится сама в течение минуты.')));

  // Тестовая оплата: только на своём сервере без ключей ЮKassa, деньги не списываются
  app.get('/plus/demo-pay/:id', (req, res) => {
    if (mode !== 'demo') return res.status(404).end();
    const p = q('SELECT * FROM payments WHERE id = ?').get(req.params.id);
    if (!p) return res.status(404).end();
    res.type('html').send(page('Тестовая оплата', `MessangeGo Plus на ${PLUS_DAYS} дней — ${PLUS_PRICE_RUB} ₽.<br>Это тестовый сервер: настоящие деньги не списываются.`,
      `<form method="post"><button>Оплатить ${PLUS_PRICE_RUB} ₽ (тест)</button></form><small>На облачном сервере здесь будет выбор: банковская карта или кошелёк ЮMoney</small>`));
  });
  app.post('/plus/demo-pay/:id', (req, res) => {
    if (mode !== 'demo') return res.status(404).end();
    if (!settle(req.params.id, 'succeeded')) return res.status(404).end();
    res.redirect('/plus/return');
  });

  return { mode, refresh };
}
