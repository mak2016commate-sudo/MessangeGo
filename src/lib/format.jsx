import { useState } from 'react';

const rtf = new Intl.RelativeTimeFormat('ru', { numeric: 'auto' });
const timeFmt = new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' });
const dateFmt = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', year: 'numeric' });
const fullFmt = new Intl.DateTimeFormat('ru', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };

export function formatTime(ts) { return timeFmt.format(ts); }
export function formatFull(ts) { return fullFmt.format(ts); }
export function formatDay(ts) {
  const diff = Math.round((startOfDay(Date.now()) - startOfDay(ts)) / 86400000);
  if (diff === 0) return 'Сегодня';
  if (diff === 1) return 'Вчера';
  return dateFmt.format(ts);
}
export function formatStamp(ts) {
  const diff = Math.round((startOfDay(Date.now()) - startOfDay(ts)) / 86400000);
  if (diff === 0) return 'Сегодня в ' + formatTime(ts);
  if (diff === 1) return 'Вчера в ' + formatTime(ts);
  return new Intl.DateTimeFormat('ru', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(ts) + ' ' + formatTime(ts);
}
export function formatDate(ts) { return dateFmt.format(ts); }
export function sameDay(a, b) { return startOfDay(a) === startOfDay(b); }
export function relative(ts) {
  const s = Math.round((ts - Date.now()) / 1000);
  if (Math.abs(s) < 60) return rtf.format(s, 'second');
  if (Math.abs(s) < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (Math.abs(s) < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  return rtf.format(Math.round(s / 86400), 'day');
}
export function formatSize(n) {
  if (n < 1024) return n + ' Б';
  if (n < 1024 ** 2) return (n / 1024).toFixed(1) + ' КБ';
  return (n / 1024 ** 2).toFixed(1) + ' МБ';
}
export function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}

function Spoiler({ children }) {
  const [open, setOpen] = useState(false);
  return <span className={'md-spoiler' + (open ? ' open' : '')} onClick={(e) => { e.stopPropagation(); setOpen(true); }}>{children}</span>;
}

const INLINE = [
  { re: /^`([^`\n]+)`/, render: (m, k) => <code key={k} className="md-code">{m[1]}</code> },
  { re: /^\*\*([\s\S]+?)\*\*/, render: (m, k, ctx) => <strong key={k}>{inline(m[1], ctx)}</strong> },
  { re: /^__([\s\S]+?)__/, render: (m, k, ctx) => <u key={k}>{inline(m[1], ctx)}</u> },
  { re: /^\*([^*\n]+?)\*/, render: (m, k, ctx) => <em key={k}>{inline(m[1], ctx)}</em> },
  { re: /^_([^_\n]+?)_(?![\w])/, render: (m, k, ctx) => <em key={k}>{inline(m[1], ctx)}</em> },
  { re: /^~~([\s\S]+?)~~/, render: (m, k, ctx) => <s key={k}>{inline(m[1], ctx)}</s> },
  { re: /^\|\|([\s\S]+?)\|\|/, render: (m, k, ctx) => <Spoiler key={k}>{inline(m[1], ctx)}</Spoiler> },
  { re: /^https?:\/\/[^\s<>"]+[^\s<>".,:;!?)\]]/, render: (m, k) => <a key={k} href={m[0]} target="_blank" rel="noreferrer">{m[0]}</a> },
  {
    re: /^@(everyone|[a-z0-9_.]{3,32})/i,
    render: (m, k, ctx) => {
      const name = m[1].toLowerCase();
      if (name === 'everyone') return <span key={k} className="md-mention">@everyone</span>;
      const user = ctx.findUser?.(name);
      if (!user) return m[0];
      return <span key={k} className={'md-mention' + (user.id === ctx.meId ? ' me' : '')} onClick={(e) => ctx.onMention?.(user, e)}>@{user.displayName}</span>;
    },
  },
];

function inline(text, ctx) {
  const out = [];
  let buf = '';
  let i = 0;
  let key = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const ch = text[i];
    // fast path: only try rules at special characters / word starts
    if ('`*_~|h@'.includes(ch) && (ch !== '@' || i === 0 || /[\s(]/.test(text[i - 1]))) {
      let matched = false;
      for (const rule of INLINE) {
        const m = rest.match(rule.re);
        if (m) {
          if (buf) { out.push(buf); buf = ''; }
          out.push(rule.render(m, key++, ctx));
          i += m[0].length;
          matched = true;
          break;
        }
      }
      if (matched) continue;
    }
    buf += ch;
    i++;
  }
  if (buf) out.push(buf);
  return out;
}

const EMOJI_ONLY = /^(\p{Extended_Pictographic}|\p{Emoji_Component}|\u200d|\ufe0f|\s)+$/u;

/** Мини-Markdown в стиле Discord: **жирный**, *курсив*, __подчёркнутый__, ~~зачёркнутый~~, ||спойлер||, `код`, ```блок```, > цитата, ссылки и @упоминания. */
export function renderMarkdown(text, ctx = {}) {
  if (!text) return null;
  const blocks = [];
  const parts = text.split(/```(?:([\w+-]+)\n)?([\s\S]*?)```/g);
  // split with 2 capture groups: [text, lang, code, text, lang, code, ...]
  for (let i = 0; i < parts.length; i += 3) {
    const t = parts[i];
    if (t) {
      const lines = t.split('\n');
      let quote = [];
      const flushQuote = () => {
        if (quote.length) {
          blocks.push(<blockquote key={'q' + blocks.length} className="md-quote">{quote.map((l, j) => <div key={j}>{inline(l, ctx)}</div>)}</blockquote>);
          quote = [];
        }
      };
      const normal = [];
      const flushNormal = () => {
        if (normal.length) {
          blocks.push(<span key={'t' + blocks.length}>{normal.map((l, j) => <span key={j}>{j > 0 && <br />}{inline(l, ctx)}</span>)}</span>);
          normal.length = 0;
        }
      };
      for (const line of lines) {
        if (line.startsWith('> ')) { flushNormal(); quote.push(line.slice(2)); }
        else { flushQuote(); normal.push(line); }
      }
      flushQuote();
      flushNormal();
    }
    if (i + 2 < parts.length) {
      blocks.push(<pre key={'c' + blocks.length} className="md-codeblock" data-lang={parts[i + 1] || ''}><code>{parts[i + 2].replace(/^\n|\n$/g, '')}</code></pre>);
    }
  }
  return blocks;
}

export function isEmojiOnly(text) {
  return !!text && text.length <= 24 && EMOJI_ONLY.test(text) && /\p{Extended_Pictographic}/u.test(text);
}
