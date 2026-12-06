// Сценарии клиента: меню, каталог, FAQ, оформление заявки, «Мои заявки»,
// оплата, связь со студией.

import { SERVICES, FAQ, TEXT, LIMITS, getService, priceLine } from './config.js';
import { render } from './telegram.js';
import {
  esc, LINE, orderNo, statusText, btn, urlBtn, kb, stepDots, payLine,
  fmtDate, personName, clip,
} from './ui.js';
import { notifyAdminsNewOrder, isAdmin } from './admin.js';
import { canPay } from './payments.js';

const OPEN_STATUSES = ['new'];

export const mainMenu = (admin = false) => {
  const rows = [
    [btn('🛍 Каталог услуг', 'cat'), btn('📦 Мои заявки', 'my')],
    [btn('❓ Частые вопросы', 'faq'), btn('ℹ️ О студии', 'about')],
    [btn('💬 Связаться', 'contact')],
  ];
  if (admin) rows.push([btn('⚙️ Панель администратора', 'adm:home')]);
  return kb(rows);
};

const backToMenu = () => kb([[btn('‹ В меню', 'menu')]]);

// ---------- меню, справка, о студии ----------

export const showMenu = (ctx) =>
  render(ctx.app.tg, ctx, { text: TEXT.welcome, kb: mainMenu(isAdmin(ctx.app, ctx.chatId)) });

export const showHelp = (ctx) =>
  render(ctx.app.tg, ctx, {
    text: TEXT.help,
    kb: kb([[btn('🛍 Каталог услуг', 'cat'), btn('❓ FAQ', 'faq')], [btn('‹ В меню', 'menu')]]),
  });

export const showAbout = (ctx) =>
  render(ctx.app.tg, ctx, {
    text: TEXT.about,
    kb: kb([[btn('🛍 Смотреть каталог', 'cat')], [btn('💬 Связаться', 'contact'), btn('‹ В меню', 'menu')]]),
  });

// ---------- FAQ ----------

export function showFaq(ctx) {
  const rows = FAQ.map((f, i) => [btn(clip(`${f.icon} ${f.q}`, 60), `faq:${i}`)]);
  rows.push([btn('🛍 Каталог услуг', 'cat'), btn('‹ В меню', 'menu')]);
  return render(ctx.app.tg, ctx, {
    text: `<b>❓ Частые вопросы</b>\n${LINE}\nВыберите вопрос — ответ появится сразу.`,
    kb: kb(rows),
  });
}

export function showFaqItem(ctx, i) {
  const f = FAQ[Number(i)];
  if (!f) return { alert: 'Вопрос не найден' };
  return render(ctx.app.tg, ctx, {
    text: `<b>${f.icon} ${esc(f.q)}</b>\n${LINE}\n${esc(f.a)}`,
    kb: kb([
      [btn('🛍 Каталог услуг', 'cat'), btn('💬 Задать свой вопрос', 'contact')],
      [btn('‹ Все вопросы', 'faq')],
    ]),
  });
}

// ---------- каталог ----------

export function showCatalog(ctx) {
  const lines = SERVICES.map((s) => `${s.icon} <b>${esc(s.title)}</b>\n<i>${esc(s.short)}</i>\n🏷 ${esc(priceLine(s))}`).join('\n\n');
  const rows = SERVICES.map((s) => [btn(clip(`${s.icon} ${s.title} · ${s.price}`, 60), `svc:${s.id}`)]);
  rows.push([btn('❓ Частые вопросы', 'faq'), btn('‹ В меню', 'menu')]);
  return render(ctx.app.tg, ctx, {
    text:
      `<b>🛍 Каталог услуг</b>\n${LINE}\n${lines}\n\n` +
      `⭐ Оплата — в Telegram Stars прямо в боте, после согласования цены.\n` +
      `Выберите услугу 👇`,
    kb: kb(rows),
  });
}

