/**
 * Письма с кодами (привязка почты и двухэтапная проверка) через SMTP.
 * Если SMTP не настроен — тестовый режим: код показывается в приложении.
 */
import nodemailer from 'nodemailer';

const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function letter({ code, title, text }) {
  const digits = code.split('').map((d) => `<td style="width:44px;height:56px;border-radius:14px;background:#EADDFF;color:#21005D;font:700 28px/56px Roboto,Arial,sans-serif;text-align:center">${d}</td>`).join('<td style="width:8px"></td>');
  return `<!doctype html><html><body style="margin:0;background:#F3EDF7;padding:32px 12px;font-family:Roboto,Arial,sans-serif">
  <table role="presentation" align="center" style="max-width:480px;width:100%;background:#FFFBFE;border-radius:28px;padding:32px" cellpadding="0" cellspacing="0">
    <tr><td style="font:800 22px Roboto,Arial,sans-serif;color:#6750A4">Messange<span style="color:#1D1B20">Go</span></td></tr>
    <tr><td style="padding-top:24px;font:600 20px Roboto,Arial,sans-serif;color:#1D1B20">${escape(title)}</td></tr>
    <tr><td style="padding-top:8px;font:400 15px/22px Roboto,Arial,sans-serif;color:#49454F">${escape(text)}</td></tr>
    <tr><td style="padding-top:24px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>${digits}</tr></table></td></tr>
    <tr><td style="padding-top:24px;font:400 13px/19px Roboto,Arial,sans-serif;color:#79747E">Код действует 10 минут. Если это были не вы — просто проигнорируйте письмо и никому не сообщайте код.</td></tr>
  </table></body></html>`;
}

export function createMailer(getCfg, log = console.log) {
  let cached = null;
  let cachedKey = '';
  const transport = () => {
    const cfg = getCfg();
    const key = JSON.stringify(cfg);
    if (key !== cachedKey) {
      cachedKey = key;
      cached = cfg.host ? nodemailer.createTransport({
        host: cfg.host,
        port: Number(cfg.port) || 465,
        secure: !!cfg.secure,
        auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
        connectionTimeout: 15000,
      }) : null;
    }
    return cached;
  };

  return {
    // 'smtp' — письма уходят по-настоящему (через SMTP или через Gmail-скрипт)
    get mode() { const c = getCfg(); return c.webhook || c.host ? 'smtp' : 'dev'; },
    async sendCode(to, code, purpose) {
      const t = transport();
      const title = purpose === 'login' ? 'Код для входа' : 'Подтвердите почту';
      const text = purpose === 'login'
        ? 'Кто-то входит в ваш аккаунт MessangeGo. Если это вы — введите этот код в приложении.'
        : 'Вы привязываете эту почту к аккаунту MessangeGo. Введите код в приложении, чтобы подтвердить её.';
      const c0 = getCfg();
      if (c0.webhook) {
        // Gmail через Google Apps Script: POST на ссылку веб-приложения, письмо уходит с вашего Gmail
        let r;
        try {
          r = await fetch(c0.webhook, {
            method: 'POST', redirect: 'follow', signal: AbortSignal.timeout(20000),
            headers: { 'content-type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ secret: c0.webhookSecret, to, subject: `${code} — ${title.toLowerCase()} MessangeGo`, text: `${title}: ${code}\n\n${text}\nКод действует 10 минут.`, html: letter({ code, title, text }) }),
          });
        } catch (e) { throw new Error('Не удалось отправить письмо: ' + e.message); }
        let j = null;
        try { j = JSON.parse(await r.text()); } catch { /* не JSON */ }
        if (!r.ok || !j?.ok) throw new Error('Не удалось отправить письмо: ' + (j?.error || 'скрипт Gmail ответил ' + r.status));
        return { devCode: null };
      }
      if (!t) {
        log(`[MessangeGo] Тестовый режим почты — код для ${to}: ${code}`);
        return { devCode: code };
      }
      const cfg = getCfg();
      try {
        await t.sendMail({
          from: cfg.from || cfg.user,
          to,
          subject: `${code} — ${title.toLowerCase()} MessangeGo`,
          text: `${title}: ${code}\n\n${text}\nКод действует 10 минут.`,
          html: letter({ code, title, text }),
        });
      } catch (e) {
        throw new Error('Не удалось отправить письмо: ' + (e.response || e.message));
      }
      return { devCode: null };
    },
    async verify() {
      const t = transport();
      if (!t) throw new Error('SMTP не настроен');
      await t.verify();
    },
  };
}
