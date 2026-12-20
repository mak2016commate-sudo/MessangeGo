/**
 * Отправка SMS с кодом подтверждения.
 *
 * Провайдеры:
 *  - smsru  — SMS.ru (удобно для России и СНГ), нужен api_id
 *  - smsc   — SMSC.ru, нужны логин и пароль
 *  - twilio — Twilio (весь мир), нужны Account SID, Auth Token и номер отправителя
 *  - telegram — Telegram Gateway (весь мир, код приходит в Telegram), нужен токен gateway.telegram.org
 *  - dev    — тестовый режим: код не отправляется, а показывается в приложении
 */
const text = (code) => `MessangeGo: код ${code}. Никому его не сообщайте.`;

async function readJson(res) {
  const raw = await res.text();
  try { return JSON.parse(raw); } catch { return { raw }; }
}

const providers = {
  async smsru(cfg, phone, code) {
    if (!cfg.smsruKey) throw new Error('Не указан API-ключ SMS.ru');
    const params = new URLSearchParams({ api_id: cfg.smsruKey, to: phone.replace(/^\+/, ''), msg: text(code), json: '1' });
    if (cfg.sender) params.set('from', cfg.sender);
    const res = await fetch('https://sms.ru/sms/send?' + params, { signal: AbortSignal.timeout(15000) });
    const j = await readJson(res);
    const item = j.sms && Object.values(j.sms)[0];
    if (j.status !== 'OK' || item?.status !== 'OK') {
      throw new Error('SMS.ru: ' + (item?.status_text || j.status_text || j.raw || 'ошибка отправки'));
    }
  },
  async smsc(cfg, phone, code) {
    if (!cfg.smscLogin || !cfg.smscPassword) throw new Error('Не указаны логин и пароль SMSC');
    const params = new URLSearchParams({ login: cfg.smscLogin, psw: cfg.smscPassword, phones: phone.replace(/^\+/, ''), mes: text(code), fmt: '3', charset: 'utf-8' });
    if (cfg.sender) params.set('sender', cfg.sender);
    const res = await fetch('https://smsc.ru/sys/send.php?' + params, { signal: AbortSignal.timeout(15000) });
    const j = await readJson(res);
    if (j.error || !j.id) throw new Error('SMSC: ' + (j.error || j.raw || 'ошибка отправки'));
  },
  async twilio(cfg, phone, code) {
    if (!cfg.twilioSid || !cfg.twilioToken || !cfg.twilioFrom) throw new Error('Не заполнены настройки Twilio');
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${cfg.twilioSid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${cfg.twilioSid}:${cfg.twilioToken}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: phone, From: cfg.twilioFrom, Body: text(code) }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      const j = await readJson(res);
      throw new Error('Twilio: ' + (j.message || j.raw || res.status));
    }
  },
  async telegram(cfg, phone, code) {
    if (!cfg.telegramToken) throw new Error('Не указан токен Telegram Gateway');
    const res = await fetch('https://gatewayapi.telegram.org/sendVerificationMessage', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + cfg.telegramToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone_number: phone, code: String(code), ttl: 600 }),
      signal: AbortSignal.timeout(15000),
    });
    const j = await readJson(res);
    if (!j.ok) throw new Error('Telegram: ' + (j.error || j.raw || res.status));
  },
};

export const SMS_PROVIDERS = Object.keys(providers);

/** getCfg() возвращает актуальные настройки sms — смена в интерфейсе применяется сразу. */
export function createSmsProvider(getCfg, log = console.log) {
  return {
    get mode() { const p = getCfg().provider; return providers[p] ? p : 'dev'; },
    async send(phone, code) {
      const cfg = getCfg();
      const send = providers[cfg.provider];
      if (!send) {
        log(`[MessangeGo] Тестовый режим SMS — код для ${phone}: ${code}`);
        return { devCode: code };
      }
      await send(cfg, phone, code);
      return { devCode: null };
    },
  };
}
