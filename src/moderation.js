// Bans, kicks, timeouts, warnings and member info.
import { api, send, UserError } from './api.js';
import { PREFIX } from './config.js';
import { announce, logAction } from './log.js';
import { loadMember, P, requireAuthorityOver, requirePermission } from './members.js';
import { formatDate, formatDuration, parseDuration, requireTarget } from './parse.js';
import { guildData, save } from './store.js';

const DAY = 86_400;
const MAX_TIMEOUT = 365 * DAY;
const MAX_BAN = 730 * DAY;
const MAX_REASON = 400; // leaves room for the moderator's name within Fluxer's 512

const reasonFor = (msg, reason) => `${msg.author.username}: ${reason || 'no reason given'}`.slice(0, 512);

function checkReason(reason) {
  if (reason.length > MAX_REASON) throw new UserError(`Keep the reason under ${MAX_REASON} characters.`);
  return reason;
}

/** Splits "7d spamming" into a length of time (if there is one) and the reason. */
function splitDuration(text) {
  const [first = '', ...others] = text.split(/\s+/);
  const seconds = parseDuration(first);
  return seconds === null ? { reason: text } : { seconds, reason: others.join(' ') };
}

export async function banCommand(msg, args) {
  const { id, rest } = requireTarget(args, `\`${PREFIX}ban @user [7d] [reason]\``);
  const { seconds, reason } = splitDuration(rest);
  checkReason(reason);
  if (seconds !== undefined && (seconds < 60 || seconds > MAX_BAN)) {
    throw new UserError('A temporary ban can last from 1 minute to 730 days. Leave the time out to ban for good.');
  }
  await requireAuthorityOver(msg, id, P.BAN_MEMBERS, 'Ban Members', { absentOk: true, botMustOutrank: true });
  try {
    await api('PUT', `/guilds/${msg.guild_id}/bans/${id}`, {
      reason: reasonFor(msg, reason),
      ban_duration_seconds: seconds ?? 0,
    });
  } catch (err) {
    if (err.status === 404) throw new UserError("I can't find that user.");
    throw err;
  }
  await announce(msg, `🔨 <@${id}> (\`${id}\`) is banned${seconds ? ` for ${formatDuration(seconds)}` : ''}.`, reason);
}

export async function unbanCommand(msg, args) {
  const { id, rest } = requireTarget(args, `\`${PREFIX}unban <user ID> [reason]\`. \`${PREFIX}bans\` lists the IDs.`);
  checkReason(rest);
  await requirePermission(msg, P.BAN_MEMBERS, 'Ban Members');
  try {
    await api('DELETE', `/guilds/${msg.guild_id}/bans/${id}`, undefined, reasonFor(msg, rest));
  } catch (err) {
    if (err.status === 400 || err.status === 404) throw new UserError("They aren't banned.");
    throw err;
  }
  await announce(msg, `✅ <@${id}> (\`${id}\`) is unbanned and can join again with an invite.`, rest);
}

export async function bansCommand(msg) {
  await requirePermission(msg, P.BAN_MEMBERS, 'Ban Members');
  const bans = await api('GET', `/guilds/${msg.guild_id}/bans`);
  if (!bans.length) return send(msg.channel_id, 'Nobody is banned.');
  const lines = bans.slice(-20).reverse().map((ban) => {
    const until = ban.expires_at ? `, until ${formatDate(ban.expires_at)}` : '';
    return `\`${ban.user.id}\` ${ban.user.username}${until}${ban.reason ? ` - ${ban.reason.slice(0, 100)}` : ''}`;
  });
  const title = bans.length > 20 ? `Banned users (20 of ${bans.length})` : `Banned users (${bans.length})`;
  await send(msg.channel_id, undefined, { embeds: [{ title, description: lines.join('\n') }] });
}

export async function kickCommand(msg, args) {
  const { id, rest } = requireTarget(args, `\`${PREFIX}kick @user [reason]\``);
  checkReason(rest);
  await requireAuthorityOver(msg, id, P.KICK_MEMBERS, 'Kick Members', { botMustOutrank: true });
  await api('DELETE', `/guilds/${msg.guild_id}/members/${id}`, undefined, reasonFor(msg, rest));
  await announce(msg, `👢 <@${id}> (\`${id}\`) was kicked. They can come back with an invite.`, rest);
}

export const setTimeoutUntil = (guildId, userId, seconds, reason) =>
  api('PATCH', `/guilds/${guildId}/members/${userId}`, {
    communication_disabled_until: seconds ? new Date(Date.now() + seconds * 1000).toISOString() : null,
    ...(seconds && { timeout_reason: reason }),
  }, reason);

