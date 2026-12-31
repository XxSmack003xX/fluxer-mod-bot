// Optional automatic moderation: blocked words and spam.
import { deleteMessage, send, sendBriefly, UserError } from './api.js';
import { bot, PREFIX } from './config.js';
import { logAction } from './log.js';
import { has, loadMember, P, requireAdmin } from './members.js';
import { setTimeoutUntil } from './moderation.js';
import { formatDuration } from './parse.js';
import { guildData, save } from './store.js';

const SPAM_MESSAGES = 6;
const SPAM_WINDOW_MS = 5000;
const SPAM_TIMEOUT = 300; // seconds

/** Undoes look-alike letters, invisible characters and capitals. */
const normalize = (text) => text.normalize('NFKC').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').toLowerCase();

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whole words only, so blocking "ass" leaves "class" alone. */
export const containsBlocked = (content, words) => words.find((word) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escape(word)}(?![\\p{L}\\p{N}])`, 'u').test(normalize(content)));

export async function filterCommand(msg, args) {
  await requireAdmin(msg);
  const [, sub = '', rest = ''] = args.match(/^(\S+)\s*([\s\S]*)$/) ?? [];
  const data = guildData(msg.guild_id);
  const word = normalize(rest).trim();
  if (sub === 'list') {
    return send(msg.channel_id, data.filter.length
      ? `Blocked words: ${data.filter.map((w) => `||${w}||`).join(', ')}`
      : 'No words are blocked.');
  }
  if (sub === 'add' && word) {
    if (word.length > 100) throw new UserError('Keep it under 100 characters.');
    if (!data.filter.includes(word)) data.filter.push(word);
    save();
    return send(msg.channel_id, `Messages containing ||${word}|| will be deleted.`);
  }
  if (sub === 'remove' && word) {
    if (!data.filter.includes(word)) throw new UserError("That word isn't blocked.");
    data.filter = data.filter.filter((w) => w !== word);
    save();
    return send(msg.channel_id, `||${word}|| is allowed again.`);
  }
  throw new UserError(`Usage: \`${PREFIX}filter add <word or phrase>\`, \`${PREFIX}filter remove <word>\` or \`${PREFIX}filter list\``);
}

export async function antispamCommand(msg, args) {
  await requireAdmin(msg);
  const state = args.toLowerCase();
  if (state !== 'on' && state !== 'off') throw new UserError(`Usage: \`${PREFIX}antispam on\` or \`${PREFIX}antispam off\``);
  guildData(msg.guild_id).antispam = state === 'on';
  save();
  await send(msg.channel_id, state === 'on'
    ? `Anti-spam is on. Sending ${SPAM_MESSAGES} messages within ${SPAM_WINDOW_MS / 1000} seconds deletes them and gives a ${formatDuration(SPAM_TIMEOUT)} timeout.`
    : 'Anti-spam is off.');
}

const recent = new Map(); // "guild:user" -> [{ id, channelId, at }]
setInterval(() => {
  for (const [key, list] of recent) if (Date.now() - list.at(-1).at > SPAM_WINDOW_MS) recent.delete(key);
}, 60_000).unref();

/** Records a message and returns the burst it belongs to, if it's one. */
function spamBurst(msg) {
  const key = `${msg.guild_id}:${msg.author.id}`;
  const now = Date.now();
  const list = (recent.get(key) ?? []).filter((m) => now - m.at < SPAM_WINDOW_MS);
  list.push({ id: msg.id, channelId: msg.channel_id, at: now });
  recent.set(key, list);
  if (list.length < SPAM_MESSAGES) return null;
  recent.delete(key);
  return list;
}

/** Checks one message. Returns true if it was removed. */
export async function moderate(msg, { edited = false } = {}) {
  const data = guildData(msg.guild_id);
  const word = data.filter.length ? containsBlocked(msg.content ?? '', data.filter) : undefined;
  const burst = data.antispam && !edited ? spamBurst(msg) : null;
  if (!word && !burst) return false;

  const author = await loadMember(msg.guild_id, msg.author.id);
  if (author && has(author.permissions(), P.MANAGE_MESSAGES)) return false; // staff

  if (burst) {
    for (const { id, channelId } of burst) await deleteMessage(channelId, id);
    await setTimeoutUntil(msg.guild_id, msg.author.id, SPAM_TIMEOUT, `${bot.user.username}: spam`);
    await sendBriefly(msg.channel_id, `<@${msg.author.id}> is timed out for ${formatDuration(SPAM_TIMEOUT)} for spamming.`, 15);
    await logAction(msg.guild_id, `🤖 **Anti-spam:** <@${msg.author.id}> sent ${burst.length} messages in a few seconds in <#${msg.channel_id}>. Timed out for ${formatDuration(SPAM_TIMEOUT)}.`);
  } else {
    await deleteMessage(msg.channel_id, msg.id);
    await sendBriefly(msg.channel_id, `<@${msg.author.id}>, that message had a blocked word, so I removed it.`, 10);
    await logAction(msg.guild_id, `🤖 **Blocked word:** removed a message from <@${msg.author.id}> in <#${msg.channel_id}> (||${word}||)`);
  }
  return true;
}
