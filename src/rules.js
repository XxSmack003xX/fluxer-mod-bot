// Rules people accept with a reaction, and hiding the server until they do.
import { api, deleteMessage, reactionPath, reactors, send, sendBriefly, UserError } from './api.js';
import { bot, PREFIX } from './config.js';
import { askToConfirm } from './confirm.js';
import { has, isStaffRole, mergeOverwrite, P, requireAdmin, requireAssignableRole } from './members.js';
import { guildData, save, store } from './store.js';

const ACCEPT_EMOJI = '✅';
const MAX_RULES_LENGTH = 3800;
const DEFAULT_RULES = [
  '1. Be respectful. No harassment, hate speech or threats.',
  '2. No spam, scams or unwanted advertising.',
  '3. Keep content in the right channels.',
  "4. Don't share anyone's private information.",
  '5. Follow what the moderators ask.',
].join('\n');

const rulesEmbed = (text) => ({
  embeds: [{
    title: 'Server rules',
    description: `${text}\n\n**React with ${ACCEPT_EMOJI} below to accept the rules and unlock the server.**`,
    color: 0x4f7cff,
  }],
});

async function pickAcceptRole(guildId, requestedId) {
  if (requestedId) return requireAssignableRole(guildId, requestedId);
  const savedId = guildData(guildId).roleId;
  if (savedId) {
    const roles = await api('GET', `/guilds/${guildId}/roles`);
    if (roles.some((r) => r.id === savedId)) return requireAssignableRole(guildId, savedId);
  }
  return api('POST', `/guilds/${guildId}/roles`, { name: 'Member', permissions: String(P.VIEW_CHANNEL) });
}

async function setupRules(msg, args) {
  const requestedId = args.match(/^<@&(\d+)>$|^(\d{5,})$/)?.slice(1).find(Boolean);
  if (args && !requestedId) throw new UserError(`Usage: \`${PREFIX}rules setup\` or \`${PREFIX}rules setup @role\``);
  const guildId = msg.guild_id;
  const role = await pickAcceptRole(guildId, requestedId);
  const data = guildData(guildId);
  const old = { channelId: data.channelId, messageId: data.messageId };

  // Let everyone read this channel, and keep the bot able to work in it.
  const channel = await api('GET', `/channels/${msg.channel_id}`);
  await mergeOverwrite(channel, bot.user.id, 1, {
    allow: P.VIEW_CHANNEL | P.SEND_MESSAGES | P.READ_MESSAGE_HISTORY | P.ADD_REACTIONS | P.EMBED_LINKS | P.MANAGE_MESSAGES,
  });
  await mergeOverwrite(channel, guildId, 0, { allow: P.VIEW_CHANNEL | P.READ_MESSAGE_HISTORY });

  const posted = await send(channel.id, undefined, rulesEmbed(data.text ?? DEFAULT_RULES));
  Object.assign(data, { channelId: channel.id, messageId: posted.id, roleId: role.id });
  save();
  if (old.messageId) await deleteMessage(old.channelId, old.messageId).catch(() => {});

  let reactionWorks = true;
  try {
    await api('PUT', `${reactionPath(data, ACCEPT_EMOJI)}/@me`);
    // Reactions are enough, so make the rules channel read-only.
    await mergeOverwrite(channel, guildId, 0, {
      allow: P.VIEW_CHANNEL | P.READ_MESSAGE_HISTORY,
      deny: P.SEND_MESSAGES,
    });
  } catch (err) {
    reactionWorks = false;
    console.error('Could not finish the rules reaction:', err.message);
  }

  await deleteMessage(channel.id, msg.id).catch(() => {});
  await sendBriefly(channel.id,
    `Rules are live. Anyone who accepts gets **${role.name}**.\n` +
    (isStaffRole(role)
      ? `⚠️ **${role.name}** has moderator or admin permissions, so everyone who accepts gets those too.\n`
      : '') +
    (reactionWorks ? '' : `I couldn't add the ${ACCEPT_EMOJI} reaction, so members should type \`${PREFIX}accept\` here instead.\n`) +
    `Next: run \`${PREFIX}lock\` in a staff channel so new people only see this channel until they accept.\n` +
    '(This note disappears in 60 seconds.)', 60);
}

async function setRulesText(msg, text) {
  if (!text) throw new UserError(`Usage: \`${PREFIX}rules set <your rules>\` (line breaks are fine)`);
  if (text.length > MAX_RULES_LENGTH) throw new UserError(`Rules can be up to ${MAX_RULES_LENGTH} characters; yours are ${text.length}.`);
  const data = guildData(msg.guild_id);
  data.text = text;
  save();
  if (!data.messageId) {
    await send(msg.channel_id, `Saved. Run \`${PREFIX}rules setup\` in your rules channel to post them.`);
    return;
  }
  try {
    await api('PATCH', `/channels/${data.channelId}/messages/${data.messageId}`, rulesEmbed(text));
  } catch (err) {
    if (err.status !== 404) throw err;
    throw new UserError(`Saved, but the posted rules message is gone. Run \`${PREFIX}rules setup\` in your rules channel to post it again.`);
  }
  await send(msg.channel_id, 'Rules updated. People who already accepted keep their role.');
}

