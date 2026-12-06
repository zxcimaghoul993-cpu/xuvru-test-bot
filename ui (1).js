// Мелкие помощники для оформления сообщений и клавиатур.
// Палитра: белое (▫️ ⚪ 🤍 ✦) и золотое (🟡 ⭐ ✨ 👑).

export const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

export const LINE = '━━━━━━━━━━━━━━';

export const orderNo = (id) => `№${String(id).padStart(4, '0')}`;

export const STATUS = {
  new: { emoji: '🆕', label: 'Новая' },
  accepted: { emoji: '🟡', label: 'В работе' },
  done: { emoji: '✅', label: 'Завершена' },
  rejected: { emoji: '✖️', label: 'Отклонена' },
  cancelled: { emoji: '⛔', label: 'Отменена клиентом' },
};

export const statusText = (s) => {
  const st = STATUS[s] || { emoji: '•', label: String(s) };
  return `${st.emoji} ${st.label}`;
};

export const btn = (text, data) => ({ text, callback_data: data });
export const urlBtn = (text, url) => ({ text, url });
export const kb = (rows) => ({ inline_keyboard: rows });

/** 1 из 3 → 🟡⚪⚪ */
export const stepDots = (n, total = 3) => '🟡'.repeat(n) + '⚪'.repeat(total - n);

/** 1500 → «1 500 ₽» */
export const fmtRub = (n) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ₽`;

/** Строка про оплату для карточки заявки. */
export function payLine(order) {
  if (order.paid && order.refunded) return `↩️ Возвращено: ${order.paid.stars} ⭐`;
  if (order.paid) return `✅ Оплачено: ${order.paid.stars} ⭐${order.invoice ? ` (${fmtRub(order.invoice.rub)})` : ''}`;
  if (order.invoice) return `⏳ Счёт выставлен: ${fmtRub(order.invoice.rub)} → ${order.invoice.stars} ⭐ · ждём оплату`;
  return '▫️ Счёт ещё не выставлялся';
}

export function fmtDate(ts, tz = 'Europe/Moscow') {
  const opts = { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' };
  try {
    return new Intl.DateTimeFormat('ru-RU', { ...opts, timeZone: tz }).format(new Date(ts));
  } catch {
    return new Intl.DateTimeFormat('ru-RU', { ...opts, timeZone: 'UTC' }).format(new Date(ts)) + ' UTC';
  }
}

export function fmtShortDate(ts, tz = 'Europe/Moscow') {
  try {
    return new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', timeZone: tz }).format(new Date(ts));
  } catch {
    return '';
  }
}

export const personName = (u) =>
  [u?.first_name, u?.last_name].filter(Boolean).join(' ').trim() || 'Без имени';

export const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
