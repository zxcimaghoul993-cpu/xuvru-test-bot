// Разбор входящих обновлений Telegram и маршрутизация по сценариям.

import { createTelegram, render } from './telegram.js';
import { createStore } from './store.js';
import { TEXT } from './config.js';
import { esc, btn, kb } from './ui.js';
import * as U from './user.js';
import * as A from './admin.js';
import * as P from './payments.js';

function makeApp(env, secured) {
  const contact = String(env.CONTACT_USERNAME || '').trim().replace(/^@/, '');
  const store = createStore(env.ORDERS);
  return {
    tg: createTelegram(env.TELEGRAM_TOKEN, () => store.getEmojiMap()),
    store,
    secured,
    admins: String(env.ADMIN_CHAT_ID || '').split(',').map((s) => s.trim()).filter(Boolean),
    tz: env.TIMEZONE || 'Europe/Moscow',
    contactUsername: /^[A-Za-z0-9_]{4,32}$/.test(contact) ? contact : '',
  };
}

function makeCtx(app, chatId, from, msg) {
  return {
    app,
    chatId,
    from,
    msg,
    say: (text, markup) =>
      app.tg.call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', reply_markup: markup }),
  };
}

export async function handleUpdate(update, env, secured) {
  const app = makeApp(env, secured);
  if (update.pre_checkout_query) return P.handlePreCheckout(app, update.pre_checkout_query);
  if (update.callback_query) return onCallback(app, update.callback_query);
  if (update.message) return onMessage(app, update.message);
  // Остальные типы обновлений (edited_message, my_chat_member и т.п.) не нужны.
}

// ---------- callback-кнопки ----------

async function onCallback(app, cb) {
  const msg = cb.message?.chat ? cb.message : null;
  const chatId = msg?.chat?.id ?? cb.from?.id;
  let res;

  try {
    if (msg && msg.chat.type !== 'private') {
      res = undefined; // работаем только в личных чатах
    } else {
      res = await routeCallback(makeCtx(app, chatId, cb.from, msg), String(cb.data || ''));
    }
  } catch (e) {
    console.error('[callback] ошибка:', e?.stack || e);
    res = { alert: 'Что-то пошло не так. Попробуйте ещё раз.' };
  }

  const alert = res && typeof res.alert === 'string' ? res.alert : undefined;
  await app.tg.call('answerCallbackQuery', {
    callback_query_id: cb.id,
    text: alert,
    show_alert: Boolean(alert && alert.length > 60),
  });
}

async function routeCallback(ctx, data) {
  const parts = data.split(':');
  const [head, arg] = parts;
  const { store } = ctx.app;

  switch (head) {
    case 'menu':
      await store.clearState(ctx.chatId);
      return U.showMenu(ctx);
    case 'cat': return U.showCatalog(ctx);
    case 'svc': return U.showService(ctx, arg);
    case 'more': return U.showMore(ctx, arg);
    case 'order': return U.startOrder(ctx, arg);
    case 'usecontact': return U.useUsername(ctx);
    case 'edit': return U.editField(ctx, arg);
    case 'confirm': return U.confirmOrder(ctx);
    case 'faq': return arg !== undefined ? U.showFaqItem(ctx, arg) : U.showFaq(ctx);
    case 'pay': return P.payNow(ctx, Number(arg));
    case 'my': return arg ? U.showMyOrder(ctx, Number(arg)) : U.showMyOrders(ctx);
    case 'ocancel': return U.cancelMyOrder(ctx, Number(arg));
    case 'about': return U.showAbout(ctx);
    case 'contact': return U.showContact(ctx);
    case 'msg': return U.startMessage(ctx);
    case 'help': return U.showHelp(ctx);
    case 'cancel':
      await store.clearState(ctx.chatId);
      return cancelledScreen(ctx);
    case 'adm': return A.handleAdminCallback(ctx, parts);
    default: return { alert: 'Эта кнопка устарела. Откройте меню: /start' };
  }
}

const cancelledScreen = (ctx) =>
  render(ctx.app.tg, ctx, { text: '✖️ Действие отменено.', kb: kb([[btn('‹ В меню', 'menu')]]) });

// ---------- сообщения и команды ----------

