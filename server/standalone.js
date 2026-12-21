// Запуск сервера отдельно (VPS или бесплатный хостинг):  node server/standalone.js
// Переменные окружения: PORT, DATA_DIR, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM
// На хостинге с временным диском (Render free) задайте SUPABASE_URL и SUPABASE_KEY —
// тогда база и файлы хранятся в Supabase Storage и не пропадают при перезапуске.
import path from 'node:path';
import { startServer } from './index.js';
import { createCloudStore, restoreFromCloud, cloudHooks } from './cloud.js';

const dataDir = process.env.DATA_DIR || path.resolve('data');
let cloud = null;
if (process.env.SUPABASE_URL && process.env.SUPABASE_KEY) {
  const store = createCloudStore({ url: process.env.SUPABASE_URL, key: process.env.SUPABASE_KEY.trim() });
  await restoreFromCloud(store, dataDir);
  cloud = cloudHooks(store, dataDir);
  console.log('[cloud] данные хранятся в Supabase');
}

const srv = await startServer({ port: Number(process.env.PORT) || 3210, dataDir, cloud });
console.log('Адреса в локальной сети:', srv.addresses.join(', ') || '—');

// хостинг усыпляет сервер сигналом SIGTERM — успеваем сохранить последние изменения
for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, async () => {
  try { await cloud?.flush(); } finally { process.exit(0); }
});
