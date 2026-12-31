// Runs the real bot against a simulated Fluxer server (discovery, REST and gateway).
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';

const G = '1000000', OWNER = '2000001', MOD = '2000002', USER = '2000003', SPAM = '2000004', BOT = '2999999';
const VIEW = 1n << 10n, SEND = 1n << 11n, MM = 1n << 13n, HIST = 1n << 16n;
let next = 5_000_000n; const id = () => String(++next);
const roles = [
  { id: G, name: '@everyone', position: 0, permissions: String(VIEW | SEND | HIST) },
  { id: '3000001', name: 'Mods', position: 5, permissions: String(MM | VIEW) },
  { id: '3000002', name: 'BotRole', position: 9, permissions: '268528704' },
];
const members = { [OWNER]: [], [MOD]: ['3000001'], [USER]: [], [SPAM]: [], [BOT]: ['3000002'] };
const mk = (cid, name, type = 0, ow = []) => ({ id: cid, name, type, guild_id: G, permission_overwrites: ow });
const channels = {
  '4000001': mk('4000001', 'rules'), '4000002': mk('4000002', 'general'), '4000003': mk('4000003', 'busy'),
  '4000004': mk('4000004', 'modhidden', 0, [{ id: '3000001', type: 0, allow: '0', deny: String(MM) }]),
  '4000005': mk('4000005', 'cat', 4), '4000006': mk('4000006', 'open', 0, [{ id: G, type: 0, allow: String(VIEW), deny: '0' }]),
};
const msgs = Object.fromEntries(Object.keys(channels).map((c) => [c, []]));
const reactions = {}; const log = []; let bulk400 = false, rate = 2, sock, resumes = 0, identifies = [], seq = 0, slow = 0;
const add = (c, author, content = 'x', extra = {}) => { const m = { id: id(), channel_id: c, author: { id: author, bot: author === BOT }, content, ...extra }; msgs[c].push(m); return m; };

