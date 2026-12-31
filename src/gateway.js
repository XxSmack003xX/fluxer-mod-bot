// The live connection that delivers events.
import { TOKEN } from './config.js';

const session = { id: null, seq: null };
let attempts = 0;

const FATAL_CLOSE = {
  4004: 'the bot token is wrong. Check FLUXER_BOT_TOKEN.',
  4010: 'invalid shard.',
  4011: 'this bot is in too many servers to run without sharding.',
  4012: 'the gateway version is not supported any more.',
};

/** Connects and stays connected. `onEvent(type, data)` gets every event. */
export function connect(gatewayUrl, onEvent) {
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
    setTimeout(() => connect(gatewayUrl, onEvent), delay);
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
      if (t === 'READY') session.id = d.session_id;
      if (t === 'READY' || t === 'RESUMED') attempts = 0;
      Promise.resolve(onEvent(t, d)).catch((err) => console.error(`${t}:`, err.message));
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
