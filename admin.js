// Функции администратора: панель, списки заявок, смена статуса, ответ клиенту.

import { LIMITS } from './config.js';
import { render } from './telegram.js';
import {
  esc, LINE, orderNo, STATUS, statusText, btn, urlBtn, kb,
  fmtDate, fmtShortDate, clip,
} from './ui.js';

// Админ-доступ работает только если запрос прошёл проверку секрета webhook
// (иначе чужой POST мог бы подделать ID администратора).
export const isAdmin = (app, chatId) => app.secured && app.admins.includes(String(chatId));

const TRANSITIONS = {
  new: ['accepted', 'rejected'],
  accepted: ['done', 'rejected'],
  done: [],
  rejected: [],
  cancelled: [],
};

const GROUPS = {
  new: ['new'],
  accepted: ['accepted'],
  done: ['done'],
  closed: ['rejected', 'cancelled'],
};

const ACTION_LABEL = { accepted: '✅ Принять', done: '🏁 Завершить', rejected: '✖️ Отклонить' };

// ---------- тексты ----------

export function adminOrderText(order, tz, title) {
  const who = [esc(order.name), order.username ? `(@${esc(order.username)})` : ''].filter(Boolean).join(' ');
  return (
    `${title || `<b>Заявка ${orderNo(order.id)}</b>`}\n${LINE}\n` +
    `<b>Статус:</b> ${statusText(order.status)}\n` +
    `<b>Услуга:</b> ${esc(order.serviceTitle)} · ${esc(order.price)}\n` +
    `<b>Клиент:</b> ${who} · <code>${order.userId}</code>\n` +
    `<b>Контакт:</b> ${esc(order.contact)}\n` +
    `<b>Создана:</b> ${fmtDate(order.createdAt, tz)}\n\n` +
    `<b>Задача:</b>\n${esc(order.idea)}`
  );
}

export function adminOrderKeyboard(order) {
  const rows = [];
  const acts = (TRANSITIONS[order.status] || []).map((s) => btn(ACTION_LABEL[s], `adm:set:${order.id}:${s}`));
  if (acts.length) rows.push(acts);
  const profile = order.username ? `https://t.me/${order.username}` : `tg://user?id=${order.userId}`;
  rows.push([btn('💬 Ответить', `adm:reply:${order.userId}:${order.id}`), urlBtn('👤 Профиль', profile)]);
  rows.push([btn('‹ К списку', `adm:list:${groupOf(order.status)}:0`), btn('Панель', 'adm:home')]);
  return kb(rows);
}

const groupOf = (status) => Object.keys(GROUPS).find((g) => GROUPS[g].includes(status)) || 'new';

// ---------- экраны ----------

export async function adminHome(ctx) {
  const all = await ctx.app.store.listAll();
  const n = (g) => all.filter((o) => GROUPS[g].includes(o.status)).length;
  const text =
    `<b>Панель администратора</b>\n${LINE}\n` +
    `${STATUS.new.emoji} Новых: <b>${n('new')}</b>\n` +
    `${STATUS.accepted.emoji} В работе: <b>${n('accepted')}</b>\n` +
    `${STATUS.done.emoji} Завершённых: <b>${n('done')}</b>\n` +
    `${STATUS.rejected.emoji} Закрытых: <b>${n('closed')}</b>\n\n` +
    `Всего заявок: ${all.length}`;
  return render(ctx.app.tg, ctx, {
    text,
    kb: kb([
      [btn(`${STATUS.new.emoji} Новые (${n('new')})`, 'adm:list:new:0'), btn(`${STATUS.accepted.emoji} В работе (${n('accepted')})`, 'adm:list:accepted:0')],
      [btn(`${STATUS.done.emoji} Завершённые (${n('done')})`, 'adm:list:done:0'), btn(`${STATUS.rejected.emoji} Закрытые (${n('closed')})`, 'adm:list:closed:0')],
      [btn('‹ В меню', 'menu')],
    ]),
  });
}

const GROUP_TITLE = { new: 'Новые заявки', accepted: 'Заявки в работе', done: 'Завершённые заявки', closed: 'Закрытые заявки' };

async function adminList(ctx, group, offset) {
  if (!GROUPS[group]) group = 'new';
  const all = await ctx.app.store.listAll();
  const items = all.filter((o) => GROUPS[group].includes(o.status));
  const size = LIMITS.adminPageSize;
  offset = Math.max(0, Math.min(Number(offset) || 0, Math.max(0, items.length - 1)));
  offset -= offset % size;
  const page = items.slice(offset, offset + size);

  const rows = page.map((o) => [
    btn(clip(`${orderNo(o.id)} · ${o.service || ''} · ${fmtShortDate(o.createdAt, ctx.app.tz)}`, 60), `adm:view:${o.id}`),
  ]);
  const nav = [];
  if (offset > 0) nav.push(btn('‹ Раньше', `adm:list:${group}:${offset - size}`));
  if (offset + size < items.length) nav.push(btn('Дальше ›', `adm:list:${group}:${offset + size}`));
  if (nav.length) rows.push(nav);
  rows.push([btn('‹ Панель', 'adm:home')]);

  const text =
    `<b>${GROUP_TITLE[group]}</b>\n${LINE}\n` +
    (items.length ? `Показано ${offset + 1}–${offset + page.length} из ${items.length}. Выберите заявку:` : 'Здесь пока пусто.');
  return render(ctx.app.tg, ctx, { text, kb: kb(rows) });
}

