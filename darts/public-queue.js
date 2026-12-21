// Public casual queue (2026-12-19): opt-in, real people only.
// Heartbeat roster on one topic per game; deterministic leader (lowest
// id) creates the normal host-authoritative room and broadcasts its
// code to named members only. No bots are added by the queue (a host
// may add labelled bots in the lobby afterwards). No money/ranked:
// public MQTT is plaintext, anyone can read/forge queue messages, so
// this is friendly casual matchmaking only -- see PUBLIC-QUEUE.md.
// Pure helpers + transport client + optional DOM mount; no deps.
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.PublicQueue = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  var MIN_HUMANS = 2, STALE_MS = 7000, HEARTBEAT_MS = 2000;
  var WAIT_MS = 6000;      // let 3rd/4th person arrive before starting
  var FULL_WAIT_MS = 1000; // full room starts sooner
  var ROSTER_CAP = 50, MIN_GAP_MS = 700; // incoming rate limit per id

  function cleanScope(s) {
    s = String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32);
    return s || 'public';
  }
  function queueTopic(game, scope) {
    var g = String(game || '').toLowerCase().replace(/[^a-z0-9-]/g, '') || 'game';
    return 'cullen-games-v1/queue/' + g + '/' + cleanScope(scope);
  }
  function cleanId(id) { return (typeof id === 'string' && /^[A-Za-z0-9-]{4,32}$/.test(id)) ? id : ''; }
  var BLOCKED_NAME = ['fuck','shit','bitch','nigger','nigga','faggot','cunt','whore','slut','rape','porn','sex','nude','kill','kys'];
  function cleanName(n) {
    var s = String(n == null ? '' : n)
      .replace(/https?:\/\/\S+|www\.\S+|\S+@\S+\.\S+/gi, ' ')
      .replace(/\+?\d[\d\s().-]{6,}\d/g, ' ')
      .replace(/[<>&"']/g, '').replace(/\s+/g, ' ').trim().slice(0, 16).trim();
    var squashed = s.toLowerCase().replace(/[^a-z]/g, '');
    if (!s || BLOCKED_NAME.some(function (w) { return squashed.indexOf(w) >= 0; })) return 'Player';
    return s;
  }
  // cfg: {maxPlayers, codeRe}
  function cleanQueueMsg(m, cfg) {
    if (!m || typeof m !== 'object') return null;
    cfg = cfg || {}; var max = cfg.maxPlayers || 4;
    if (m.type === 'q' || m.type === 'qleave') {
      var id = cleanId(m.id); if (!id) return null;
      return { type: m.type, id: id, name: cleanName(m.name) };
    }
    if (m.type === 'qstart') {
      var from = cleanId(m.from);
      var members = Array.isArray(m.members) ? m.members.map(cleanId).filter(Boolean) : [];
      members = members.filter(function (v, i) { return members.indexOf(v) === i; });
      var code = String(m.roomCode == null ? '' : m.roomCode).toUpperCase();
      if (!from || members.length < MIN_HUMANS || members.length > max) return null;
      if (members.indexOf(from) < 0) return null;
      if (cfg.codeRe && !cfg.codeRe.test(code)) return null;
      return { type: 'qstart', from: from, members: members, roomCode: code,
               matchId: typeof m.matchId === 'string' ? m.matchId.slice(0, 40) : '' };
    }
    return null;
  }
  function leaderId(roster) {
    var ids = Object.keys(roster || {}).sort();
    return ids.length ? ids[0] : null;
  }
  // Same guards as Octagon queue: named member, sender leads the roster
  // I can see, never dragged in while alone.
  function acceptStart(msg, myId, roster, cfg) {
    if (!msg || msg.type !== 'qstart' || !roster) return false;
    var max = (cfg && cfg.maxPlayers) || 4;
    if (Object.keys(roster).length < MIN_HUMANS) return false;
    if (!Array.isArray(msg.members) || msg.members.length < MIN_HUMANS || msg.members.length > max) return false;
    if (msg.members.indexOf(myId) < 0 || !roster[myId]) return false;
    if (msg.members.indexOf(msg.from) < 0 || !roster[msg.from]) return false;
    return leaderId(roster) === msg.from;
  }
  // Per-id min-gap limiter; first message always passes. Bounds flood
  // rendering/CPU from one sender. Cannot stop many-id floods (that
  // needs a server) -- roster cap bounds memory instead.
  function createRateLimiter(minGapMs) {
    var last = {};
    return {
      allow: function (id, now) {
        if (last[id] != null && now - last[id] < (minGapMs || MIN_GAP_MS)) return false;
        last[id] = now; return true;
      },
      prune: function (now) {
        Object.keys(last).forEach(function (k) { if (now - last[k] > 60000) delete last[k]; });
      },
    };
  }
  function pruneRoster(roster, now) {
    Object.keys(roster).forEach(function (k) {
      if (!roster[k] || now - roster[k].seen > STALE_MS) delete roster[k];
    });
  }

  // Transport client. cfg: {game, scope, maxPlayers, codeRe, netLib,
  // getName, genCode, isBlocked(name)->bool, onRoster(list,state),
  // onHost(code,members), onJoin(code,members), log}
  function createQueueClient(cfg) {
    var net = null, joined = false, done = false, timer = null;
    var starting = false, startTimers = []; // leader committed: qstart sent
    var roster = {}, limiter = createRateLimiter(MIN_GAP_MS);
    var readySince = null, startedMatchId = '';
    var myId = cfg.netLib.randomToken().slice(0, 12);
    var topic = queueTopic(cfg.game, cfg.scope);
    function log() { if (cfg.log) cfg.log.apply(null, arguments); }
    function list() {
      return Object.keys(roster).sort().map(function (k) { return roster[k]; });
    }
    function emit() { if (cfg.onRoster) cfg.onRoster(list(), { joined: joined, starting: starting, myId: myId, topic: topic }); }
    function beat() {
      if (!joined || starting || done || !net) return;
      roster[myId] = { id: myId, name: cleanName(cfg.getName()), seen: Date.now(), me: true };
      net.publish(topic, { type: 'q', id: myId, name: roster[myId].name });
    }
    function finish(kind, code, members) {
      if (done) return; done = true;
      log('[public-queue]', cfg.game, kind, 'room=' + code, 'members=' + members.length);
      leave(true);
      if (kind === 'host') cfg.onHost(code, members); else cfg.onJoin(code, members);
    }
    function maybeStart() {
      if (!joined || starting || done) return;
      var n = Object.keys(roster).length;
      if (n < MIN_HUMANS) { readySince = null; return; }
      if (readySince == null) readySince = Date.now();
      var wait = n >= (cfg.maxPlayers || 4) ? FULL_WAIT_MS : WAIT_MS;
      if (Date.now() - readySince < wait) return;
      if (leaderId(roster) !== myId) return; // only leader creates room
      var members = Object.keys(roster).sort().slice(0, cfg.maxPlayers || 4);
      var code = cfg.genCode();
      var msg = { type: 'qstart', from: myId, members: members, roomCode: code,
                  matchId: cfg.netLib.randomToken().slice(0, 12) };
      // Committed once qstart goes out: members join this room code,
      // so a Leave tap in this window must not orphan them or drag
      // the leader in after leaving. Stay joined+starting (UI shows
      // "Starting...", leave() is a no-op) until finish('host').
      starting = true;
      if (timer) { clearInterval(timer); timer = null; } // stop heartbeats
      // QoS 0 is at-most-once: repeat the start so a dropped packet
      // does not strand a member in the queue.
      startTimers = [0, 700, 1600].map(function (d) {
        return setTimeout(function () { if (net) net.publish(topic, msg); }, d);
      });
      startTimers.push(setTimeout(function () { finish('host', code, members); }, 1800));
      emit();
    }
    function onMsg(raw) {
      var msg = cleanQueueMsg(raw, cfg);
      // Not joined (left / finished) or leader-starting: ignore all.
      // The net stays subscribed after a manual leave, so without
      // this the roster refilled while out and a repeated qstart
      // dragged a rejoined member into the match they had left.
      if (!msg || !joined || starting || done === true) return;
      var now = Date.now();
      if (msg.type === 'q') {
        if (msg.id === myId) return;
        if (!limiter.allow(msg.id, now)) return;
        if (cfg.isBlocked && cfg.isBlocked(msg.name, msg.id)) { delete roster[msg.id]; emit(); return; }
        if (!roster[msg.id] && Object.keys(roster).length >= ROSTER_CAP) return;
        roster[msg.id] = { id: msg.id, name: msg.name, seen: now };
        emit();
      } else if (msg.type === 'qleave') {
        if (roster[msg.id]) { delete roster[msg.id]; emit(); }
      } else if (msg.type === 'qstart') {
        if (msg.from === myId) return;
        if (!limiter.allow('start:' + msg.from, now)) return;
        if (msg.matchId && msg.matchId === startedMatchId) return;
        // Blocked leader cannot drag me in (their name is filtered
        // from my roster, so acceptStart already fails; belt+braces).
        if (acceptStart(msg, myId, roster, cfg)) {
          startedMatchId = msg.matchId;
          finish('join', msg.roomCode, msg.members);
        } else {
          log('[public-queue]', cfg.game, 'ignored qstart from=' + msg.from.slice(0, 6));
        }
      }
    }
    function join() {
      if (joined || starting) return;
      // Rejoin after a finished match: finish() set done=true and
      // leave(true) closed net, but callers keep this client object,
      // so a bare `if (done) return` stranded the UI on "Waiting..."
      // forever. Reset for a fresh queue session; keep startedMatchId
      // so a repeated qstart for the old match cannot drag us back in.
      // Roster always resets: a fresh join must re-earn its roster
      // from live heartbeats, never inherit a pre-leave snapshot.
      done = false; roster = {}; readySince = null;
      joined = true;
      if (!net) {
        net = cfg.netLib.createNet({ onStatus: function () {} });
        if (net.connect) { var p = net.connect(); if (p && p.catch) p.catch(function () {}); }
        net.subscribe(topic, onMsg);
      }
      beat(); emit();
      if (timer) clearInterval(timer);
      timer = setInterval(function () {
        pruneRoster(roster, Date.now()); limiter.prune(Date.now());
        beat(); maybeStart(); emit();
      }, 1000);
      log('[public-queue]', cfg.game, 'joined topic=' + topic, 'me=' + myId.slice(0, 6));
    }
    function leave(silent) {
      // Leader-starting: qstart is already out, members are joining
      // the room. A user Leave here cannot un-send it -- no-op (UI
      // shows Starting...) instead of silently dragging them in.
      // Silent teardown before finish() cancels the pending start.
      if (starting && !silent) return;
      if (starting && !done) {
        startTimers.forEach(clearTimeout); startTimers = [];
      }
      starting = false;
      var was = joined; joined = false;
      if (timer) { clearInterval(timer); timer = null; }
      if (net && was && !silent) net.publish(topic, { type: 'qleave', id: myId, name: cleanName(cfg.getName()) });
      if (net && silent) { try { net.close(); } catch (e) {} net = null; }
      roster = {}; readySince = null; emit();
    }
    return { join: join, leave: leave, myId: myId, topic: topic,
             state: function () { return { joined: joined, starting: starting, done: !!done, roster: list() }; } };
  }

  // DOM mount (web). cfg as above + {mount, blockedKey, supportUrl}
  function mountPublicQueue(cfg) {
    var mount = cfg.mount; if (!mount) return null;
    var blocked = [];
    try { blocked = JSON.parse(localStorage.getItem(cfg.blockedKey) || '[]'); if (!Array.isArray(blocked)) blocked = []; } catch (e) { blocked = []; }
    function nameKey(n) { return cleanName(n).toLowerCase(); }
    function isBlockedName(n, id) { return blocked.some(function (b) { return (id && b.id && b.id === id) || b.nameKey === nameKey(n); }); }
    function persist() { try { localStorage.setItem(cfg.blockedKey, JSON.stringify(blocked.slice(-200))); } catch (e) {} }
    function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    var notice = '', lastList = [], joined = false, starting = false;
    var client = createQueueClient(Object.assign({}, cfg, {
      isBlocked: isBlockedName,
      onRoster: function (l, st) { lastList = l; joined = st.joined; starting = !!st.starting; draw(); },
    }));
    function draw() {
      var others = lastList.filter(function (p) { return p.id !== client.myId && !isBlockedName(p.name, p.id); });
      mount.innerHTML =
        '<h2>🌐 Play people online</h2>' +
        '<p class="note">Real people · no bots · no money<br>' +
        'Name is public — no full name.<br>' +
        '2+ waiting = room starts.</p>' +
        (notice ? '<p class="note" role="status">' + esc(notice) + '</p>' : '') +
        '<button type="button" data-q="' + (joined ? 'leave' : 'join') + '"' +
        (starting ? ' disabled' : '') + '>' +
        (starting ? 'Starting…' : joined ? 'Leave queue (' + lastList.length + ' waiting)' : 'Join public queue') + '</button>' +
        (joined && others.length ? others.map(function (p) {
          return '<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin:6px 0">' +
            '<span>● ' + esc(p.name) + ' · waiting</span><span>' +
            '<button type="button" data-block="' + esc(p.id) + '">Block</button> ' +
            '<button type="button" data-report="' + esc(p.id) + '">Report</button></span></div>';
        }).join('') : '') +
        (joined && !others.length ? '<p class="note">Waiting… keep this open. No fake players.</p>' : '') +
        (blocked.length ? '<p class="note">Blocked here (' + blocked.length + '): ' +
          blocked.map(function (b) { return '<button type="button" data-unblock="' + esc(b.nameKey) + '">' + esc(b.name) + ' · Unblock</button>'; }).join(' ') + '</p>' : '');
      mount.querySelectorAll('[data-q]').forEach(function (b) {
        b.onclick = function () { if (starting) return; if (joined) { client.leave(); notice = 'Left the queue.'; } else { notice = ''; client.join(); } draw(); };
      });
      mount.querySelectorAll('[data-block]').forEach(function (b) {
        b.onclick = function () {
          var p = lastList.filter(function (x) { return x.id === b.dataset.block; })[0]; if (!p) return;
          if (!isBlockedName(p.name, p.id)) blocked.push({ name: p.name, nameKey: nameKey(p.name), id: p.id, ts: Date.now() });
          lastList = lastList.filter(function (x) { return x.id === client.myId || !isBlockedName(x.name, x.id); });
          persist(); notice = p.name + ' blocked here.'; draw();
        };
      });
      mount.querySelectorAll('[data-report]').forEach(function (b) {
        b.onclick = function () {
          var p = lastList.filter(function (x) { return x.id === b.dataset.report; })[0]; if (!p) return;
          if (!isBlockedName(p.name, p.id)) blocked.push({ name: p.name, nameKey: nameKey(p.name), id: p.id, ts: Date.now() });
          lastList = lastList.filter(function (x) { return x.id === client.myId || !isBlockedName(x.name, x.id); });
          persist(); notice = 'Blocked. Send the opened report — reviewed in 24h.';
          window.open(cfg.supportUrl + (cfg.supportUrl.indexOf('?') >= 0 ? '&' : '?') + 'report=1&context=queue', '_blank'); // no PII in URL
          draw();
        };
      });
      mount.querySelectorAll('[data-unblock]').forEach(function (b) {
        b.onclick = function () { blocked = blocked.filter(function (x) { return x.nameKey !== b.dataset.unblock; }); persist(); draw(); };
      });
    }
    draw();
    return client;
  }

  return { MIN_HUMANS: MIN_HUMANS, STALE_MS: STALE_MS, HEARTBEAT_MS: HEARTBEAT_MS,
           WAIT_MS: WAIT_MS, ROSTER_CAP: ROSTER_CAP, cleanScope: cleanScope,
           queueTopic: queueTopic, cleanQueueMsg: cleanQueueMsg, leaderId: leaderId,
           acceptStart: acceptStart, createRateLimiter: createRateLimiter,
           pruneRoster: pruneRoster, createQueueClient: createQueueClient,
           mountPublicQueue: mountPublicQueue, cleanName: cleanName };
});
