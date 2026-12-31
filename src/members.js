// Who is allowed to do what, and to whom.
import { api, UserError } from './api.js';
import { bot } from './config.js';

export const P = {
  KICK_MEMBERS: 1n << 1n,
  BAN_MEMBERS: 1n << 2n,
  ADMINISTRATOR: 1n << 3n,
  MANAGE_CHANNELS: 1n << 4n,
  MANAGE_GUILD: 1n << 5n,
  ADD_REACTIONS: 1n << 6n,
  STREAM: 1n << 9n, // camera and screen sharing
  VIEW_CHANNEL: 1n << 10n,
  SEND_MESSAGES: 1n << 11n,
  MANAGE_MESSAGES: 1n << 13n,
  EMBED_LINKS: 1n << 14n,
  READ_MESSAGE_HISTORY: 1n << 16n,
  MENTION_EVERYONE: 1n << 17n,
  MUTE_MEMBERS: 1n << 22n,
  DEAFEN_MEMBERS: 1n << 23n,
  MOVE_MEMBERS: 1n << 24n,
  MANAGE_NICKNAMES: 1n << 27n,
  MANAGE_ROLES: 1n << 28n,
  MANAGE_WEBHOOKS: 1n << 29n,
  MANAGE_EXPRESSIONS: 1n << 30n,
  MODERATE_MEMBERS: 1n << 40n,
};
const ALL_PERMS = (1n << 64n) - 1n;
// Handing out a role with any of these gets a warning.
export const STAFF_PERMS =
  P.KICK_MEMBERS | P.BAN_MEMBERS | P.ADMINISTRATOR | P.MANAGE_CHANNELS | P.MANAGE_GUILD |
  P.MANAGE_MESSAGES | P.MENTION_EVERYONE | P.MANAGE_NICKNAMES | P.MANAGE_ROLES |
  P.MANAGE_WEBHOOKS | P.MANAGE_EXPRESSIONS | P.MODERATE_MEMBERS |
  P.MUTE_MEMBERS | P.DEAFEN_MEMBERS | P.MOVE_MEMBERS;

export const has = (perms, wanted) => (perms & wanted) === wanted;

/** Someone's roles and permissions in a server, or null if they aren't in it. */
export async function loadMember(guildId, userId) {
  const [guild, roles, member] = await Promise.all([
    api('GET', `/guilds/${guildId}`),
    api('GET', `/guilds/${guildId}/roles`),
    api('GET', `/guilds/${guildId}/members/${userId}`).catch((err) => {
      if (err.status === 404) return null;
      throw err;
    }),
  ]);
  if (!member) return null;

  const isOwner = guild.owner_id === userId;
  const held = new Set(member.roles);
  const mine = roles.filter((r) => r.id === guildId || held.has(r.id));
  const base = mine.reduce((sum, r) => sum | BigInt(r.permissions), 0n);
  const isAdmin = isOwner || has(base, P.ADMINISTRATOR);

  /** Permissions in one channel, or server-wide without one. */
  const permissions = (channel) => {
    if (isAdmin) return ALL_PERMS;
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
    apply(overwrites.filter((o) => o.type === 0 && held.has(o.id)));
    apply(overwrites.filter((o) => o.type === 1 && o.id === userId));
    return perms;
  };

  return {
    member,
    roles,
    isOwner,
    isAdmin,
    permissions,
    top: isOwner ? Infinity : Math.max(0, ...mine.map((r) => r.position)),
  };
}

export async function requirePermission(msg, permission, label, channel) {
  const me = await loadMember(msg.guild_id, msg.author.id);
  if (!me || !has(me.permissions(channel), permission)) {
    throw new UserError(`You need the ${label} permission to do that.`);
  }
  return me;
}

export async function requireAdmin(msg) {
  const me = await loadMember(msg.guild_id, msg.author.id);
  if (!me?.isAdmin) throw new UserError('Only administrators can do that.');
}

/**
 * Checks that the person using a command may act on someone else. Returns the
 * other member, or null when they aren't in the server and `absentOk` is set.
 */
export async function requireAuthorityOver(msg, targetId, permission, label, { absentOk = false, botMustOutrank = false } = {}) {
  const me = await requirePermission(msg, permission, label);
  if (targetId === msg.author.id) throw new UserError("You can't use that on yourself.");
  if (targetId === bot.user.id) throw new UserError("I can't use that on myself.");
  const target = await loadMember(msg.guild_id, targetId);
  if (!target) {
    if (absentOk) return null;
    throw new UserError("They aren't in this server.");
  }
  if (target.isOwner) throw new UserError("That's the server owner, so nobody can do that to them.");
  if (target.top >= me.top) throw new UserError('Their highest role is the same as yours or above it.');
  if (botMustOutrank) {
    const self = await loadMember(msg.guild_id, bot.user.id);
    if (target.top >= self.top) {
      throw new UserError('My role has to be above theirs. Move it up in Server Settings > Roles, then try again.');
    }
  }
  return target;
}

/** A role the bot is able to hand out. */
export async function requireAssignableRole(guildId, roleId) {
  const self = await loadMember(guildId, bot.user.id);
  const role = self.roles.find((r) => r.id === roleId);
  if (!role || role.id === guildId) throw new UserError("I can't find that role.");
  if (role.position >= self.top) {
    throw new UserError(`Move my role above **${role.name}** in Server Settings > Roles, then try again.`);
  }
  return role;
}

export const isStaffRole = (role) => (BigInt(role.permissions) & STAFF_PERMS) !== 0n;

/** Adds to a channel's settings for one role (type 0) or member (type 1) without losing the rest. */
export async function mergeOverwrite(channel, id, type, { allow = 0n, deny = 0n, clear = 0n }, reason) {
  const current = (channel.permission_overwrites ?? []).find((o) => o.id === id);
  const next = {
    allow: (BigInt(current?.allow ?? 0) & ~deny & ~clear) | allow,
    deny: (BigInt(current?.deny ?? 0) & ~allow & ~clear) | deny,
  };
  const path = `/channels/${channel.id}/permissions/${id}`;
  if (!next.allow && !next.deny) {
    if (current) await api('DELETE', path, undefined, reason);
    return;
  }
  await api('PUT', path, { type, allow: String(next.allow), deny: String(next.deny) }, reason);
}
