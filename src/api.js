// Talking to Fluxer's HTTP API.
import { TOKEN } from './config.js';

let baseUrl; // found through FLUXER_URL at startup
export const setBaseUrl = (url) => { baseUrl = url; };

export class ApiError extends Error {
  constructor(status, code, message, route) {
    super(`${route} failed: ${status} ${code ?? ''} ${message ?? ''}`.trim());
    this.status = status;
    this.code = code;
  }
}

/** Mistakes by the person using a command; the text is shown to them as is. */
export class UserError extends Error {}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** `reason` is recorded in the server's audit log. */
export async function api(method, path, body, reason) {
  const route = `${method} ${path}`;
  for (let failures = 0; ; ) {
    let res;
    try {
      res = await fetch(baseUrl + path, {
        method,
        redirect: 'manual', // never forward the token to another host
        signal: AbortSignal.timeout(30_000),
        headers: {
          Authorization: `Bot ${TOKEN}`,
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
          // Headers can't carry emoji and most non-Latin letters.
          ...(reason && { 'X-Audit-Log-Reason': reason.replace(/[^\x20-\x7e\xa0-\xff]+/g, '?').slice(0, 512) }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      // A POST may have gone through before the connection dropped, so don't repeat it.
      if (method === 'POST' || ++failures > 3) throw err;
      await sleep(1000 * failures);
      continue;
    }

    if (res.status === 429) {
      const info = await res.json().catch(() => ({}));
      const seconds = Number(info.retry_after ?? res.headers.get('retry-after') ?? 1);
      await sleep(Math.max(seconds, 0.05) * 1000 + 50);
      continue;
    }
    if (res.status >= 500 && method !== 'POST' && ++failures <= 3) {
      await sleep(1000 * failures);
      continue;
    }
    if (res.status >= 300 && res.status < 400) {
      throw new ApiError(res.status, 'REDIRECT',
        `the server redirected to ${res.headers.get('location')}. Check FLUXER_URL`, route);
    }
    if (!res.ok) {
      const info = await res.json().catch(() => ({}));
      throw new ApiError(res.status, info.code, info.message, route);
    }
    if (res.status === 204) return null;
    return res.json();
  }
}

export const send = (channelId, content, extra = {}) =>
  api('POST', `/channels/${channelId}/messages`, {
    content: content?.slice(0, 2000),
    allowed_mentions: { parse: [] },
    ...extra,
  });

export const deleteMessage = (channelId, messageId) =>
  api('DELETE', `/channels/${channelId}/messages/${messageId}`).catch((err) => {
    if (err.status !== 404) throw err; // already gone is fine
  });


/** Sends a message that removes itself. */
export async function sendBriefly(channelId, content, seconds, extra) {
  const message = await send(channelId, content, extra);
  setTimeout(() => deleteMessage(channelId, message.id).catch(() => {}), seconds * 1000).unref();
}

/** `emoji` is a plain emoji, or name:id for a custom one. */
export const reactionPath = ({ channelId, messageId }, emoji) =>
  `/channels/${channelId}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}`;

/** Everyone who reacted to a message with one emoji. */
export async function* reactors(message, emoji) {
  let after = '';
  for (;;) {
    const page = await api('GET', `${reactionPath(message, emoji)}?limit=100${after && `&after=${after}`}`);
    const users = Array.isArray(page) ? page : page?.users ?? [];
    yield* users;
    const last = users.at(-1)?.id;
    if (users.length < 100 || last === after) return;
    after = last;
  }
}

/** The same emoji can arrive with or without an invisible "show as emoji" character. */
export const emojiKey = (emoji) => emoji?.id ?? emoji?.name?.replace(/\uFE0F/g, '');
