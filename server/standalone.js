// Запуск сервера отдельно (например, на VPS):  node server/standalone.js
// Переменные окружения: PORT, DATA_DIR, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM
import path from 'node:path';
import { startServer } from './index.js';

const srv = await startServer({
  port: Number(process.env.PORT) || 3210,
  dataDir: process.env.DATA_DIR || path.resolve('data'),
});
console.log('Адреса в локальной сети:', srv.addresses.join(', ') || '—');
