/** Telegram notifier. Env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID. */

const LIMIT = 4096; // Telegram's maximum message length

export function splitMessage(text: string, limit = LIMIT): string[] {
  const chunks: string[] = [];
  let current = '';
  for (let line of text.split(/(?<=\n)/)) {
    while (line.length > limit) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      chunks.push(line.slice(0, limit));
      line = line.slice(limit);
    }
    if (current.length + line.length > limit) {
      chunks.push(current);
      current = '';
    }
    current += line;
  }
  if (current) chunks.push(current);
  return chunks;
}

export interface TelegramOptions {
  token: string;
  chatId: string;
  fetch?: typeof fetch;
}

export async function sendTelegram(text: string, title: string | null, options: TelegramOptions): Promise<void> {
  const doFetch = options.fetch ?? globalThis.fetch;
  for (const chunk of splitMessage(title ? `${title}\n${text}` : text)) {
    const res = await doFetch(`https://api.telegram.org/bot${options.token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: options.chatId, text: chunk, disable_web_page_preview: true }),
    });
    if (!res.ok) throw new Error(`Telegram: HTTP ${res.status}`);
  }
}

export type Notify = (title: string, body: string) => Promise<void>;

/** A notifier from the environment; prints only when Telegram isn't configured. */
export function notifierFromEnv(env = process.env): Notify {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;
  return async (title, body) => {
    console.log(`== ${title}\n${body}`);
    if (!token || !chatId) return;
    try {
      await sendTelegram(body, `💰 ${title}`, { token, chatId });
    } catch (error) {
      // Alerting must never stop a scan.
      console.error(`telegram failed: ${(error as Error).message}`);
    }
  };
}
