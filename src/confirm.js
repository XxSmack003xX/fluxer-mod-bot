// "Type !confirm to go ahead" for anything that's hard to undo.
import { send, UserError } from './api.js';
import { PREFIX } from './config.js';

const CONFIRM_MS = 30_000;
const pending = new Map(); // "channel:user" -> { run, timer }

export async function askToConfirm(msg, warning, run) {
  const key = `${msg.channel_id}:${msg.author.id}`;
  clearTimeout(pending.get(key)?.timer);
  const timer = setTimeout(() => pending.delete(key), CONFIRM_MS);
  pending.set(key, { run, timer });
  await send(msg.channel_id,
    `⚠️ ${warning}\nType \`${PREFIX}confirm\` within ${CONFIRM_MS / 1000} seconds to go ahead.`);
}

export async function confirmCommand(msg) {
  const key = `${msg.channel_id}:${msg.author.id}`;
  const entry = pending.get(key);
  if (!entry) throw new UserError('Nothing of yours is waiting to be confirmed here.');
  clearTimeout(entry.timer);
  pending.delete(key);
  await entry.run(msg);
}
