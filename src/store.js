// Everything the bot remembers, saved as one JSON file.
import fs from 'node:fs';
import { DATA_DIR } from './config.js';

const DATA_FILE = `${DATA_DIR}/rules.json`;

export const store = fs.existsSync(DATA_FILE) ? JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) : {};

const defaults = () => ({
  accepted: {}, // userId -> when they accepted the rules
  pickers: [], // posted role pickers
  warnings: {}, // userId -> [{ at, by, reason }]
  cameraOff: {}, // userId -> voice channels where they had their own "allow" before
  frozen: {}, // channelId -> how @everyone's Send Messages was set before
  filter: [], // blocked words
  antispam: false,
  logChannelId: null,
});

/** One server's data. Files from older versions get the newer fields added. */
export function guildData(guildId) {
  const data = (store[guildId] ??= {});
  for (const [key, value] of Object.entries(defaults())) data[key] ??= value;
  return data;
}

export function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(`${DATA_FILE}.tmp`, JSON.stringify(store, null, 2));
  fs.renameSync(`${DATA_FILE}.tmp`, DATA_FILE);
}
