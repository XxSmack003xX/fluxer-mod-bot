// Fluxer moderation bot. Needs Node.js 22.9 or newer; no packages to install.
import { api, emojiKey, setBaseUrl } from './src/api.js';
import { moderate } from './src/automod.js';
import { runCommand } from './src/commands.js';
import { bot, DATA_DIR, FLUXER_URL, PREFIX, TOKEN } from './src/config.js';
import { connect } from './src/gateway.js';
import { catchUpPickers, forgetPicks, onMessagesDeleted, onPickerReaction } from './src/pickers.js';
import { catchUpRules, forgetAcceptance, onRulesReaction } from './src/rules.js';
import { save, store } from './src/store.js';
import { onChannelCreate, onRejoin } from './src/voice.js';

const isPerson = (msg) => msg.guild_id && msg.author && !msg.author.bot && !msg.webhook_id;

async function onReactions(messageId, reactions) {
  const guildId = Object.keys(store).find((id) =>
    store[id].messageId === messageId || store[id].pickers?.some((p) => p.messageId === messageId));
  if (!guildId) return;
  for (const { user_id: userId, emoji, member } of reactions) {
    if (userId === bot.user.id || member?.user?.bot) continue;
    const key = emojiKey(emoji);
    await onRulesReaction(guildId, messageId, userId, key)
      .catch((err) => console.error('Could not give the rules role:', err.message));
    await onPickerReaction(guildId, messageId, userId, key, true)
      .catch((err) => console.error('Role picker:', err.message));
  }
}

async function onReactionRemoved({ message_id: messageId, user_id: userId, emoji }) {
  const guildId = Object.keys(store).find((id) => store[id].pickers?.some((p) => p.messageId === messageId));
  if (guildId) await onPickerReaction(guildId, messageId, userId, emojiKey(emoji), false);
}

async function onReady(user) {
  bot.user = user;
  console.log(`Online as ${user.username}. Type ${PREFIX}help in your server.`);
  for (const guildId of Object.keys(store)) {
    await catchUpRules(guildId).catch((err) => console.error('Checking rules reactions:', err.message));
    await catchUpPickers(guildId).catch((err) => console.error('Checking role pickers:', err.message));
  }
}

async function onEvent(type, d) {
  switch (type) {
    case 'READY':
      return onReady(d.user);
    case 'MESSAGE_CREATE': {
      if (!isPerson(d)) return;
      const removed = await moderate(d).catch((err) => console.error('Automatic moderation:', err.message));
      return removed || runCommand(d);
    }
    case 'MESSAGE_UPDATE':
      return isPerson(d) && moderate(d, { edited: true });
    case 'MESSAGE_DELETE':
      return onMessagesDeleted([d.id]);
    case 'MESSAGE_DELETE_BULK':
      return onMessagesDeleted(d.ids ?? []);
    case 'MESSAGE_REACTION_ADD':
      return onReactions(d.message_id, [d]);
    case 'MESSAGE_REACTION_ADD_MANY': // Fluxer can bundle quick reactions into one event
      return onReactions(d.message_id, d.reactions);
    case 'MESSAGE_REACTION_REMOVE':
      return onReactionRemoved(d);
    case 'GUILD_MEMBER_ADD':
      return d.guild_id && d.user && onRejoin(d.guild_id, d.user.id);
    case 'GUILD_MEMBER_REMOVE':
      if (!d.guild_id || !d.user) return;
      await forgetAcceptance(d.guild_id, d.user.id);
      return forgetPicks(d.guild_id, d.user.id);
    case 'CHANNEL_CREATE':
      return onChannelCreate(d);
  }
}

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
  setBaseUrl(`${endpoints.api.replace(/\/+$/, '').replace(/\/v1$/, '')}/v1`);
  const { url } = await api('GET', '/gateway/bot');
  connect(url, onEvent);
} catch (err) {
  console.error(err.status === 401
    ? 'Fluxer rejected the bot token. It must come from your own server. Check FLUXER_BOT_TOKEN.'
    : `Could not reach the Fluxer server at ${FLUXER_URL}: ${err.cause?.message ?? err.message}`);
  process.exit(1); // Docker starts it again
}
