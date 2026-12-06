// Тонкая обёртка над Telegram Bot API. Никогда не бросает исключений:
// возвращает объект ответа Telegram ({ ok, result | description }).

import { transformPayload, TEXT_METHODS } from './emoji.js';

const API = 'https://api.telegram.org';

export function createTelegram(token, loadEmojiMap) {
  const scrub = (s) => String(s).split(token).join('***');

  // Таблица подмены эмодзи читается из KV один раз за обработку обновления.
  let emojiMap;
  async function getEmojiMap() {
    if (emojiMap === undefined) {
      try {
        emojiMap = (loadEmojiMap && (await loadEmojiMap())) || {};
      } catch (e) {
        console.error('[emoji] не удалось прочитать таблицу замен:', e?.message || e);
        emojiMap = {};
      }
    }
    return emojiMap;
  }

  async function call(method, payload = {}, attempt = 0) {
    try {
      if (attempt === 0 && TEXT_METHODS.has(method)) {
        payload = transformPayload(method, payload, await getEmojiMap());
      }
      const res = await fetch(`${API}/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));

      // Лимит запросов: один короткий повтор.
      if (!data.ok && data.error_code === 429 && attempt === 0) {
        const wait = Math.min(Number(data.parameters?.retry_after) || 1, 3);
        await new Promise((r) => setTimeout(r, wait * 1000));
        return call(method, payload, 1);
      }
      if (!data.ok && !/not modified/i.test(data.description || '')) {
        console.error(`[telegram] ${method}: ${data.error_code} ${data.description}`);
      }
      return data;
    } catch (e) {
      console.error(`[telegram] ${method} network error: ${scrub(e?.message || e)}`);
      return { ok: false, description: 'network error' };
    }
  }

  return { call, reloadEmoji: () => { emojiMap = undefined; } };
}

/**
 * Показывает экран пользователю. Если экран вызван нажатием кнопки — правит
 * то же сообщение (чистая навигация), иначе отправляет новое.
 * Умеет переключаться между текстовыми карточками и карточками с картинкой.
 */
export async function render(tg, { chatId, msg }, { text, kb, image }) {
  const parse_mode = 'HTML';
  const wantPhoto = Boolean(image) && text.length <= 1024;

  if (msg) {
    const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
    if (hasPhoto === wantPhoto) {
      const r = wantPhoto
        ? await tg.call('editMessageMedia', {
            chat_id: chatId,
            message_id: msg.message_id,
            media: { type: 'photo', media: image, caption: text, parse_mode },
            reply_markup: kb,
          })
        : await tg.call('editMessageText', {
            chat_id: chatId,
            message_id: msg.message_id,
            text,
            parse_mode,
            reply_markup: kb,
            link_preview_options: { is_disabled: true },
          });
      if (r.ok || /not modified/i.test(r.description || '')) return r;
    } else {
      await tg.call('deleteMessage', { chat_id: chatId, message_id: msg.message_id });
    }
  }

  if (wantPhoto) {
    const r = await tg.call('sendPhoto', { chat_id: chatId, photo: image, caption: text, parse_mode, reply_markup: kb });
    if (r.ok) return r;
    // Картинка недоступна — показываем карточку без неё.
  }
  return tg.call('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode,
    reply_markup: kb,
    link_preview_options: { is_disabled: true },
  });
}
