// Собирает сайт для любого статического хостинга (GitHub Pages, Netlify, Cloudflare Pages, свой nginx):
//   npm run site  →  папка site-dist/ с сайтом и установщиками в site-dist/downloads/
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'site-dist');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'website'), out, { recursive: true });

const rel = path.join(root, 'release');
const dl = path.join(out, 'downloads');
fs.mkdirSync(dl, { recursive: true });
const files = [];
for (const name of fs.existsSync(rel) ? fs.readdirSync(rel) : []) {
  if (!/\.(exe|apk|ipa)$/i.test(name) || /uninstaller/i.test(name)) continue;
  if (!name.includes(pkg.version)) continue;
  fs.copyFileSync(path.join(rel, name), path.join(dl, name));
  files.push({ name, size: fs.statSync(path.join(rel, name)).size, kind: /setup/i.test(name) ? 'setup' : /portable/i.test(name) ? 'portable' : 'other' });
}
fs.writeFileSync(path.join(dl, 'files.json'), JSON.stringify({ version: pkg.version, files }, null, 2));
console.log(`Сайт собран в ${out}`);
console.log(files.length ? files.map((f) => `  • ${f.name} (${(f.size / 1048576).toFixed(1)} МБ)`).join('\n') : '  Установщиков нет — сначала выполните npm run dist');