async function adminView(ctx, id) {
  const order = await ctx.app.store.getOrder(id);
  if (!order) return { alert: 'Заявка не найдена' };
  return render(ctx.app.tg, ctx, {
    text: adminOrderText(order, ctx.app.tz),
    kb: adminOrderKeyboard(order),
  });
}

const STATUS_NOTICE = {
  accepted: (o) => `Ваша заявка <b>${orderNo(o.id)}</b> принята в работу. Мы свяжемся с вами по указанному контакту.`,
  done: (o) => `Заявка <b>${orderNo(o.id)}</b> завершена. Спасибо, что выбрали Xuvru Studio!`,
  rejected: (o) =>
    `К сожалению, заявка <b>${orderNo(o.id)}</b> отклонена. Если остались вопросы — напишите нам через раздел «Связаться».`,
};

async function adminSet(ctx, id, status) {
  const { store, tg } = ctx.app;
  const order = await store.getOrder(id);
  if (!order) return { alert: 'Заявка не найдена' };
  if (!(TRANSITIONS[order.status] || []).includes(status)) {
    // Например, кнопку нажали повторно или заявку уже изменил другой админ.
    await adminView(ctx, id);
    return { alert: `Статус уже: ${STATUS[order.status]?.label || order.status}` };
  }
  const updated = await store.setStatus(order, status);
  await tg.call('sendMessage', { chat_id: order.userId, text: STATUS_NOTICE[status](updated), parse_mode: 'HTML' });
  await adminView(ctx, id);
  return { alert: `Статус: ${STATUS[status].label}` };
}

async function adminReplyStart(ctx, userId, orderId) {
  await ctx.app.store.setState(ctx.chatId, { step: 'reply', to: Number(userId), order: Number(orderId) || 0 });
  return render(ctx.app.tg, ctx, {
    text: `<b>Ответ клиенту</b>\n${LINE}\nОтправьте следующим сообщением текст — бот перешлёт его клиенту.\n\nОтмена — /cancel`,
    kb: kb([[btn('Отмена', 'cancel')]]),
  });
}

/** Текст администратора в режиме ответа клиенту. */
export async function adminSendReply(ctx, state, text) {
  const { tg, store } = ctx.app;
  const ref = state.order ? ` по заявке ${orderNo(state.order)}` : '';
  const r = await tg.call('sendMessage', {
    chat_id: state.to,
    text: `<b>Xuvru Studio</b> · сообщение${ref}\n${LINE}\n${esc(text)}`,
    parse_mode: 'HTML',
  });
  await store.clearState(ctx.chatId);
  const note = r.ok
    ? 'Сообщение отправлено клиенту.'
    : 'Не удалось отправить: клиент мог заблокировать бота. Свяжитесь с ним напрямую.';
  return tg.call('sendMessage', {
    chat_id: ctx.chatId,
    text: note,
    reply_markup: kb([[btn('Панель', 'adm:home')]]),
  });
}

/** Уведомление всем администраторам о новой заявке. */
export async function notifyAdminsNewOrder(app, order) {
  const results = await Promise.all(
    app.admins.map((id) =>
      app.tg.call('sendMessage', {
        chat_id: id,
        text: adminOrderText(order, app.tz, `🆕 <b>Новая заявка ${orderNo(order.id)}</b>`),
        parse_mode: 'HTML',
        reply_markup: adminOrderKeyboard(order),
      }),
    ),
  );
  if (!results.some((r) => r.ok)) {
    console.error('[admin] не удалось уведомить ни одного администратора (проверьте ADMIN_CHAT_ID и что админ нажал /start)');
  }
}

/** Роутер callback-кнопок вида adm:*. */
export async function handleAdminCallback(ctx, parts) {
  if (!isAdmin(ctx.app, ctx.chatId)) return { alert: 'Нет доступа' };
  const [, action, a, b] = parts;
  switch (action) {
    case 'home': return adminHome(ctx);
    case 'list': return adminList(ctx, a, b);
    case 'view': return adminView(ctx, Number(a));
    case 'set': return adminSet(ctx, Number(a), b);
    case 'reply': return adminReplyStart(ctx, a, b);
    default: return { alert: 'Неизвестное действие' };
  }
}
