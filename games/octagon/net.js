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

// 16+ hex chars from Math.random/Date. NOT cryptographic — just hard
// enough to guess for a friendly game's hand topic / player token.
function randomToken() {
  // Random chunks first (a timestamp prefix would be predictable and
  // identical across clients); Date.now() is mixed into the last chunk.
  const chunk = () => Math.floor(Math.random() * 0xffffffff);
  const mixed = (chunk() ^ (Date.now() & 0xffffffff)) >>> 0;
  return [chunk(), chunk(), mixed]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}


const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L lookalikes
function makeRoomCode() {
  const rnd = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(rnd);
  else for (let i = 0; i < 8; i++) rnd[i] = Math.floor(Math.random() * 256);
  const s = [...rnd].map((b) => ROOM_ALPHABET[b % ROOM_ALPHABET.length]).join('');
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
async function familyTopics(code) {
  const clean = cleanRoomCode(code);
  if (!clean) throw new Error('bad room code');
  let hex;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', utf8Encode('cullen-octagon-family-v1:' + clean));
    hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } else {
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (const ch of clean) { h1 = Math.imul(h1 ^ ch.charCodeAt(0), 0x01000193) >>> 0; h2 = Math.imul(h2 + ch.charCodeAt(0), 0x85ebca6b) >>> 0; }
    hex = h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  }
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

function buildConnect(clientId) {
  const body = [
    ...encodeString('MQTT'),
    4, // protocol level 3.1.1
    0x02, // connect flags: clean session, no will/auth
    Math.floor(KEEPALIVE_SEC / 256), KEEPALIVE_SEC % 256,
    ...encodeString(clientId),
  ];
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
  const clientId = 'octagon-' + randomToken().slice(0, 16);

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

    socket.onopen = () => { rawSend(buildConnect(clientId)); };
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

export { BROKERS, createNet, familyTopics, makeRoomCode, cleanRoomCode, cleanName, cleanChat, randomToken };
