// Slowmode, and stopping everyone from posting in a channel.
import { api, send, UserError } from './api.js';
import { bot, PREFIX } from './config.js';
import { announce } from './log.js';
import { mergeOverwrite, P, requirePermission } from './members.js';
import { formatDuration, parseDuration } from './parse.js';
import { guildData, save } from './store.js';

const MAX_SLOWMODE = 21_600;

async function managedChannel(msg) {
  const channel = await api('GET', `/channels/${msg.channel_id}`);
  if (channel.type >= 10 && channel.type <= 12) throw new UserError("That doesn't work in a thread.");
  await requirePermission(msg, P.MANAGE_CHANNELS, 'Manage Channels', channel);
  return channel;
}

export async function slowmodeCommand(msg, args) {
  const seconds = args.toLowerCase() === 'off' ? 0 : parseDuration(args);
  if (seconds === null || seconds > MAX_SLOWMODE) {
    throw new UserError(`Usage: \`${PREFIX}slowmode 10s\` (up to 6h) or \`${PREFIX}slowmode off\``);
  }
  const channel = await managedChannel(msg);
  await api('PATCH', `/channels/${channel.id}`, { rate_limit_per_user: seconds }, `${msg.author.username} used the bot`);
  await announce(msg, seconds
    ? `🐢 Slowmode is on: one message every ${formatDuration(seconds)}.`
    : '🐇 Slowmode is off.');
}

export async function freezeCommand(msg, reason) {
  const channel = await managedChannel(msg);
  const { frozen } = guildData(msg.guild_id);
  if (frozen[channel.id]) throw new UserError(`This channel is already frozen. Use \`${PREFIX}unfreeze\` to open it.`);
  const everyone = (channel.permission_overwrites ?? []).find((o) => o.id === msg.guild_id);
  if (BigInt(everyone?.deny ?? 0) & P.SEND_MESSAGES) throw new UserError('This channel is already read-only.');
  // The bot has to be able to say it's frozen, and to unfreeze it.
  await mergeOverwrite(channel, bot.user.id, 1, { allow: P.VIEW_CHANNEL | P.SEND_MESSAGES });
  await mergeOverwrite(channel, msg.guild_id, 0, { deny: P.SEND_MESSAGES }, `${msg.author.username} froze the channel`);
  frozen[channel.id] = BigInt(everyone?.allow ?? 0) & P.SEND_MESSAGES ? 'allowed' : 'unset';
  save();
  await announce(msg, '🧊 This channel is frozen. Only administrators can post for now.', reason);
}

export async function unfreezeCommand(msg) {
  const channel = await managedChannel(msg);
  const { frozen } = guildData(msg.guild_id);
  if (!frozen[channel.id]) throw new UserError("This channel isn't frozen.");
  await mergeOverwrite(channel, msg.guild_id, 0,
    frozen[channel.id] === 'allowed' ? { allow: P.SEND_MESSAGES } : { clear: P.SEND_MESSAGES },
    `${msg.author.username} unfroze the channel`);
  delete frozen[channel.id];
  save();
  await send(msg.channel_id, '☀️ This channel is open again.');
}