export async function timeoutCommand(msg, args) {
  const usage = `\`${PREFIX}timeout @user 10m [reason]\`. Times can use s, m, h, d and w, like \`30m\`, \`12h\` or \`1d12h\`.`;
  const { id, rest } = requireTarget(args, usage);
  const { seconds, reason } = splitDuration(rest);
  if (!seconds) throw new UserError(`Usage: ${usage}`);
  if (seconds > MAX_TIMEOUT) throw new UserError('A timeout can last up to 365 days.');
  checkReason(reason);
  const target = await requireAuthorityOver(msg, id, P.MODERATE_MEMBERS, 'Moderate Members');
  if (target.isAdmin) throw new UserError("Fluxer doesn't allow timing out administrators.");
  await setTimeoutUntil(msg.guild_id, id, seconds, reasonFor(msg, reason));
  await announce(msg, `⏳ <@${id}> is timed out for ${formatDuration(seconds)}.`, reason);
}

export async function untimeoutCommand(msg, args) {
  const { id, rest } = requireTarget(args, `\`${PREFIX}untimeout @user\``);
  checkReason(rest);
  await requireAuthorityOver(msg, id, P.MODERATE_MEMBERS, 'Moderate Members');
  await setTimeoutUntil(msg.guild_id, id, 0, reasonFor(msg, rest));
  await announce(msg, `✅ <@${id}>'s timeout is over.`, rest);
}

export async function warnCommand(msg, args) {
  const { id, rest } = requireTarget(args, `\`${PREFIX}warn @user <reason>\``);
  if (!rest) throw new UserError('Say what the warning is for, so they know.');
  checkReason(rest);
  await requireAuthorityOver(msg, id, P.MODERATE_MEMBERS, 'Moderate Members');
  const { warnings } = guildData(msg.guild_id);
  (warnings[id] ??= []).push({ at: new Date().toISOString(), by: msg.author.id, reason: rest });
  save();
  const total = warnings[id].length;
  // Notify the person being warned, and nobody else.
  await send(msg.channel_id, `⚠️ <@${id}>, you've been warned. Reason: ${rest}`, {
    allowed_mentions: { parse: [], users: [id] },
  });
  await logAction(msg.guild_id, `⚠️ <@${id}> was warned (${total} in total).\nBy <@${msg.author.id}> in <#${msg.channel_id}>\nReason: ${rest}`);
}

export async function warningsCommand(msg, args) {
  const { id } = requireTarget(args, `\`${PREFIX}warnings @user\``);
  await requirePermission(msg, P.MODERATE_MEMBERS, 'Moderate Members');
  const list = guildData(msg.guild_id).warnings[id] ?? [];
  if (!list.length) return send(msg.channel_id, `<@${id}> has no warnings.`);
  const lines = list.map((w, i) => `**${i + 1}.** ${w.reason}\n${formatDate(w.at)}, by <@${w.by}>`).slice(-8);
  await send(msg.channel_id, undefined, {
    embeds: [{ title: `Warnings (${list.length})`, description: `<@${id}>\n\n${lines.join('\n\n')}` }],
  });
}

export async function unwarnCommand(msg, args) {
  const usage = `\`${PREFIX}unwarn @user 2\` or \`${PREFIX}unwarn @user all\``;
  const { id, rest } = requireTarget(args, usage);
  await requireAuthorityOver(msg, id, P.MODERATE_MEMBERS, 'Moderate Members', { absentOk: true });
  const { warnings } = guildData(msg.guild_id);
  const list = warnings[id] ?? [];
  if (!list.length) throw new UserError('They have no warnings.');
  if (rest.toLowerCase() === 'all') {
    delete warnings[id];
  } else {
    if (!/^\d+$/.test(rest) || !list[rest - 1]) throw new UserError(`Usage: ${usage}. They have ${list.length}.`);
    list.splice(rest - 1, 1);
    if (!list.length) delete warnings[id];
  }
  save();
  await announce(msg, `✅ Removed ${rest.toLowerCase() === 'all' ? 'every warning' : `warning ${rest}`} from <@${id}>.`);
}

export async function infoCommand(msg, args) {
  const { id } = requireTarget(args, `\`${PREFIX}info @user\``);
  await requirePermission(msg, P.MODERATE_MEMBERS, 'Moderate Members');
  const target = await loadMember(msg.guild_id, id);
  const data = guildData(msg.guild_id);
  const until = target?.member.communication_disabled_until;
  const lines = [`<@${id}> (\`${id}\`)`];
  if (target) {
    lines.push(
      `**Joined:** ${target.member.joined_at ? formatDate(target.member.joined_at) : 'unknown'}`,
      `**Roles:** ${target.member.roles.map((r) => `<@&${r}>`).join(' ') || 'none'}`,
      `**Timed out:** ${until && Date.parse(until) > Date.now() ? `until ${formatDate(until)}` : 'no'}`,
      `**Mic muted:** ${target.member.mute ? 'yes' : 'no'}`,
    );
  } else {
    lines.push('Not in this server.');
  }
  lines.push(
    `**Camera turned off:** ${data.cameraOff[id] ? 'yes' : 'no'}`,
    `**Warnings:** ${data.warnings[id]?.length ?? 0}`,
    `**Accepted the rules:** ${data.accepted[id] ? formatDate(data.accepted[id]) : 'no'}`,
  );
  await send(msg.channel_id, undefined, { embeds: [{ title: 'Member info', description: lines.join('\n') }] });
}
