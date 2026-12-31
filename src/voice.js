// Microphones, cameras and disconnecting people from voice.
import { api, send, UserError } from './api.js';
import { PREFIX } from './config.js';
import { announce } from './log.js';
import { mergeOverwrite, P, requireAuthorityOver } from './members.js';
import { requireTarget } from './parse.js';
import { guildData, save } from './store.js';

const VOICE_TYPES = new Set([2, 13]); // voice, stage

async function changeVoice(msg, id, body) {
  try {
    await api('PATCH', `/guilds/${msg.guild_id}/members/${id}`, body, `${msg.author.username} used the bot`);
  } catch (err) {
    if (err.code === 'USER_NOT_IN_VOICE') throw new UserError("They aren't in a voice channel.");
    throw err;
  }
}

export async function muteCommand(msg, args) {
  const { id, rest } = requireTarget(args, `\`${PREFIX}mute @user [reason]\``);
  await requireAuthorityOver(msg, id, P.MUTE_MEMBERS, 'Mute Members');
  await changeVoice(msg, id, { mute: true });
  await announce(msg, `🔇 <@${id}>'s microphone is muted.`, rest);
}

export async function unmuteCommand(msg, args) {
  const { id, rest } = requireTarget(args, `\`${PREFIX}unmute @user\``);
  await requireAuthorityOver(msg, id, P.MUTE_MEMBERS, 'Mute Members');
  await changeVoice(msg, id, { mute: false });
  await announce(msg, `🎙️ <@${id}>'s microphone is unmuted.`, rest);
}

export async function disconnectCommand(msg, args) {
  const { id, rest } = requireTarget(args, `\`${PREFIX}disconnect @user [reason]\``);
  await requireAuthorityOver(msg, id, P.MOVE_MEMBERS, 'Move Members');
  await changeVoice(msg, id, { channel_id: null });
  await announce(msg, `📴 <@${id}> was disconnected from voice.`, rest);
}

/*
 * Fluxer has no "turn off camera" switch. Cameras and screen sharing both need
 * the Stream permission, and losing it stops them at once, so turning a camera
 * off means denying Stream to that person in every voice channel.
 */

const allowsStream = (channel, userId) =>
  (channel.permission_overwrites ?? []).some((o) => o.id === userId && BigInt(o.allow) & P.STREAM);

async function voiceChannels(guildId) {
  return (await api('GET', `/guilds/${guildId}/channels`)).filter((c) => VOICE_TYPES.has(c.type));
}

/** Runs `change` on every channel and returns the ones that failed; throws if all of them did. */
async function forEachChannel(channels, change) {
  const failed = [];
  let lastError;
  for (const channel of channels) {
    try {
      await change(channel);
    } catch (err) {
      lastError = err;
      failed.push(`<#${channel.id}>`);
      console.error(`Camera setting in #${channel.name}:`, err.message);
    }
  }
  if (failed.length && failed.length === channels.length) throw lastError;
  return failed;
}

const denyCamera = (channel, userId) =>
  mergeOverwrite(channel, userId, 1, { deny: P.STREAM }, 'Camera turned off by a moderator');

export async function cameraCommand(msg, args) {
  const usage = `\`${PREFIX}cam off @user [reason]\` or \`${PREFIX}cam on @user\``;
  const [, state, others = ''] = args.match(/^(on|off)\s+([\s\S]+)$/i) ?? [];
  if (!state) throw new UserError(`Usage: ${usage}`);
  const { id, rest } = requireTarget(others, usage);
  const target = await requireAuthorityOver(msg, id, P.MUTE_MEMBERS, 'Mute Members');
  const { cameraOff } = guildData(msg.guild_id);
  const channels = await voiceChannels(msg.guild_id);
  let failed;

  if (state.toLowerCase() === 'off') {
    if (target.isAdmin) throw new UserError("Administrators ignore channel permissions, so their camera can't be turned off.");
    const allowedBefore = cameraOff[id] ?? channels.filter((c) => allowsStream(c, id)).map((c) => c.id);
    failed = await forEachChannel(channels, (c) => denyCamera(c, id));
    cameraOff[id] = allowedBefore;
    save();
    await announce(msg, `📷 <@${id}>'s camera and screen sharing are turned off.`, rest);
  } else {
    if (!cameraOff[id]) throw new UserError("Their camera isn't turned off.");
    failed = await forEachChannel(channels, (c) =>
      mergeOverwrite(c, id, 1, cameraOff[id].includes(c.id) ? { allow: P.STREAM } : { clear: P.STREAM },
        'Camera turned back on by a moderator'));
    // If a channel failed, stay "off" so the command can be tried again.
    if (!failed.length) delete cameraOff[id];
    save();
    await announce(msg, `📹 <@${id}> can use their camera and screen sharing again.`, rest);
  }
  if (failed.length) {
    await send(msg.channel_id, `⚠️ That didn't work in ${failed.join(', ')}. Check that I have Manage Roles and Stream there, then try again.`);
  }
}

/** A new voice channel starts without the settings that keep cameras off. */
export async function onChannelCreate(channel) {
  if (!VOICE_TYPES.has(channel.type) || !channel.guild_id) return;
  for (const userId of Object.keys(guildData(channel.guild_id).cameraOff)) {
    // Read it again each time, since it changes with every person.
    await denyCamera(await api('GET', `/channels/${channel.id}`), userId);
  }
}

/** Leaving and coming back doesn't turn a camera back on. */
export async function onRejoin(guildId, userId) {
  if (!guildData(guildId).cameraOff[userId]) return;
  await forEachChannel(await voiceChannels(guildId), (c) => denyCamera(c, userId));
}