export async function showService(ctx, id) {
  const s = getService(id);
  if (!s) return { alert: 'Услуга не найдена' };
  const image = (await ctx.app.store.getImage(s.id)) || s.image;
  return render(ctx.app.tg, ctx, {
    text:
      `<b>${s.icon} ${esc(s.title)}</b>\n${LINE}\n${esc(s.short)}\n\n` +
      `🎯 <b>Подойдёт, если:</b> ${esc(s.forWho)}\n\n` +
      `🏷 <b>Стоимость:</b> ${esc(priceLine(s))}\n` +
      `⭐ <b>Оплата:</b> Telegram Stars после согласования`,
    image,
    kb: kb([
      [btn('📋 Подробнее', `more:${s.id}`), btn('🛒 Заказать', `order:${s.id}`)],
      [btn('‹ К каталогу', 'cat')],
    ]),
  });
}

export async function showMore(ctx, id) {
  const s = getService(id);
  if (!s) return { alert: 'Услуга не найдена' };
  const image = (await ctx.app.store.getImage(s.id)) || s.image;
  const bullets = (arr) => arr.map((f) => `▫️ ${esc(f)}`).join('\n');
  return render(ctx.app.tg, ctx, {
    text:
      `<b>${s.icon} ${esc(s.title)}</b>\n${LINE}\n${esc(s.short)}\n\n` +
      `<b>🎯 Для кого</b>\n${esc(s.forWho)}\n\n` +
      `<b>✦ Что входит</b>\n${bullets(s.features)}\n\n` +
      `<b>💡 Примеры задач</b>\n${bullets(s.examples)}\n\n` +
      `<b>🧾 Что нужно от вас</b>\n${bullets(s.needed)}\n\n` +
      `🏷 <b>Стоимость:</b> ${esc(priceLine(s))}\n` +
      `<i>Итоговая цена зависит от задачи — назовём её заранее, после заявки. ` +
      `Оформление заявки бесплатно, оплата — в звёздах прямо в боте после согласования.</i>`,
    image,
    kb: kb([
      [btn(clip(`🛒 Оформить заказ · ${s.price}`, 60), `order:${s.id}`)],
      [btn('❓ Вопросы', 'faq'), btn('‹ Назад', `svc:${s.id}`)],
    ]),
  });
}

// ---------- оформление заявки ----------

const cancelRow = () => [btn('✖️ Отмена', 'cancel')];

async function askIdea(ctx, st, { editing = false } = {}) {
  const s = getService(st.service);
  return render(ctx.app.tg, ctx, {
    text:
      `<b>✦ Оформление заявки</b>\n${stepDots(1)} Шаг 1 из 3 · Задача\n${LINE}\n` +
      `${s.icon} <b>${esc(s.title)}</b> · ${esc(s.price)}\n\n` +
      `Опишите, что нужно разработать: для чего бот, какие функции важны, есть ли пожелания по оформлению.\n` +
      `<i>Чем подробнее, тем точнее мы оценим стоимость.</i>` +
      (editing ? '\n\n✏️ Отправьте новое описание — оно заменит прежнее.' : '') +
      '\n\nОтмена — /cancel',
    kb: kb([[btn('‹ К услуге', `svc:${s.id}`), btn('✖️ Отмена', 'cancel')]]),
  });
}

async function askContact(ctx, st, { editing = false } = {}) {
  const rows = [];
  if (ctx.from?.username) rows.push([btn(`✅ Использовать @${ctx.from.username}`, 'usecontact')]);
  rows.push([btn('✏️ Изменить описание', 'edit:idea'), ...cancelRow()]);
  return render(ctx.app.tg, ctx, {
    text:
      `<b>✦ Оформление заявки</b>\n${stepDots(2)} Шаг 2 из 3 · Контакт\n${LINE}\n` +
      `Как с вами связаться? Укажите Telegram (@username), телефон или e-mail.` +
      (editing ? '\n\n✏️ Отправьте новый контакт — он заменит прежний.' : '') +
      '\n\nОтмена — /cancel',
    kb: kb(rows),
  });
}

