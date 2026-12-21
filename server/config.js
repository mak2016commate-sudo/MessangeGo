/**
 * Настройки сервера: SMS-провайдер и почта (SMTP).
 * Хранятся в <DATA_DIR>/config.json, переменные окружения имеют приоритет.
 */
import fs from 'node:fs';
import path from 'node:path';

const DEFAULTS = {
  sms: { provider: 'dev', smsruKey: '', smscLogin: '', smscPassword: '', twilioSid: '', twilioToken: '', twilioFrom: '', telegramToken: '', sender: '' },
  mail: { host: '', port: 465, secure: true, user: '', pass: '', from: '', webhook: '', webhookSecret: '' },
};

const SECRET_FIELDS = { sms: ['smsruKey', 'smscPassword', 'twilioToken', 'telegramToken'], mail: ['pass', 'webhookSecret'] };

function fromEnv(env) {
  const sms = {};
  if (env.TELEGRAM_GATEWAY_TOKEN) Object.assign(sms, { provider: 'telegram', telegramToken: env.TELEGRAM_GATEWAY_TOKEN });
  if (env.SMSRU_API_KEY) Object.assign(sms, { provider: 'smsru', smsruKey: env.SMSRU_API_KEY });
  if (env.SMSC_LOGIN && env.SMSC_PASSWORD) Object.assign(sms, { provider: 'smsc', smscLogin: env.SMSC_LOGIN, smscPassword: env.SMSC_PASSWORD });
  if (env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM) {
    Object.assign(sms, { provider: 'twilio', twilioSid: env.TWILIO_ACCOUNT_SID, twilioToken: env.TWILIO_AUTH_TOKEN, twilioFrom: env.TWILIO_FROM });
  }
  if (env.SMS_SENDER) sms.sender = env.SMS_SENDER;
  const mail = {};
  if (env.SMTP_HOST) mail.host = env.SMTP_HOST;
  if (env.SMTP_PORT) mail.port = Number(env.SMTP_PORT);
  if (env.SMTP_SECURE) mail.secure = env.SMTP_SECURE !== 'false';
  if (env.SMTP_USER) mail.user = env.SMTP_USER;
  if (env.SMTP_PASS) mail.pass = env.SMTP_PASS;
  if (env.SMTP_FROM) mail.from = env.SMTP_FROM;
  // Отправка через свой Gmail (скрипт Google Apps Script, см. docs/GMAIL.md) — без SMTP-портов и телефона
  if (env.MAIL_WEBHOOK_URL) mail.webhook = env.MAIL_WEBHOOK_URL.trim();
  if (env.MAIL_WEBHOOK_SECRET) mail.webhookSecret = env.MAIL_WEBHOOK_SECRET.trim();
  return { sms, mail };
}

export function createConfigStore(dataDir, env = process.env) {
  const file = path.join(dataDir, 'config.json');
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* нет файла */ }
  const envCfg = fromEnv(env);

  const merged = () => ({
    sms: { ...DEFAULTS.sms, ...saved.sms, ...envCfg.sms },
    mail: { ...DEFAULTS.mail, ...saved.mail, ...envCfg.mail },
  });

  return {
    get: merged,
    /** Без секретов — для показа в интерфейсе */
    getPublic() {
      const c = merged();
      for (const [section, fields] of Object.entries(SECRET_FIELDS)) {
        for (const f of fields) c[section][f] = c[section][f] ? '••••••••' : '';
      }
      c.lockedByEnv = { sms: Object.keys(envCfg.sms).length > 0, mail: Object.keys(envCfg.mail).length > 0 };
      return c;
    },
    set(patch) {
      const next = { sms: { ...saved.sms }, mail: { ...saved.mail } };
      for (const section of ['sms', 'mail']) {
        for (const [k, v] of Object.entries(patch?.[section] || {})) {
          if (!(k in DEFAULTS[section])) continue;
          if (SECRET_FIELDS[section].includes(k) && v === '••••••••') continue; // не меняли
          next[section][k] = typeof DEFAULTS[section][k] === 'number' ? Number(v) || DEFAULTS[section][k]
            : typeof DEFAULTS[section][k] === 'boolean' ? !!v : String(v ?? '').trim();
        }
      }
      saved = next;
      fs.writeFileSync(file, JSON.stringify(saved, null, 2));
      return merged();
    },
  };
}
