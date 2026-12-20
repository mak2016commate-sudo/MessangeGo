/* Красивое исчезновение удалённых сообщений.
   dust  — «Удалить у всех»: сообщение рассыпается в пыль и улетает.
   wipe  — «Удалить у меня»: ластик стирает пузырь, сыплются крошки.
   В конце строка плавно схлопывается, чтобы соседние сообщения не прыгали. */

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function parseColor(str, fallback) {
  const m = String(str).match(/rgba?\(([^)]+)\)/);
  if (!m) return fallback;
  const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
  return a < 0.1 ? fallback : [r, g, b];
}

// для прозрачных пузырей (эмодзи, кружки) берём основной цвет темы
function primaryRgb() {
  const hex = getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-primary').trim().replace('#', '');
  const n = parseInt(hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex, 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [150, 130, 200];
}

function collapse(row, ms = 260) {
  const h = row.offsetHeight;
  row.style.height = h + 'px';
  row.style.overflow = 'hidden';
  row.getBoundingClientRect();
  row.style.transition = `height ${ms}ms cubic-bezier(0.2, 0, 0, 1), margin ${ms}ms, padding ${ms}ms`;
  row.style.height = '0px';
  row.style.marginTop = '0px';
  row.style.paddingTop = '0px';
  row.style.paddingBottom = '0px';
}

function overlay(rect, pad) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cv = document.createElement('canvas');
  const w = rect.width + pad.l + pad.r, h = rect.height + pad.t + pad.b;
  cv.width = Math.ceil(w * dpr); cv.height = Math.ceil(h * dpr);
  Object.assign(cv.style, { position: 'fixed', left: rect.left - pad.l + 'px', top: rect.top - pad.t + 'px', width: w + 'px', height: h + 'px', pointerEvents: 'none', zIndex: 900 });
  document.body.appendChild(cv);
  const g = cv.getContext('2d');
  g.scale(dpr, dpr);
  return { cv, g, ox: pad.l, oy: pad.t };
}

/* ───────── пыль ───────── */
export function dustAway(row) {
  const col = row.querySelector('.msg-col');
  const bubble = row.querySelector('.bubble');
  if (!col || !bubble || reduced()) { row.style.transition = 'opacity 200ms'; row.style.opacity = '0'; setTimeout(() => collapse(row), 200); return; }
  const rect = col.getBoundingClientRect();
  const br = bubble.getBoundingClientRect();
  const cs = getComputedStyle(bubble);
  const bg = parseColor(cs.backgroundColor, null) || primaryRgb();
  const fg = parseColor(cs.color, [255, 255, 255]);
  const { cv, g, ox, oy } = overlay(rect, { l: 20, r: 180, t: 140, b: 30 });

  // частицы: сетка по пузырю, часть — цвета текста, чтобы «песок» был похож на сообщение
  const parts = [];
  const step = rect.width * rect.height > 90000 ? 4 : 3;
  for (let y = br.top; y < br.bottom; y += step) {
    for (let x = br.left; x < br.right; x += step) {
      const inText = Math.random() < 0.18;
      parts.push({
        x: x - rect.left + ox, y: y - rect.top + oy,
        vx: 0.6 + Math.random() * 1.6, vy: -(0.4 + Math.random() * 1.4),
        r: step * (0.45 + Math.random() * 0.45),
        c: inText ? fg : bg,
        d: ((x - br.left) / br.width) * 520 + Math.random() * 160, // волна слева направо
        life: 650 + Math.random() * 500,
        wob: Math.random() * Math.PI * 2,
      });
    }
  }
  const sweep = 520;
  const t0 = performance.now();
  // остальное содержимое колонки (имя, реакции) просто растворяется
  for (const el of col.children) if (!el.contains(bubble)) { el.style.transition = 'opacity 300ms'; el.style.opacity = '0'; }
  const av = row.querySelector('.msg-av'); if (av) { av.style.transition = 'opacity 350ms, transform 350ms'; av.style.opacity = '0'; av.style.transform = 'scale(0.6)'; }
  const frame = (now) => {
    const t = now - t0;
    const p = Math.min(1, t / sweep);
    // пузырь исчезает той же волной: маска уходит слева направо
    const edge = p * 115 - 10;
    bubble.style.webkitMaskImage = bubble.style.maskImage = `linear-gradient(90deg, transparent ${edge}%, #000 ${edge + 14}%)`;
    g.clearRect(0, 0, cv.width, cv.height);
    let alive = 0;
    for (const q of parts) {
      const lt = t - q.d;
      if (lt < 0) { alive++; continue; }
      if (lt > q.life) continue;
      alive++;
      const k = lt / q.life;
      const e = lt / 16;
      const x = q.x + q.vx * e * (1 + k) + Math.sin(q.wob + e * 0.15) * 2.5;
      const y = q.y + q.vy * e - k * k * 8;
      g.globalAlpha = (1 - k) * (1 - k);
      g.fillStyle = `rgb(${q.c[0]},${q.c[1]},${q.c[2]})`;
      g.beginPath(); g.arc(x, y, q.r * (1 - k * 0.6), 0, Math.PI * 2); g.fill();
    }
    if (t > sweep && bubble.style.opacity !== '0') bubble.style.opacity = '0';
    if (alive > 0 || t < sweep + 100) requestAnimationFrame(frame);
    else cv.remove();
  };
  requestAnimationFrame(frame);
  setTimeout(() => collapse(row), sweep + 420);
}

