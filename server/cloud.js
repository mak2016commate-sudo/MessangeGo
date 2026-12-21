/* Облачное хранилище для сервера на бесплатном хостинге (Render и т. п.).
   У бесплатного хостинга диск временный: при засыпании и перезапуске всё стирается.
   Поэтому база и загруженные файлы (аватарки, голосовые, кружки) хранятся в Supabase Storage:
   - при старте база скачивается из облака;
   - после каждого изменения (с задержкой в пару секунд) снимок базы отправляется обратно;
   - файлы из /uploads отправляются сразу при загрузке и скачиваются по первому запросу.
   Включается переменными окружения SUPABASE_URL и SUPABASE_KEY (secret/service_role). */
import fs from 'node:fs';
import path from 'node:path';

export function createCloudStore({ url, key, bucket = 'messangego', log = console.log }) {
  const base = String(url).trim().replace(/\/+$/, '').replace(/\/(rest|storage)\/v1$/, '') + '/storage/v1';
  const auth = { apikey: key, ...(String(key).startsWith('eyJ') ? { Authorization: 'Bearer ' + key } : {}) };
  const enc = (name) => name.split('/').map(encodeURIComponent).join('/');

  async function ensureBucket() {
    const r = await fetch(`${base}/bucket`, {
      method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ id: bucket, name: bucket, public: false }),
    });
    if (r.ok) return log(`[cloud] создано хранилище «${bucket}»`);
    const t = await r.text();
    if (/already exists|duplicate|409/i.test(t) || r.status === 409) return;
    throw new Error(`Supabase: не удалось создать хранилище (${r.status}): ${t.slice(0, 200)}`);
  }

  async function get(name) {
    const r = await fetch(`${base}/object/${bucket}/${enc(name)}`, { headers: auth });
    if (r.status === 404 || r.status === 400) return null;
    if (!r.ok) throw new Error(`Supabase: ошибка чтения ${name} (${r.status})`);
    return Buffer.from(await r.arrayBuffer());
  }

  async function put(name, body, type = 'application/octet-stream') {
    const r = await fetch(`${base}/object/${bucket}/${enc(name)}`, {
      method: 'POST', headers: { ...auth, 'content-type': type, 'x-upsert': 'true', 'cache-control': 'max-age=31536000' }, body,
    });
    if (!r.ok) throw new Error(`Supabase: ошибка записи ${name} (${r.status}): ${(await r.text()).slice(0, 200)}`);
  }

  return { ensureBucket, get, put };
}

/** Скачивает базу и настройки из облака до запуска сервера. */
export async function restoreFromCloud(store, dataDir, log = console.log) {
  fs.mkdirSync(dataDir, { recursive: true });
  await store.ensureBucket();
  for (const f of ['messangego.db', 'config.json']) {
    const buf = await store.get('data/' + f);
    if (buf) { fs.writeFileSync(path.join(dataDir, f), buf); log(`[cloud] восстановлено: ${f} (${Math.round(buf.length / 1024)} КБ)`); }
  }
}

/** Возвращает хуки для startServer: снимок базы после изменений и синхронизация файлов. */
export function cloudHooks(store, dataDir, log = console.log) {
  let db = null, timer = null, busy = null, dirty = false;
  const tmp = path.join(dataDir, 'snapshot.db');

  async function flush() {
    if (busy) { await busy; }
    if (!dirty || !db) return;
    dirty = false;
    busy = (async () => {
      try {
        fs.rmSync(tmp, { force: true });
        db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
        await store.put('data/messangego.db', fs.readFileSync(tmp));
        const cfg = path.join(dataDir, 'config.json');
        if (fs.existsSync(cfg)) await store.put('data/config.json', fs.readFileSync(cfg), 'application/json');
      } catch (e) { dirty = true; log('[cloud] не удалось сохранить базу:', e.message); schedule(10000); }
      finally { busy = null; }
    })();
    await busy;
  }
  function schedule(ms = 2500) {
    if (timer) return;
    timer = setTimeout(() => { timer = null; flush(); }, ms);
  }

  return {
    attachDb(d) { db = d; },
    onWrite() { dirty = true; schedule(); },
    async onUpload(file) { await store.put('uploads/' + path.basename(file), fs.readFileSync(file)); },
    async fetchUpload(name, dest) {
      const buf = await store.get('uploads/' + name);
      if (!buf) return false;
      fs.writeFileSync(dest, buf);
      return true;
    },
    async flush() { if (timer) { clearTimeout(timer); timer = null; } dirty = dirty || false; await flush(); },
  };
}
