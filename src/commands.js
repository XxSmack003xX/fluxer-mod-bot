// The list of commands, and running them.
import { antispamCommand, filterCommand } from './automod.js';
import { send, UserError } from './api.js';
import { freezeCommand, slowmodeCommand, unfreezeCommand } from './channels.js';
import { checkCommand } from './check.js';
import { clearCommand, stopCommand } from './clear.js';
import { PREFIX } from './config.js';
import { confirmCommand } from './confirm.js';
import { logCommand } from './log.js';
import {
  banCommand, bansCommand, infoCommand, kickCommand, timeoutCommand, unbanCommand,
  untimeoutCommand, unwarnCommand, warnCommand, warningsCommand,
} from './moderation.js';
import { rolesCommand } from './pickers.js';
import { acceptCommand, lockCommand, rulesCommand, unlockCommand } from './rules.js';
import { cameraCommand, disconnectCommand, muteCommand, unmuteCommand } from './voice.js';

const HELP = {
  Members: [
    ['ban @user [7d] [reason]', 'ban, for good or for a time'],
    ['unban <user ID>', 'lift a ban'],
    ['bans', 'list banned users and their IDs'],
    ['kick @user [reason]', 'remove someone, who can rejoin'],
    ['timeout @user 10m [reason]', 'stop someone posting for a time'],
    ['untimeout @user', 'end a timeout early'],
    ['warn @user <reason>', 'give a warning'],
    ['warnings @user', 'see their warnings'],
    ['unwarn @user <number or all>', 'remove warnings'],
    ['info @user', 'joined date, roles, warnings and more'],
  ],
  Voice: [
    ['mute @user', 'mute their microphone'],
    ['unmute @user', 'unmute it'],
    ['cam off @user', 'turn off their camera and screen sharing'],
    ['cam on @user', 'allow it again'],
    ['disconnect @user', 'remove them from voice'],
  ],
  Messages: [
    ['clear 50', 'the last 50 messages here'],
    ['clear @user [server]', "one person's messages, here or everywhere"],
    ['clear all [server]', 'every message, here or everywhere'],
    ['stop', 'stop a clear'],
    ['slowmode 10s', 'limit how often people post (or `off`)'],
    ['freeze [reason]', 'stop everyone posting here'],
    ['unfreeze', 'open it again'],
  ],
  'Setup (administrators)': [
    ['roles create', 'post a role picker (also `list` and `delete`)'],
    ['rules set <text>', 'write the rules'],
    ['rules setup [@role]', 'post the rules here'],
    ['lock', 'hide the server until people accept (`unlock` undoes it)'],
    ['filter add <word>', 'block a word (also `remove` and `list`)'],
    ['antispam on', 'time out people who flood (or `off`)'],
    ['log #channel', 'record moderation there (or `off`)'],
    ['check', 'see which permissions I am missing'],
  ],
  Everyone: [['accept', 'accept the rules without the reaction']],
};

async function helpCommand(msg) {
  await send(msg.channel_id, undefined, {
    embeds: [{
      title: 'Commands',
      description: Object.entries(HELP).map(([group, list]) =>
        `**${group}**\n${list.map(([usage, text]) => `\`${PREFIX}${usage}\` ${text}`).join('\n')}`).join('\n\n'),
      color: 0x4f7cff,
    }],
  });
}

export const commands = {
  accept: acceptCommand,
  antispam: antispamCommand,
  ban: banCommand,
  bans: bansCommand,
  cam: cameraCommand,
  check: checkCommand,
  clear: clearCommand,
  confirm: confirmCommand,
  disconnect: disconnectCommand,
  filter: filterCommand,
  freeze: freezeCommand,
  help: helpCommand,
  info: infoCommand,
  kick: kickCommand,
  lock: lockCommand,
  log: logCommand,
  mute: muteCommand,
  roles: rolesCommand,
  rules: rulesCommand,
  slowmode: slowmodeCommand,
  stop: stopCommand,
  timeout: timeoutCommand,
  unban: unbanCommand,
  unfreeze: unfreezeCommand,
  unlock: unlockCommand,
  unmute: unmuteCommand,
  untimeout: untimeoutCommand,
  unwarn: unwarnCommand,
  warn: warnCommand,
  warnings: warningsCommand,
};

export async function runCommand(msg) {
  if (!msg.content?.startsWith(PREFIX)) return;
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
        text = `Fluxer says I'm not allowed to do that. An administrator can run \`${PREFIX}check\` to see what I'm missing.`;
      } else if (err.code === 'TWO_FACTOR_REQUIRED') {
        text = "This server requires two-factor authentication for moderation. The bot's owner has to turn it on for their account.";
      }
    }
    await send(msg.channel_id, `❌ ${text}`).catch((e) => console.error(e.message));
  }
}
