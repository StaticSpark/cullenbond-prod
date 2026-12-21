// Family-room transport for browser Octagon: hand-rolled MQTT 3.1.1 over
// WebSocket, same approach as Dominoes (zero dependencies, browsers + Node).
// Private family only: there is NO public room list / discovery anywhere in
// the game. Chat + presence topics are derived from a SHA-256 hash of the
// room code, so the code itself never appears in a broker topic. Anyone
// WITH the code/link can join (that is the family invite); anyone without
// it cannot find the room from the game. Honest limit: this is a free
// public broker, so it is not end-to-end encrypted -- treat the code like
// a house key, share it only with family, make a new room if it leaks.
'use strict';

// Candidate public brokers (no account / API key), best first.
// Verified 2026-12-16 via scripts/net-smoke.js from the dev VM:
// EMQX passed all round-trips (~2s); HiveMQ and Mosquitto timed out
// through the VM's egress proxy (unreachable from there — not proof
// they're down; they may work from phones). If the first broker ever
// refuses, try the next URL in this list.
const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
];

const KEEPALIVE_SEC = 60;
const PING_INTERVAL_MS = 30000; // comfortably inside the keepalive window
const DEFAULT_CONNECT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_RECONNECT = 5;

// ---------------------------------------------------------------------------
// Small helpers (no Buffer / crypto — must run in React Native/Hermes too)
// ---------------------------------------------------------------------------

function utf8Encode(str) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
  const bytes = [];
  for (let i = 0; i < str.length; i += 1) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
        bytes.push(
          0xf0 | (code >> 18),
          0x80 | ((code >> 12) & 0x3f),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f)
        );
      } else {
        bytes.push(0xef, 0xbf, 0xbd); // replacement char
      }
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return Uint8Array.from(bytes);
}

function utf8Decode(bytes) {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(bytes);
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    let code;
    if (b < 0x80) { code = b; i += 1; }
    else if ((b & 0xe0) === 0xc0) { code = ((b & 0x1f) << 6) | (bytes[i + 1] & 0x3f); i += 2; }
    else if ((b & 0xf0) === 0xe0) {
      code = ((b & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f);
      i += 3;
    } else {
      code = ((b & 0x07) << 18) | ((bytes[i + 1] & 0x3f) << 12)
        | ((bytes[i + 2] & 0x3f) << 6) | (bytes[i + 3] & 0x3f);
      i += 4;
    }
    if (code > 0xffff) {
      code -= 0x10000;
      out += String.fromCharCode(0xd800 + (code >> 10), 0xdc00 + (code & 0x3ff));
    } else {
      out += String.fromCharCode(code);
    }
  }
  return out;
}

