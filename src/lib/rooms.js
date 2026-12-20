// Комнаты: эмодзи в начале названия становится значком комнаты
const EMOJI_RE = /^((?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:\uFE0F|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200D\p{Extended_Pictographic})*)\uFE0F?\s*/u;

export function roomParts(name = '') {
  const m = name.match(EMOJI_RE);
  if (!m) return { emoji: null, title: name };
  return { emoji: m[1], title: name.slice(m[0].length).trim() || name };
}

function stripMd(text) {
  return text
    .replace(/```[\s\S]*?```/g, '[код]')
    .replace(/\|\|([\s\S]+?)\|\|/g, '▒▒▒')
    .replace(/(\*\*|__|~~|\*|_|`)/g, '')
    .replace(/^>\s?/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function previewText(p, users, meId, isGroup) {
  if (!p) return '';
  if (p.deleted) return 'Сообщение удалено';
  const author = users[p.authorId];
  if (p.type === 'join') return `${author?.displayName || 'Кто-то'} присоединяется`;
  const dur = p.mediaDur ? ' ' + Math.floor(p.mediaDur / 60) + ':' + String(Math.round(p.mediaDur % 60)).padStart(2, '0') : '';
  const body = p.content ? stripMd(p.content) : p.media === 'voice' ? '🎤 Голосовое' + dur : p.media === 'circle' ? '⭕ Видеосообщение' + dur : p.hasAttachments ? '📎 Вложение' : '';
  if (p.authorId === meId) return 'Вы: ' + body;
  if (isGroup) return (author?.displayName?.split(' ')[0] || 'Кто-то') + ': ' + body;
  return body;
}

const DAY = 24 * 60 * 60 * 1000;
export function shortTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= startToday) return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (ts >= startToday - DAY) return 'вчера';
  if (ts >= startToday - 6 * DAY) return d.toLocaleDateString('ru-RU', { weekday: 'short' });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '');
  return d.toLocaleDateString('ru-RU');
}
