// Точка входа Cloudflare Worker.
//   POST  — webhook Telegram
//   GET   — страница статуса (какие переменные настроены; значения не показываются)

import { handleUpdate } from './router.js';

const text = (body, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

export default {
  async fetch(request, env) {
    if (request.method === 'GET' || request.method === 'HEAD') {
      const mark = (ok) => (ok ? 'OK' : 'НЕ ЗАДАНО');
      return text(
        'Xuvru Studio bot — online\n\n' +
          `TELEGRAM_TOKEN: ${mark(env.TELEGRAM_TOKEN)}\n` +
          `ADMIN_CHAT_ID:  ${mark(env.ADMIN_CHAT_ID)}\n` +
          `WEBHOOK_SECRET: ${mark(env.WEBHOOK_SECRET)}\n` +
          `ORDERS (KV):    ${mark(env.ORDERS)}\n`,
      );
    }

    if (request.method !== 'POST') return text('Method Not Allowed', 405);

    // Проверка секрета, который Telegram присылает в заголовке (задаётся в setWebhook).
    const secured = Boolean(env.WEBHOOK_SECRET);
    if (secured && request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.WEBHOOK_SECRET) {
      return text('Forbidden', 403);
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return text('Bad Request', 400);
    }

    // На любую внутреннюю проблему отвечаем 200, иначе Telegram будет бесконечно
    // повторять одно и то же обновление.
    if (!env.TELEGRAM_TOKEN || !env.ORDERS) {
      console.error('[config] не заданы TELEGRAM_TOKEN и/или привязка KV "ORDERS"');
      return text('ok');
    }
    try {
      await handleUpdate(update, env, secured);
    } catch (e) {
      console.error('[update] необработанная ошибка:', e?.stack || e);
    }
    return text('ok');
  },
};
