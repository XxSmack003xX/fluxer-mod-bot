// "!check" tells administrators what the bot is missing.
import { api, send } from './api.js';
import { bot } from './config.js';
import { has, loadMember, P, requireAdmin } from './members.js';
import { guildData } from './store.js';

const NEEDED = [
  ['View Channel', P.VIEW_CHANNEL, 'everything'],
  ['Send Messages', P.SEND_MESSAGES, 'answering commands'],
  ['Embed Links', P.EMBED_LINKS, 'rules, role pickers and lists'],
  ['Read Message History', P.READ_MESSAGE_HISTORY, 'clearing messages'],
  ['Manage Messages', P.MANAGE_MESSAGES, 'clearing messages and automatic moderation'],
  ['Add Reactions', P.ADD_REACTIONS, 'rules and role pickers'],
  ['Manage Roles', P.MANAGE_ROLES, 'rules, role pickers, cameras and freezing channels'],
  ['Manage Channels', P.MANAGE_CHANNELS, 'slowmode'],
  ['Ban Members', P.BAN_MEMBERS, 'bans'],
  ['Kick Members', P.KICK_MEMBERS, 'kicks'],
  ['Moderate Members', P.MODERATE_MEMBERS, 'timeouts and anti-spam'],
  ['Mute Members', P.MUTE_MEMBERS, 'microphones'],
  ['Move Members', P.MOVE_MEMBERS, 'disconnecting people from voice'],
  ['Stream', P.STREAM, 'cameras'],
];

export async function checkCommand(msg) {
  await requireAdmin(msg);
  const self = await loadMember(msg.guild_id, bot.user.id);
  const channel = await api('GET', `/channels/${msg.channel_id}`);
  const lines = [];
  for (const [name, bit, use] of NEEDED) {
    if (!has(self.permissions(), bit)) lines.push(`❌ **${name}** is missing. Needed for ${use}.`);
    else if (!has(self.permissions(channel), bit)) lines.push(`⚠️ **${name}** is turned off for me in this channel.`);
  }

  const data = guildData(msg.guild_id);
  const handedOut = new Set([data.roleId, ...data.pickers.flatMap((p) => p.options.map((o) => o.roleId))].filter(Boolean));
  for (const id of handedOut) {
    const role = self.roles.find((r) => r.id === id);
    if (!role) lines.push(`❌ A role I hand out (\`${id}\`) was deleted.`);
    else if (role.position >= self.top) lines.push(`❌ My role has to be above **${role.name}** so I can hand it out.`);
  }
  // Plain text, because Embed Links could be what's missing.
  await send(msg.channel_id, lines.length
    ? `${lines.join('\n')}\nFix these in Server Settings > Roles.`
    : '✅ I have every permission I need here.');
}
