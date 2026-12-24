// Fluxer moderation bot: message clearing + rules acceptance.
// Needs Node.js 22.9 or newer. No packages to install.
import fs from 'node:fs';

const TOKEN = (process.env.FLUXER_BOT_TOKEN ?? '').trim().replace(/^Bot\s+/i, '');
const FLUXER_URL = (process.env.FLUXER_URL ?? '').trim().replace(/\/+$/, '');
const PREFIX = process.env.PREFIX?.trim() || '!';
const DATA_DIR = process.env.DATA_DIR || `${import.meta.dirname}/data`;
const DATA_FILE = `${DATA_DIR}/rules.json`;
let API; // found through FLUXER_URL at startup

const ACCEPT_EMOJI = '✅';
const CONFIRM_MS = 30_000;
const MAX_RULES_LENGTH = 3800;
const DEFAULT_RULES = [
  '1. Be respectful. No harassment, hate speech or threats.',
  '2. No spam, scams or unwanted advertising.',
  '3. Keep content in the right channels.',
  "4. Don't share anyone's private information.",
  '5. Follow what the moderators ask.',
].join('\n');

// ---------------------------------------------------------------- permissions

const P = {
  KICK_MEMBERS: 1n << 1n,
  BAN_MEMBERS: 1n << 2n,
  ADMINISTRATOR: 1n << 3n,
  MANAGE_CHANNELS: 1n << 4n,
  MANAGE_GUILD: 1n << 5n,
  ADD_REACTIONS: 1n << 6n,
  VIEW_CHANNEL: 1n << 10n,
  SEND_MESSAGES: 1n << 11n,
  MANAGE_MESSAGES: 1n << 13n,
  EMBED_LINKS: 1n << 14n,
  READ_MESSAGE_HISTORY: 1n << 16n,
  MENTION_EVERYONE: 1n << 17n,
  MANAGE_NICKNAMES: 1n << 27n,
  MANAGE_ROLES: 1n << 28n,
  MANAGE_WEBHOOKS: 1n << 29n,
  MANAGE_EXPRESSIONS: 1n << 30n,
  MODERATE_MEMBERS: 1n << 40n,
};
const ALL_PERMS = (1n << 64n) - 1n;
const CLEAR_PERMS = P.VIEW_CHANNEL | P.READ_MESSAGE_HISTORY | P.MANAGE_MESSAGES;
// A role anyone can get by accepting the rules must never carry any of these.
const STAFF_PERMS =
  P.KICK_MEMBERS | P.BAN_MEMBERS | P.ADMINISTRATOR | P.MANAGE_CHANNELS | P.MANAGE_GUILD |
  P.MANAGE_MESSAGES | P.MENTION_EVERYONE | P.MANAGE_NICKNAMES | P.MANAGE_ROLES |
  P.MANAGE_WEBHOOKS | P.MANAGE_EXPRESSIONS | P.MODERATE_MEMBERS;

const has = (perms, wanted) => (perms & wanted) === wanted;

/** Loads a member's permissions; returns a function giving them for one channel (or server-wide). */
async function loadPermissions(guildId, userId) {
  const [guild, member, roles] = await Promise.all([
    api('GET', `/guilds/${guildId}`),
    api('GET', `/guilds/${guildId}/members/${userId}`),
    api('GET', `/guilds/${guildId}/roles`),
  ]);
  if (guild.owner_id === userId) return () => ALL_PERMS;

  const memberRoles = new Set(member.roles);
  let base = 0n;
  for (const role of roles) {
    if (role.id === guildId || memberRoles.has(role.id)) base |= BigInt(role.permissions);
  }
  if (has(base, P.ADMINISTRATOR)) return () => ALL_PERMS;

  return (channel) => {
    if (!channel) return base;
    const overwrites = channel.permission_overwrites ?? [];
    let perms = base;
    const apply = (list) => {
      let allow = 0n;
      let deny = 0n;
      for (const o of list) {
        allow |= BigInt(o.allow);
        deny |= BigInt(o.deny);
      }
      perms = (perms & ~deny) | allow;
    };
    apply(overwrites.filter((o) => o.id === guildId));
    apply(overwrites.filter((o) => o.type === 0 && memberRoles.has(o.id)));
    apply(overwrites.filter((o) => o.type === 1 && o.id === userId));
    return perms;
  };
}

