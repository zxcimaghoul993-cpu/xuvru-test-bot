// Подмена обычных эмодзи на премиум (custom emoji) во всех исходящих сообщениях бота.
// Таблица замен хранится в KV: { "🧾": "5188244915028516818", ... }.
//
// Правила:
//  - работает только в HTML-тексте (parse_mode HTML): text, caption;
//  - не трогает уже готовые <tg-emoji>, содержимое <code>/<pre> и сами теги;
//  - вариационный селектор U+FE0F игнорируется (✖ и ✖️ — один и тот же ключ);
//  - не больше MAX_REPLACEMENTS подстановок в одном сообщении (лимит сущностей Telegram).

export const MAX_REPLACEMENTS = 90;

const FE0F = /️/g;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Ключ без вариационного селектора. */
export const normKey = (s) => String(s || '').replace(FE0F, '').trim();

/** Годится ли строка как ключ: настоящее эмодзи, без букв и цифр. */
export function isEmojiKey(s) {
  const k = normKey(s);
  return k.length > 0 && k.length <= 16 && /\p{Extended_Pictographic}/u.test(k) && !/[A-Za-z0-9А-Яа-яЁё\s]/.test(k);
}

export const isEmojiId = (s) => /^\d{5,25}$/.test(String(s || ''));

const PROTECTED =
  '<tg-emoji\\b[^>]*>[\\s\\S]*?<\\/tg-emoji>|<code\\b[^>]*>[\\s\\S]*?<\\/code>|<pre\\b[^>]*>[\\s\\S]*?<\\/pre>|<[^>]+>';

/** Подставляет премиум-эмодзи в HTML-текст по таблице замен. */
export function applyEmojiMap(html, map) {
  if (typeof html !== 'string' || !html || !map) return html;
  const keys = Object.keys(map).filter((k) => map[k]);
  if (!keys.length) return html;

  keys.sort((a, b) => b.length - a.length);
  const re = new RegExp(`(${PROTECTED})|(${keys.map((k) => `${escRe(k)}\\uFE0F?`).join('|')})`, 'g');

  let n = 0;
  return html.replace(re, (m, prot, hit) => {
    if (prot !== undefined) return m;
    if (n >= MAX_REPLACEMENTS) return m;
    const id = map[normKey(hit)];
    if (!id) return m;
    n++;
    return `<tg-emoji emoji-id="${id}">${hit}</tg-emoji>`;
  });
}

/** Применяет таблицу к полям запроса Bot API, где есть HTML-текст. */
export function transformPayload(method, payload, map) {
  if (!payload || !map || !Object.keys(map).length) return payload;
  const p = { ...payload };

  if ((method === 'sendMessage' || method === 'editMessageText') && p.parse_mode === 'HTML') {
    p.text = applyEmojiMap(p.text, map);
  } else if (method === 'sendPhoto' && p.parse_mode === 'HTML') {
    p.caption = applyEmojiMap(p.caption, map);
  } else if (method === 'editMessageMedia' && p.media && p.media.parse_mode === 'HTML') {
    p.media = { ...p.media, caption: applyEmojiMap(p.media.caption, map) };
  }
  return p;
}

export const TEXT_METHODS = new Set(['sendMessage', 'editMessageText', 'sendPhoto', 'editMessageMedia']);