export async function rulesCommand(msg, args) {
  await requireAdmin(msg);
  const [, sub = '', rest = ''] = args.match(/^(\S+)\s*([\s\S]*)$/) ?? [];
  if (sub === 'setup') return setupRules(msg, rest.trim());
  if (sub === 'set') return setRulesText(msg, rest.trim());
  throw new UserError(`Usage: \`${PREFIX}rules set <text>\` or \`${PREFIX}rules setup [@role]\``);
}

async function acceptRules(guildId, userId) {
  const data = store[guildId];
  await api('PUT', `/guilds/${guildId}/members/${userId}/roles/${data.roleId}`);
  data.accepted[userId] = new Date().toISOString();
  save();
  console.log(`User ${userId} accepted the rules in server ${guildId}`);
}

export async function acceptCommand(msg) {
  if (!store[msg.guild_id]?.roleId) throw new UserError("Rules haven't been set up here yet.");
  await acceptRules(msg.guild_id, msg.author.id);
  await deleteMessage(msg.channel_id, msg.id).catch(() => {});
}

/** Handles anyone who reacted while the bot was offline. */
export async function catchUpRules(guildId) {
  const data = guildData(guildId);
  if (!data.messageId) return;
  for await (const user of reactors(data, ACCEPT_EMOJI)) {
    // Skip people already recorded: if a moderator took the role away, don't give it back here.
    if (user.bot || user.id === bot.user.id || data.accepted[user.id]) continue;
    await acceptRules(guildId, user.id).catch((err) => {
      if (err.status !== 404) console.error(err.message); // 404: they left
    });
  }
}

export async function onRulesReaction(guildId, messageId, userId, key) {
  if (guildData(guildId).messageId !== messageId || key !== ACCEPT_EMOJI) return;
  await acceptRules(guildId, userId);
}

/** If they come back they have to accept again. */
export async function forgetAcceptance(guildId, userId) {
  const data = guildData(guildId);
  if (!data.accepted[userId]) return;
  delete data.accepted[userId];
  save();
  if (data.messageId) await api('DELETE', `${reactionPath(data, ACCEPT_EMOJI)}/${userId}`).catch(() => {});
}

// Hiding the server.

async function setEveryoneCanView(guildId, visible) {
  const roles = await api('GET', `/guilds/${guildId}/roles`);
  const current = BigInt(roles.find((r) => r.id === guildId).permissions);
  const next = visible ? current | P.VIEW_CHANNEL : current & ~P.VIEW_CHANNEL;
  await api('PATCH', `/guilds/${guildId}/roles/${guildId}`, { permissions: String(next) });
}

export async function lockCommand(msg) {
  await requireAdmin(msg);
  const guildId = msg.guild_id;
  const data = store[guildId];
  if (!data?.messageId) throw new UserError(`Run \`${PREFIX}rules setup\` in your rules channel first.`);
  const roles = await api('GET', `/guilds/${guildId}/roles`);
  const role = roles.find((r) => r.id === data.roleId);
  if (!role) throw new UserError(`The accept role was deleted. Run \`${PREFIX}rules setup\` again.`);
  if (!(BigInt(role.permissions) & (P.VIEW_CHANNEL | P.ADMINISTRATOR))) {
    throw new UserError(`Turn on View Channels for **${role.name}** in Server Settings > Roles first, or people who accept still won't see anything.`);
  }

  await askToConfirm(msg,
    `This hides every channel except <#${data.channelId}> from anyone without **${role.name}**. ` +
    "Existing members and other bots are included, unless another of their roles has View Channels. " +
    `Undo it any time with \`${PREFIX}unlock\`.`,
    async () => {
      await setEveryoneCanView(guildId, false);
      const channels = await api('GET', `/guilds/${guildId}/channels`);
      const stillOpen = channels.filter((c) => c.id !== data.channelId &&
        c.permission_overwrites?.some((o) => o.id === guildId && has(BigInt(o.allow), P.VIEW_CHANNEL)));
      await send(msg.channel_id, '🔒 Locked. New people only see the rules until they accept.' +
        (stillOpen.length
          ? `\nStill visible to everyone because of their own channel settings: ${stillOpen.map((c) => `<#${c.id}>`).join(', ')}`
          : ''));
    });
}

export async function unlockCommand(msg) {
  await requireAdmin(msg);
  await setEveryoneCanView(msg.guild_id, true);
  await send(msg.channel_id, '🔓 Unlocked. Everyone can see the channels again without accepting the rules.');
}