// ----------------------------------------------------------------- HTTP client

class ApiError extends Error {
  constructor(status, code, message, route) {
    super(`${route} failed: ${status} ${code ?? ''} ${message ?? ''}`.trim());
    this.status = status;
    this.code = code;
  }
}

/** Mistakes by the person using a command; the text is shown to them as is. */
class UserError extends Error {}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(method, path, body) {
  const route = `${method} ${path}`;
  for (let failures = 0; ; ) {
    let res;
    try {
      res = await fetch(API + path, {
        method,
        redirect: 'manual', // never forward the token to another host
        signal: AbortSignal.timeout(30_000),
        headers: {
          Authorization: `Bot ${TOKEN}`,
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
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

const send = (channelId, content, extra = {}) =>
  api('POST', `/channels/${channelId}/messages`, {
    content: content?.slice(0, 2000),
    allowed_mentions: { parse: [] },
    ...extra,
  });

const deleteMessage = (channelId, messageId) =>
  api('DELETE', `/channels/${channelId}/messages/${messageId}`).catch((err) => {
    if (err.status !== 404) throw err; // already gone is fine
  });

const reactionPath = (rules) =>
  `/channels/${rules.channelId}/messages/${rules.messageId}/reactions/${encodeURIComponent(ACCEPT_EMOJI)}`;

// --------------------------------------------------------------------- storage

const store = fs.existsSync(DATA_FILE) ? JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) : {};

/** store[guildId] = { text, channelId, messageId, roleId, accepted: { userId: ISO date } } */
function guildData(guildId) {
  return (store[guildId] ??= { text: DEFAULT_RULES, accepted: {} });
}

function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(`${DATA_FILE}.tmp`, JSON.stringify(store, null, 2));
  fs.renameSync(`${DATA_FILE}.tmp`, DATA_FILE);
}

// -------------------------------------------------------------- confirmations

const pending = new Map(); // "channel:user" -> { run, timer }

async function askToConfirm(msg, warning, run) {
  const key = `${msg.channel_id}:${msg.author.id}`;
  clearTimeout(pending.get(key)?.timer);
  const timer = setTimeout(() => pending.delete(key), CONFIRM_MS);
  pending.set(key, { run, timer });
  await send(msg.channel_id,
    `⚠️ ${warning}\nType \`${PREFIX}confirm\` within ${CONFIRM_MS / 1000} seconds to go ahead.`);
}

async function confirm(msg) {
  const key = `${msg.channel_id}:${msg.author.id}`;
  const entry = pending.get(key);
  if (!entry) throw new UserError('Nothing of yours is waiting to be confirmed here.');
  clearTimeout(entry.timer);
  pending.delete(key);
  await entry.run(msg);
}

// ------------------------------------------------------------ clearing messages

const jobs = new Map(); // guildId -> { stopped }
const THREAD_TYPES = new Set([10, 11, 12]);
const MESSAGE_CHANNEL_TYPES = new Set([0, 2, 5]); // text, voice (has chat), announcement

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
async function clearChannel({ guildId, channelId, userId, upToId, job }) {
  let before = String(BigInt(upToId) + 1n);
  while (!job.stopped) {
    const page = await api('GET', `/channels/${channelId}/messages?limit=100&before=${before}`);
    if (page.length === 0) return;
    before = page.reduce((min, m) => (BigInt(m.id) < BigInt(min) ? m.id : min), page[0].id);

    const rulesMessageId = store[guildId]?.messageId;
    const ids = page
      .filter((m) => m.id !== rulesMessageId && (!userId || m.author.id === userId))
      .map((m) => m.id);
    if (ids.length === 0) continue;
    await deleteBatch(channelId, ids);
    job.deleted += ids.length;
  }
}

async function runClear(msg, channels, userId) {
  const guildId = msg.guild_id;
  if (jobs.has(guildId)) throw new UserError(`A clear is already running. Use \`${PREFIX}stop\` to stop it.`);
  const job = { stopped: false, deleted: 0 };
  jobs.set(guildId, job);
  const failed = [];
  try {
    for (const channel of channels) {
      if (job.stopped) break;
      try {
        await clearChannel({ guildId, channelId: channel.id, userId, upToId: msg.id, job });
      } catch (err) {
        console.error(`Clear failed in #${channel.name}:`, err.message);
        failed.push(`<#${channel.id}>`);
      }
    }
  } finally {
    jobs.delete(guildId);
  }
  const count = `${job.deleted} message${job.deleted === 1 ? '' : 's'}`;
  let text = job.stopped ? `🛑 Stopped after deleting ${count}.` : `🧹 Deleted ${count}.`;
  if (failed.length) {
    text += `\nCouldn't finish in ${failed.join(', ')}. Check that I have View Channel, Read Message History and Manage Messages there.`;
  }
  await send(msg.channel_id, text);
}

async function clearCommand(msg, args) {
  const usage = `Usage: \`${PREFIX}clear all\` or \`${PREFIX}clear @user\`. Add \`server\` at the end to cover every channel.`;
  const [target, scope, ...rest] = args.split(/\s+/).filter(Boolean);
  const everyone = target?.toLowerCase() === 'all';
  const userId = everyone ? null : target?.match(/^(?:<@!?(\d+)>|(\d{5,}))$/)?.slice(1).find(Boolean);
  if ((!everyone && !userId) || rest.length || (scope && scope.toLowerCase() !== 'server')) throw new UserError(usage);

  const permissions = await loadPermissions(msg.guild_id, msg.author.id);
  let channels;
  let where;
  if (scope) {
    if (everyone && !has(permissions(), P.ADMINISTRATOR)) {
      throw new UserError('Only administrators can clear every message in the server.');
    }
    const all = await api('GET', `/guilds/${msg.guild_id}/channels`);
    channels = all.filter((c) => MESSAGE_CHANNEL_TYPES.has(c.type) && has(permissions(c), CLEAR_PERMS));
    if (!channels.length) throw new UserError('You need the Manage Messages permission to do that.');
    where = `${channels.length} channel${channels.length === 1 ? '' : 's'} across this server`;
  } else {
    const channel = await api('GET', `/channels/${msg.channel_id}`);
    // Threads have no permissions of their own; the parent channel's apply.
    const source = THREAD_TYPES.has(channel.type) ? await api('GET', `/channels/${channel.parent_id}`) : channel;
    if (!has(permissions(source), CLEAR_PERMS)) {
      throw new UserError('You need the Manage Messages permission to do that.');
    }
    channels = [channel];
    where = 'this channel';
  }

  const whose = everyone ? '**ALL messages**' : `all messages from <@${userId}>`;
  await askToConfirm(msg, `This permanently deletes ${whose} in ${where}. It cannot be undone.`,
    (confirmMsg) => runClear(confirmMsg, channels, userId));
}

async function stopCommand(msg) {
  const permissions = await loadPermissions(msg.guild_id, msg.author.id);
  const channel = await api('GET', `/channels/${msg.channel_id}`);
  if (!has(permissions(channel), P.MANAGE_MESSAGES)) {
    throw new UserError('You need the Manage Messages permission to do that.');
  }
  const job = jobs.get(msg.guild_id);
  if (!job) throw new UserError('Nothing is running.');
  job.stopped = true;
}

// ------------------------------------------------------------- rules acceptance

async function requireAdmin(msg) {
  const permissions = await loadPermissions(msg.guild_id, msg.author.id);
  if (!has(permissions(), P.ADMINISTRATOR)) throw new UserError('Only administrators can do that.');
}

const rulesEmbed = (text) => ({
  embeds: [{
    title: 'Server rules',
    description: `${text}\n\n**React with ${ACCEPT_EMOJI} below to accept the rules and unlock the server.**`,
    color: 0x4f7cff,
  }],
});

/** Adds to a channel overwrite without losing what is already set there. */
async function mergeOverwrite(channel, id, type, { allow = 0n, deny = 0n }) {
  const current = (channel.permission_overwrites ?? []).find((o) => o.id === id);
  await api('PUT', `/channels/${channel.id}/permissions/${id}`, {
    type,
    allow: String((BigInt(current?.allow ?? 0) & ~deny) | allow),
    deny: String((BigInt(current?.deny ?? 0) & ~allow) | deny),
  });
}

async function pickAcceptRole(guildId, requestedId) {
  const roles = await api('GET', `/guilds/${guildId}/roles`);
  const savedId = store[guildId]?.roleId;
  const role = roles.find((r) => r.id === (requestedId ?? savedId));
  if (requestedId && (!role || role.id === guildId)) throw new UserError("I can't find that role.");
  if (!role) {
    return api('POST', `/guilds/${guildId}/roles`, { name: 'Member', permissions: String(P.VIEW_CHANNEL) });
  }

  if (BigInt(role.permissions) & STAFF_PERMS) {
    throw new UserError(`**${role.name}** has moderator permissions, so I won't hand it out to everyone who accepts the rules. Pick another role.`);
  }
  const me = await api('GET', `/guilds/${guildId}/members/${botUser.id}`);
  const myTop = Math.max(0, ...roles.filter((r) => me.roles.includes(r.id)).map((r) => r.position));
  if (role.position >= myTop) {
    throw new UserError(`Move my role above **${role.name}** in Server Settings > Roles, then try again.`);
  }
  return role;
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
  await mergeOverwrite(channel, botUser.id, 1, {
    allow: P.VIEW_CHANNEL | P.SEND_MESSAGES | P.READ_MESSAGE_HISTORY | P.ADD_REACTIONS | P.EMBED_LINKS | P.MANAGE_MESSAGES,
  });
  await mergeOverwrite(channel, guildId, 0, { allow: P.VIEW_CHANNEL | P.READ_MESSAGE_HISTORY });

  const posted = await send(channel.id, undefined, rulesEmbed(data.text));
  Object.assign(data, { channelId: channel.id, messageId: posted.id, roleId: role.id });
  save();
  if (old.messageId) await deleteMessage(old.channelId, old.messageId).catch(() => {});

  let reactionWorks = true;
  try {
    await api('PUT', `${reactionPath(data)}/@me`);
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
  const note = await send(channel.id,
    `Rules are live. Anyone who accepts gets **${role.name}**.\n` +
    (reactionWorks ? '' : `I couldn't add the ${ACCEPT_EMOJI} reaction, so members should type \`${PREFIX}accept\` here instead.\n`) +
    `Next: run \`${PREFIX}lock\` in a staff channel so new people only see this channel until they accept.\n` +
    '(This note disappears in 60 seconds.)');
  setTimeout(() => deleteMessage(channel.id, note.id).catch(() => {}), 60_000).unref();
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

async function rulesCommand(msg, args) {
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

async function acceptCommand(msg) {
  if (!store[msg.guild_id]?.roleId) throw new UserError("Rules haven't been set up here yet.");
  await acceptRules(msg.guild_id, msg.author.id);
  await deleteMessage(msg.channel_id, msg.id).catch(() => {});
}

/** Handles anyone who reacted while the bot was offline. */
async function catchUpReactions(guildId) {
  const data = store[guildId];
  if (!data?.messageId) return;
  let after = '';
  for (;;) {
    const page = await api('GET', `${reactionPath(data)}?limit=100${after && `&after=${after}`}`);
    const users = Array.isArray(page) ? page : page?.users ?? [];
    for (const user of users) {
      // Skip people already recorded: if a moderator took the role away, don't give it back here.
      if (user.bot || user.id === botUser.id || data.accepted[user.id]) continue;
      await acceptRules(guildId, user.id).catch((err) => {
        if (err.status !== 404) console.error(err.message); // 404: they left
      });
    }
    const last = users.at(-1)?.id;
    if (users.length < 100 || last === after) return;
    after = last;
  }
}

const catchUp = (guildId) =>
  catchUpReactions(guildId).catch((err) => console.error('Checking rules reactions:', err.message));

async function onReactions(messageId, reactions) {
  const guildId = Object.keys(store).find((id) => store[id].messageId === messageId);
  if (!guildId) return;
  for (const { user_id: userId, emoji, member } of reactions) {
    if (userId === botUser.id || member?.user?.bot) continue;
    if (emoji?.name?.replace(/\uFE0F/g, '') !== ACCEPT_EMOJI) continue;
    await acceptRules(guildId, userId).catch((err) => console.error('Could not give the role:', err.message));
  }
}

async function onMemberLeave(d) {
  const data = store[d.guild_id];
  const userId = d.user?.id;
  if (!data?.accepted[userId]) return;
  // If they come back they have to accept again.
  delete data.accepted[userId];
  save();
  if (data.messageId) await api('DELETE', `${reactionPath(data)}/${userId}`).catch(() => {});
}

// ---------------------------------------------------------------- lock / unlock

async function setEveryoneCanView(guildId, visible) {
  const roles = await api('GET', `/guilds/${guildId}/roles`);
  const current = BigInt(roles.find((r) => r.id === guildId).permissions);
  const next = visible ? current | P.VIEW_CHANNEL : current & ~P.VIEW_CHANNEL;
  await api('PATCH', `/guilds/${guildId}/roles/${guildId}`, { permissions: String(next) });
}

async function lockCommand(msg) {
  await requireAdmin(msg);
  const guildId = msg.guild_id;
  const data = store[guildId];
  if (!data?.messageId) throw new UserError(`Run \`${PREFIX}rules setup\` in your rules channel first.`);
  const roles = await api('GET', `/guilds/${guildId}/roles`);
  const role = roles.find((r) => r.id === data.roleId);
  if (!role) throw new UserError(`The accept role was deleted. Run \`${PREFIX}rules setup\` again.`);
  if (!has(BigInt(role.permissions), P.VIEW_CHANNEL)) {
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

async function unlockCommand(msg) {
  await requireAdmin(msg);
  await setEveryoneCanView(msg.guild_id, true);
  await send(msg.channel_id, '🔓 Unlocked. Everyone can see the channels again without accepting the rules.');
}

// -------------------------------------------------------------------- commands

const helpCommand = (msg) => send(msg.channel_id, [
  '**Clearing messages** (Manage Messages)',
  `\`${PREFIX}clear all\` - every message in this channel`,
  `\`${PREFIX}clear @user\` - one person's messages in this channel (a user ID works too)`,
  `\`${PREFIX}clear all server\` - every message in the server (administrators only)`,
  `\`${PREFIX}clear @user server\` - one person's messages in every channel`,
  `\`${PREFIX}stop\` - stop a clear that is running`,
  '',
  '**Rules** (administrators)',
  `\`${PREFIX}rules set <text>\` - write or change the rules`,
  `\`${PREFIX}rules setup [@role]\` - post the rules in this channel`,
  `\`${PREFIX}lock\` / \`${PREFIX}unlock\` - hide or show the server to people who haven't accepted`,
  '',
  `\`${PREFIX}accept\` - accept the rules without using the reaction`,
].join('\n'));

const commands = {
  help: helpCommand,
  clear: clearCommand,
  confirm,
  stop: stopCommand,
  rules: rulesCommand,
  accept: acceptCommand,
  lock: lockCommand,
  unlock: unlockCommand,
};

async function onMessage(msg) {
  if (!msg.guild_id || msg.author.bot || msg.webhook_id || !msg.content?.startsWith(PREFIX)) return;
  const [, name, args] = msg.content.slice(PREFIX.length).match(/^(\S+)\s*([\s\S]*)$/) ?? [];
  const key = name?.toLowerCase();
  if (!Object.hasOwn(commands, key ?? '')) return;
  try {
    await commands[key](msg, args.trim());
  } catch (err) {
    let text = 'Something went wrong. The details are in the bot console.';
    if (err instanceof UserError) text = err.message;
    else {
      console.error(`${PREFIX}${key}:`, err.message);
      if (err.status === 403) {
        text = "Fluxer says I'm not allowed to do that. Check my permissions, and that my role is above the role I'm managing.";
      }
    }
    await send(msg.channel_id, `❌ ${text}`).catch((e) => console.error(e.message));
  }
}

// --------------------------------------------------------------------- gateway

let botUser = null;
const session = { id: null, seq: null };
let attempts = 0;

const FATAL_CLOSE = {
  4004: 'the bot token is wrong. Check FLUXER_BOT_TOKEN.',
  4010: 'invalid shard.',
  4011: 'this bot is in too many servers to run without sharding.',
  4012: 'the gateway version is not supported any more.',
};

function handleEvent(type, d) {
  switch (type) {
    case 'READY':
      botUser = d.user;
      session.id = d.session_id;
      attempts = 0;
      console.log(`Online as ${botUser.username}. Type ${PREFIX}help in your server.`);
      for (const guildId of Object.keys(store)) catchUp(guildId);
      return;
    case 'RESUMED':
      attempts = 0;
      return;
    case 'MESSAGE_CREATE':
      return onMessage(d);
    case 'MESSAGE_REACTION_ADD':
      return onReactions(d.message_id, [d]);
    case 'MESSAGE_REACTION_ADD_MANY': // Fluxer can bundle quick reactions into one event
      return onReactions(d.message_id, d.reactions);
    case 'GUILD_MEMBER_REMOVE':
      return onMemberLeave(d);
  }
}

function connect(gatewayUrl) {
  const url = new URL(gatewayUrl);
  url.searchParams.set('v', '1');
  url.searchParams.set('encoding', 'json');
  const ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';
  let heartbeat;
  let acked = true;
  let finished = false;

  const sendOp = (op, d) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ op, d }));
  const beat = () => sendOp(1, session.seq);
  const identify = () => sendOp(2, {
    token: TOKEN,
    properties: { os: process.platform, browser: 'fluxer-mod-bot', device: 'fluxer-mod-bot' },
    ignored_events: ['TYPING_START', 'PRESENCE_UPDATE'],
  });

  const finish = (code, reason) => {
    if (finished) return;
    finished = true;
    clearInterval(heartbeat);
    if (FATAL_CLOSE[code]) {
      console.error(`Fluxer refused the connection: ${FATAL_CLOSE[code]}`);
      process.exit(1);
    }
    const delay = Math.min(1000 * 2 ** attempts++, 60_000);
    console.log(`Disconnected (${code} ${reason || 'no reason'}). Reconnecting in ${delay / 1000}s.`);
    setTimeout(() => connect(gatewayUrl), delay);
  };
  const drop = (reason) => {
    finish(4000, reason);
    ws.close(4000);
  };

  ws.addEventListener('message', ({ data }) => {
    if (finished) return;
    const { op, d, s, t } = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data));
    if (op === 0) {
      session.seq = s;
      Promise.resolve(handleEvent(t, d)).catch((err) => console.error(`${t}:`, err.message));
    } else if (op === 1) {
      beat();
    } else if (op === 7) {
      drop('Fluxer asked to reconnect');
    } else if (op === 9) {
      if (d) return drop('session interrupted');
      session.id = session.seq = null;
      setTimeout(identify, 2000);
    } else if (op === 10) {
      heartbeat = setInterval(() => {
        if (!acked) return drop('no heartbeat reply');
        acked = false;
        beat();
      }, d.heartbeat_interval);
      if (session.id) sendOp(6, { token: TOKEN, session_id: session.id, seq: session.seq });
      else identify();
    } else if (op === 11) {
      acked = true;
    }
  });
  ws.addEventListener('close', ({ code, reason }) => finish(code, reason));
  ws.addEventListener('error', () => finish(1006, 'network error'));
}

// ----------------------------------------------------------------------- start

if (!FLUXER_URL || !TOKEN) {
  console.error('Set FLUXER_URL and FLUXER_BOT_TOKEN first. The README shows where.');
  process.exit(1);
}
try {
  save(); // stop now, not after people have accepted, if the data folder can't be written to
} catch (err) {
  console.error(`Can't write to the data folder ${DATA_DIR}: ${err.message}`);
  process.exit(1);
}
try {
  const res = await fetch(`${FLUXER_URL}/.well-known/fluxer`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${FLUXER_URL}/.well-known/fluxer answered ${res.status}`);
  const { endpoints } = await res.json();
  API = `${endpoints.api.replace(/\/+$/, '').replace(/\/v1$/, '')}/v1`;
  const { url } = await api('GET', '/gateway/bot');
  connect(url);
} catch (err) {
  console.error(err.status === 401
    ? 'Fluxer rejected the bot token. It must come from your own server. Check FLUXER_BOT_TOKEN.'
    : `Could not reach the Fluxer server at ${FLUXER_URL}: ${err.cause?.message ?? err.message}`);
  process.exit(1); // Docker starts it again
}