async function showSummary(ctx, st) {
  const s = getService(st.service);
  return render(ctx.app.tg, ctx, {
    text:
      `<b>✦ Проверьте заявку</b>\n${stepDots(3)} Шаг 3 из 3 · Подтверждение\n${LINE}\n` +
      `${s.icon} <b>Услуга:</b> ${esc(s.title)}\n🏷 <b>Стоимость:</b> ${esc(priceLine(s))}\n` +
      `📞 <b>Контакт:</b> ${esc(st.contact)}\n\n📝 <b>Задача:</b>\n${esc(st.idea)}\n\n` +
      `Всё верно? Подтвердите отправку — оплата пока не требуется.`,
    kb: kb([
      [btn('✅ Подтвердить заявку', 'confirm')],
      [btn('✏️ Описание', 'edit:idea'), btn('✏️ Контакт', 'edit:contact')],
      cancelRow(),
    ]),
  });
}

export async function startOrder(ctx, serviceId) {
  const s = getService(serviceId);
  if (!s) return { alert: 'Услуга не найдена' };
  const { store } = ctx.app;

  const recent = await store.getUserOrders(ctx.chatId, 10);
  const open = recent.filter((o) => OPEN_STATUSES.includes(o.status)).length;
  if (open >= LIMITS.maxOpenOrders) {
    return { alert: `У вас уже ${open} заявки на рассмотрении. Дождитесь ответа или отмените лишние в «Мои заявки».` };
  }

  const st = { step: 'idea', service: s.id, nonce: crypto.randomUUID() };
  await store.setState(ctx.chatId, st);
  return askIdea(ctx, st);
}

/** Обработка текста пользователя, когда у него есть незавершённый шаг. */
export async function handleStepText(ctx, st, text) {
  const { store } = ctx.app;

  if (st.step === 'idea') {
    if (text.length < LIMITS.ideaMin) return ctx.say(`✏️ Опишите задачу подробнее — хотя бы ${LIMITS.ideaMin} символов.`);
    if (text.length > LIMITS.ideaMax) return ctx.say(`Слишком длинно: максимум ${LIMITS.ideaMax} символов, сейчас ${text.length}. Сократите, пожалуйста.`);
    st = { ...st, idea: text };
    if (st.contact) {
      st.step = 'confirm';
      await store.setState(ctx.chatId, st);
      return showSummary(ctx, st);
    }
    st.step = 'contact';
    await store.setState(ctx.chatId, st);
    return askContact(ctx, st);
  }

  if (st.step === 'contact') {
    if (text.length < LIMITS.contactMin) return ctx.say('Контакт слишком короткий. Укажите @username, телефон или e-mail.');
    if (text.length > LIMITS.contactMax) return ctx.say(`Контакт слишком длинный (максимум ${LIMITS.contactMax} символов).`);
    st = { ...st, contact: text, step: 'confirm' };
    await store.setState(ctx.chatId, st);
    return showSummary(ctx, st);
  }

  if (st.step === 'msg') {
    if (text.length > LIMITS.messageMax) return ctx.say(`Сообщение слишком длинное: максимум ${LIMITS.messageMax} символов.`);
    return sendMessageToStudio(ctx, text);
  }

  if (st.step === 'confirm') {
    return ctx.say('Заявка готова к отправке — нажмите «Подтвердить» под сводкой или измените данные кнопками.');
  }
  return ctx.say('Выберите действие в меню.', mainMenu());
}

export async function useUsername(ctx) {
  const st = await ctx.app.store.getState(ctx.chatId);
  if (!st || st.step !== 'contact') return { alert: 'Сессия устарела. Начните заявку заново.' };
  if (!ctx.from?.username) return { alert: 'У вас не задан @username — введите контакт вручную.' };
  const next = { ...st, contact: `@${ctx.from.username}`, step: 'confirm' };
  await ctx.app.store.setState(ctx.chatId, next);
  return showSummary(ctx, next);
}

export async function editField(ctx, field) {
  const { store } = ctx.app;
  const st = await store.getState(ctx.chatId);
  if (!st || !st.service) return { alert: 'Сессия устарела. Начните заявку заново.' };
  const next = { ...st, step: field === 'contact' ? 'contact' : 'idea' };
  await store.setState(ctx.chatId, next);
  return field === 'contact' ? askContact(ctx, next, { editing: true }) : askIdea(ctx, next, { editing: true });
}

