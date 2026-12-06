export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/setup") {
      const result = await fetch(
        `https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/setWebhook`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            url: `${url.origin}/webhook`
          })
        }
      );

      return new Response(await result.text());
    }

    if (url.pathname === "/webhook" && request.method === "POST") {
      const update = await request.json();
      const message = update.message;

      if (message?.chat?.id) {
        await fetch(
          `https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chat_id: message.chat.id,
              text: "Привет! Я бот Xuvru! 🤖"
            })
          }
        );
      }

      return new Response("OK");
    }

    return new Response("Xuvru Bot is online!");
  }
};
