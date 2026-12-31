// A channel that records what moderators and the bot did.
import { send, UserError } from './api.js';
import { PREFIX } from './config.js';
import { requireAdmin } from './members.js';
import { guildData, save } from './store.js';

export async function logAction(guildId, text) {
  const { logChannelId } = guildData(guildId);
  if (!logChannelId) return;
  await send(logChannelId, text).catch((err) => console.error('Could not write to the log channel:', err.message));
}

/** Answers in the channel and records the same thing in the log. */
export async function announce(msg, text, reason) {
  const because = reason ? `\nReason: ${reason}` : '';
  await send(msg.channel_id, text + because);
  await logAction(msg.guild_id, `${text}\nBy <@${msg.author.id}> in <#${msg.channel_id}>${because}`);
}

export async function logCommand(msg, args) {
  await requireAdmin(msg);
  const channelId = args.match(/^<#(\d+)>$/)?.[1];
  const off = args.toLowerCase() === 'off';
  if (!channelId && !off) throw new UserError(`Usage: \`${PREFIX}log #channel\` or \`${PREFIX}log off\``);
  if (channelId) await send(channelId, '📋 Moderation actions will be recorded here.');
  guildData(msg.guild_id).logChannelId = channelId ?? null;
  save();
  await send(msg.channel_id, off ? 'Logging is off.' : `Logging to <#${channelId}>.`);
}
