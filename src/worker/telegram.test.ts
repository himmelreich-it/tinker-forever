import { describe, expect, it } from 'vitest';
import { sendTelegram, splitMessage } from './telegram.ts';

describe('splitMessage', () => {
  it('keeps short messages whole', () => {
    expect(splitMessage('a\nb')).toEqual(['a\nb']);
  });

  it('splits on line breaks and cuts overlong lines', () => {
    expect(splitMessage('aaaa\nbb\ncccccccccc', 5)).toEqual(['aaaa\n', 'bb\n', 'ccccc', 'ccccc']);
  });
});

describe('sendTelegram', () => {
  it('posts each chunk to the bot API', async () => {
    const calls: { url: string; body: { chat_id: string; text: string } }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response('{}');
    }) as unknown as typeof fetch;
    await sendTelegram('hello', 'Title', { token: 'T', chatId: '42', fetch: fakeFetch });
    expect(calls).toEqual([
      { url: 'https://api.telegram.org/botT/sendMessage', body: expect.objectContaining({ chat_id: '42', text: 'Title\nhello' }) },
    ]);
  });
});