// Fail closed (backlog10): tokens/room codes are bearer-ish secrets on a
// public relay, so no Math.random fallback. Callers that can degrade
// (solo id, MQTT client id) catch; room-code creation surfaces the error.
function secureRandomBytes(n) {
  if (typeof crypto === 'undefined' || !crypto.getRandomValues)
    throw new Error('crypto.getRandomValues unavailable');
  return crypto.getRandomValues(new Uint8Array(n));
}
// 24 hex chars (96 bits).
function randomToken() {
  return [...secureRandomBytes(12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}


const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L lookalikes
// 8 chars x 31-symbol alphabet = ~39.6 bits. Rejection sampling
// (backlog8): 256 % 31 != 0, so plain modulo biased early letters.
function makeRoomCode() {
  const limit = 256 - (256 % ROOM_ALPHABET.length); // 248
  let s = '';
  while (s.length < 8) {
    const rnd = secureRandomBytes(16);
    for (const b of rnd) {
      if (b >= limit) continue;
      s += ROOM_ALPHABET[b % ROOM_ALPHABET.length];
      if (s.length === 8) break;
    }
  }
  return s.slice(0, 4) + '-' + s.slice(4);
}
function cleanRoomCode(code) {
  const s = String(code == null ? '' : code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return s.length === 8 ? s.slice(0, 4) + '-' + s.slice(4) : '';
}
function cleanName(name) {
  return String(name == null ? '' : name).replace(/[^A-Za-z0-9 _-]/g, '').trim().slice(0, 16) || 'Family';
}
function cleanChat(text) {
  return String(text == null ? '' : text)
    .replace(/https?:\/\/\S+|www\.\S+/gi, '[link removed]')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim().slice(0, 140);
}

// Pure-JS SHA-256 (FIPS 180-4), sync, no crypto.subtle dependency.
// WHY: crypto.subtle exists only in secure contexts. The old code fell
// back to a different 64-bit hash when it was missing (insecure http LAN
// origin, RN WebView html-string/opaque origin), so two clients with the
// SAME family code derived DIFFERENT MQTT topics: both showed
// "connected / waiting for family", peer never listed (proven Dec 18
// 2026, probe-before.log: secure topic .../39d34611...(32 hex) vs
// no-subtle topic .../0a8b8beeab482268 (16 hex), peers=[] both sides).
// Always hashing the same way fixes it, and because this is real
// SHA-256 of the same input, topics for existing secure-web rooms are
// byte-identical to before — only the broken clients move onto them.
const SHA256_K = [
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
function sha256Hex(str) {
  const bytes = utf8Encode(str);
  const bitLen = bytes.length * 8;
  const total = Math.ceil((bytes.length + 9) / 64) * 64;
  const msg = new Uint8Array(total);
  msg.set(bytes); msg[bytes.length] = 0x80;
  const dv = new DataView(msg.buffer);
  dv.setUint32(total - 4, bitLen >>> 0);
  dv.setUint32(total - 8, Math.floor(bitLen / 4294967296));
  let h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a,
      h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i-15],7) ^ rotr(w[i-15],18) ^ (w[i-15] >>> 3);
      const s1 = rotr(w[i-2],17) ^ rotr(w[i-2],19) ^ (w[i-2] >>> 10);
      w[i] = (w[i-16] + s0 + w[i-7] + s1) >>> 0;
    }
    let a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,h=h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e,6) ^ rotr(e,11) ^ rotr(e,25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a,2) ^ rotr(a,13) ^ rotr(a,22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h=g; g=f; f=e; e=(d+t1)>>>0; d=c; c=b; b=a; a=(t1+t2)>>>0;
    }
    h0=(h0+a)>>>0; h1=(h1+b)>>>0; h2=(h2+c)>>>0; h3=(h3+d)>>>0;
    h4=(h4+e)>>>0; h5=(h5+f)>>>0; h6=(h6+g)>>>0; h7=(h7+h)>>>0;
  }
  return [h0,h1,h2,h3,h4,h5,h6,h7].map((x) => x.toString(16).padStart(8, '0')).join('');
}

// Deterministic on EVERY client (secure web, insecure http, RN WebView):
// same code -> same topic, always. Async signature kept for callers.
async function familyTopics(code) {
  const clean = cleanRoomCode(code);
  if (!clean) throw new Error('bad room code');
  const hex = sha256Hex('cullen-octagon-family-v1:' + clean);
  const base = 'cullen-octagon-family-v1/' + hex.slice(0, 32);
  return { base, chat: base + '/chat', presence: base + '/presence' };
}

// ---------------------------------------------------------------------------
// MQTT 3.1.1 packet encoding
// ---------------------------------------------------------------------------

// Remaining-length variable byte integer (MQTT spec 2.2.3).
function encodeRemainingLength(len) {
  const bytes = [];
  let n = len;
  do {
    let digit = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) digit |= 0x80;
    bytes.push(digit);
  } while (n > 0);
  return bytes;
}

