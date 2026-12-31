// Settings from the environment, and state shared by the other files.
export const TOKEN = (process.env.FLUXER_BOT_TOKEN ?? '').trim().replace(/^Bot\s+/i, '');
export const FLUXER_URL = (process.env.FLUXER_URL ?? '').trim().replace(/\/+$/, '');
export const PREFIX = process.env.PREFIX?.trim() || '!';
export const DATA_DIR = process.env.DATA_DIR || `${import.meta.dirname}/../data`;

/** Filled in when the bot connects. */
export const bot = { user: null };