const server = http.createServer(async (req, res) => {
  let b = ''; for await (const x of req) b += x; const body = b ? JSON.parse(b) : undefined;
  const u = new URL(req.url, 'http://x'); const p = u.pathname.replace('/api/v1', '');
  const out = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(o === undefined ? undefined : JSON.stringify(o)); };
  if (u.pathname === '/.well-known/fluxer') return out(200, { endpoints: { api: `http://127.0.0.1:${server.address().port}/api` } });
  assert(u.pathname.startsWith('/api/v1/'));
  log.push([req.method, decodeURIComponent(p), body]);
  assert.equal(req.headers.authorization, 'Bot tok');
  if (slow) await new Promise((r) => setTimeout(r, slow));
  let m; const is = (meth, re) => req.method === meth && (m = p.match(re));
  if (is('GET', /^\/gateway\/bot$/)) return out(200, { url: `ws://127.0.0.1:${server.address().port}/gw` });
  if (is('GET', /^\/guilds\/\d+$/)) return out(200, { id: G, owner_id: OWNER });
  if (is('GET', /^\/guilds\/\d+\/roles$/)) return out(200, roles);
  if (is('POST', /^\/guilds\/\d+\/roles$/)) { const r = { id: id(), position: 1, ...body }; roles.push(r); return out(200, r); }
  if (is('PATCH', /^\/guilds\/\d+\/roles\/(\d+)$/)) { Object.assign(roles.find((r) => r.id === m[1]), body); return out(200, {}); }
  if (is('GET', /^\/guilds\/\d+\/channels$/)) return out(200, Object.values(channels));
  if (is('GET', /^\/guilds\/\d+\/members\/(\d+)$/)) return members[m[1]] ? out(200, { user: { id: m[1] }, roles: members[m[1]] }) : out(404, { code: 'UNKNOWN_MEMBER' });
  if (is('PATCH', /^\/guilds\/\d+\/members\/(\d+)$/)) { patches[m[1]] = { ...patches[m[1]], ...body }; return body.mute !== undefined && novoice.has(m[1]) ? out(400, { code: 'USER_NOT_IN_VOICE' }) : out(200, {}); }
  if (is('DELETE', /^\/guilds\/\d+\/members\/(\d+)$/)) { delete members[m[1]]; return out(204); }
  if (is('DELETE', /^\/guilds\/\d+\/members\/(\d+)\/roles\/(\d+)$/)) { members[m[1]] = members[m[1]].filter((x) => x !== m[2]); return out(204); }
  if (is('GET', /^\/guilds\/\d+\/bans$/)) return out(200, Object.entries(bans).map(([k, v]) => ({ user: { id: k, username: 'user' + k }, reason: v.reason, expires_at: null })));
  if (is('PUT', /^\/guilds\/\d+\/bans\/(\d+)$/)) { bans[m[1]] = body; delete members[m[1]]; return out(204); }
  if (is('DELETE', /^\/guilds\/\d+\/bans\/(\d+)$/)) { if (!bans[m[1]]) return out(400, { code: 'INVALID_FORM_BODY' }); delete bans[m[1]]; return out(204); }
  if (is('PATCH', /^\/channels\/(\d+)$/)) { Object.assign(channels[m[1]], body); return out(200, channels[m[1]]); }
  if (is('DELETE', /^\/channels\/(\d+)\/permissions\/(\d+)$/)) { const c = channels[m[1]]; c.permission_overwrites = c.permission_overwrites.filter((o) => o.id !== m[2]); return out(204); }
  if (is('PUT', /^\/guilds\/\d+\/members\/(\d+)\/roles\/(\d+)$/)) { if (!members[m[1]]) return out(404, {}); members[m[1]].push(m[2]); mostColors = Math.max(mostColors, members[m[1]].filter((x) => x.startsWith('300001')).length); return out(204); }
  if (is('GET', /^\/channels\/(\d+)$/)) return out(200, channels[m[1]]);
  if (is('PUT', /^\/channels\/(\d+)\/permissions\/(\d+)$/)) { const c = channels[m[1]]; c.permission_overwrites = c.permission_overwrites.filter((o) => o.id !== m[2]).concat({ id: m[2], ...body }); return out(204); }
  if (is('GET', /^\/channels\/(\d+)\/messages$/)) {
    if (rate-- > 0) return out(429, { code: 'RATE_LIMITED', retry_after: 0.05, global: false });
    const before = BigInt(u.searchParams.get('before'));
    return out(200, msgs[m[1]].filter((x) => BigInt(x.id) < before).slice(-100).reverse());
  }
  if (is('POST', /^\/channels\/(\d+)\/messages$/)) return out(200, add(m[1], BOT, body.content, { embeds: body.embeds }));
  if (is('POST', /^\/channels\/(\d+)\/messages\/bulk-delete$/)) {
    if (bulk400) return out(400, { code: 'INVALID_FORM_BODY' });
    assert(body.message_ids.length >= 2 && body.message_ids.length <= 100);
    msgs[m[1]] = msgs[m[1]].filter((x) => !body.message_ids.includes(x.id)); return out(204);
  }
  if (is('PATCH', /^\/channels\/(\d+)\/messages\/(\d+)$/)) { const x = msgs[m[1]].find((y) => y.id === m[2]); if (!x) return out(404, {}); Object.assign(x, body); return out(200, x); }
  if (is('DELETE', /^\/channels\/(\d+)\/messages\/(\d+)$/)) { msgs[m[1]] = msgs[m[1]].filter((x) => x.id !== m[2]); return out(204); }
  if (is('PUT', /reactions\/[^/]+\/@me$/)) return out(204);
  if (is('GET', /messages\/(\d+)\/reactions\/([^/]+)$/)) { const c = clicks[`${m[1]}:${decodeURIComponent(m[2])}`]; return out(200, c ? [...c].map((x) => ({ id: x })) : reactions[m[1]] ?? []); }
  if (is('DELETE', /messages\/(\d+)\/reactions\/([^/]+)\/(\d+)$/)) {
    const emoji = decodeURIComponent(m[2]);
    if (clicks[`${m[1]}:${emoji}`]?.delete(m[3])) ev('MESSAGE_REACTION_REMOVE', { guild_id: G, message_id: m[1], user_id: m[3], emoji: asEmoji(emoji) });
    return out(204);
  }
  console.log('UNHANDLED', req.method, p); out(404, {});
});
let mostColors = 0;
const patches = {}, bans = {}, clicks = {}, novoice = new Set();
const asEmoji = (text) => (text.includes(':') ? { name: text.split(':')[0], id: text.split(':')[1] } : { id: null, name: text });
const frame = (o) => { const d = Buffer.from(JSON.stringify(o)); const h = d.length < 126 ? Buffer.from([0x81, d.length]) : Buffer.from([0x81, 126, d.length >> 8, d.length & 255]); return Buffer.concat([h, d]); };
const ev = (t, d) => sock.write(frame({ op: 0, t, s: ++seq, d }));
server.on('upgrade', (req, s) => {
  assert.match(req.url, /v=1/); sock = s; s.on('error', () => {});
  s.write(`HTTP/1.1 101 X\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
  s.write(frame({ op: 10, d: { heartbeat_interval: 300 } }));
  let buf = Buffer.alloc(0);
  s.on('data', (c) => {
    buf = Buffer.concat([buf, c]);
    while (buf.length >= 6) {
      let len = buf[1] & 127, o = 2; if (len === 126) { len = buf.readUInt16BE(2); o = 4; }
      if (buf.length < o + 4 + len) return;
      const mask = buf.subarray(o, o + 4), op = buf[0] & 15, d = Buffer.from(buf.subarray(o + 4, o + 4 + len)).map((x, i) => x ^ mask[i % 4]);
      buf = buf.subarray(o + 4 + len);
      if (op === 8) { s.end(); return; }
      const j = JSON.parse(d.toString());
      if (j.op === 1) s.write(frame({ op: 11 }));
      if (j.op === 2) { identifies.push(j.d); ev('READY', { session_id: 'S', user: { id: BOT, username: 'modbot' }, guilds: [] }); }
      if (j.op === 6) { resumes++; assert.equal(j.d.session_id, 'S'); ev('RESUMED', {}); }
    }
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'mod-bot-'));
let botlog = '';
const start = () => { const c = spawn(process.execPath, [`${import.meta.dirname}/../bot.js`], { env: { ...process.env, FLUXER_BOT_TOKEN: 'Bot tok', FLUXER_URL: `http://127.0.0.1:${server.address().port}/`, DATA_DIR: DATA, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' } }); c.stdout.on('data', (d) => botlog += d); c.stderr.on('data', (d) => botlog += d); return c; };
let child = start();
const until = async (f, what) => { for (let i = 0; i < 200; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 30)); } console.log(botlog); throw new Error('timeout: ' + what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (c, who, content) => { const m = add(c, who, content); ev('MESSAGE_CREATE', { ...m, guild_id: G }); return m; };
const last = (c) => msgs[c].at(-1)?.content ?? '';
test('moderation bot', { timeout: 90_000 }, async (t) => {
const ok = (n) => t.diagnostic(n);
try {
  await until(() => botlog.includes('Online'), 'online');
  assert.equal(identifies[0].token, 'tok'); ok('identify uses raw token');

  say('4000002', USER, '!clear all'); await until(() => last('4000002').includes('need the Manage Messages'), 'deny'); ok('non-mod refused');
  say('4000002', USER, '!confirm'); await until(() => last('4000002').includes('Nothing of yours'), 'noconf'); ok('stray confirm refused');
  say('4000002', MOD, '!clear all server'); await until(() => last('4000002').includes('Only administrators'), 'x'); ok('mod cannot clear whole server');
  say('4000004', MOD, '!clear all'); await until(() => last('4000004').includes('need the Manage Messages'), 'ow'); ok('channel overwrite deny respected');
  say('4000002', USER, '!rules setup'); await until(() => last('4000002').includes('Only administrators'), 'x2'); ok('rules admin only');
  say('4000002', USER, '!constructor'); say('4000002', USER, '!__proto__');

  for (let i = 0; i < 350; i++) add('4000003', i % 7 === 0 ? SPAM : USER);
  say('4000003', MOD, `!clear <@${SPAM}>`); await until(() => last('4000003').includes('!confirm'), 'c');
  say('4000003', USER, '!confirm'); await wait(200); assert(msgs['4000003'].some((m) => m.author.id === SPAM)); ok("another user can't confirm");
  say('4000003', MOD, '!confirm'); await until(() => last('4000003').includes('Deleted 50 messages'), 'd50');
  assert(!msgs['4000003'].some((m) => m.author.id === SPAM)); assert.equal(msgs['4000003'].filter((m) => m.author.id === USER && m.content === 'x').length, 300); ok('user clear: 50 removed, 300 others kept, through 429s');

  say('4000001', OWNER, `!rules set Be nice\nNo spam`); await until(() => last('4000001').includes('Saved'), 's');
  say('4000001', OWNER, '!rules setup'); await until(() => last('4000001').includes('Rules are live'), 'live');
  const rulesMsg = msgs['4000001'].find((m) => m.embeds); assert.match(rulesMsg.embeds[0].description, /^Be nice\nNo spam/);
  const role = roles.find((r) => r.name === 'Member'); const eo = channels['4000001'].permission_overwrites.find((o) => o.id === G);
  assert.equal(BigInt(eo.deny), SEND); assert.equal(BigInt(eo.allow), VIEW | HIST); ok('rules posted, channel read-only, role made');

  ev('MESSAGE_REACTION_ADD', { guild_id: G, channel_id: '4000001', message_id: rulesMsg.id, user_id: SPAM, emoji: { id: null, name: '👎' } });
  ev('MESSAGE_REACTION_ADD', { guild_id: G, channel_id: '4000001', message_id: '123', user_id: SPAM, emoji: { id: null, name: '✅' } });
  ev('MESSAGE_REACTION_ADD', { guild_id: G, channel_id: '4000001', message_id: rulesMsg.id, user_id: USER, emoji: { id: null, name: '✅' } });
  await until(() => members[USER].includes(role.id), 'role'); await wait(100); assert(!members[SPAM].length); ok('✅ on the rules gives the role; other reactions do not');
  const tick = { id: null, name: '✅' };
  ev('MESSAGE_REACTION_ADD_MANY', { guild_id: G, channel_id: '4000001', message_id: rulesMsg.id, reactions: [{ user_id: BOT, emoji: tick }, { user_id: '2777777', emoji: tick }, { user_id: SPAM, emoji: tick }] }); await until(() => members[SPAM].includes(role.id), 'many'); assert.equal(members[USER].length, 1); ok('batched reactions handled');
  say('4000002', MOD, '!accept'); await until(() => members[MOD].includes(role.id), 'acc'); ok('!accept works');

  say('4000002', OWNER, '!lock'); await until(() => last('4000002').includes('!confirm'), 'l'); assert(BigInt(roles[0].permissions) & VIEW);
  say('4000002', OWNER, '!confirm'); await until(() => last('4000002').includes('Locked'), 'l2'); assert.equal(BigInt(roles[0].permissions), SEND | HIST); assert.match(last('4000002'), /<#4000006>/); ok('lock hides only View, reports open channel');
  say('4000002', OWNER, '!unlock'); await until(() => last('4000002').includes('Unlocked'), 'u'); assert.equal(BigInt(roles[0].permissions), VIEW | SEND | HIST); ok('unlock restores exactly');
  say('4000002', OWNER, '!rules set New text'); await until(() => rulesMsg.embeds[0].description.startsWith('New text'), 'edit'); ok('rules edited in place');

  sock.destroy(); await until(() => resumes === 1, 'resume'); ok('reconnects and resumes');

  bulk400 = true; for (let i = 0; i < 12; i++) add('4000006', USER);
  say('4000006', OWNER, '!clear all'); await until(() => last('4000006').includes('!confirm'), 'c4'); say('4000006', OWNER, '!confirm');
  await until(() => last('4000006').startsWith('🧹'), 'fb'); assert.equal(msgs['4000006'].length, 1); bulk400 = false; ok('falls back to single deletes');

  for (let i = 0; i < 2000; i++) add('4000003', USER);
  say('4000003', OWNER, '!clear all'); await until(() => last('4000003').includes('!confirm'), 'c5'); slow = 40; say('4000003', OWNER, '!confirm'); await wait(300); say('4000003', OWNER, '!stop');
  await until(() => last('4000003').startsWith('🛑'), 'stop'); slow = 0; assert(msgs['4000003'].length > 500); ok('!stop: ' + last('4000003'));

  say('4000002', OWNER, '!clear all server'); await until(() => last('4000002').includes('!confirm'), 'c3'); say('4000002', OWNER, '!confirm');
  await until(() => last('4000002').startsWith('🧹'), 'srv'); assert.deepEqual(msgs['4000001'].map((m) => m.id), [rulesMsg.id]); assert.equal(msgs['4000003'].length + msgs['4000004'].length + msgs['4000006'].length, 0); assert.equal(msgs['4000002'].length, 1); ok('server clear removes all, keeps rules message: ' + last('4000002'));

  ev('GUILD_MEMBER_REMOVE', { guild_id: G, user: { id: SPAM } }); await until(() => log.some(([m, p]) => m === 'DELETE' && p.endsWith(`✅/${SPAM}`)), 'leave'); ok('leaving resets acceptance');
  child.kill(); members['2000009'] = []; reactions[rulesMsg.id] = [{ id: '2000009' }]; botlog = ''; child = start();
  await until(() => members['2000009'].includes(role.id), 'offline'); ok('reactions made while offline are caught up');

  say('4000002', OWNER, '!rules setup <@&3000001>'); await until(() => last('4000002').includes('Rules are live'), 'staff role');
  assert.match(last('4000002'), /gets \*\*Mods\*\*[\s\S]*moderator or admin permissions/);
  ev('MESSAGE_REACTION_ADD', { guild_id: G, channel_id: '4000002', message_id: msgs['4000002'].find((m) => m.embeds).id, user_id: USER, emoji: { id: null, name: '✅' } });
  await until(() => members[USER].includes('3000001'), 'staff role given'); ok('any role can be used, with a warning');
  roles.find((r) => r.id === '3000001').permissions = '8';
  say('4000004', OWNER, '!lock'); await until(() => last('4000004').includes('!confirm'), 'admin role lock'); ok('lock accepts an administrator role');

  // ---- 1.1.0: members, voice, channels, role pickers and automatic moderation
  const has = (value, bit) => (BigInt(value) & (1n << BigInt(bit))) !== 0n;
  const reply = async (c, who, text, expected) => {
    const { id: asked } = say(c, who, text);
    const answers = () => msgs[c].filter((m) => m.author.id === BOT && BigInt(m.id) > BigInt(asked)).map((m) => m.content ?? '');
    await until(() => answers().some((a) => expected.test(a)), `${text} -> ${expected}`);
  };
  const [A, B, HIGH, LOGS] = ['2000101', '2000102', '2000103', '4000010'];
  const bits = (...list) => String(list.reduce((sum, b) => sum | (1n << BigInt(b)), 0n));
  roles.find((r) => r.id === '3000001').permissions = bits(1, 2, 4, 10, 11, 13, 16, 22, 24, 40);
  roles.push({ id: '3000003', name: 'Senior', position: 6, permissions: '0' }, { id: '3000004', name: 'Admin', position: 2, permissions: '8' });
  roles.push(...[['3000011', 'Red'], ['3000012', 'Blue'], ['3000013', 'Green']].map(([i, name]) => ({ id: i, name, position: 1, permissions: '0' })));
  members[MOD] = ['3000001']; members[A] = []; members[B] = []; members[HIGH] = ['3000003'];
  channels[LOGS] = mk(LOGS, 'logs'); msgs[LOGS] = [];
  channels['4000011'] = mk('4000011', 'voice', 2); msgs['4000011'] = [];
  channels['4000012'] = mk('4000012', 'stage', 13, [{ id: A, type: 1, allow: bits(9, 10), deny: '0' }]); msgs['4000012'] = [];
  const C = '4000003';

  await reply(C, OWNER, `!log <#${LOGS}>`, /Logging to/); assert.match(last(LOGS), /recorded here/);

  await reply(C, A, `!ban <@${B}>`, /need the Ban Members/); await reply(C, MOD, `!ban <@${HIGH}>`, /same as yours or above/);
  await reply(C, MOD, `!kick <@${OWNER}>`, /server owner/); await reply(C, MOD, `!ban <@${MOD}>`, /on yourself/); await reply(C, MOD, `!ban <@${BOT}>`, /on myself/);
  assert.equal(Object.keys(bans).length, 0); ok('moderators cannot act on themselves, the owner or anyone above them');

  await reply(C, MOD, `!ban <@${B}> 7d posting scams`, /banned for 1 week\.\nReason: posting scams/);
  assert.equal(bans[B].ban_duration_seconds, 604800); assert.match(bans[B].reason, /posting scams/);
  await until(() => /banned for 1 week[\s\S]*By <@2000002>/.test(last(LOGS)), 'log'); ok('temporary ban, recorded in the log');
  await reply(C, MOD, '!ban 2777777 raider', /is banned\.\nReason: raider/); assert.equal(bans['2777777'].ban_duration_seconds, 0);
  await reply(C, MOD, `!ban <@${A}> 5s`, /from 1 minute/); assert(members[A]);
  say(C, MOD, '!bans'); await until(() => msgs[C].at(-1).embeds?.[0].title === 'Banned users (2)', 'bans'); ok('ban by ID, and the ban list');
  await reply(C, MOD, '!unban 2777777', /unbanned/); await reply(C, MOD, '!unban 2777777', /aren't banned/); assert.deepEqual(Object.keys(bans), [B]); ok('unban');
  members[B] = [];

  await reply(C, MOD, `!timeout <@${A}>`, /Usage/); await reply(C, MOD, `!timeout <@${A}> spam`, /Usage/); await reply(C, MOD, `!timeout <@${A}> 400d`, /up to 365/);
  await reply(C, MOD, `!timeout <@${A}> 1h30m spamming`, /timed out for 1 hour 30 minutes\.\nReason: spamming/);
  const left = Date.parse(patches[A].communication_disabled_until) - Date.now(); assert(left > 5_390_000 && left <= 5_400_000);
  await reply(C, MOD, `!untimeout <@${A}>`, /timeout is over/); assert.equal(patches[A].communication_disabled_until, null); ok('timeouts with a length');
  members[A] = ['3000004']; await reply(C, MOD, `!timeout <@${A}> 5m`, /administrators/); await reply(C, MOD, `!cam off <@${A}>`, /Administrators ignore/); members[A] = [];

  await reply(C, MOD, `!warn <@${A}>`, /Say what/); await reply(C, MOD, `!warn <@${A}> language`, /been warned\. Reason: language/);
  assert.deepEqual(log.findLast(([x, p, b]) => x === 'POST' && b.content?.includes('been warned'))[2].allowed_mentions, { parse: [], users: [A] });
  say(C, MOD, `!warnings <@${A}>`); await until(() => msgs[C].at(-1).embeds?.[0].title === 'Warnings (1)', 'warnings');
  await reply(C, MOD, `!unwarn <@${A}> 2`, /They have 1/); await reply(C, MOD, `!unwarn <@${A}> 1`, /Removed warning 1/); await reply(C, MOD, `!warnings <@${A}>`, /no warnings/); ok('warnings');
  say(C, MOD, `!info <@${A}>`); await until(() => msgs[C].at(-1).embeds?.[0].title === 'Member info', 'info'); ok('member info');

  await reply(C, MOD, `!mute <@${A}>`, /microphone is muted/); assert.equal(patches[A].mute, true);
  await reply(C, MOD, `!unmute <@${A}>`, /unmuted/); assert.equal(patches[A].mute, false);
  await reply(C, MOD, `!disconnect <@${A}>`, /disconnected/); assert.equal(patches[A].channel_id, null);
  novoice.add(B); await reply(C, MOD, `!mute <@${B}>`, /aren't in a voice/); ok('microphones and disconnecting');

  const ow = (c, who) => channels[c].permission_overwrites.find((o) => o.id === who);
  await reply(C, MOD, `!cam off <@${A}>`, /turned off/);
  assert(has(ow('4000011', A).deny, 9)); assert(has(ow('4000012', A).deny, 9)); assert.equal(ow('4000012', A).allow, bits(10)); assert(!ow(C, A)); ok('camera off in every voice channel only');
  channels['4000013'] = mk('4000013', 'new voice', 2); msgs['4000013'] = []; ev('CHANNEL_CREATE', channels['4000013']);
  await until(() => ow('4000013', A), 'new channel'); ok('camera stays off in new voice channels');
  channels['4000011'].permission_overwrites = []; ev('GUILD_MEMBER_ADD', { guild_id: G, user: { id: A } }); await until(() => ow('4000011', A), 'rejoin'); ok('camera stays off after rejoining');
  await reply(C, MOD, `!cam on <@${A}>`, /can use their camera/);
  assert(!ow('4000011', A)); assert(!ow('4000013', A)); assert.equal(ow('4000012', A).allow, bits(9, 10)); assert.equal(ow('4000012', A).deny, '0'); ok('camera on restores each channel exactly');

  await reply(C, MOD, '!slowmode 10s', /every 10 seconds/); assert.equal(channels[C].rate_limit_per_user, 10); await reply(C, MOD, '!slowmode 7h', /Usage/); await reply(C, MOD, '!slowmode off', /off/); assert.equal(channels[C].rate_limit_per_user, 0);
  await reply(C, MOD, '!freeze raid', /frozen/); assert(has(ow(C, G).deny, 11)); await reply(C, MOD, '!freeze', /already frozen/); await reply(C, MOD, '!unfreeze', /open again/); assert(!ow(C, G)); ok('slowmode and freeze');

  msgs[C] = []; for (let i = 0; i < 10; i++) add(C, B, `m${i}`);
  say(C, MOD, '!clear 4'); await until(() => last(C).includes('!confirm'), 'count'); say(C, MOD, '!confirm'); await until(() => last(C).includes('Deleted 4 messages'), 'count2');
  assert.deepEqual(msgs[C].filter((m) => m.author.id === B).map((m) => m.content), ['m0', 'm1', 'm2', 'm3', 'm4', 'm5']); ok('clear a number of messages');

  // Role pickers
  await reply(C, A, '!roles create x 🔴 <@&3000011>', /Only administrators/); await reply(C, OWNER, '!roles create Color\nred <@&3000011>', /isn't an emoji/);
  await reply(C, OWNER, '!roles create Color\n🔴 <@&3000011>\n🔴 <@&3000012>', /only once/); await reply(C, OWNER, '!roles create Color\n🔴 <@&3000002>', /Move my role above/);
  say(C, OWNER, '!roles create Pick a color\n🔴 <@&3000011>\n❤️ <@&3000012>\n<:leaf:777777> <@&3000013>');
  await until(() => msgs[C].at(-1).embeds?.[0].title === 'Pick a color', 'picker'); const picker = msgs[C].at(-1).id;
  await until(() => log.some(([x, p]) => x === 'PUT' && p.includes(`${picker}/reactions/leaf:777777/@me`)), 'picker reactions');
  await until(() => last(LOGS).includes('role picker'), 'picker saved');
  const click = (who, emoji) => { const set = (clicks[`${picker}:${emoji}`] ??= new Set()); if (set.has(who)) return; set.add(who); ev('MESSAGE_REACTION_ADD', { guild_id: G, channel_id: C, message_id: picker, user_id: who, emoji: asEmoji(emoji) }); };
  const unclick = (who, emoji) => { clicks[`${picker}:${emoji}`].delete(who); ev('MESSAGE_REACTION_REMOVE', { guild_id: G, channel_id: C, message_id: picker, user_id: who, emoji: asEmoji(emoji) }); };
  const colors = (who) => members[who].filter((r) => r.startsWith('300001')).join();
  members[A] = ['3000003'];
  click(A, '🔴'); await until(() => colors(A) === '3000011', 'red'); ok('clicking an emoji gives its role');
  click(A, '❤️'); await until(() => colors(A) === '3000012' && !clicks[`${picker}:🔴`].has(A), 'swap'); await wait(150); assert.equal(colors(A), '3000012'); assert(members[A].includes('3000003')); ok('picking another swaps it and takes back the old reaction');
  slow = 15; for (const e of ['🔴', 'leaf:777777', '❤️', '🔴', 'leaf:777777']) click(B, e); await wait(1500); slow = 0;
  assert.equal(colors(B), '3000012'); assert.deepEqual(['🔴', '❤️', 'leaf:777777'].filter((e) => clicks[`${picker}:${e}`].has(B)), ['❤️']);
  slow = 15; click(B, '🔴'); await wait(40); unclick(B, '❤️'); click(B, 'leaf:777777'); await wait(900); slow = 0;
  assert.equal(colors(B), '3000013'); assert.equal(mostColors, 1); ok('never two roles at any moment, even when clicking fast');
  unclick(A, '❤️'); await until(() => colors(A) === '', 'unpick'); ok('removing the reaction gives up the role');
  say(C, OWNER, '!clear all'); await until(() => last(C).includes('!confirm'), 'c9'); say(C, OWNER, '!confirm'); await until(() => last(C).startsWith('🧹'), 'c10'); assert(msgs[C].some((m) => m.id === picker)); ok('clearing keeps role pickers');

  // Automatic moderation
  await reply(C, OWNER, '!filter add Bad Word', /will be deleted/); await reply(C, OWNER, '!filter add ass', /will be deleted/);
  const bad = say(C, B, 'such a BAD\u200B word!'); const fine = say(C, B, 'class passes'); const staff = say(C, MOD, 'the bad word list');
  await until(() => !msgs[C].some((m) => m.id === bad.id), 'filter'); await wait(100); assert(msgs[C].some((m) => m.id === fine.id) && msgs[C].some((m) => m.id === staff.id));
  fine.content = 'ass'; ev('MESSAGE_UPDATE', { ...fine, guild_id: G }); await until(() => !msgs[C].some((m) => m.id === fine.id), 'edit'); ok('blocked words: whole words, edits too, staff exempt');
  await reply(C, OWNER, '!antispam on', /Anti-spam is on/); delete patches[B];
  const burst = Array.from({ length: 6 }, (_, i) => say(C, B, `spam ${i}`)); await until(() => patches[B]?.communication_disabled_until, 'spam'); assert(!msgs[C].some((m) => burst.some((b) => b.id === m.id))); ok('anti-spam deletes the burst and times out');

  members['3999998'] = []; await reply(C, OWNER, '!check', /every permission|missing|turned off/); assert.match(last(C), /\*\*Ban Members\*\* is missing/); assert.doesNotMatch(last(C), /Manage Messages/);
  roles.find((r) => r.id === '3000002').permissions = '8'; await reply(C, OWNER, '!check', /every permission/); ok('!check lists missing permissions');
  say(C, A, '!help'); await until(() => msgs[C].at(-1).embeds?.[0].title === 'Commands', 'help'); assert(msgs[C].at(-1).embeds[0].description.length < 4096); ok('help fits in one message');

  // Reactions while the bot was offline
  child.kill(); await wait(100);
  clicks[`${picker}:leaf:777777`].delete(B); clicks[`${picker}:🔴`].add(A); botlog = ''; child = start();
  await until(() => colors(A) === '3000011' && colors(B) === '', 'offline picks'); ok('picks made while offline are caught up');
  ev('GUILD_MEMBER_REMOVE', { guild_id: G, user: { id: A } }); await until(() => !clicks[`${picker}:🔴`].has(A), 'leave picks'); ok('leaving resets picks');
  await reply(C, OWNER, '!roles list', /1\.\*\* Pick a color/); await reply(C, OWNER, '!roles delete 1', /Deleted the picker/); assert(!msgs[C].some((m) => m.id === picker)); ok('list and delete role pickers');
} catch (err) {
  console.error('Bot output:\n' + botlog);
  throw err;
} finally {
  child.kill();
  sock?.destroy();
  server.close();
  server.closeAllConnections();
  fs.rmSync(DATA, { recursive: true, force: true });
}
});