// Try to read a remaining-length varint at buf[offset].
// Returns { value, bytes } or null if the buffer doesn't hold it all yet.
function decodeRemainingLength(buf, offset) {
  let multiplier = 1;
  let value = 0;
  for (let i = 0; i < 4; i += 1) {
    if (offset + i >= buf.length) return null;
    const digit = buf[offset + i];
    value += (digit & 0x7f) * multiplier;
    if ((digit & 0x80) === 0) return { value, bytes: i + 1 };
    multiplier *= 128;
  }
  throw new Error('malformed MQTT remaining length');
}

function encodeString(str) {
  const bytes = utf8Encode(str);
  return [Math.floor(bytes.length / 256), bytes.length % 256, ...bytes];
}

function packet(headerByte, bodyBytes) {
  return Uint8Array.from([headerByte, ...encodeRemainingLength(bodyBytes.length), ...bodyBytes]);
}

// will: {topic, payload(string)} Last-Will (backlog8). Broker publishes
// it if this client vanishes without DISCONNECT (crash/kill/network),
// so peers drop the avatar at once instead of waiting out the 5s
// peer timeout. QoS 0, not retained: presence is heartbeat state,
// a retained bye would greet every future joiner.
function buildConnect(clientId, will) {
  const body = [
    ...encodeString('MQTT'),
    4, // protocol level 3.1.1
    will ? 0x06 : 0x02, // clean session (+ will flag, will QoS 0)
    Math.floor(KEEPALIVE_SEC / 256), KEEPALIVE_SEC % 256,
    ...encodeString(clientId),
  ];
  if (will) body.push(...encodeString(will.topic), ...encodeString(will.payload));
  return packet(0x10, body);
}

function buildSubscribe(packetId, topic) {
  const body = [Math.floor(packetId / 256), packetId % 256, ...encodeString(topic), 0]; // QoS 0
  return packet(0x82, body);
}

function buildPublish(topic, payloadBytes, retain) {
  const body = [...encodeString(topic), ...payloadBytes];
  return packet(0x30 | (retain ? 0x01 : 0x00), body); // QoS 0
}

function buildPuback(packetId) {
  return packet(0x40, [Math.floor(packetId / 256), packetId % 256]);
}

const PINGREQ = Uint8Array.from([0xc0, 0x00]);
const DISCONNECT = Uint8Array.from([0xe0, 0x00]);

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

