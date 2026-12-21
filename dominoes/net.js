// Vendored from dominoes dominoes/src/net.js — do not edit here; edit the app source and re-vendor.
(function () {
var module = { exports: {} };
var exports = module.exports;
// Realtime transport for virtual-hands dominoes: host-authoritative state
// over a free public MQTT-over-WebSocket broker.
//
// Why hand-rolled MQTT: zero new dependencies, pure JS, and the global
// WebSocket exists in Expo Go (React Native), browsers, and modern Node
// (>= 22). We only need a tiny slice of MQTT 3.1.1: CONNECT/CONNACK,
// SUBSCRIBE/SUBACK, PUBLISH QoS 0 (optional retain), PINGREQ/PINGRESP,
// DISCONNECT. Exact topics only — no wildcard matching on this side
// (the broker does delivery; we dispatch by exact topic string).
//
// SECURITY NOTE (public-broker MVP, interim-hardened 2026-12-18):
// anyone who knows/guesses the room code can subscribe to the public,
// join, and action topics — and join/action payloads carry the guest
// token, so a code-holder can learn it and subscribe to that hand topic
// too, or publish fake state/actions. Crypto-random tokens and 6-letter
// codes stop guessing; they do NOT make hands private from code-holders.
// Hands are never published retained (a retained hand would sit on the
// broker for the next subscriber of that topic). The hardened next step
// is Supabase (anonymous auth + RLS + private channels), staged in
// dominoes-midnight-2026-12-18/security/. Copy must say this honestly:
// "shown only on your phone", never "private" without the code caveat.
//
// Payloads are JSON. publish(topic, null, { retain: true }) sends an
// empty retained payload, which clears a retained message on brokers
// that support retain. NOTE: verified 2026-12-16 that the EMQX public
// broker does NOT deliver retained messages to later subscribers
// (encoder bytes checked against the spec; live delivery works), so
// the app must NOT rely on retain for late joiners — the host should
// re-publish public state + hands whenever a join arrives.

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
// Half-open watchdog: a silently dead socket (emulator NAT drop, broker
// restart, long idle) never fires onclose, so the client sits on a stale
// board forever ("Room: closed" / missed moves). If nothing at all has
// arrived for this long while connected (PINGRESP should land every
// PING_INTERVAL_MS), force-close and let reconnect+resync recover.
const RX_WATCHDOG_MS = 75000;
const DEFAULT_CONNECT_TIMEOUT_MS = 8000;
// Reconnect forever by default: a party game must survive a broker blip
// or a phone sleeping through several backoff windows. Giving up after
// a handful of tries left guests permanently stranded on a stale board.
// Callers can still pass maxReconnect to bound it (tests do).
const DEFAULT_MAX_RECONNECT = Infinity;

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

// 128-bit token from a CSPRNG (crypto.getRandomValues on web/Node,
// expo-crypto on React Native/Hermes). FAILS CLOSED: a Math.random
// fallback for the value guarding a hand topic is how weak tokens happen.
// NOTE: on the public broker the token is still sent in join/action
// payloads, so anyone holding the room code can learn it — this stops
// guessing, not code-holders. Supabase auth is the real fix (staged).
function secureRandomBytes(n) {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (c && typeof c.getRandomValues === 'function') {
    return c.getRandomValues(new Uint8Array(n));
  }
  if (typeof require === 'function') {
    try {
      const Crypto = require('expo-crypto');
      if (Crypto && typeof Crypto.getRandomBytes === 'function') {
        return Crypto.getRandomBytes(n);
      }
    } catch (e) { /* fall through to the throw below */ }
  }
  throw new Error('No secure random source (need crypto.getRandomValues or expo-crypto)');
}

function randomToken() {
  return Array.from(secureRandomBytes(16),
    (b) => b.toString(16).padStart(2, '0')).join('');
}

function topicsFor(code) {
  const clean = String(code == null ? '' : code).toUpperCase().replace(/[^A-Z0-9-]/g, '');
  const base = 'cullen-dominoes-v1/' + clean;
  return {
    base,
    join: base + '/join', // guest -> host: { token, name }
    action: base + '/action', // guest -> host: { token, type, ... }
    public: base + '/public', // host -> all: public table state (re-publish on join; no retain on EMQX)
    hand: (token) => base + '/hand/' + String(token), // host -> one guest
  };
}

// Same-match sync gate (2026-12-19i). Root cause of "joining not same
// match": public state carried no host/match identity and no sequence,
// so a guest accepted ANY broadcast on the room-code topic — a second
// host instance with the same code, a stale queued lobby/game publish
// flushed after reconnect, or an out-of-order QoS-0 state could replace
// the real match. Hosts now stamp {room, hostId, seq, sentAt} on every
// public/hand publish (seq monotonic per host session). The guest pins
// the first host that seats it (hand message with playerId) and drops
// other hosts and stale seqs. Legacy hosts without stamps still work
// (never pinned). A pinned host's "closed" unpins so a re-created room
// with the same code can seat the guest again.
// Dead-host re-pin (2026-12-20): "closed" only arrives on a graceful
// leave. If the pinned host tab crashes / is killed / loses its socket
// for good and a replacement host re-creates the same code, the guest's
// resync announce gets seated by the new host — but the pin dropped
// that hand (and every public) forever, stranding the guest in the old
// match. So: a hand that seats us from another host re-pins ONLY when
// the pinned host has been silent >30s (its heartbeat is 4s, so a live
// host is never stolen from; hand topic is token-specific, so the new
// host must have heard our announce). Public state alone never re-pins.
const REPIN_SILENCE_MS = 30000;
function createSyncGate(nowFn) {
  const now = typeof nowFn === 'function' ? nowFn : Date.now;
  let pinnedHostId = null;
  let lastPinnedAt = 0; // last accepted message from the pinned host
  const lastPublicSeq = {}; // hostId -> highest seq accepted
  const lastHandSeq = {};
  function stale(map, m) {
    if (!m.hostId || typeof m.seq !== 'number') return false;
    if (map[m.hostId] != null && m.seq <= map[m.hostId]) return true;
    map[m.hostId] = m.seq;
    return false;
  }
  return {
    acceptPublic(m) {
      if (!m || !Array.isArray(m.players)) return false;
      if (m.hostId && pinnedHostId && m.hostId !== pinnedHostId) return false;
      if (stale(lastPublicSeq, m)) return false;
      if (m.hostId && m.hostId === pinnedHostId) lastPinnedAt = now();
      if (m.hostLeft && m.hostId && m.hostId === pinnedHostId) pinnedHostId = null;
      return true;
    },
    acceptHand(m) {
      if (!m || typeof m !== 'object') return false;
      const otherHost = !!(m.hostId && pinnedHostId && m.hostId !== pinnedHostId);
      // Re-pin only on a seating hand after the pinned host went silent
      // (see REPIN_SILENCE_MS note); a live pinned host keeps the match.
      const repin = otherHost && !!m.playerId && now() - lastPinnedAt > REPIN_SILENCE_MS;
      if (otherHost && !repin) return false;
      if (stale(lastHandSeq, m)) return false;
      // First host to seat us wins the pin; a "full" notice does not pin
      // (another host instance may still have a seat).
      if (m.hostId && m.playerId && (!pinnedHostId || repin)) {
        pinnedHostId = m.hostId;
        lastPinnedAt = now();
      } else if (m.hostId && m.hostId === pinnedHostId) {
        lastPinnedAt = now();
      }
      return true;
    },
    pinned() { return pinnedHostId; },
    reset() {
      pinnedHostId = null;
      lastPinnedAt = 0;
      Object.keys(lastPublicSeq).forEach((k) => delete lastPublicSeq[k]);
      Object.keys(lastHandSeq).forEach((k) => delete lastHandSeq[k]);
    },
  };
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

// createNet({ url, onStatus, onReconnect?, connectTimeoutMs?, maxReconnect? })
//   -> { connect, subscribe, publish, close, isConnected }
//
// onStatus(status, detail): 'connecting' | 'reconnecting' | 'connected'
//   | 'closed' | 'error'  ('closed' only on intentional close() or when a
//   finite maxReconnect is exhausted; drops report 'reconnecting')
// onReconnect(): fired on every CONNACK after the first, once
//   subscriptions are re-sent. QoS 0 means moves published while this
//   client was down are gone, so the app MUST resync here: guests
//   re-send `join` (host re-publishes public state + hand), hosts
//   re-broadcast lobby/game state.
// subscribe(topic, cb) works before or after connect (queued, and
// re-subscribed automatically after a reconnect). cb(payload, topic)
// where payload is the parsed JSON (or the raw string if not JSON).
// publish(topic, obj, { retain }) queues while connecting/reconnecting.
// NEVER retain a hand (or public state): retained payloads persist on
// the broker for later subscribers. Retain is only for clearing a
// legacy retained topic: publish(topic, null, { retain: true }).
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
  const onReconnect = typeof opts.onReconnect === 'function' ? opts.onReconnect : null;
  const pingIntervalMs = opts.pingIntervalMs || PING_INTERVAL_MS;
  const rxWatchdogMs = opts.rxWatchdogMs || RX_WATCHDOG_MS;
  const connectTimeoutMs = opts.connectTimeoutMs || DEFAULT_CONNECT_TIMEOUT_MS;
  const maxReconnect = opts.maxReconnect == null ? DEFAULT_MAX_RECONNECT : opts.maxReconnect;
  const clientId = 'dominoes-' + Date.now().toString(16) + '-' +
    Math.floor(Math.random() * 0xffffffff).toString(16); // not a secret

  const subscriptions = new Map(); // topic -> Set<cb>
  let publishQueue = []; // [{bytes, key}] waiting; key=topic for coalesced state publishes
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
  let everConnected = false; // distinguishes first CONNACK from reconnects
  let lastRxAt = 0; // last inbound packet time, for the half-open watchdog

  function status(s, detail) {
    if (!onStatus) return;
    try { onStatus(s, detail); } catch (e) { /* listener errors are not ours */ }
  }

  // Opt-in send/receive instrumentation (opts.debug, opts.label).
  // NEVER logs tokens/action ids/hand tiles: hand topics are redacted
  // and payloads summarized to type/phase/player ids/counts only.
  // This is how the 2026-12-18 stale-lobby rebroadcast was proven:
  // SEND public players=p1,p2 followed by SEND public players=p1.
  const debug = !!opts.debug;
  const label = opts.label || 'net';
  function logTopic(topic) {
    return String(topic).replace(/\/hand\/[^/]+$/, '/hand/<redacted>');
  }
  function logPayload(obj) {
    if (!obj || typeof obj !== 'object') return obj == null ? 'empty' : typeof obj;
    const bits = [];
    if (obj.type) bits.push('type=' + obj.type);
    if (obj.phase) bits.push('phase=' + obj.phase);
    if (obj.lobby) bits.push('lobby=true');
    if (Array.isArray(obj.players)) bits.push('players=' + obj.players.map((p) => p && p.id).join(','));
    if (obj.playerId) bits.push('playerId=' + obj.playerId);
    if (obj.room) bits.push('room=' + obj.room);
    if (obj.hostId) bits.push('host=' + String(obj.hostId).slice(0, 6));
    if (typeof obj.seq === 'number') bits.push('seq=' + obj.seq);
    if (obj.resync) bits.push('resync=true');
    if (obj.turn) bits.push('turn=' + obj.turn);
    if (Array.isArray(obj.board)) bits.push('board=' + obj.board.length);
    if (obj.name) bits.push('name=' + obj.name);
    if (Array.isArray(obj.hand)) bits.push('handCount=' + obj.hand.length);
    if (obj.notice) bits.push('notice=yes');
    return bits.join(' ') || 'object';
  }
  function dlog(...args) {
    if (debug && typeof console !== 'undefined') console.log('[dom-net:' + label + ']', ...args);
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
    lastRxAt = Date.now();
    pingTimer = setInterval(() => {
      if (connected && Date.now() - lastRxAt > rxWatchdogMs) {
        status('error', 'no broker traffic for ' + rxWatchdogMs + 'ms; forcing reconnect');
        if (ws) { try { ws.close(); } catch (e) { /* close handler reconnects */ } }
        return;
      }
      rawSend(PINGREQ);
    }, pingIntervalMs);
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
    dlog('CONNACK ok reconnect=' + everConnected, 'queuedPublishes=' + publishQueue.length);
    reconnectAttempts = 0;
    lastRxAt = Date.now();
    const isReconnect = everConnected;
    everConnected = true;
    if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
    // (Re)subscribe everything, then flush queued publishes.
    subscriptions.forEach((cbs, topic) => { if (cbs.size) sendSubscribe(topic); });
    const queued = publishQueue;
    publishQueue = [];
    queued.forEach((entry) => rawSend(entry.bytes));
    startPing();
    status('connected', url);
    if (isReconnect && onReconnect) {
      try { onReconnect(); } catch (e) { /* app resync errors are not ours */ }
    }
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
    dlog('RECV', logTopic(topic), logPayload(payload));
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
    if (bytes.length) lastRxAt = Date.now();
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
    const backoff = Math.min(400 * Math.pow(2, reconnectAttempts - 1), 15000)
      + Math.floor(Math.random() * 250);
    status('reconnecting', 'retry ' + reconnectAttempts + '/' + maxReconnect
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
    dlog('SUBSCRIBE', logTopic(topic), 'connected=' + connected);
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
    // Coalesce (19i): state publishes (public/hand) queued while offline
    // supersede each other — only the newest per topic flushes on
    // reconnect, so a guest never replays a stale lobby/board after the
    // current one. Join/action publishes are never coalesced.
    const coalesce = !!(publishOpts && publishOpts.coalesce);
    const payload = (obj === null || obj === undefined)
      ? new Uint8Array(0) // empty payload; with retain, clears retained msg
      : utf8Encode(JSON.stringify(obj));
    const bytes = buildPublish(topic, payload, retain);
    if (connected && rawSend(bytes)) {
      dlog('SEND', logTopic(topic), logPayload(obj));
      return;
    }
    dlog('QUEUE (not connected)', logTopic(topic), logPayload(obj));
    if (coalesce) publishQueue = publishQueue.filter((e) => e.key !== topic);
    publishQueue.push({ bytes, key: coalesce ? topic : null });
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

module.exports = { BROKERS, createNet, topicsFor, randomToken, createSyncGate };

if (typeof window !== 'undefined') { window.DominoNet = module.exports; }
})();
