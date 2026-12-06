// Оплата в Telegram Stars (валюта XTR): счёт, проверка перед оплатой,
// обработка успешного платежа, возврат. Провайдер и токен платёжной системы не нужны.
//
// Важно: платёжные события принимаются только если настроен WEBHOOK_SECRET
// (иначе любой мог бы подделать «успешный платёж»).

import { STAR_RATE_RUB } from './config.js';
import { esc, LINE, orderNo, btn, kb, fmtRub, clip } from './ui.js';

const PAYABLE = ['new', 'accepted'];

export const invoicePayload = (id) => `ord:${id}`;
const parsePayload = (p) => {
  const m = /^ord:(\d+)$/.exec(String(p || ''));
  return m ? Number(m[1]) : null;
};

const rateText = () => String(STAR_RATE_RUB).replace('.', ',');
export const starsToRub = (stars) => stars * STAR_RATE_RUB;

/** Можно ли сейчас оплатить заявку. */
export const canPay = (order) => Boolean(order && order.invoice && !order.paid && PAYABLE.includes(order.status));

/** Отправляет клиенту пояснение и счёт на оплату звёздами. */
export async function sendInvoiceToClient(app, order) {
  const { tg } = app;
  const { rub, stars } = order.invoice;

  await tg.call('sendMessage', {
    chat_id: order.userId,
    parse_mode: 'HTML',
    text:
      `💳 <b>Счёт по заявке ${orderNo(order.id)}</b>\n${LINE}\n` +
      `🏷 <b>Услуга:</b> ${esc(order.serviceTitle)}\n` +
      `💰 <b>К оплате:</b> ${fmtRub(rub)} → <b>${stars} ⭐</b>\n` +
      `<i>Курс: 1 ⭐ = ${rateText()} ₽</i>\n\n` +
      `Нажмите «Оплатить» в счёте ниже.\n` +
      `⭐ Не хватает звёзд? Telegram предложит докупить нужное количество прямо в окне оплаты.`,
  });

  return tg.call('sendInvoice', {
    chat_id: order.userId,
    title: `Заявка ${orderNo(order.id)}`,
    description: clip(`${order.serviceTitle} · Xuvru Studio`, 255),
    payload: invoicePayload(order.id),
    currency: 'XTR', // Telegram Stars: provider_token не передаётся
    prices: [{ label: clip(order.serviceTitle, 32), amount: stars }],
    reply_markup: { inline_keyboard: [[{ text: `⭐ Оплатить ${stars} ⭐`, pay: true }]] },
  });
}

/** Клиент нажал «Оплатить» в карточке заявки: присылаем счёт заново. */
export async function payNow(ctx, id) {
  const order = await ctx.app.store.getOrder(id);
  if (!order || order.userId !== ctx.chatId) return { alert: 'Заявка не найдена' };
  if (order.paid) return { alert: 'Эта заявка уже оплачена ✅' };
  if (!canPay(order)) return { alert: 'Счёт по этой заявке недоступен. Напишите нам через «Связаться».' };
  const r = await sendInvoiceToClient(ctx.app, order);
  return { alert: r.ok ? 'Счёт отправлен в чат ниже ⭐' : 'Не удалось отправить счёт. Попробуйте позже.' };
}

/** pre_checkout_query: на него нужно ответить за 10 секунд. */
export async function handlePreCheckout(app, q) {
  const { tg, store, secured } = app;
  let ok = false;
  let error = 'Счёт устарел. Откройте «Мои заявки» и запросите оплату заново.';

  try {
    const id = parsePayload(q.invoice_payload);
    const order = id ? await store.getOrder(id) : null;
    ok =
      secured &&
      Boolean(order) &&
      q.currency === 'XTR' &&
      canPay(order) &&
      q.total_amount === order.invoice.stars &&
      q.from?.id === order.userId;
    if (order?.paid) error = 'Эта заявка уже оплачена.';
  } catch (e) {
    console.error('[payment] pre_checkout:', e?.stack || e);
    error = 'Временная ошибка. Попробуйте ещё раз через минуту.';
  }

  await tg.call('answerPreCheckoutQuery', {
    pre_checkout_query_id: q.id,
    ok,
    error_message: ok ? undefined : error,
  });
}

