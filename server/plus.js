/* MessangeGo Plus — подписка за 200 ₽ на 30 дней.
   Способ 1 — DonationAlerts (без ИП и самозанятости): человек получает код платежа, переходит на страницу донатов
   владельца и платит 200 ₽ картой или через СБП, указав код (или свой @ник) в сообщении. Сервер читает донаты через
   официальный API DonationAlerts (OAuth, только просмотр донатов) и сам включает подписку.
   Включается переменными DA_CLIENT_ID, DA_CLIENT_SECRET и DA_PAGE (имя страницы донатов), затем владелец один раз
   открывает /plus/da/connect и разрешает доступ. Подключить можно только аккаунт, чья страница указана в DA_PAGE.
   Способ 2 — ЮKassa (для ИП/самозанятых): защищённая страница оплаты ЮKassa — карта, СБП, SberPay.
   Включается переменными YOOKASSA_SHOP_ID и YOOKASSA_SECRET_KEY. Статус платежа сервер перепроверяет через API.
   Данные карты в обоих случаях вводятся только на странице платёжного сервиса и не попадают к нам.
   Без ключей на своём (не публичном) сервере работает тестовая оплата — кнопка без настоящих денег. */
import crypto from 'node:crypto';

export const PLUS_PRICE_RUB = 200;
export const PLUS_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
/** «Навсегда»: такая дата окончания означает бессрочную подписку. */
export const PLUS_FOREVER = Date.UTC(2100, 0, 1);
/** Владелец MessangeGo: вечный Plus и бесплатные подарки. Запоминается сам аккаунт, а не имя:
    если владелец сменит @ник, права останутся у него, а новый хозяин ника их не получит. */
const OWNER = 'Admin';

