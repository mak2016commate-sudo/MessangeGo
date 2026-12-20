import {
  argbFromHex, hexFromArgb, Hct, MaterialDynamicColors,
  SchemeTonalSpot, SchemeVibrant, SchemeExpressive, SchemeFidelity, SchemeMonochrome, SchemeNeutral,
  sourceColorFromImage,
} from '@material/material-color-utilities';

export const SEED_COLORS = [
  { hex: '#6750A4', name: 'Фиолетовый' },
  { hex: '#0B57D0', name: 'Синий' },
  { hex: '#00687A', name: 'Бирюзовый' },
  { hex: '#146C2E', name: 'Зелёный' },
  { hex: '#6D5E0F', name: 'Оливковый' },
  { hex: '#8C4A00', name: 'Янтарный' },
  { hex: '#B3261E', name: 'Красный' },
  { hex: '#984061', name: 'Розовый' },
];

export const SCHEME_VARIANTS = {
  tonal: { name: 'Тональный', cls: SchemeTonalSpot },
  vibrant: { name: 'Яркий', cls: SchemeVibrant },
  expressive: { name: 'Выразительный', cls: SchemeExpressive },
  fidelity: { name: 'Точный', cls: SchemeFidelity },
  neutral: { name: 'Нейтральный', cls: SchemeNeutral },
  mono: { name: 'Монохром', cls: SchemeMonochrome },
};

const dyn = new MaterialDynamicColors();

export function buildScheme(seedHex, dark, variant = 'tonal') {
  const Cls = (SCHEME_VARIANTS[variant] || SCHEME_VARIANTS.tonal).cls;
  const scheme = new Cls(Hct.fromInt(argbFromHex(seedHex)), dark, 0, '2025');
  const out = {};
  for (const c of dyn.allColors) {
    if (!c) continue;
    try { out[c.name.replace(/_/g, '-')] = hexFromArgb(c.getArgb(scheme)); } catch { /* skip */ }
  }
  return out;
}

export function applyTheme({ seed, mode, variant }) {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const black = mode === 'black'; // чёрный экран: для OLED-дисплеев и тёмных комнат
  const dark = black || mode === 'dark' || (mode === 'system' && prefersDark);
  const colors = buildScheme(seed, dark, variant);
  if (black) {
    // фон — чистый чёрный, карточки — едва заметные ступени серого с оттенком палитры
    const p = parseInt(String(colors.primary).slice(1), 16);
    const tint = (k) => '#' + [16, 8, 0].map((s) => Math.round(((p >> s) & 255) * k / 100).toString(16).padStart(2, '0')).join('');
    Object.assign(colors, {
      background: '#000000', surface: '#000000', 'surface-dim': '#000000', 'surface-container-lowest': '#000000',
      'surface-container-low': tint(4), 'surface-container': tint(6), 'surface-container-high': tint(9),
      'surface-container-highest': tint(12), 'surface-bright': tint(16),
    });
  }
  const root = document.documentElement;
  for (const [k, v] of Object.entries(colors)) root.style.setProperty(`--md-sys-color-${k}`, v);
  root.dataset.theme = dark ? 'dark' : 'light';
  root.classList.toggle('black', black);
  root.style.colorScheme = dark ? 'dark' : 'light';
  const titleBg = black ? '#000000' : colors['surface-container'] || colors.surface;
  window.desktop?.setTitleBarColors({ color: titleBg, symbolColor: colors['on-surface'] });
  return colors;
}

/** Цвет из картинки (Material You — цвета из обоев/аватара). */
export async function seedFromImage(url) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode();
  const canvas = document.createElement('canvas');
  const size = 128;
  canvas.width = size; canvas.height = size;
  canvas.getContext('2d').drawImage(img, 0, 0, size, size);
  const small = new Image();
  small.src = canvas.toDataURL();
  await small.decode();
  return hexFromArgb(await sourceColorFromImage(small));
}

/** Тональные цвета для аватаров/иконок серверов по произвольному «семени». */
export function tonePair(hex, dark) {
  const hct = Hct.fromInt(argbFromHex(hex || '#6750A4'));
  const bg = Hct.from(hct.hue, Math.max(hct.chroma, 36), dark ? 30 : 90);
  const fg = Hct.from(hct.hue, Math.max(hct.chroma, 36), dark ? 90 : 10);
  return { bg: hexFromArgb(bg.toInt()), fg: hexFromArgb(fg.toInt()) };
}

export function colorFromString(str) {
  let h = 0;
  for (const ch of String(str || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const hue = h % 360;
  return hexFromArgb(Hct.from(hue, 48, 50).toInt());
}

/** Яркий цвет имени для пузырей в групповых комнатах. */
export function accentFor(str, dark) {
  const hct = Hct.fromInt(argbFromHex(colorFromString(str)));
  return hexFromArgb(Hct.from(hct.hue, 60, dark ? 80 : 42).toInt());
}