export async function confirmOrder(ctx) {
  const { store } = ctx.app;
  const st = await store.getState(ctx.chatId);

  if (!st || st.step !== 'confirm' || !st.idea || !st.contact) {
    return { alert: 'Заявка уже отправлена или сессия устарела. Проверьте «Мои заявки».' };
  }

  // Повторное нажатие / параллельный запрос: заявка с этим nonce уже есть.
  const existing = await store.getNonce(st.nonce);
  if (existing) {
    await store.clearState(ctx.chatId);
    return showSuccess(ctx, Number(existing));
  }

  const s = getService(st.service);
  if (!s) return { alert: 'Услуга больше недоступна. Начните заново.' };

  const id = await store.nextId();
  const order = {
    id,
    userId: ctx.chatId,
    username: ctx.from?.username || '',
    name: personName(ctx.from),
    service: s.id,
    serviceTitle: s.title,
    price: s.price,
    idea: st.idea,
    contact: st.contact,
    status: 'new',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  await store.setNonce(st.nonce, id); // сначала «замок», потом остальное
  await store.createOrder(order);
  await store.clearState(ctx.chatId);

  await showSuccess(ctx, id);
  await notifyAdminsNewOrder(ctx.app, order);
}

function showSuccess(ctx, id) {
  return render(ctx.app.tg, ctx, {
    text:
      `🤍 <b>Заявка ${orderNo(id)} отправлена</b>\n${LINE}\n` +
      `Спасибо! Мы получили вашу заявку.\n\n` +
      `<b>Что дальше</b>\n` +
      `▫️ Свяжемся с вами по указанному контакту\n` +
      `▫️ Уточним детали и согласуем стоимость\n` +
      `▫️ Выставим счёт в ⭐ прямо здесь, в боте\n\n` +
      `Статус всегда можно посмотреть в «Мои заявки».`,
    kb: kb([[btn('📦 Мои заявки', 'my')], [btn('‹ В меню', 'menu')]]),
  });
}

// ---------- мои заявки ----------

export async function showMyOrders(ctx) {
  const orders = await ctx.app.store.getUserOrders(ctx.chatId, 8);
  if (!orders.length) {
    return render(ctx.app.tg, ctx, {
      text: `<b>📦 Мои заявки</b>\n${LINE}\nУ вас пока нет заявок. Выберите услугу в каталоге — это займёт пару минут.`,
      kb: kb([[btn('🛍 Каталог услуг', 'cat')], [btn('‹ В меню', 'menu')]]),
    });
  }
  const mark = (o) => (o.paid ? (o.refunded ? ' · ↩️' : ' · ⭐ оплачено') : canPay(o) ? ' · 💳 к оплате' : '');
  const rows = orders.map((o) => [
    btn(clip(`${orderNo(o.id)} · ${statusText(o.status)}${mark(o)} · ${o.serviceTitle}`, 60), `my:${o.id}`),
  ]);
  rows.push([btn('‹ В меню', 'menu')]);
  return render(ctx.app.tg, ctx, {
    text: `<b>📦 Мои заявки</b>\n${LINE}\nПоследние заявки. Выберите, чтобы открыть:`,
    kb: kb(rows),
  });
}

export async function showMyOrder(ctx, id) {
  const o = await ctx.app.store.getOrder(id);
  if (!o || o.userId !== ctx.chatId) return { alert: 'Заявка не найдена' };
  const rows = [];
  if (canPay(o)) rows.push([btn(`💳 Оплатить ${o.invoice.stars} ⭐`, `pay:${o.id}`)]);
  if (o.status === 'new' && !o.paid) rows.push([btn('⛔ Отменить заявку', `ocancel:${o.id}`)]);
  rows.push([btn('‹ К заявкам', 'my')]);
  return render(ctx.app.tg, ctx, {
    text:
      `<b>📋 Заявка ${orderNo(o.id)}</b>\n${LINE}\n` +
      `<b>Статус:</b> ${statusText(o.status)}\n<b>Оплата:</b> ${payLine(o)}\n` +
      `<b>Услуга:</b> ${esc(o.serviceTitle)} · ${esc(o.price)}\n` +
      `<b>Контакт:</b> ${esc(o.contact)}\n<b>Создана:</b> ${fmtDate(o.createdAt, ctx.app.tz)}\n\n` +
      `<b>Задача:</b>\n${esc(o.idea)}`,
    kb: kb(rows),
  });
}

export async function cancelMyOrder(ctx, id) {
  const { store, tg, admins } = ctx.app;
  const o = await store.getOrder(id);
  if (!o || o.userId !== ctx.chatId) return { alert: 'Заявка не найдена' };
  if (o.status !== 'new' || o.paid) {
    await showMyOrder(ctx, id);
    return { alert: 'Эту заявку уже нельзя отменить: она в работе, оплачена или закрыта.' };
  }
  await store.setStatus(o, 'cancelled');
  await Promise.all(
    admins.map((a) =>
      tg.call('sendMessage', { chat_id: a, text: `⛔ Клиент отменил заявку <b>${orderNo(o.id)}</b> (${esc(o.serviceTitle)}).`, parse_mode: 'HTML' }),
    ),
  );
  await showMyOrder(ctx, id);
  return { alert: 'Заявка отменена' };
}

// ---------- связь со студией ----------

export function showContact(ctx) {
  const { contactUsername } = ctx.app;
  const rows = [[btn('✉️ Написать сообщение', 'msg')]];
  if (contactUsername) rows.push([urlBtn(`✈️ Telegram: @${contactUsername}`, `https://t.me/${contactUsername}`)]);
  rows.push([btn('❓ Частые вопросы', 'faq'), btn('‹ В меню', 'menu')]);
  return render(ctx.app.tg, ctx, {
    text:
      `<b>💬 Связаться</b>\n${LINE}\n` +
      `Напишите нам прямо здесь — сообщение придёт разработчику, ответ вы получите в этом чате.` +
      (contactUsername ? `\nИли напишите напрямую: @${esc(contactUsername)}.` : '') +
      `\n\n<i>Быстрые ответы на частые вопросы — в разделе FAQ.</i>`,
    kb: kb(rows),
  });
}

export async function startMessage(ctx) {
  await ctx.app.store.setState(ctx.chatId, { step: 'msg' });
  return render(ctx.app.tg, ctx, {
    text: `<b>✉️ Сообщение студии</b>\n${LINE}\nОтправьте текст следующим сообщением.\n\nОтмена — /cancel`,
    kb: kb([cancelRow()]),
  });
}

async function sendMessageToStudio(ctx, text) {
  const { store, tg, admins } = ctx.app;
  const allowed = await store.hit(`r:${ctx.chatId}`, LIMITS.messagesPerHour, 3600);
  if (!allowed) {
    await store.clearState(ctx.chatId);
    return ctx.say('Вы отправили слишком много сообщений за последний час. Попробуйте позже или оформите заявку.', backToMenu());
  }
  const from = [esc(personName(ctx.from)), ctx.from?.username ? `(@${esc(ctx.from.username)})` : ''].filter(Boolean).join(' ');
  const results = await Promise.all(
    admins.map((a) =>
      tg.call('sendMessage', {
        chat_id: a,
        text: `💬 <b>Сообщение от клиента</b>\n${LINE}\n${from} · <code>${ctx.chatId}</code>\n\n${esc(text)}`,
        parse_mode: 'HTML',
        reply_markup: kb([[btn('💬 Ответить', `adm:reply:${ctx.chatId}:0`)]]),
      }),
    ),
  );
  await store.clearState(ctx.chatId);
  if (!results.some((r) => r.ok)) {
    console.error('[user] сообщение студии не доставлено ни одному администратору');
    return ctx.say('Не получилось доставить сообщение. Попробуйте позже.', backToMenu());
  }
  return ctx.say('✅ Сообщение отправлено. Мы ответим в этом чате.', backToMenu());
           }