export function createPlus({ q, app, log, publicServer, authUser, getUser, onChange, onGift, publicUrl }) {
  q(`CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,            -- id платежа у ЮKassa (или demo-…)
    user_id TEXT NOT NULL,
    provider TEXT NOT NULL,         -- yookassa | donationalerts | demo
    amount INTEGER NOT NULL,        -- рубли
    status TEXT NOT NULL,           -- pending | succeeded | canceled
    applied INTEGER DEFAULT 0,      -- подписка уже продлена этим платежом
    created_at INTEGER NOT NULL
  )`).run();
  q('CREATE TABLE IF NOT EXISTS plus_kv (k TEXT PRIMARY KEY, v TEXT)').run();
  const kvGet = (k) => q('SELECT v FROM plus_kv WHERE k = ?').get(k)?.v ?? null;
  const kvSet = (k, v) => q('INSERT INTO plus_kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, v == null ? null : String(v));

  const shopId = (process.env.YOOKASSA_SHOP_ID || '').trim();
  const secret = (process.env.YOOKASSA_SECRET_KEY || '').trim();
  const api = (process.env.YOOKASSA_API_URL || 'https://api.yookassa.ru/v3').replace(/\/+$/, '');
  const daId = (process.env.DA_CLIENT_ID || '').trim();
  const daSecret = (process.env.DA_CLIENT_SECRET || '').trim();
  const daPage = (process.env.DA_PAGE || '').trim().replace(/^.*\/r\//, '').replace(/[/?#].*$/, '').replace(/^@/, '');
  const daSite = (process.env.DA_URL || 'https://www.donationalerts.com').replace(/\/+$/, '');
  const mode = shopId && secret ? (secret.startsWith('test_') ? 'yookassa-test' : 'yookassa')
    : daId && daSecret && daPage ? 'donationalerts' : publicServer ? 'off' : 'demo';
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

  const isOwner = (userId) => !!userId && kvGet('owner_id') === userId;

  /** Подарок от владельца: 30 дней Plus без оплаты. */
  function gift(owner, u) {
    if (u.id === owner.id) fail('У вас Plus навсегда — дарить самому себе не нужно');
    if (u.plus_until >= PLUS_FOREVER) fail('У @' + u.username + ' уже Plus навсегда');
    grant(u.id);
    log(`[plus] подарок от владельца: @${u.username}`);
    onGift?.(owner.id, u.id);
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

  /** Спросить у платёжного сервиса, чем закончились неоплаченные платежи пользователя. */
  async function refresh(userId) {
    if (mode === 'donationalerts') { await daPoll(); return; }
    const pending = q(`SELECT id, provider FROM payments WHERE user_id = ? AND status = 'pending' AND created_at > ?`).all(userId, Date.now() - DAY);
    for (const p of pending) {
      if (p.provider !== 'yookassa') continue;
      try { const j = await yk('GET', '/payments/' + encodeURIComponent(p.id)); settle(p.id, j.status === 'succeeded' ? 'succeeded' : j.status === 'canceled' ? 'canceled' : 'pending'); }
      catch (e) { log('[plus] проверка платежа', e.message); }
    }
  }

  const base = (req) => (publicUrl || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  const needUser = (req) => authUser(req) || fail('Требуется вход');

  app.get('/api/plus/info', (req, res) => res.json({ mode, ready: mode === 'donationalerts' ? !!daToken() : mode !== 'off', price: PLUS_PRICE_RUB, days: PLUS_DAYS, currency: 'RUB' }));

  /** Создать платёж за Plus для пользователя u; вернуть ссылку на страницу оплаты. */
  async function createPayment(u, req) {
    if (mode === 'off') fail('Оплата на этом сервере пока не подключена');
    const add = (id, provider) => q('INSERT INTO payments (id, user_id, provider, amount, status, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, u.id, provider, PLUS_PRICE_RUB, 'pending', Date.now());
    if (mode === 'donationalerts') {
      if (!daToken()) fail('Оплата ещё настраивается — попробуйте чуть позже');
      // уже есть неоплаченный код за последние сутки — отдаём его, чтобы не путать человека новыми
      const old = q(`SELECT id FROM payments WHERE user_id = ? AND provider = 'donationalerts' AND status = 'pending' AND created_at > ?`).get(u.id, Date.now() - DAY);
      const id = old?.id || daCode();
      if (!old) add(id, 'donationalerts');
      return { paymentId: id, url: `${base(req)}/plus/pay/${id}`, mode, code: id };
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

  app.post('/api/plus/checkout', (req, res) => send(res, () => {
    const u = needUser(req);
    if (isOwner(u.id)) fail('У вас Plus навсегда — платить не нужно');
    return createPayment(u, req);
  }));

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
    return { username: u.username, displayName: u.display_name, avatar: u.avatar && !/\.(gif|apng)$/i.test(u.avatar) ? u.avatar : null, plusUntil: u.plus_until && u.plus_until > Date.now() ? u.plus_until : null, mode, ready: mode === 'donationalerts' ? !!daToken() : mode !== 'off' };
  }));
  app.post('/api/plus/web/checkout', (req, res) => send(res, async () => {
    // владелец дарит из приложения (вход подтверждён) — сразу и бесплатно; страница нужна старым версиям приложения
    const me = authUser(req);
    if (me && isOwner(me.id)) {
      const u = findByName(req.body?.username);
      gift(me, u);
      return { gifted: true, username: u.username, url: `${base(req)}/plus/gifted` };
    }
    limitWeb(req);
    return createPayment(findByName(req.body?.username), req);
  }));
  app.get('/api/plus/web/status/:id', (req, res) => send(res, async () => {
    await daPoll();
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

  /** Отменить неоплаченный платёж. Если деньги всё же придут по этому коду — подписка всё равно включится. */
  function cancel(p) {
    if (!p) fail('Платёж не найден');
    if (p.status === 'succeeded') fail('Этот платёж уже оплачен — подписка включена');
    if (p.status !== 'canceled') q(`UPDATE payments SET status = 'canceled' WHERE id = ? AND status = 'pending'`).run(p.id);
    log('[plus] платёж отменён', p.id);
    return { status: 'canceled' };
  }
  app.post('/api/plus/cancel', (req, res) => send(res, () => {
    const u = needUser(req);
    return cancel(q('SELECT * FROM payments WHERE id = ? AND user_id = ?').get(String(req.body?.paymentId || ''), u.id));
  }));
  // с сайта и со страницы оплаты: код платежа сам служит ключом
  app.post('/plus/pay/:id/cancel', (req, res) => {
    try { cancel(q('SELECT * FROM payments WHERE id = ?').get(String(req.params.id))); }
    catch (e) { return res.status(400).type('html').send(page('Не получилось', e.message)); }
    res.type('html').send(page('Оплата отменена', 'Деньги не списаны. Вернуться к покупке можно в любой момент в MessangeGo: Настройки → MessangeGo Plus или на сайте во вкладке «Plus».'));
  });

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

  // ── DonationAlerts ──
  const CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // без похожих 0/O, 1/I/L
  function daCode() {
    for (;;) {
      const b = crypto.randomBytes(6);
      const id = 'MG' + [...b].map((x) => CODE_ABC[x % CODE_ABC.length]).join('');
      if (!q('SELECT 1 FROM payments WHERE id = ?').get(id)) return id;
    }
  }
  const daToken = () => { try { return JSON.parse(kvGet('da_token') || 'null'); } catch { return null; } };
  const daRedirect = (req) => base(req) + '/plus/da/callback';
  const DA_SCOPE = 'oauth-user-show oauth-donation-index';

  async function daToken2(params) {
    const r = await fetch(daSite + '/oauth/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: daId, client_secret: daSecret, ...params }), signal: AbortSignal.timeout(20000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) fail('DonationAlerts не выдал доступ: ' + (j.message || j.error_description || j.error || r.status));
    return j;
  }
  async function daApi(path, retry = true) {
    const t = daToken();
    if (!t) fail('DonationAlerts не подключён');
    const r = await fetch(daSite + '/api/v1' + path, { headers: { Authorization: 'Bearer ' + t.access_token }, signal: AbortSignal.timeout(20000) });
    if (r.status === 401 && retry && t.refresh_token) {
      const n = await daToken2({ grant_type: 'refresh_token', refresh_token: t.refresh_token, scope: DA_SCOPE });
      kvSet('da_token', JSON.stringify({ access_token: n.access_token, refresh_token: n.refresh_token || t.refresh_token }));
      return daApi(path, false);
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) fail('DonationAlerts: ошибка ' + r.status);
    return j;
  }

  /** Разобрать донат: код платежа или @ник в сообщении, сумма от 200 ₽ в рублях. */
  function daApply(d) {
    const id = Number(d.id);
    if (!id || q('SELECT 1 FROM plus_kv WHERE k = ?').get('da_seen_' + id)) return;
    kvSet('da_seen_' + id, 1);
    const rub = String(d.currency || '').toUpperCase() === 'RUB' && Number(d.amount) >= PLUS_PRICE_RUB - 0.01;
    const text = String(d.message || '') + ' ' + String(d.username || '');
    if (!rub) { if (/MG[A-Z0-9]{6}|@\w/i.test(text)) log('[plus] донат', id, 'не в рублях или меньше', PLUS_PRICE_RUB, '₽ — подписку не выдаём'); return; }
    const code = (text.toUpperCase().match(/MG[A-Z0-9]{6}/g) || []).find((c) => q(`SELECT 1 FROM payments WHERE id = ? AND provider = 'donationalerts'`).get(c));
    if (code) { settle(code, 'succeeded'); log('[plus] донат', id, 'оплатил код', code); return; }
    // без кода — ищем @ник в сообщении (а затем имя донатера, если оно совпадает с ником)
    const names = [...String(d.message || '').matchAll(/@([A-Za-z0-9]{3,32})/g)].map((m) => m[1]);
    if (/^[A-Za-z0-9]{3,32}$/.test(String(d.username || '').trim())) names.push(String(d.username).trim());
    for (const n of names) {
      const u = q('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(n);
      if (!u) continue;
      const pid = 'da-' + id;
      q('INSERT OR IGNORE INTO payments (id, user_id, provider, amount, status, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(pid, u.id, 'donationalerts', PLUS_PRICE_RUB, 'pending', Date.now());
      settle(pid, 'succeeded');
      log('[plus] донат', id, 'по нику @' + n);
      return;
    }
    log('[plus] донат', id, 'без кода и ника — подписку выдать некому');
  }

  let daBusy = null; let daLast = 0;
  /** Прочитать свежие донаты (не чаще раза в 8 с). Донаты до подключения не трогаем. */
  function daPoll(force = false) {
    if (mode !== 'donationalerts' || !daToken()) return Promise.resolve();
    if (daBusy) return daBusy;
    if (!force && Date.now() - daLast < 8000) return Promise.resolve();
    daLast = Date.now();
    daBusy = (async () => {
      const min = Number(kvGet('da_min_id') || 0);
      const j = await daApi('/alerts/donations');
      for (const d of (j.data || []).slice().reverse()) if (Number(d.id) > min) daApply(d);
    })().catch((e) => log('[plus] DonationAlerts:', e.message)).finally(() => { daBusy = null; });
    return daBusy;
  }
  if (mode === 'donationalerts') {
    // пока есть неоплаченные коды за последние сутки — проверяем каждые 20 с, иначе раз в 2 минуты (донаты по нику)
    let tick = 0;
    const timer = setInterval(() => {
      tick++;
      const waiting = q(`SELECT 1 FROM payments WHERE provider = 'donationalerts' AND status = 'pending' AND created_at > ?`).get(Date.now() - DAY);
      if (waiting || tick % 6 === 0) daPoll();
    }, 20000);
    timer.unref?.();
  }

  // Подключение DonationAlerts владельцем: один раз открыть /plus/da/connect и нажать «Разрешить»
  app.get('/plus/da/connect', (req, res) => {
    if (mode !== 'donationalerts') return res.status(404).type('html').send(page('Не настроено', 'Сначала добавьте в Render переменные DA_CLIENT_ID, DA_CLIENT_SECRET и DA_PAGE.'));
    const state = crypto.createHmac('sha256', daSecret).update('da-connect:' + Math.floor(Date.now() / 600000)).digest('hex').slice(0, 24);
    const u = new URL(daSite + '/oauth/authorize');
    u.search = new URLSearchParams({ client_id: daId, redirect_uri: daRedirect(req), response_type: 'code', scope: DA_SCOPE, state }).toString();
    res.redirect(u.toString());
  });
  app.get('/plus/da/callback', async (req, res) => {
    const bad = (t) => res.status(400).type('html').send(page('Не получилось', t));
    if (mode !== 'donationalerts') return res.status(404).end();
    const slot = Math.floor(Date.now() / 600000);
    const okState = [slot, slot - 1].some((sl) => crypto.createHmac('sha256', daSecret).update('da-connect:' + sl).digest('hex').slice(0, 24) === String(req.query.state || ''));
    if (!okState) return bad('Ссылка устарела. Откройте /plus/da/connect ещё раз.');
    if (!req.query.code) return bad('DonationAlerts не дал доступ: ' + String(req.query.error || 'отменено').slice(0, 80));
    try {
      const t = await daToken2({ grant_type: 'authorization_code', redirect_uri: daRedirect(req), code: String(req.query.code) });
      const prof = await (await fetch(daSite + '/api/v1/user/oauth', { headers: { Authorization: 'Bearer ' + t.access_token }, signal: AbortSignal.timeout(20000) })).json();
      const who = prof?.data || {};
      // подключить можно только свой аккаунт: страница донатов должна совпадать с DA_PAGE
      if (![who.code, who.name].some((x) => String(x || '').toLowerCase() === daPage.toLowerCase())) {
        return bad(`Это аккаунт «${String(who.name || who.code || '?').replace(/[<>&"]/g, '')}», а в DA_PAGE указана страница «${daPage.replace(/[<>&"]/g, '')}». Войдите в нужный аккаунт DonationAlerts.`);
      }
      kvSet('da_token', JSON.stringify({ access_token: t.access_token, refresh_token: t.refresh_token || null }));
      // старые донаты (до подключения) подпиской не считаем
      const last = await daApi('/alerts/donations');
      const max = Math.max(0, ...(last.data || []).map((d) => Number(d.id) || 0));
      if (!kvGet('da_min_id') || max > Number(kvGet('da_min_id'))) kvSet('da_min_id', max);
      log('[plus] DonationAlerts подключён:', who.code || who.name);
      res.type('html').send(page('Готово 💜', 'DonationAlerts подключён. Теперь донат от 200 ₽ с кодом или @ником в сообщении сам включает MessangeGo Plus.'));
    } catch (e) { log('[plus] DonationAlerts connect', e.message); bad(e.user ? e.message : 'DonationAlerts не ответил. Попробуйте ещё раз.'); }
  });

  // Страница оплаты: код + кнопка на страницу донатов
  app.get('/plus/pay/:id', (req, res) => {
    if (mode !== 'donationalerts') return res.status(404).end();
    const p = q('SELECT * FROM payments WHERE id = ?').get(req.params.id);
    if (!p || p.provider !== 'donationalerts') return res.status(404).end();
    if (p.status === 'succeeded') return res.redirect('/plus/return');
    if (p.status === 'canceled') return res.type('html').send(page('Оплата отменена', 'Этот код отменён. Чтобы купить MessangeGo Plus, начните покупку заново в приложении или на сайте.'));
    const u = getUser(p.user_id);
    const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    res.type('html').send(page('MessangeGo Plus — ' + PLUS_PRICE_RUB + ' ₽',
      `Подписка на ${PLUS_DAYS} дней для <b>@${esc(u?.username || '')}</b>.`,
      `<ol><li>Скопируйте код — его нужно вписать в сообщение к оплате:</li></ol>
      <div class="code" id="c">${esc(p.id)}</div><button class="alt" onclick="navigator.clipboard.writeText('${esc(p.id)}').then(()=>this.textContent='Скопировано ✓')">Скопировать код</button>
      <ol start="2"><li>Откройте страницу оплаты, укажите сумму <b>${PLUS_PRICE_RUB} ₽</b> (валюта — рубли) и вставьте код в сообщение.</li><li>Оплатите картой или через СБП.</li></ol>
      <a class="btn" href="${esc(daSite + '/r/' + encodeURIComponent(daPage))}" target="_blank" rel="noopener">Перейти к оплате</a>
      <form method="post" action="/plus/pay/${esc(p.id)}/cancel" onsubmit="return confirm('Отменить оплату? Код перестанет действовать.')"><button class="ghost">Отменить оплату</button></form>
      <small>Оплата проходит на защищённой странице DonationAlerts. Подписка включится сама в течение минуты после оплаты. Забыли код — напишите в сообщении свой @ник.</small>`));
  });

  const page = (title, text, extra = '') => `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#141218;color:#E6E0E9;font-family:system-ui,'Segoe UI',Roboto,sans-serif}
.c{max-width:420px;padding:36px 32px;border-radius:32px;background:#211F26;text-align:center}h1{font-size:26px;margin:0 0 10px}p{color:#CAC4D0;line-height:1.5;margin:0 0 22px}
button{font:inherit;font-weight:600;border:0;border-radius:24px;padding:14px 28px;background:#D0BCFF;color:#381E72;cursor:pointer;width:100%}button.alt{background:#4A4458;color:#E8DEF8}.ch{display:flex;flex-direction:column;gap:10px}small{display:block;margin-top:16px;color:#938F99}
ol{text-align:left;color:#CAC4D0;line-height:1.5;padding-left:22px;margin:0 0 12px}.code{font:700 30px/1 ui-monospace,Consolas,monospace;letter-spacing:4px;padding:18px;border-radius:20px;background:#2B2930;color:#D0BCFF;margin:0 0 10px;user-select:all}
button.ghost{background:transparent;color:#F2B8B5;margin-top:8px}a.btn{display:block;text-decoration:none;font-weight:600;border-radius:24px;padding:14px 28px;background:#D0BCFF;color:#381E72;margin-top:6px}ol+button{margin-bottom:14px}.code+button{margin-bottom:16px}</style></head>
<body><div class="c"><h1>${title}</h1><p>${text}</p>${extra}</div></body></html>`;

  app.get('/plus/return', (req, res) => res.type('html').send(page('Спасибо! 💜', 'Платёж обрабатывается. Вернитесь в MessangeGo — подписка Plus включится сама в течение минуты.')));

  app.get('/plus/gifted', (req, res) => res.type('html').send(page('Подарок отправлен 🎁', `MessangeGo Plus на ${PLUS_DAYS} дней уже включён у получателя. Платить ничего не нужно.`)));

  // Тестовая оплата: только на своём сервере без ключей ЮKassa, деньги не списываются
  app.get('/plus/demo-pay/:id', (req, res) => {
    if (mode !== 'demo') return res.status(404).end();
    const p = q('SELECT * FROM payments WHERE id = ?').get(req.params.id);
    if (!p) return res.status(404).end();
    res.type('html').send(page('Тестовая оплата', `MessangeGo Plus на ${PLUS_DAYS} дней — ${PLUS_PRICE_RUB} ₽.<br>Это тестовый сервер: настоящие деньги не списываются.`,
      `<form method="post"><button>Оплатить ${PLUS_PRICE_RUB} ₽ (тест)</button></form><form method="post" action="/plus/pay/${p.id}/cancel"><button class="ghost">Отменить оплату</button></form><small>На облачном сервере здесь будет код и переход на страницу оплаты (карта или СБП)</small>`));
  });
  app.post('/plus/demo-pay/:id', (req, res) => {
    if (mode !== 'demo') return res.status(404).end();
    if (!settle(req.params.id, 'succeeded')) return res.status(404).end();
    res.redirect('/plus/return');
  });

  // Подарок от владельца: этим людям один раз выдаём Plus на 30 дней (если аккаунта ещё нет — ждём, пока появится)
  const GIFTS = ['Rodion'];
  const giftRun = () => {
    let left = 0;
    if (!kvGet('owner_id')) {
      const o = q('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(OWNER);
      if (o) { kvSet('owner_id', o.id); log('[plus] владелец: @' + OWNER); } else left++;
    }
    const owner = getUser(kvGet('owner_id') || '');
    if (owner && !(owner.plus_until >= PLUS_FOREVER)) {
      q('UPDATE users SET plus_until = ?, plus_since = COALESCE(plus_since, ?) WHERE id = ?').run(PLUS_FOREVER, Date.now(), owner.id);
      onChange(owner.id);
    }
    for (const name of GIFTS) {
      if (kvGet('gift1_' + name.toLowerCase())) continue;
      const u = q('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(name);
      if (!u) { left++; continue; }
      kvSet('gift1_' + name.toLowerCase(), Date.now());
      grant(u.id);
      log('[plus] подарок: Plus для @' + name);
    }
    return left;
  };
  // запускаем чуть позже — когда сервер уже полностью готов рассылать обновления
  const giftStart = setTimeout(() => {
    const safe = () => { try { return giftRun(); } catch (e) { log('[plus] подарок', e.message); return 1; } };
    if (safe()) { const t = setInterval(() => { if (!safe()) clearInterval(t); }, 5 * 60e3); t.unref?.(); }
  }, 3000);
  giftStart.unref?.();

  return { mode, refresh, isOwner };
}
