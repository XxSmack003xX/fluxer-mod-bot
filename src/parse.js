// Reading people and lengths of time out of commands.
import { UserError } from './api.js';

/** "@user the rest" or "123456789 the rest" -> { id, rest }, or null. */
export function parseTarget(args) {
  const [, mention, id, rest] = args.match(/^(?:<@!?(\d+)>|(\d{5,})(?!\S))\s*([\s\S]*)$/) ?? [];
  return mention || id ? { id: mention ?? id, rest: rest.trim() } : null;
}

export function requireTarget(args, usage) {
  const target = parseTarget(args);
  if (!target) throw new UserError(`Usage: ${usage}`);
  return target;
}

const UNITS = { s: 1, m: 60, h: 3600, d: 86_400, w: 604_800 };

/** "10m", "2h", "1d12h" -> seconds, or null when it isn't a length of time. */
export function parseDuration(text = '') {
  if (!/^(?:\d{1,6}[smhdw])+$/i.test(text)) return null;
  let seconds = 0;
  for (const [, amount, unit] of text.matchAll(/(\d+)([smhdw])/gi)) seconds += amount * UNITS[unit.toLowerCase()];
  return seconds;
}

export function formatDuration(seconds) {
  const names = { w: 'week', d: 'day', h: 'hour', m: 'minute', s: 'second' };
  const parts = [];
  for (const [unit, name] of Object.entries(names)) {
    const amount = Math.floor(seconds / UNITS[unit]);
    seconds -= amount * UNITS[unit];
    if (amount) parts.push(`${amount} ${name}${amount === 1 ? '' : 's'}`);
  }
  return parts.join(' ') || '0 seconds';
}

export const formatDate = (iso) => `${new Date(iso).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
