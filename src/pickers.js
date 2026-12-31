// Role pickers: people click an emoji to get a role, and can only have one from each picker.
import { api, deleteMessage, emojiKey, reactionPath, reactors, send, sendBriefly, UserError } from './api.js';
import { bot, PREFIX } from './config.js';
import { logAction } from './log.js';
import { isStaffRole, requireAdmin, requireAssignableRole } from './members.js';
import { guildData, save, store } from './store.js';

const MAX_OPTIONS = 20; // Fluxer's usual limit on different reactions per message

const USAGE = [
  'Write a title, then one line for each emoji and role:',
  '```',
  `${PREFIX}roles create Pick your color`,
  '🔴 @Red',
  '🔵 @Blue',
  '```',
].join('\n');

function parseOptions(args) {
  const pairs = [...args.matchAll(/(<a?:\w+:\d+>|[^\s<>]+)\s*<@&(\d+)>/g)];
  if (!pairs.length) throw new UserError(USAGE);
  const options = pairs.map(([, text, roleId]) => {
    const [, name, id] = text.match(/^<a?:(\w+):(\d+)>$/) ?? [];
    if (id) return { label: text, emoji: `${name}:${id}`, key: id, roleId };
    const emoji = text.replace(/[:=-]+$/, '');
    const isEmoji = /^[\p{Extended_Pictographic}\p{Emoji_Component}]+$/u.test(emoji) && !/^[\d#*]+$/.test(emoji);
    if (!isEmoji) throw new UserError(`\`${text}\` isn't an emoji.\n${USAGE}`);
    return { label: emoji, emoji, key: emojiKey({ name: emoji }), roleId };
  });
  if (options.length > MAX_OPTIONS) throw new UserError(`A picker can have up to ${MAX_OPTIONS} roles.`);
  if (new Set(options.map((o) => o.key)).size < options.length) throw new UserError('Use each emoji only once.');
  if (new Set(options.map((o) => o.roleId)).size < options.length) throw new UserError('Use each role only once.');
  return { title: args.slice(0, pairs[0].index).trim() || 'Pick a role', options };
}

async function createPicker(msg, args) {
  const { title, options } = parseOptions(args);
  if (title.length > 200) throw new UserError('Keep the title under 200 characters.');
  const staffRoles = [];
  for (const { roleId } of options) {
    const role = await requireAssignableRole(msg.guild_id, roleId);
    if (isStaffRole(role)) staffRoles.push(`**${role.name}**`);
  }

  const posted = await send(msg.channel_id, undefined, {
    embeds: [{
      title,
      description: `${options.map((o) => `${o.label} <@&${o.roleId}>`).join('\n')}\n\n` +
        'React to get a role. You can have one at a time: picking another swaps it, and removing your reaction gives it up.',
      color: 0x4f7cff,
    }],
  });
  const picker = { channelId: msg.channel_id, messageId: posted.id, title, options, picks: {} };
  for (const option of options) {
    try {
      await api('PUT', `${reactionPath(picker, option.emoji)}/@me`);
    } catch (err) {
      await deleteMessage(msg.channel_id, posted.id).catch(() => {});
      if (err.status === 403) throw err;
      console.error('Adding a reaction:', err.message);
      throw new UserError(`I couldn't react with ${option.label}. Try a different emoji.`);
    }
  }
  guildData(msg.guild_id).pickers.push(picker);
  save();
  await deleteMessage(msg.channel_id, msg.id).catch(() => {});
  if (staffRoles.length) {
    await sendBriefly(msg.channel_id,
      `⚠️ ${staffRoles.join(', ')} can moderate this server, and anyone who can react here can now pick it. ` +
      `Use \`${PREFIX}roles list\` and \`${PREFIX}roles delete\` if that isn't what you want. (This note disappears in 60 seconds.)`, 60);
  }
  await logAction(msg.guild_id, `🎭 <@${msg.author.id}> posted the role picker **${title}** in <#${msg.channel_id}>`);
}

export async function rolesCommand(msg, args) {
  await requireAdmin(msg);
  const [, sub = '', rest = ''] = args.match(/^(\S+)\s*([\s\S]*)$/) ?? [];
  const { pickers } = guildData(msg.guild_id);
  if (sub === 'create') return createPicker(msg, rest);
  if (sub === 'list') {
    const lines = pickers.map((p, i) => `**${i + 1}.** ${p.title}, in <#${p.channelId}> (${p.options.length} roles)`);
    return send(msg.channel_id, lines.join('\n') || `No role pickers yet.\n${USAGE}`);
  }
  if (sub === 'delete') {
    const picker = /^\d+$/.test(rest) && pickers[rest - 1];
    if (!picker) throw new UserError(`Usage: \`${PREFIX}roles delete 1\`. \`${PREFIX}roles list\` shows the numbers.`);
    pickers.splice(rest - 1, 1);
    save();
    await deleteMessage(picker.channelId, picker.messageId);
    return send(msg.channel_id, `Deleted the picker **${picker.title}**. People keep the roles they picked.`);
  }
  throw new UserError(`Usage: \`${PREFIX}roles create\`, \`${PREFIX}roles list\` or \`${PREFIX}roles delete <number>\`\n${USAGE}`);
}

// Fast clicking must not leave someone with two roles, so each person's clicks run one at a time.
const queues = new Map();
function inOrder(key, task) {
  const next = (queues.get(key) ?? Promise.resolve()).then(task);
  const settled = next.catch(() => {}).finally(() => {
    if (queues.get(key) === settled) queues.delete(key);
  });
  queues.set(key, settled);
  return next;
}

const rolePath = (guildId, userId, roleId) => `/guilds/${guildId}/members/${userId}/roles/${roleId}`;
const removeReaction = (picker, option, userId) =>
  api('DELETE', `${reactionPath(picker, option.emoji)}/${userId}`).catch(() => {});

async function pick(guildId, picker, userId, key) {
  const chosen = picker.options.find((o) => o.key === key);
  if (!chosen) return;
  const member = await api('GET', `/guilds/${guildId}/members/${userId}`);
  if (member.user?.bot) return;

  const previous = picker.options.find((o) => o.key === picker.picks[userId]);
  // Saved first, so taking back the old reaction below isn't mistaken for giving up the role.
  picker.picks[userId] = key;
  save();
  try {
    for (const { roleId } of picker.options) {
      if (roleId !== chosen.roleId && member.roles.includes(roleId)) {
        await api('DELETE', rolePath(guildId, userId, roleId), undefined, 'Role picker');
      }
    }
    if (!member.roles.includes(chosen.roleId)) {
      await api('PUT', rolePath(guildId, userId, chosen.roleId), undefined, 'Role picker');
    }
  } catch (err) {
    delete picker.picks[userId];
    save();
    await removeReaction(picker, chosen, userId); // so they can try again
    await logAction(guildId, `⚠️ I couldn't give <@${userId}> the role <@&${chosen.roleId}> from **${picker.title}**. Check that my role is above it.`);
    throw err;
  }
  if (previous && previous !== chosen) await removeReaction(picker, previous, userId);
}

async function unpick(guildId, picker, userId, key) {
  if (picker.picks[userId] !== key) return;
  delete picker.picks[userId];
  save();
  const option = picker.options.find((o) => o.key === key);
  await api('DELETE', rolePath(guildId, userId, option.roleId), undefined, 'Role picker');
}

const findPicker = (guildId, messageId) => guildData(guildId).pickers.find((p) => p.messageId === messageId);

export async function onPickerReaction(guildId, messageId, userId, key, added) {
  const picker = findPicker(guildId, messageId);
  if (!picker) return;
  await inOrder(`${messageId}:${userId}`, () => (added ? pick : unpick)(guildId, picker, userId, key));
}

/** Handles reactions added or removed while the bot was offline. */
export async function catchUpPickers(guildId) {
  for (const picker of guildData(guildId).pickers) {
    const reacted = new Map(); // userId -> emoji keys
    for (const option of picker.options) {
      for await (const user of reactors(picker, option.emoji)) {
        if (user.bot || user.id === bot.user.id) continue;
        reacted.set(user.id, [...(reacted.get(user.id) ?? []), option.key]);
      }
    }
    const run = (userId, task) => inOrder(`${picker.messageId}:${userId}`, task)
      .catch((err) => err.status !== 404 && console.error('Role picker:', err.message)); // 404: they left
    for (const [userId, key] of Object.entries(picker.picks)) {
      if (!reacted.get(userId)?.includes(key)) await run(userId, () => unpick(guildId, picker, userId, key));
    }
    for (const [userId, keys] of reacted) {
      const added = keys.filter((key) => key !== picker.picks[userId]);
      if (!added.length) continue;
      const chosen = added.at(-1);
      await run(userId, () => pick(guildId, picker, userId, chosen));
      for (const option of picker.options) {
        if (added.includes(option.key) && option.key !== chosen) await removeReaction(picker, option, userId);
      }
    }
  }
}

export async function forgetPicks(guildId, userId) {
  for (const picker of guildData(guildId).pickers) {
    const option = picker.options.find((o) => o.key === picker.picks[userId]);
    if (!option) continue;
    delete picker.picks[userId];
    save();
    await removeReaction(picker, option, userId);
  }
}

/** Forgets pickers whose message was deleted by hand. */
export function onMessagesDeleted(messageIds) {
  for (const data of Object.values(store)) {
    const left = (data.pickers ?? []).filter((p) => !messageIds.includes(p.messageId));
    if (left.length === (data.pickers ?? []).length) continue;
    data.pickers = left;
    save();
  }
}