/** Сообщение message.successful_payment: фиксируем оплату, уведомляем клиента и админов. */
export async function handleSuccessfulPayment(app, msg) {
  const { tg, store, admins, secured } = app;
  const p = msg.successful_payment;

  if (!secured) {
    console.error('[payment] платёж проигнорирован: не задан WEBHOOK_SECRET');
    return;
  }

  const id = parsePayload(p.invoice_payload);
  const order = id ? await store.getOrder(id) : null;

  if (!order || p.currency !== 'XTR') {
    console.error(`[payment] платёж без заявки: payload=${p.invoice_payload} charge=${p.telegram_payment_charge_id}`);
    await Promise.all(
      admins.map((a) =>
        tg.call('sendMessage', {
          chat_id: a,
          parse_mode: 'HTML',
          text:
            `⚠️ <b>Получен платёж, но заявка не найдена</b>\n${LINE}\n` +
            `Сумма: ${p.total_amount} ${esc(p.currency)}\nПлательщик: <code>${msg.from?.id}</code>\n` +
            `Charge ID: <code>${esc(p.telegram_payment_charge_id)}</code>`,
        }),
      ),
    );
    return;
  }

  // Telegram может повторить доставку — второй раз ничего не делаем.
  if (order.paid?.chargeId === p.telegram_payment_charge_id) return;

  const paid = { stars: p.total_amount, chargeId: p.telegram_payment_charge_id, at: Date.now() };
  const updated = await store.saveOrder({
    ...order,
    paid,
    refunded: undefined,
    status: order.status === 'new' ? 'accepted' : order.status,
  });

  await tg.call('sendMessage', {
    chat_id: order.userId,
    parse_mode: 'HTML',
    text:
      `✅ <b>Оплата получена</b>\n${LINE}\n` +
      `Заявка ${orderNo(order.id)} · <b>${paid.stars} ⭐</b>\n\n` +
      `Спасибо! Приступаем к работе и будем держать вас в курсе.`,
    reply_markup: kb([[btn('📦 Мои заявки', 'my')]]),
  });

  const mismatch = order.invoice && order.invoice.stars !== paid.stars
    ? `\n⚠️ Ожидалось ${order.invoice.stars} ⭐, оплачено ${paid.stars} ⭐.`
    : '';
  await Promise.all(
    admins.map((a) =>
      tg.call('sendMessage', {
        chat_id: a,
        parse_mode: 'HTML',
        text:
          `⭐ <b>Оплачена заявка ${orderNo(updated.id)}</b>\n${LINE}\n` +
          `${esc(updated.serviceTitle)}\nПолучено: <b>${paid.stars} ⭐</b> (≈ ${fmtRub(starsToRub(paid.stars))})${mismatch}`,
        reply_markup: kb([[btn('📋 Открыть заявку', `adm:view:${updated.id}`)]]),
      }),
    ),
  );
}

/** Возврат звёзд клиенту. */
export async function refundOrder(app, order) {
  const { tg, store } = app;
  if (!order.paid || order.refunded) return { ok: false, description: 'Нечего возвращать' };

  const r = await tg.call('refundStarPayment', {
    user_id: order.userId,
    telegram_payment_charge_id: order.paid.chargeId,
  });
  if (!r.ok) return { ok: false, description: r.description || 'ошибка Telegram' };

  const updated = await store.saveOrder({ ...order, refunded: { at: Date.now() } });
  await tg.call('sendMessage', {
    chat_id: order.userId,
    parse_mode: 'HTML',
    text:
      `↩️ <b>Возврат по заявке ${orderNo(order.id)}</b>\n${LINE}\n` +
      `Мы вернули вам <b>${order.paid.stars} ⭐</b>. Они появятся на балансе Telegram.`,
  });
  return { ok: true, order: updated };
}