// createNet({ url, onStatus, connectTimeoutMs?, maxReconnect? })
//   -> { connect, subscribe, publish, close, isConnected }
//
// onStatus(status, detail): 'connecting' | 'connected' | 'closed' | 'error'
// subscribe(topic, cb) works before or after connect (queued, and
// re-subscribed automatically after a reconnect). cb(payload, topic)
// where payload is the parsed JSON (or the raw string if not JSON).
// publish(topic, obj, { retain }) queues while connecting/reconnecting
// and flushes on (re)connect — so a host state publish during a blip
// still lands, but note queued guest actions could arrive late.
// connect() resolves on CONNACK once subscriptions queued before
// connect have been SUBACKed by the broker (3s fallback), so a peer
// publishing right after your connect() resolves can't beat your
// SUBSCRIBE and get dropped at QoS 0. It rejects only after the
// initial attempt plus up to maxReconnect backoff retries have failed.
// QoS 0 still means no delivery guarantee: guests should re-send
// `join` until public state arrives, and host actions should carry
// ids so a retried action can be de-duplicated.
function createNet(options) {
  const opts = options || {};
  const url = opts.url || BROKERS[0];
  const onStatus = typeof opts.onStatus === 'function' ? opts.onStatus : null;
  const connectTimeoutMs = opts.connectTimeoutMs || DEFAULT_CONNECT_TIMEOUT_MS;
  const maxReconnect = opts.maxReconnect == null ? DEFAULT_MAX_RECONNECT : opts.maxReconnect;
  let clientId; try { clientId = 'octagon-' + randomToken().slice(0, 16); }
  catch (e) { clientId = 'octagon-solo-' + Date.now().toString(36); }

  const subscriptions = new Map(); // topic -> Set<cb>
  let publishQueue = []; // [Uint8Array packets] waiting for a connection
  let ws = null;
  let connected = false; // true after CONNACK
  let intentionalClose = false;
  let reconnectAttempts = 0;
  let reconnectTimer = null;
  let pingTimer = null;
  let connectTimer = null;
  let packetIdSeq = 0;
  let rxBuffer = new Uint8Array(0); // stream reassembly across WS frames
  let blobChain = Promise.resolve(); // serialize async Blob reads in order
  let pendingConnect = null; // { resolve, reject } for connect()
  let pendingSubacks = new Set(); // SUBSCRIBE packet ids awaiting SUBACK
  let subackTimer = null;

  function status(s, detail) {
    if (!onStatus) return;
    try { onStatus(s, detail); } catch (e) { /* listener errors are not ours */ }
  }

  function nextPacketId() {
    packetIdSeq = (packetIdSeq % 65535) + 1;
    return packetIdSeq;
  }

  function rawSend(bytes) {
    if (ws && ws.readyState === 1) { // OPEN
      ws.send(bytes);
      return true;
    }
    return false;
  }

  function sendSubscribe(topic) {
    const id = nextPacketId();
    if (rawSend(buildSubscribe(id, topic))) pendingSubacks.add(id);
  }

  // Resolve connect() once we're connected and every subscription sent
  // so far has been acked (or the fallback timer in onConnack fires).
  function maybeSettleConnect() {
    if (pendingConnect && connected && pendingSubacks.size === 0) {
      if (subackTimer) { clearTimeout(subackTimer); subackTimer = null; }
      settleConnect(null);
    }
  }

  function stopPing() {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
  }

  function startPing() {
    stopPing();
    pingTimer = setInterval(() => { rawSend(PINGREQ); }, PING_INTERVAL_MS);
    if (pingTimer && typeof pingTimer.unref === 'function') pingTimer.unref();
  }

  function settleConnect(err) {
    if (!pendingConnect) return;
    const p = pendingConnect;
    pendingConnect = null;
    if (err) p.reject(err); else p.resolve();
  }

  function onConnack(returnCode) {
    if (returnCode !== 0) {
      status('error', 'CONNACK refused, return code ' + returnCode);
      if (ws) { try { ws.close(); } catch (e) { /* ignore */ } }
      return; // close handler drives retry / rejection
    }
    connected = true;
    reconnectAttempts = 0;
    if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
    // (Re)subscribe everything, then flush queued publishes.
    subscriptions.forEach((cbs, topic) => { if (cbs.size) sendSubscribe(topic); });
    const queued = publishQueue;
    publishQueue = [];
    queued.forEach((bytes) => rawSend(bytes));
    startPing();
    status('connected', url);
    if (pendingSubacks.size === 0) {
      settleConnect(null);
    } else {
      // Wait for SUBACKs (see connect() note), but never hang forever
      // on a broker that doesn't ack.
      if (subackTimer) clearTimeout(subackTimer);
      subackTimer = setTimeout(() => {
        subackTimer = null;
        if (connected) settleConnect(null);
      }, 3000);
      if (subackTimer && typeof subackTimer.unref === 'function') subackTimer.unref();
    }
  }

  function dispatchPublish(topic, payloadBytes) {
    const cbs = subscriptions.get(topic);
    if (!cbs || !cbs.size) return;
    const text = utf8Decode(payloadBytes);
    let payload = text;
    if (text) {
      try { payload = JSON.parse(text); } catch (e) { payload = text; }
    }
    cbs.forEach((cb) => {
      try { cb(payload, topic); } catch (e) { /* listener errors are not ours */ }
    });
  }

  function handlePacket(headerByte, body) {
    const type = headerByte >> 4;
    if (type === 2) { // CONNACK
      onConnack(body.length > 1 ? body[1] : -1);
    } else if (type === 3) { // PUBLISH
      const qos = (headerByte >> 1) & 0x03;
      if (body.length < 2) return;
      const topicLen = body[0] * 256 + body[1];
      const topic = utf8Decode(body.slice(2, 2 + topicLen));
      let offset = 2 + topicLen;
      if (qos > 0) { // packet identifier present (we subscribe QoS 0, but be safe)
        if (qos === 1 && body.length >= offset + 2) {
          rawSend(buildPuback(body[offset] * 256 + body[offset + 1]));
        }
        offset += 2;
      }
      dispatchPublish(topic, body.slice(offset));
    } else if (type === 9) { // SUBACK
      if (body.length >= 2) pendingSubacks.delete(body[0] * 256 + body[1]);
      maybeSettleConnect();
    }
    // PINGRESP (13) and others: nothing needed at QoS 0.
  }

  function feedBytes(bytes) {
    const merged = new Uint8Array(rxBuffer.length + bytes.length);
    merged.set(rxBuffer, 0);
    merged.set(bytes, rxBuffer.length);
    rxBuffer = merged;
    for (;;) {
      if (rxBuffer.length < 2) return;
      let rl;
      try {
        rl = decodeRemainingLength(rxBuffer, 1);
      } catch (e) {
        status('error', String(e && e.message || e));
        if (ws) { try { ws.close(); } catch (err) { /* ignore */ } }
        return;
      }
      if (!rl) return; // varint split across frames — wait for more
      const headerLen = 1 + rl.bytes;
      if (rxBuffer.length < headerLen + rl.value) return; // body incomplete
      const headerByte = rxBuffer[0];
      const body = rxBuffer.slice(headerLen, headerLen + rl.value);
      rxBuffer = rxBuffer.slice(headerLen + rl.value);
      handlePacket(headerByte, body);
    }
  }

  function handleMessage(data) {
    if (typeof data === 'string') {
      feedBytes(utf8Encode(data));
    } else if (data instanceof ArrayBuffer) {
      feedBytes(new Uint8Array(data));
    } else if (ArrayBuffer.isView(data)) {
      feedBytes(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    } else if (data && typeof data.arrayBuffer === 'function') {
      // Blob (some RN/browser paths): read async, preserving order.
      blobChain = blobChain
        .then(() => data.arrayBuffer())
        .then((buf) => feedBytes(new Uint8Array(buf)))
        .catch(() => { /* dropped frame; keepalive/reconnect will recover */ });
    }
  }

  function scheduleReconnect(reason) {
    if (intentionalClose) return;
    if (reconnectAttempts >= maxReconnect) {
      status('closed', reason || 'reconnect attempts exhausted');
      settleConnect(new Error('could not connect to ' + url + (reason ? ': ' + reason : '')));
      return;
    }
    reconnectAttempts += 1;
    const backoff = Math.min(400 * Math.pow(2, reconnectAttempts - 1), 8000)
      + Math.floor(Math.random() * 250);
    status('connecting', 'retry ' + reconnectAttempts + '/' + maxReconnect
      + ' in ' + backoff + 'ms' + (reason ? ' (' + reason + ')' : ''));
    reconnectTimer = setTimeout(() => { reconnectTimer = null; openSocket(); }, backoff);
    if (reconnectTimer && typeof reconnectTimer.unref === 'function') reconnectTimer.unref();
  }

  function openSocket() {
    if (typeof WebSocket === 'undefined') {
      const err = new Error('global WebSocket is not available in this runtime');
      status('error', err.message);
      settleConnect(err);
      return;
    }
    status('connecting', url);
    rxBuffer = new Uint8Array(0);
    pendingSubacks = new Set();
    let socket;
    try {
      socket = new WebSocket(url, 'mqtt'); // subprotocol required by brokers
    } catch (e) {
      status('error', String(e && e.message || e));
      scheduleReconnect(String(e && e.message || e));
      return;
    }
    ws = socket;
    try { socket.binaryType = 'arraybuffer'; } catch (e) { /* Blob path handles it */ }

    if (connectTimer) clearTimeout(connectTimer);
    connectTimer = setTimeout(() => {
      connectTimer = null;
      if (!connected && ws === socket) {
        status('error', 'connect timeout after ' + connectTimeoutMs + 'ms');
        try { socket.close(); } catch (e) { /* ignore */ } // close handler retries
      }
    }, connectTimeoutMs);
    if (connectTimer && typeof connectTimer.unref === 'function') connectTimer.unref();

    socket.onopen = () => { rawSend(buildConnect(clientId, opts.will)); };
    socket.onmessage = (event) => { if (ws === socket) handleMessage(event.data); };
    socket.onerror = (event) => {
      if (ws !== socket) return;
      const detail = (event && (event.message || event.type)) || 'websocket error';
      status('error', String(detail));
      // A close event follows an error; reconnect is driven from there
      // so we don't double-schedule.
    };
    socket.onclose = (event) => {
      if (ws !== socket) return;
      ws = null;
      const wasConnected = connected;
      connected = false;
      stopPing();
      if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
      if (intentionalClose) {
        status('closed', 'closed by client');
        settleConnect(new Error('closed before connecting'));
        return;
      }
      const reason = 'socket closed'
        + (event && event.code ? ' (code ' + event.code + ')' : '')
        + (wasConnected ? ' after connect' : ' before CONNACK');
      scheduleReconnect(reason);
    };
  }

  function connect() {
    if (connected) return Promise.resolve();
    if (pendingConnect) {
      return new Promise((resolve, reject) => {
        const prev = pendingConnect;
        pendingConnect = {
          resolve: () => { prev.resolve(); resolve(); },
          reject: (e) => { prev.reject(e); reject(e); },
        };
      });
    }
    intentionalClose = false;
    reconnectAttempts = 0;
    const promise = new Promise((resolve, reject) => {
      pendingConnect = { resolve, reject };
    });
    if (!ws && !reconnectTimer) openSocket();
    return promise;
  }

  function subscribe(topic, cb) {
    let cbs = subscriptions.get(topic);
    if (!cbs) { cbs = new Set(); subscriptions.set(topic, cbs); }
    const wasEmpty = cbs.size === 0;
    cbs.add(cb);
    if (connected && wasEmpty) sendSubscribe(topic);
    // If not connected yet, onConnack (re)subscribes everything.
    return function unsubscribe() { cbs.delete(cb); };
  }

  function publish(topic, obj, publishOpts) {
    const retain = !!(publishOpts && publishOpts.retain);
    const payload = (obj === null || obj === undefined)
      ? new Uint8Array(0) // empty payload; with retain, clears retained msg
      : utf8Encode(JSON.stringify(obj));
    const bytes = buildPublish(topic, payload, retain);
    if (connected && rawSend(bytes)) return;
    publishQueue.push(bytes); // flushed on (re)connect
  }

  function close() {
    intentionalClose = true;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
    stopPing();
    publishQueue = [];
    if (ws) {
      const socket = ws;
      if (connected) { try { socket.send(DISCONNECT); } catch (e) { /* ignore */ } }
      connected = false;
      try { socket.close(); } catch (e) { /* ignore */ }
      // onclose fires and reports 'closed'; if it never does, we're done anyway.
    } else {
      status('closed', 'closed by client');
    }
    settleConnect(new Error('closed before connecting'));
  }

  function isConnected() {
    return connected;
  }

  return { connect, subscribe, publish, close, isConnected };
}

export { BROKERS, createNet, familyTopics, makeRoomCode, cleanRoomCode, cleanName, cleanChat, randomToken, sha256Hex, buildConnect };
