// Deleting messages in bulk.
import { api, deleteMessage, send, UserError } from './api.js';
import { PREFIX } from './config.js';
import { askToConfirm } from './confirm.js';
import { logAction } from './log.js';
import { has, loadMember, P, requirePermission } from './members.js';
import { parseTarget } from './parse.js';
import { guildData } from './store.js';

const jobs = new Map(); // guildId -> { stopped }
const THREAD_TYPES = new Set([10, 11, 12]);
const MESSAGE_CHANNEL_TYPES = new Set([0, 2, 5, 13]); // text, voice, announcement, stage
const CLEAR_PERMS = P.VIEW_CHANNEL | P.READ_MESSAGE_HISTORY | P.MANAGE_MESSAGES;
const MAX_COUNT = 1000;

async function deleteBatch(channelId, ids) {
  if (ids.length > 1) {
    try {
      await api('POST', `/channels/${channelId}/messages/bulk-delete`, { message_ids: ids });
      return;
    } catch (err) {
      // If the server won't bulk delete this batch, delete one at a time instead.
      if (err.status !== 400 && err.status !== 404) throw err;
    }
  }
  for (const id of ids) await deleteMessage(channelId, id);
}

/** Deletes messages up to and including `upToId`, newest first. `userId` null means everyone's. */
async function clearChannel({ guildId, channelId, userId, upToId, count = Infinity, job }) {
  let before = String(BigInt(upToId) + 1n);
  while (!job.stopped && job.deleted < count) {
    const page = await api('GET', `/channels/${channelId}/messages?limit=100&before=${before}`);
    if (page.length === 0) return;
    before = page.reduce((min, m) => (BigInt(m.id) < BigInt(min) ? m.id : min), page[0].id);

    // The rules and the role pickers only work while their messages exist.
    const data = guildData(guildId);
    const keep = new Set([data.messageId, ...data.pickers.map((p) => p.messageId)]);
    const ids = page
      .filter((m) => !keep.has(m.id) && (!userId || m.author.id === userId))
      .map((m) => m.id)
      .slice(0, count - job.deleted);
    if (ids.length === 0) continue;
    await deleteBatch(channelId, ids);
    job.deleted += ids.length;
  }
}

async function runClear(msg, { channels, userId, count, upToId = msg.id, what }) {
  const guildId = msg.guild_id;
  if (jobs.has(guildId)) throw new UserError(`A clear is already running. Use \`${PREFIX}stop\` to stop it.`);
  const job = { stopped: false, deleted: 0 };
  jobs.set(guildId, job);
  const failed = [];
  try {
    for (const channel of channels) {
      if (job.stopped) break;
      try {
        await clearChannel({ guildId, channelId: channel.id, userId, upToId, count, job });
      } catch (err) {
        console.error(`Clear failed in #${channel.name}:`, err.message);
        failed.push(`<#${channel.id}>`);
      }
    }
  } finally {
    jobs.delete(guildId);
  }
  const total = `${job.deleted} message${job.deleted === 1 ? '' : 's'}`;
  let text = job.stopped ? `🛑 Stopped after deleting ${total}.` : `🧹 Deleted ${total}.`;
  if (failed.length) {
    text += `\nCouldn't finish in ${failed.join(', ')}. Check that I have View Channel, Read Message History and Manage Messages there.`;
  }
  await send(msg.channel_id, text);
  await logAction(guildId, `🧹 **Clear** by <@${msg.author.id}>: ${total} deleted (${what})`);
}

export async function clearCommand(msg, args) {
  const [target = '', scope, ...rest] = args.split(/\s+/).filter(Boolean);
  const everyone = target.toLowerCase() === 'all';
  const count = /^\d{1,4}$/.test(target) ? Number(target) : undefined;
  const userId = parseTarget(target)?.id ?? null;
  const serverWide = scope?.toLowerCase() === 'server';
  if ((!everyone && !userId && !count) || rest.length || (scope && (!serverWide || count))) {
    throw new UserError(`Usage: \`${PREFIX}clear 50\`, \`${PREFIX}clear all\` or \`${PREFIX}clear @user\`. Add \`server\` after \`all\` or the user to cover every channel.`);
  }
  if (count > MAX_COUNT) throw new UserError(`Pick a number up to ${MAX_COUNT}, or use \`${PREFIX}clear all\`.`);

  const me = await loadMember(msg.guild_id, msg.author.id);
  const denied = () => new UserError('You need the Manage Messages permission to do that.');
  let channels;
  let where;
  if (serverWide) {
    if (everyone && !me.isAdmin) throw new UserError('Only administrators can clear every message in the server.');
    const all = await api('GET', `/guilds/${msg.guild_id}/channels`);
    channels = all.filter((c) => MESSAGE_CHANNEL_TYPES.has(c.type) && has(me.permissions(c), CLEAR_PERMS));
    if (!channels.length) throw denied();
    // Keep the record of what moderators did.
    channels = channels.filter((c) => c.id !== guildData(msg.guild_id).logChannelId);
    where = `${channels.length} channel${channels.length === 1 ? '' : 's'} across this server`;
  } else {
    const channel = await api('GET', `/channels/${msg.channel_id}`);
    // Threads have no permissions of their own; the parent channel's apply.
    const source = THREAD_TYPES.has(channel.type) ? await api('GET', `/channels/${channel.parent_id}`) : channel;
    if (!has(me.permissions(source), CLEAR_PERMS)) throw denied();
    channels = [channel];
    where = 'this channel';
  }

  let whose = '**ALL messages**';
  if (userId) whose = `all messages from <@${userId}>`;
  if (count) whose = `the last ${count} message${count === 1 ? '' : 's'} before your command`;
  const what = `${whose.replaceAll('*', '')}, in ${serverWide ? where : `<#${msg.channel_id}>`}`;
  await askToConfirm(msg, `This permanently deletes ${whose} in ${where}. It cannot be undone.`,
    (confirmMsg) => runClear(confirmMsg, {
      channels, userId, count, what,
      upToId: count ? String(BigInt(msg.id) - 1n) : undefined,
    }));
}

export async function stopCommand(msg) {
  const channel = await api('GET', `/channels/${msg.channel_id}`);
  await requirePermission(msg, P.MANAGE_MESSAGES, 'Manage Messages', channel);
  const job = jobs.get(msg.guild_id);
  if (!job) throw new UserError('Nothing is running.');
  job.stopped = true;
}
