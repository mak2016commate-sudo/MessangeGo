// Рисует все иконки и заставки MessangeGo Hub из одного рисунка.
// Запуск: node_modules/.bin/electron scripts/hub-icons.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');

const defs = `<defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFE3EC"/><stop offset="0.5" stop-color="#FFC2D4"/><stop offset="1" stop-color="#F49CB8"/></linearGradient>
    <linearGradient id="bb" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6750A4"/><stop offset="1" stop-color="#381E72"/></linearGradient>
    <filter id="sh" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#7D2946" flood-opacity="0.35"/></filter>
  </defs>`;
// облачко со стрелкой загрузки, центр 256,256
const bubble = 'M190 122h132c40 0 72 32 72 72v74c0 40-32 72-72 72h-68l-62 52c-6 5-14 1-14-7v-46c-34-6-60-35-60-71v-74c0-40 32-72 72-72z';
const arrow = (c) => `<g fill="none" stroke="${c}" stroke-width="27" stroke-linecap="round" stroke-linejoin="round"><path d="M256 162v88M216 214l40 40 40-40M210 296h92"/></g>`;
const art = `<g filter="url(#sh)"><path d="${bubble}" fill="url(#bb)"/></g>${arrow('#FFFFFF')}`;
// клевер из четырёх лепестков — у самого MessangeGo звезда
const clover = 'M256 40C282 18 316 12 352 12c82 0 148 66 148 148 0 36-6 70-28 96 22 26 28 60 28 96 0 82-66 148-148 148-36 0-70-6-96-28-26 22-60 28-96 28-82 0-148-66-148-148 0-36 6-70 28-96-22-26-28-60-28-96C12 78 78 12 160 12c36 0 70 6 96 28z';
const svg = (body, view = '0 0 512 512') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}" width="512" height="512">\n  ${defs}\n  ${body}\n</svg>\n`;
const scaled = (s, b) => `<g transform="translate(256 256) scale(${s}) translate(-256 -256)">${b}</g>`;

const logo = svg(`<path d="${clover}" fill="url(#bg)"/>${scaled(1.22, art)}`);
const full = svg(`<rect width="512" height="512" fill="url(#bg)"/>${scaled(1.3, art)}`);
const round = svg(`<circle cx="256" cy="256" r="250" fill="url(#bg)"/>${scaled(1.12, art)}`);
const fore = svg(scaled(0.74, art));
const mono = svg(`<mask id="m"><rect width="512" height="512" fill="#fff"/>${arrow('#000')}</mask>${scaled(0.74, `<path d="${bubble}" fill="#fff" mask="url(#m)"/>`)}`);

const out = [];
const add = (f, s, w, h = w, bg = null, k = 1) => out.push({ f, s, w, h, bg, k });
add('hub/icon.png', logo, 512);
add('hub-mobile/www/hub-icon.png', logo, 512);
add('website/assets/hub-icon.png', logo, 512);
const xc = 'hub-mobile/ios/App/App/Assets.xcassets/';
add(xc + 'AppIcon.appiconset/AppIcon-512@2x.png', full, 1024);
for (const n of ['', '-1', '-2']) add(`${xc}Splash.imageset/splash-2732x2732${n}.png`, logo, 2732, 2732, '#141218', 0.16);
const res = 'hub-mobile/android/app/src/main/res/';
for (const [d, k] of [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]]) {
  add(`${res}mipmap-${d}/ic_launcher.png`, logo, 48 * k);
  add(`${res}mipmap-${d}/ic_launcher_round.png`, round, 48 * k);
  add(`${res}mipmap-${d}/ic_launcher_foreground.png`, fore, 108 * k);
  add(`${res}mipmap-${d}/ic_launcher_monochrome.png`, mono, 108 * k);
}
for (const d of fs.readdirSync(path.join(root, res)).filter((x) => /^drawable/.test(x))) {
  const f = path.join(root, res, d, 'splash.png');
  if (!fs.existsSync(f)) continue;
  const b = fs.readFileSync(f);
  add(`${res}${d}/splash.png`, logo, b.readUInt32BE(16), b.readUInt32BE(20), '#141218', 0.3);
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false });
  await w.loadURL('data:text/html,<canvas></canvas>');
  fs.writeFileSync(path.join(root, 'hub/ui/hub.svg'), logo);
  for (const o of out) {
    const url = await w.webContents.executeJavaScript(`(async () => {
      const i = new Image(); i.src = 'data:image/svg+xml;base64,${Buffer.from(o.s).toString('base64')}'; await i.decode();
      const c = document.createElement('canvas'); c.width = ${o.w}; c.height = ${o.h}; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
      if (${JSON.stringify(o.bg)}) { x.fillStyle = ${JSON.stringify(o.bg)}; x.fillRect(0, 0, c.width, c.height); }
      const s = Math.min(c.width, c.height) * ${o.k}; x.drawImage(i, (c.width - s) / 2, (c.height - s) / 2, s, s);
      return c.toDataURL('image/png'); })()`);
    fs.writeFileSync(path.join(root, o.f), Buffer.from(url.split(',')[1], 'base64'));
  }
  console.log('готово:', out.length + 1);
  app.quit();
});