async function onMessage(app, msg) {
  if (msg.chat?.type !== 'private') return;
  const ctx = makeCtx(app, msg.chat.id, msg.from, null);
  const text = typeof msg.text === 'string' ? msg.text.trim() : '';

  try {
    if (msg.successful_payment) return await P.handleSuccessfulPayment(app, msg);
    if (Array.isArray(msg.photo) && msg.photo.length && A.isAdmin(app, ctx.chatId)) {
      return await A.adminHandlePhoto(ctx, msg);
    }
    if (text.startsWith('/')) return await onCommand(ctx, text);

    const st = await app.store.getState(ctx.chatId);

    if (!text) {
      return st
        ? ctx.say('Пожалуйста, отправьте ответ текстом.')
        : ctx.say('Я понимаю только текстовые сообщения. Откройте меню:', U.mainMenu(A.isAdmin(app, ctx.chatId)));
    }

    if (st?.step === 'reply') {
      if (!A.isAdmin(app, ctx.chatId)) {
        await app.store.clearState(ctx.chatId);
        return ctx.say('Действие недоступно.');
      }
      if (text.length > 3500) return ctx.say('Слишком длинное сообщение (максимум 3500 символов). Сократите.');
      return A.adminSendReply(ctx, st, text);
    }

    if (st?.step === 'invoice' || st?.step === 'invconfirm') {
      if (!A.isAdmin(app, ctx.chatId)) {
        await app.store.clearState(ctx.chatId);
        return ctx.say('Действие недоступно.');
      }
      return st.step === 'invoice'
        ? await A.adminInvoiceAmount(ctx, st, text)
        : ctx.say('Подтвердите или отмените счёт кнопками под сообщением выше.');
    }

    // Админ без активного шага: ссылка на набор эмодзи или сообщение с премиум-эмодзи → ID.
    if (!st && A.isAdmin(app, ctx.chatId)) {
      if (A.hasEmojiLink(text)) return await A.adminCheckEmoji(ctx, text);
      if ((msg.entities || []).some((e) => e.type === 'custom_emoji')) return await A.adminShowEmojiIds(ctx, msg);
    }

    if (st) return await U.handleStepText(ctx, st, text);

    return ctx.say('Не совсем понял. Воспользуйтесь меню или /help.', U.mainMenu(A.isAdmin(app, ctx.chatId)));
  } catch (e) {
    console.error('[message] ошибка:', e?.stack || e);
    await ctx.say('Произошла ошибка. Попробуйте ещё раз или начните с /start.');
  }
}

async function onCommand(ctx, text) {
  const m = text.match(/^\/([A-Za-z0-9_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/);
  const cmd = m ? m[1].toLowerCase() : '';
  const { store, tg, admins } = ctx.app;
  const admin = A.isAdmin(ctx.app, ctx.chatId);

  switch (cmd) {
    case 'start':
    case 'menu':
      await store.clearState(ctx.chatId);
      return U.showMenu(ctx);
    case 'help': return U.showHelp(ctx);
    case 'catalog': return U.showCatalog(ctx);
    case 'faq': return U.showFaq(ctx);
    case 'orders': return U.showMyOrders(ctx);
    case 'about': return U.showAbout(ctx);
    case 'contact': return U.showContact(ctx);
    case 'cancel': {
      const st = await store.getState(ctx.chatId);
      await store.clearState(ctx.chatId);
      return ctx.say(st ? 'Действие отменено.' : 'Сейчас нечего отменять.', U.mainMenu(admin));
    }
    case 'id':
      return ctx.say(`Ваш chat ID: <code>${ctx.chatId}</code>`);
    case 'admin':
      if (admin) return A.adminHome(ctx);
      if (!ctx.app.secured && admins.includes(String(ctx.chatId))) {
        return ctx.say('Админ-доступ отключён: не задан секрет <code>WEBHOOK_SECRET</code>. См. README.');
      }
      break; // для остальных — как неизвестная команда
    case 'init':
      if (admin) return initBot(ctx);
      break;
    case 'check':
      if (admin) return A.adminCheckEmoji(ctx, m && m[2]);
      break;
    case 'emoji':
      if (admin) return A.adminEmojiCommand(ctx, m && m[2]);
      break;
  }
  return ctx.say(`Неизвестная команда: ${esc(text.split(/\s/)[0])}\nСписок команд — /help`, U.mainMenu(admin));
}

/** Админ-команда: регистрирует список команд и описание бота в Telegram. */
async function initBot(ctx) {
  const { tg } = ctx.app;
  const results = await Promise.all([
    tg.call('setMyCommands', {
      commands: [
        { command: 'start', description: 'Главное меню' },
        { command: 'catalog', description: 'Каталог услуг' },
        { command: 'orders', description: 'Мои заявки' },
        { command: 'faq', description: 'Частые вопросы' },
        { command: 'about', description: 'О студии' },
        { command: 'contact', description: 'Связаться' },
        { command: 'help', description: 'Справка' },
        { command: 'cancel', description: 'Отменить действие' },
      ],
    }),
    tg.call('setMyDescription', {
      description: 'Xuvru Studio — разработка Telegram-ботов под ваши задачи. Каталог услуг, стоимость и оформление заявки.',
    }),
    tg.call('setMyShortDescription', { short_description: 'Разработка Telegram-ботов под ключ' }),
  ]);
  const ok = results.every((r) => r.ok);
  return ctx.say(ok ? 'Готово: команды и описание бота обновлены.' : 'Часть настроек не применилась — подробности в логах воркера.');
}
