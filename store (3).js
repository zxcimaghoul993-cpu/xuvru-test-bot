// Хранилище на Cloudflare Workers KV (бесплатный тариф).
//
// Ключи:
//   o:<000123>   заявка (JSON) + metadata {s,t,v,u,p} для списков без чтения значений
//   u:<chatId>   список номеров заявок клиента
//   s:<chatId>   текущий шаг диалога (живёт 1 час)
//   n:<nonce>    защита от повторной отправки одной и той же заявки
//   r:<chatId>   счётчик сообщений студии (антиспам)
//   img:<service> file_id картинки услуги (задаётся админом, приоритетнее config.js)
//   emo:map      таблица замен обычных эмодзи на премиум { "🧾": "<custom_emoji_id>" }
//   meta:counter последний выданный номер

import { LIMITS } from './config.js';

const orderKey = (id) => `o:${String(id).padStart(6, '0')}`;

// p — сколько звёзд реально оплачено (0, если не оплачено или возвращено)
const metaOf = (o) => ({
  s: o.status,
  t: o.createdAt,
  v: o.serviceTitle.slice(0, 60),
  u: o.userId,
  p: o.paid && !o.refunded ? o.paid.stars : 0,
});

export function createStore(kv) {
  const getJson = (key) => kv.get(key, 'json');

  const saveOrder = async (order) => {
    const updated = { ...order, updatedAt: Date.now() };
    await kv.put(orderKey(order.id), JSON.stringify(updated), { metadata: metaOf(updated) });
    return updated;
  };

  return {
    // ---------- диалоговое состояние ----------
    getState: (chatId) => getJson(`s:${chatId}`),
    setState: (chatId, state) =>
      kv.put(`s:${chatId}`, JSON.stringify(state), { expirationTtl: LIMITS.stateTtlSeconds }),
    clearState: (chatId) => kv.delete(`s:${chatId}`),

    // ---------- заявки ----------
    async nextId() {
      const cur = parseInt((await kv.get('meta:counter')) || '0', 10) || 0;
      let n = cur + 1;
      while (await kv.get(orderKey(n))) n++; // страховка от коллизий
      await kv.put('meta:counter', String(n));
      return n;
    },

    async createOrder(order) {
      await saveOrder(order);
      const key = `u:${order.userId}`;
      const list = (await getJson(key)) || [];
      list.push(order.id);
      await kv.put(key, JSON.stringify(list.slice(-50)));
    },

    getOrder: (id) => getJson(orderKey(id)),
    saveOrder,
    setStatus: (order, status) => saveOrder({ ...order, status }),

    /** Все заявки (только метаданные), новые сверху. */
    async listAll() {
      const out = [];
      let cursor;
      do {
        const r = await kv.list({ prefix: 'o:', cursor, limit: 1000 });
        for (const k of r.keys) {
          const m = k.metadata || {};
          out.push({
            id: parseInt(k.name.slice(2), 10),
            status: m.s,
            createdAt: m.t,
            service: m.v,
            userId: m.u,
            paidStars: m.p || 0,
          });
        }
        cursor = r.list_complete ? undefined : r.cursor;
      } while (cursor);
      return out.sort((a, b) => b.id - a.id);
    },

    async getUserOrders(userId, limit = 8) {
      const ids = ((await getJson(`u:${userId}`)) || []).slice(-limit).reverse();
      const orders = await Promise.all(ids.map((id) => getJson(orderKey(id))));
      return orders.filter(Boolean);
    },

    // ---------- картинки услуг ----------
    getImage: (serviceId) => kv.get(`img:${serviceId}`),
    setImage: (serviceId, fileId) => kv.put(`img:${serviceId}`, fileId),
    delImage: (serviceId) => kv.delete(`img:${serviceId}`),

    // ---------- замена эмодзи на премиум ----------
    async getEmojiMap() {
      return (await getJson('emo:map')) || {};
    },
    setEmojiMap: (map) => kv.put('emo:map', JSON.stringify(map)),

    // ---------- защита от дублей и спама ----------
    getNonce: (nonce) => kv.get(`n:${nonce}`),
    setNonce: (nonce, id) => kv.put(`n:${nonce}`, String(id), { expirationTtl: 86400 }),

    /** true — можно продолжать; false — лимит исчерпан. */
    async hit(key, max, ttl) {
      const cur = parseInt((await kv.get(key)) || '0', 10) || 0;
      if (cur >= max) return false;
      await kv.put(key, String(cur + 1), { expirationTtl: ttl });
      return true;
    },
  };
}