/* ───────── ластик ───────── */
export function wipeAway(row) {
  const line = row.querySelector('.bubble-line');
  const bubble = row.querySelector('.bubble');
  if (!line || !bubble || reduced()) { row.style.transition = 'opacity 200ms'; row.style.opacity = '0'; setTimeout(() => collapse(row), 200); return; }
  const br = bubble.getBoundingClientRect();
  const cs = getComputedStyle(bubble);
  const bg = parseColor(cs.backgroundColor, null) || primaryRgb();
  const { cv, g, ox, oy } = overlay(br, { l: 30, r: 30, t: 30, b: 70 });
  const dur = 760;
  // сам ластик — розово-белая «резинка», едет по пузырю с лёгким наклоном
  const eraser = document.createElement('div');
  eraser.className = 'eraser';
  Object.assign(eraser.style, { left: br.left - 18 + 'px', top: br.top + br.height / 2 - 22 + 'px' });
  document.body.appendChild(eraser);
  const crumbs = [];
  const col = row.querySelector('.msg-col');
  for (const el of col?.children || []) if (!el.contains(bubble)) { el.style.transition = 'opacity 250ms'; el.style.opacity = '0'; }
  const av = row.querySelector('.msg-av'); if (av) { av.style.transition = 'opacity 300ms'; av.style.opacity = '0'; }
  const t0 = performance.now();
  let last = t0;
  const frame = (now) => {
    const t = now - t0;
    const dt = Math.min(40, now - last); last = now;
    const p = Math.min(1, t / dur);
    const ease = 1 - Math.pow(1 - p, 2.2);
    const x = ease * br.width;
    bubble.style.clipPath = `inset(-2px -2px -2px ${x}px round 0 ${getComputedStyle(bubble).borderTopRightRadius} ${getComputedStyle(bubble).borderBottomRightRadius} 0)`;
    eraser.style.transform = `translateX(${x}px) rotate(${-14 + Math.sin(t / 45) * 7}deg) translateY(${Math.sin(t / 30) * 3}px)`;
    if (p < 1) for (let i = 0; i < 3; i++) {
      crumbs.push({ x: ox + x + (Math.random() - 0.5) * 10, y: oy + Math.random() * br.height, vx: (Math.random() - 0.3) * 1.4, vy: -Math.random() * 1.5, r: 1.2 + Math.random() * 2.4, life: 500 + Math.random() * 400, b: t, c: Math.random() < 0.6 ? bg : [255, 210, 220] });
    }
    g.clearRect(0, 0, cv.width, cv.height);
    for (const c of crumbs) {
      const lt = t - c.b; if (lt > c.life) continue;
      c.vy += 0.09 * (dt / 16); c.x += c.vx * (dt / 16); c.y += c.vy * (dt / 16);
      const k = lt / c.life;
      g.globalAlpha = 1 - k;
      g.fillStyle = `rgb(${c.c[0]},${c.c[1]},${c.c[2]})`;
      g.beginPath(); g.roundRect(c.x, c.y, c.r * 1.4, c.r, c.r / 2); g.fill();
    }
    if (p >= 1 && !eraser.classList.contains('off')) eraser.classList.add('off');
    if (t < dur + 900) requestAnimationFrame(frame);
    else { cv.remove(); eraser.remove(); }
  };
  requestAnimationFrame(frame);
  setTimeout(() => collapse(row), dur + 120);
}
