// Установка на iPhone «по воздуху» для MessangeGo Hub.
// Hub подписывает .ipa сертификатом человека прямо на телефоне и присылает сюда уже подписанный файл.
// iPhone ставит приложения только по ссылке itms-services с манифестом по HTTPS — его и отдаём.
// Файл живёт 30 минут по случайной ссылке, потом удаляется. Сертификаты и пароли сюда не попадают.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';

const TTL = 30 * 60 * 1000;
const MAX_FILES = 30;
const MAX_SIZE = 200 * 1024 * 1024;
const PER_HOUR = 12;

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function registerOta(app, { log = () => {}, publicUrl } = {}) {
  const dir = path.join(os.tmpdir(), 'mg-ota');
  fs.mkdirSync(dir, { recursive: true });
  const hits = new Map(); // адрес → время загрузок за последний час

  const sweep = () => {
    const now = Date.now();
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      try { if (now - fs.statSync(p).mtimeMs > TTL) fs.rmSync(p, { force: true }); } catch { /* уже удалён */ }
    }
    for (const [ip, list] of hits) { const keep = list.filter((t) => now - t < 3600e3); keep.length ? hits.set(ip, keep) : hits.delete(ip); }
  };
  setInterval(sweep, 5 * 60 * 1000).unref();

  const base = (req) => (publicUrl || `https://${req.get('host')}`).replace(/\/$/, '');
  const idOk = (id) => /^[a-f0-9]{32}$/.test(id);

  app.post('/api/ota/upload', express.raw({ type: '*/*', limit: MAX_SIZE }), (req, res) => {
    const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress || '?';
    const list = (hits.get(ip) || []).filter((t) => Date.now() - t < 3600e3);
    if (list.length >= PER_HOUR) return res.status(429).json({ error: 'Слишком много установок за час — попробуйте позже' });
    const body = req.body;
    // .ipa — это zip: начинается с PK\3\4
    if (!Buffer.isBuffer(body) || body.length < 1024 || body.readUInt32LE(0) !== 0x04034b50) return res.status(400).json({ error: 'Это не файл .ipa' });
    const bundleId = String(req.query.bundleId || '');
    const version = String(req.query.version || '1.0');
    const title = String(req.query.title || 'MessangeGo').slice(0, 60);
    if (!/^[A-Za-z0-9.-]{3,155}$/.test(bundleId) || !/^[0-9.]{1,20}$/.test(version)) return res.status(400).json({ error: 'Неверные данные приложения' });
    sweep();
    if (fs.readdirSync(dir).filter((f) => f.endsWith('.ipa')).length >= MAX_FILES) return res.status(503).json({ error: 'Сервер занят — попробуйте через пару минут' });
    const id = crypto.randomBytes(16).toString('hex');
    fs.writeFileSync(path.join(dir, id + '.ipa'), body);
    fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify({ bundleId, version, title }));
    hits.set(ip, [...list, Date.now()]);
    const manifest = `${base(req)}/api/ota/${id}/manifest.plist`;
    log('[ota] загружен', id.slice(0, 6), (body.length / 1048576).toFixed(1) + ' МБ', bundleId);
    res.json({ id, manifest, install: 'itms-services://?action=download-manifest&url=' + encodeURIComponent(manifest) });
  });

  app.get('/api/ota/:id/manifest.plist', (req, res) => {
    const { id } = req.params;
    const metaFile = path.join(dir, id + '.json');
    if (!idOk(id) || !fs.existsSync(metaFile)) return res.status(404).send('Ссылка устарела — нажмите «Установить» в Hub ещё раз');
    const m = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>items</key><array><dict>
<key>assets</key><array><dict><key>kind</key><string>software-package</string><key>url</key><string>${xml(`${base(req)}/api/ota/${id}/app.ipa`)}</string></dict></array>
<key>metadata</key><dict><key>bundle-identifier</key><string>${xml(m.bundleId)}</string><key>bundle-version</key><string>${xml(m.version)}</string><key>kind</key><string>software</string><key>title</key><string>${xml(m.title)}</string></dict>
</dict></array></dict></plist>`);
  });

  app.get('/api/ota/:id/app.ipa', (req, res) => {
    const { id } = req.params;
    const file = path.join(dir, id + '.ipa');
    if (!idOk(id) || !fs.existsSync(file)) return res.status(404).send('Ссылка устарела');
    res.type('application/octet-stream').sendFile(file);
  });
}
