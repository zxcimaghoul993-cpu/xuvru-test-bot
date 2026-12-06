// Функции администратора: панель, списки заявок, статусы, ответ клиенту,
// выставление счёта в звёздах и возврат.

import { LIMITS, STAR_RATE_RUB, SERVICES, EMOJI_PACK, getService, starsFor } from './config.js';
import { render } from './telegram.js';
import {
  esc, LINE, orderNo, STATUS, statusText, btn, urlBtn, kb, fmtRub, payLine,
  fmtDate, fmtShortDate, clip,
} from './ui.js';
import { sendInvoiceToClient, refundOrder, starsToRub } from './payments.js';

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
const groupOf = (status) => Object.keys(GROUPS).find((g) => GROUPS[g].includes(status)) || 'new';

// ---------- тексты и клавиатуры ----------

export function adminOrderText(order, tz, title) {
  const who = [esc(order.name), order.username ? `(@${esc(order.username)})` : ''].filter(Boolean).join(' ');
  return (
    `${title || `<b>📋 Заявка ${orderNo(order.id)}</b>`}\n${LINE}\n` +
    `<b>Статус:</b> ${statusText(order.status)}\n` +
    `<b>Оплата:</b> ${payLine(order)}\n` +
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

  if (!order.paid && ['new', 'accepted'].includes(order.status)) {
    rows.push([btn(order.invoice ? '💳 Изменить / повторить счёт' : '💳 Выставить счёт в ⭐', `adm:inv:${order.id}`)]);
  } else if (order.paid && !order.refunded) {
    rows.push([btn(`↩️ Вернуть ${order.paid.stars} ⭐`, `adm:refund:${order.id}`)]);
  }

  const profile = order.username ? `https://t.me/${order.username}` : `tg://user?id=${order.userId}`;
  rows.push([btn('💬 Ответить', `adm:reply:${order.userId}:${order.id}`), urlBtn('👤 Профиль', profile)]);
  rows.push([btn('‹ К списку', `adm:list:${groupOf(order.status)}:0`), btn('⚙️ Панель', 'adm:home')]);
  return kb(rows);
}

// ---------- экраны ----------

export async function adminHome(ctx) {
  const all = await ctx.app.store.listAll();
  const n = (g) => all.filter((o) => GROUPS[g].includes(o.status)).length;
  const stars = all.reduce((sum, o) => sum + (o.paidStars || 0), 0);
  const paidCount = all.filter((o) => o.paidStars > 0).length;
  const text =
    `<b>⚙️ Панель администратора</b>\n${LINE}\n` +
    `${STATUS.new.emoji} Новых: <b>${n('new')}</b>\n` +
    `${STATUS.accepted.emoji} В работе: <b>${n('accepted')}</b>\n` +
    `${STATUS.done.emoji} Завершённых: <b>${n('done')}</b>\n` +
    `${STATUS.rejected.emoji} Закрытых: <b>${n('closed')}</b>\n\n` +
    `⭐ Получено: <b>${stars} ⭐</b> (≈ ${fmtRub(starsToRub(stars))}) · оплаченных заявок: ${paidCount}\n` +
    `📊 Всего заявок: ${all.length}`;
  return render(ctx.app.tg, ctx, {
    text,
    kb: kb([
      [btn(`${STATUS.new.emoji} Новые (${n('new')})`, 'adm:list:new:0'), btn(`${STATUS.accepted.emoji} В работе (${n('accepted')})`, 'adm:list:accepted:0')],
      [btn(`${STATUS.done.emoji} Завершённые (${n('done')})`, 'adm:list:done:0'), btn(`${STATUS.rejected.emoji} Закрытые (${n('closed')})`, 'adm:list:closed:0')],
      [btn('‹ В меню', 'menu')],
    ]),
  });
}

const GROUP_TITLE = {
  new: '🆕 Новые заявки',
  accepted: '🟡 Заявки в работе',
  done: '✅ Завершённые заявки',
  closed: '✖️ Закрытые заявки',
};

async function adminList(ctx, group, offset) {
  if (!GROUPS[group]) group = 'new';
  const all = await ctx.app.store.listAll();
  const items = all.filter((o) => GROUPS[group].includes(o.status));
  const size = LIMITS.adminPageSize;
  offset = Math.max(0, Math.min(Number(offset) || 0, Math.max(0, items.length - 1)));
  offset -= offset % size;
  const page = items.slice(offset, offset + size);

  const rows = page.map((o) => [
    btn(
      clip(`${orderNo(o.id)} · ${o.service || ''} · ${fmtShortDate(o.createdAt, ctx.app.tz)}${o.paidStars ? ` · ⭐${o.paidStars}` : ''}`, 60),
      `adm:view:${o.id}`,
    ),
  ]);
  const nav = [];
  if (offset > 0) nav.push(btn('‹ Раньше', `adm:list:${group}:${offset - size}`));
  if (offset + size < items.length) nav.push(btn('Дальше ›', `adm:list:${group}:${offset + size}`));
  if (nav.length) rows.push(nav);
  rows.push([btn('⚙️ Панель', 'adm:home')]);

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

const openRow = [btn('📦 Мои заявки', 'my')];
const STATUS_NOTICE = {
  accepted: (o) =>
    `🟡 <b>Заявка ${orderNo(o.id)} принята в работу</b>\n${LINE}\n` +
    `Мы свяжемся с вами по указанному контакту, уточним детали и назовём стоимость. ` +
    `После согласования выставим счёт в ⭐ прямо здесь, в боте.`,
  done: (o) =>
    `✅ <b>Заявка ${orderNo(o.id)} завершена</b>\n${LINE}\nСпасибо, что выбрали Xuvru Studio! ✨`,
  rejected: (o) =>
    `✖️ <b>Заявка ${orderNo(o.id)} отклонена</b>\n${LINE}\n` +
    `К сожалению, взяться за неё не получится. Если остались вопросы — напишите нам через раздел «Связаться».`,
};

async function adminSet(ctx, id, status) {
  const { store, tg } = ctx.app;
  const order = await store.getOrder(id);
  if (!order) return { alert: 'Заявка не найдена' };
  if (!(TRANSITIONS[order.status] || []).includes(status)) {
    // Кнопку нажали повторно или заявку уже изменил другой админ.
    await adminView(ctx, id);
    return { alert: `Статус уже: ${STATUS[order.status]?.label || order.status}` };
  }
  const updated = await store.setStatus(order, status);
  await tg.call('sendMessage', {
    chat_id: order.userId,
    text: STATUS_NOTICE[status](updated),
    parse_mode: 'HTML',
    reply_markup: kb([openRow]),
  });
  await adminView(ctx, id);
  return { alert: `Статус: ${STATUS[status].label}` };
}

// ---------- счёт в звёздах ----------

async function adminInvoiceStart(ctx, id) {
  const order = await ctx.app.store.getOrder(id);
  if (!order) return { alert: 'Заявка не найдена' };
  if (order.paid) return { alert: 'Заявка уже оплачена' };
  if (!['new', 'accepted'].includes(order.status)) return { alert: 'Счёт можно выставить только по активной заявке' };

  await ctx.app.store.setState(ctx.chatId, { step: 'invoice', order: order.id });
  const svc = getService(order.service);
  const rows = [];
  if (svc?.fromRub) {
    rows.push([btn(`Взять ${fmtRub(svc.fromRub)} (≈ ${starsFor(svc.fromRub)} ⭐)`, `adm:invq:${order.id}:${svc.fromRub}`)]);
  }
  rows.push([btn('‹ Назад к заявке', `adm:view:${order.id}`)]);
  return render(ctx.app.tg, ctx, {
    text:
      `<b>💳 Счёт по заявке ${orderNo(order.id)}</b>\n${LINE}\n` +
      `${esc(order.serviceTitle)} · ${esc(order.price)}\n\n` +
      `Отправьте сумму в рублях числом, например <code>1500</code>.\n` +
      `Бот переведёт её в ⭐ по курсу 1 ⭐ = ${String(STAR_RATE_RUB).replace('.', ',')} ₽ (округление вверх).`,
    kb: kb(rows),
  });
}

async function showInvoiceConfirm(ctx, order, rub) {
  const stars = starsFor(rub);
  await ctx.app.store.setState(ctx.chatId, { step: 'invconfirm', order: order.id, rub, stars });
  return render(ctx.app.tg, ctx, {
    text:
      `<b>💳 Проверьте счёт</b>\n${LINE}\n` +
      `Заявка: ${orderNo(order.id)} · ${esc(order.serviceTitle)}\n` +
      `Сумма: <b>${fmtRub(rub)}</b> → <b>${stars} ⭐</b>\n\n` +
      `Клиенту придёт счёт с кнопкой «Оплатить».`,
    kb: kb([
      [btn(`✅ Отправить счёт на ${stars} ⭐`, 'adm:invsend')],
      [btn('✏️ Другая сумма', `adm:inv:${order.id}`), btn('Отмена', `adm:view:${order.id}`)],
    ]),
  });
}

async function adminInvoiceQuick(ctx, id, rub) {
  const order = await ctx.app.store.getOrder(id);
  if (!order) return { alert: 'Заявка не найдена' };
  return showInvoiceConfirm(ctx, order, Number(rub));
}

/** Админ прислал сумму текстом (состояние invoice). */
export async function adminInvoiceAmount(ctx, st, text) {
  const rub = Number(String(text).replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(rub) || rub < LIMITS.invoiceMinRub || rub > LIMITS.invoiceMaxRub || !Number.isInteger(rub)) {
    return ctx.say(`Нужна целая сумма в рублях от ${LIMITS.invoiceMinRub} до ${LIMITS.invoiceMaxRub}, например 1500.`);
  }
  const order = await ctx.app.store.getOrder(st.order);
  if (!order) return ctx.say('Заявка не найдена.');
  return showInvoiceConfirm(ctx, order, rub);
}

async function adminInvoiceSend(ctx) {
  const { store } = ctx.app;
  const st = await store.getState(ctx.chatId);
  if (!st || st.step !== 'invconfirm') return { alert: 'Сессия устарела. Откройте заявку и начните заново.' };

  const order = await store.getOrder(st.order);
  if (!order) return { alert: 'Заявка не найдена' };
  if (order.paid) return { alert: 'Заявка уже оплачена' };
  if (!['new', 'accepted'].includes(order.status)) return { alert: 'Заявка уже закрыта' };

  const updated = await store.saveOrder({ ...order, invoice: { rub: st.rub, stars: st.stars, at: Date.now() } });
  const r = await sendInvoiceToClient(ctx.app, updated);
  await store.clearState(ctx.chatId);

  if (!r.ok) {
    await store.saveOrder(order); // откатываем: счёт клиенту не ушёл
    await adminView(ctx, order.id);
    return {
      alert: `Не удалось отправить счёт: ${r.description || 'ошибка Telegram'}. Возможно, клиент заблокировал бота.`,
    };
  }
  await adminView(ctx, order.id);
  return { alert: `Счёт на ${st.stars} ⭐ отправлен клиенту` };
}

// ---------- возврат ----------

async function adminRefundAsk(ctx, id) {
  const order = await ctx.app.store.getOrder(id);
  if (!order?.paid || order.refunded) return { alert: 'Возвращать нечего' };
  return render(ctx.app.tg, ctx, {
    text:
      `<b>↩️ Вернуть оплату?</b>\n${LINE}\n` +
      `Заявка ${orderNo(order.id)} · <b>${order.paid.stars} ⭐</b> вернутся клиенту на баланс Telegram.\n` +
      `Действие необратимо.`,
    kb: kb([
      [btn(`↩️ Да, вернуть ${order.paid.stars} ⭐`, `adm:refundok:${order.id}`)],
      [btn('Отмена', `adm:view:${order.id}`)],
    ]),
  });
}

async function adminRefundDo(ctx, id) {
  const order = await ctx.app.store.getOrder(id);
  if (!order?.paid || order.refunded) return { alert: 'Возвращать нечего' };
  const r = await refundOrder(ctx.app, order);
  await adminView(ctx, id);
  return { alert: r.ok ? 'Звёзды возвращены клиенту ↩️' : `Не удалось вернуть: ${r.description}` };
}

// ---------- ответ клиенту ----------

async function adminReplyStart(ctx, userId, orderId) {
  await ctx.app.store.setState(ctx.chatId, { step: 'reply', to: Number(userId), order: Number(orderId) || 0 });
  return render(ctx.app.tg, ctx, {
    text: `<b>💬 Ответ клиенту</b>\n${LINE}\nОтправьте следующим сообщением текст — бот перешлёт его клиенту.\n\nОтмена — /cancel`,
    kb: kb([[btn('Отмена', 'cancel')]]),
  });
}

/** Текст администратора в режиме ответа клиенту. */
export async function adminSendReply(ctx, state, text) {
  const { tg, store } = ctx.app;
  const ref = state.order ? ` по заявке ${orderNo(state.order)}` : '';
  const r = await tg.call('sendMessage', {
    chat_id: state.to,
    text: `<b>✦ Xuvru Studio</b> · сообщение${ref}\n${LINE}\n${esc(text)}`,
    parse_mode: 'HTML',
  });
  await store.clearState(ctx.chatId);
  const note = r.ok
    ? '✅ Сообщение отправлено клиенту.'
    : 'Не удалось отправить: клиент мог заблокировать бота. Свяжитесь с ним напрямую.';
  return tg.call('sendMessage', {
    chat_id: ctx.chatId,
    text: note,
    reply_markup: kb([[btn('⚙️ Панель', 'adm:home')]]),
  });
}

/**
 * Админ прислал фото. Подпись «1»…«5» или id услуги (simple, menu, leads, catalog, custom)
 * привязывает фото к услуге; «1 удалить» убирает. Без подписи — просто показываем file_id.
 */
export async function adminHandlePhoto(ctx, msg) {
  const { store, tg } = ctx.app;
  const fileId = msg.photo[msg.photo.length - 1].file_id; // самый большой размер
  const [key, flag] = String(msg.caption || '').trim().toLowerCase().split(/\s+/);

  const list = SERVICES.map((s, i) => `${i + 1} — ${s.icon} ${esc(s.title)}`).join('\n');
  const svc = /^[1-9]$/.test(key || '') ? SERVICES[Number(key) - 1] : getService(key);

  if (!svc) {
    return tg.call('sendMessage', {
      chat_id: ctx.chatId,
      parse_mode: 'HTML',
      text:
        `🖼 <b>Фото получено</b>\n${LINE}\n` +
        `Чтобы привязать его к услуге, отправьте фото снова с подписью — номером услуги:\n${list}\n\n` +
        `file_id этого фото:\n<code>${esc(fileId)}</code>`,
    });
  }

  if (flag === 'удалить' || flag === 'delete') {
    await store.delImage(svc.id);
    return tg.call('sendMessage', { chat_id: ctx.chatId, text: `🗑 Фото для «${svc.title}» удалено.` });
  }

  await store.setImage(svc.id, fileId);
  return tg.call('sendMessage', {
    chat_id: ctx.chatId,
    parse_mode: 'HTML',
    text: `✅ Фото для «${esc(svc.title)}» сохранено. Откройте каталог и проверьте.`,
    reply_markup: kb([[btn('🛍 Открыть каталог', 'cat')]]),
  });
}

/**
 * /check — проверка премиум-эмодзи. Бот берёт набор EMOJI_PACK, достаёт custom_emoji_id
 * и отправляет сообщение с тегами <tg-emoji>. Если эмодзи в сообщении анимированные
 * из набора — боту это разрешено; если обычные — нет (или не хватает прав у бота).
 */
export async function adminCheckEmoji(ctx) {
  const { tg } = ctx.app;
  const r = await tg.call('getStickerSet', { name: EMOJI_PACK });
  if (!r.ok) {
    return ctx.say(`Не удалось получить набор <code>${esc(EMOJI_PACK)}</code>: ${esc(r.description || 'ошибка Telegram')}`);
  }
  const set = r.result;
  if (set.sticker_type !== 'custom_emoji') {
    return ctx.say(`Набор «${esc(set.title)}» — не набор премиум-эмодзи (тип: ${esc(set.sticker_type)}).`);
  }
  const items = (set.stickers || []).filter((s) => s.custom_emoji_id).slice(0, 8);
  if (!items.length) return ctx.say('В наборе нет эмодзи с custom_emoji_id.');

  const tag = (s) => `<tg-emoji emoji-id="${esc(s.custom_emoji_id)}">${esc(s.emoji || '⭐')}</tg-emoji>`;
  const sent = await tg.call('sendMessage', {
    chat_id: ctx.chatId,
    parse_mode: 'HTML',
    text:
      `<b>${items.map(tag).join(' ')} Тест премиум-эмодзи</b>\n${LINE}\n` +
      `Набор: «${esc(set.title)}», эмодзи в нём: ${set.stickers.length}.\n` +
      `Если выше вы видите эмодзи из этого набора — бот может их использовать.`,
  });

  const ids = items.map((s) => `${esc(s.emoji || '•')} <code>${esc(s.custom_emoji_id)}</code>`).join('\n');
  return ctx.say(
    `${sent.ok ? '📨 Тестовое сообщение отправлено.' : `⚠️ Telegram не принял сообщение: ${esc(sent.description || '')}`}\n\n` +
      `<b>ID эмодзи из набора</b> (понадобятся для замены значков):\n${ids}`,
  );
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
  // Уходя к списку/карточке, сбрасываем незавершённый ввод суммы или ответа,
  // чтобы случайный текст потом не был принят за сумму.
  if (['home', 'list', 'view'].includes(action)) await ctx.app.store.clearState(ctx.chatId);
  switch (action) {
    case 'home': return adminHome(ctx);
    case 'list': return adminList(ctx, a, b);
    case 'view': return adminView(ctx, Number(a));
    case 'set': return adminSet(ctx, Number(a), b);
    case 'reply': return adminReplyStart(ctx, a, b);
    case 'inv': return adminInvoiceStart(ctx, Number(a));
    case 'invq': return adminInvoiceQuick(ctx, Number(a), b);
    case 'invsend': return adminInvoiceSend(ctx);
    case 'refund': return adminRefundAsk(ctx, Number(a));
    case 'refundok': return adminRefundDo(ctx, Number(a));
    default: return { alert: 'Неизвестное действие' };
  }
}
