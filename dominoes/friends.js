// Friends (web, staged swarm-2026-12-21a). Mirrors app src/friendCodes.js
// + src/Friends.js: same localStorage keys/shape as RN AsyncStorage, so a
// friend saved on one surface is the same record shape on the other.
// No account, no contacts permission, no server list: my code + saved
// friends live only on this device. Knowing a code only lets someone be
// added/invited by link — it is never broadcast in a room.
// Chat gate: friends-only by DEFAULT in public/queue rooms (strangers'
// messages hidden, send held until a saved friend is present); private
// invite rooms chat normally (you invited them). Server enforces the
// declared-friends policy too (hashed codes, queue rooms); this client
// gate is the visible half. Blocked names always hidden.
(function () {
  'use strict';
  var FRIENDS_KEY = 'dominoes-friends-v1';
  var MY_FRIEND_KEY = 'dominoes-my-friend-code-v1';
  var BLOCKED_KEY = 'dominoes-blocked-v1';
  var CHAT_FRIENDS_ONLY_KEY = 'dominoes-chat-friends-only-v1';
  var CHAT_FRIENDS_ONLY_DEFAULT = true;
  var FRIENDS_CAP = 200;
  var CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  var PRIVACY_NOTE = 'Friends are stored only on this device — no account, ' +
    'no contacts permission. Share your code only with people you know.';
  var MIN_AGE_NOTE = 'For ages 13+. Only add people you know; Block / Report ' +
    'sit by every name.';

  function cleanName(n, fallback) {
    var s = String(n == null ? '' : n).replace(/[^\w .'-]/g, '').trim().slice(0, 16);
    return s || fallback || 'Friend';
  }
  function genFriendCode(rand) {
    var code = '';
    if (typeof rand === 'function') {
      for (var n = 0; n < 8; n += 1) {
        code += CODE_LETTERS[Math.floor(rand() * CODE_LETTERS.length) % CODE_LETTERS.length];
      }
      return code;
    }
    var c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (!c || !c.getRandomValues) throw new Error('No secure random source for friend code');
    while (code.length < 8) {
      var b = c.getRandomValues(new Uint8Array(1))[0];
      if (b < 230) code += CODE_LETTERS[b % CODE_LETTERS.length];
    }
    return code;
  }
  function normalizeFriendCode(input) {
    if (typeof input !== 'string') return null;
    var code = input.trim().toUpperCase().replace(/[-\s]/g, '');
    return /^[A-Z]{8}$/.test(code) ? code : null;
  }
  function formatFriendCode(code) {
    var c = normalizeFriendCode(code);
    return c ? c.slice(0, 4) + '-' + c.slice(4) : '';
  }
  function parseFriendInput(input) {
    if (typeof input !== 'string' || !input.trim()) return null;
    var text = input.trim();
    var link = text.match(/[?&]friend=([A-Za-z-]{8,9})/) || text.match(/friend\/([A-Za-z-]{8,9})/);
    var code = normalizeFriendCode(link ? link[1] : text);
    if (!code) return null;
    var name = '';
    var nm = text.match(/[?&]name=([^&#]+)/);
    if (nm) { try { name = cleanName(decodeURIComponent(nm[1]), ''); } catch (e) { name = ''; } }
    return { code: code, name: name };
  }
  function friendLink(base, code, name) {
    var c = normalizeFriendCode(code);
    if (!c) return base;
    var url = base + (base.indexOf('?') >= 0 ? '&' : '?') + 'friend=' + formatFriendCode(c);
    var n = name ? cleanName(name, '') : '';
    if (n && n !== 'Player') url += '&name=' + encodeURIComponent(n);
    return url;
  }
  function normalizeFriends(raw) {
    var list = raw;
    if (typeof raw === 'string') { try { list = JSON.parse(raw); } catch (e) { list = []; } }
    if (!Array.isArray(list)) return [];
    var seen = {}, out = [];
    list.forEach(function (e) {
      if (!e || typeof e !== 'object') return;
      var code = normalizeFriendCode(e.code);
      if (!code || seen[code]) return;
      seen[code] = true;
      out.push({ code: code, name: cleanName(e.name), ts: Number(e.ts) || 0,
        lastInviteAt: Number(e.lastInviteAt) || 0 });
    });
    return out.slice(-FRIENDS_CAP);
  }
  function addFriend(friends, entry, myCode) {
    var list = normalizeFriends(friends);
    var code = entry && normalizeFriendCode(entry.code);
    if (!code) return { list: list, added: false, reason: 'bad-code' };
    if (myCode && code === normalizeFriendCode(myCode)) {
      return { list: list, added: false, reason: 'self' };
    }
    var name = cleanName(entry.name);
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].code === code) {
        var next = list.slice();
        if (name !== 'Friend') next[i] = Object.assign({}, next[i], { name: name });
        return { list: next, added: false, reason: 'already' };
      }
    }
    return { list: list.concat([{ code: code, name: name,
      ts: Number(entry.ts) || Date.now(), lastInviteAt: 0 }]).slice(-FRIENDS_CAP),
      added: true, reason: 'added' };
  }
  function removeFriend(friends, code) {
    var c = normalizeFriendCode(code);
    return normalizeFriends(friends).filter(function (f) { return f.code !== c; });
  }
  function markInvited(friends, code, now) {
    var c = normalizeFriendCode(code);
    return normalizeFriends(friends).map(function (f) {
      return f.code === c ? Object.assign({}, f, { lastInviteAt: Number(now) || Date.now() }) : f;
    });
  }
  function nameKey(n) { return cleanName(n, 'Player').toLowerCase(); }
  // One chat message: visible? ctx {friendsOnly, isPrivateRoom, isOwn,
  // fromName, friends, blockedNames}
  function chatVisible(ctx) {
    var c = ctx || {};
    var blocked = (c.blockedNames || []).map(function (n) { return String(n).toLowerCase(); });
    if (!c.isOwn && blocked.indexOf(nameKey(c.fromName)) >= 0) return false;
    if (c.isOwn || c.isPrivateRoom || !c.friendsOnly) return true;
    return normalizeFriends(c.friends).some(function (f) {
      return nameKey(f.name) === nameKey(c.fromName);
    });
  }
  function canSendChat(ctx) {
    var c = ctx || {};
    if (c.isPrivateRoom || !c.friendsOnly) return true;
    var names = (c.playerNames || []).map(nameKey);
    return normalizeFriends(c.friends).some(function (f) {
      return names.indexOf(nameKey(f.name)) >= 0;
    });
  }

  var api = { FRIENDS_KEY: FRIENDS_KEY, MY_FRIEND_KEY: MY_FRIEND_KEY,
    BLOCKED_KEY: BLOCKED_KEY, CHAT_FRIENDS_ONLY_KEY: CHAT_FRIENDS_ONLY_KEY,
    CHAT_FRIENDS_ONLY_DEFAULT: CHAT_FRIENDS_ONLY_DEFAULT,
    PRIVACY_NOTE: PRIVACY_NOTE, MIN_AGE_NOTE: MIN_AGE_NOTE,
    genFriendCode: genFriendCode, normalizeFriendCode: normalizeFriendCode,
    formatFriendCode: formatFriendCode, parseFriendInput: parseFriendInput,
    friendLink: friendLink, normalizeFriends: normalizeFriends,
    addFriend: addFriend, removeFriend: removeFriend, markInvited: markInvited,
    chatVisible: chatVisible, canSendChat: canSendChat, cleanName: cleanName };
  if (typeof window === 'undefined' && typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  window.DominoesFriends = api;

  // ---- UI ----
  var mount = document.getElementById('friends-panel');
  if (!mount) return;
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>\"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function load(key, fallback) {
    try { var v = localStorage.getItem(key); return v == null ? fallback : v; }
    catch (e) { return fallback; }
  }
  function save(key, v) { try { localStorage.setItem(key, v); } catch (e) {} }
  var mine = normalizeFriendCode(load(MY_FRIEND_KEY, ''));
  if (!mine) {
    try { mine = genFriendCode(); save(MY_FRIEND_KEY, mine); } catch (e) { mine = null; }
  }
  var friends = normalizeFriends(load(FRIENDS_KEY, '[]'));
  var notice = '', pendingInvite = null; // {name, link}
  function persist() { friends = normalizeFriends(friends); save(FRIENDS_KEY, JSON.stringify(friends)); }
  function myName() {
    var ids = ['cx-name', 'play-name', 'join-name', 'splash-name'];
    for (var i = 0; i < ids.length; i += 1) {
      var el = document.getElementById(ids[i]);
      if (el && el.value && el.value.trim()) return el.value.trim();
    }
    return 'Player';
  }
  function base() { return location.origin + location.pathname; }
  function copyText(text, done) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, done);
    } else {
      var ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (e) {}
      ta.remove(); done();
    }
  }
  function shareText(text, url, done) {
    if (navigator.share) {
      navigator.share({ title: 'Dominoes', text: text, url: url })
        .then(done, function () { copyText(url, done); });
    } else copyText(url, done);
  }
  function blockPerson(name) {
    var blocked = [];
    try { blocked = JSON.parse(load(BLOCKED_KEY, '[]')); } catch (e) {}
    if (!Array.isArray(blocked)) blocked = [];
    var key = nameKey(name);
    if (!blocked.some(function (b) { return b.nameKey === key; })) {
      blocked.push({ name: cleanName(name), nameKey: key, id: null, ts: Date.now() });
    }
    save(BLOCKED_KEY, JSON.stringify(blocked.slice(-200)));
  }
  function invite(friend) {
    function deliver(link) {
      friends = markInvited(friends, friend.code); persist();
      pendingInvite = { name: friend.name, link: link };
      notice = 'Room link ready for ' + friend.name + ' — share or copy it to them.';
      draw();
    }
    var link = window.__cxInviteLink ? window.__cxInviteLink() : null;
    if (link) { deliver(link); return; }
    var create = document.getElementById('cx-create');
    if (!create) {
      var info = window.__cxRoomInfo ? window.__cxRoomInfo() : null;
      notice = info && info.queue
        ? 'You are in a ' + info.queue + ' room — Leave it first, then Invite opens a private room for ' + friend.name + '.'
        : 'Start an Invite friend room first, then Invite sends ' + friend.name + ' its link.';
      draw(); return;
    }
    notice = 'Opening a room for ' + friend.name + '…'; draw();
    create.click();
    var tries = 0;
    (function poll() {
      var l = window.__cxInviteLink ? window.__cxInviteLink() : null;
      if (l) { deliver(l); return; }
      // Cold wake can take up to the 120s warm-up window (queued
      // join auto-runs then); poll past it, not just 10s.
      if ((tries += 1) > 540) {
        notice = 'Room did not open — check the game server, then tap Invite again.';
        draw(); return;
      }
      setTimeout(poll, 250);
    })();
  }
  function draw() {
    var friendsOnly = load(CHAT_FRIENDS_ONLY_KEY, CHAT_FRIENDS_ONLY_DEFAULT ? '1' : '0') !== '0';
    mount.innerHTML =
      '<h2 style="margin:2px 0">Friends</h2>' +
      '<p class="note">' + esc(PRIVACY_NOTE) + ' ' + esc(MIN_AGE_NOTE) + '</p>' +
      (mine
        ? '<p class="note">Your friend code: <b id="fr-my-code" style="font-size:1.4rem;letter-spacing:.08em">' +
          esc(formatFriendCode(mine)) + '</b></p>' +
          '<div><button type="button" id="fr-share-code">Share my code</button>' +
          '<button type="button" id="fr-copy-link">Copy friend link</button></div>'
        : '<p class="note">Friend codes unavailable on this device.</p>') +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">' +
      '<input id="fr-input" maxlength="120" placeholder="Friend code or link" ' +
      'aria-label="Add a friend by code or link" autocapitalize="characters" ' +
      'style="flex:1;min-width:180px;min-height:52px;border-radius:12px;padding:6px 12px">' +
      '<button type="button" id="fr-add">Add friend</button></div>' +
      (notice ? '<p class="note" id="fr-notice" role="status">' + esc(notice) + '</p>' : '') +
      (pendingInvite
        ? '<p class="note" style="overflow-wrap:anywhere;word-break:break-all">Invite for ' +
          esc(pendingInvite.name) + ':<br><b id="fr-invite-link">' + esc(pendingInvite.link) + '</b></p>' +
          '<div><button type="button" id="fr-share-invite">Share invite</button>' +
          '<button type="button" id="fr-copy-invite">Copy invite link</button></div>'
        : '') +
      (friends.length
        ? friends.map(function (f) {
            return '<div class="fr-row" data-fr-code="' + esc(f.code) + '" ' +
              'style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0">' +
              '<span style="flex:1;min-width:140px"><b>' + esc(f.name) + '</b> · ' +
              esc(formatFriendCode(f.code)) + '</span>' +
              '<button type="button" data-fr-invite="' + esc(f.code) + '">' +
              (f.lastInviteAt ? 'Invite again' : 'Invite') + '</button>' +
              '<button type="button" data-fr-remove="' + esc(f.code) + '">Remove</button>' +
              '<button type="button" data-fr-block="' + esc(f.code) + '">Block</button>' +
              '<button type="button" data-fr-report="' + esc(f.code) + '">Report</button></div>';
          }).join('')
        : '<p class="note">No saved friends yet. Share your code, or type theirs above.</p>') +
      '<label class="note" style="display:block;margin-top:8px">' +
      '<input type="checkbox" id="fr-chat-friends-only"' + (friendsOnly ? ' checked' : '') + '> ' +
      'Chat with friends only (default on — strangers in public rooms cannot chat with you; ' +
      'private invite rooms chat normally)</label>';
    var shareCode = document.getElementById('fr-share-code');
    if (shareCode) shareCode.onclick = function () {
      var link = friendLink(base(), mine, myName());
      shareText('Add me on Dominoes — my friend code is ' + formatFriendCode(mine) + ':', link,
        function () { notice = 'Friend link shared/copied.'; draw(); });
    };
    var copyLink = document.getElementById('fr-copy-link');
    if (copyLink) copyLink.onclick = function () {
      copyText(friendLink(base(), mine, myName()),
        function () { notice = 'Friend link copied.'; draw(); });
    };
    document.getElementById('fr-add').onclick = function () {
      var parsed = parseFriendInput(document.getElementById('fr-input').value);
      if (!parsed) { notice = 'Not a friend code — try ABCD-EFGH or their link.'; draw(); return; }
      var res = addFriend(friends, parsed, mine);
      if (res.reason === 'self') {
        notice = 'That is your own code. Share it with your friend instead.'; draw(); return;
      }
      friends = res.list; persist();
      notice = res.added
        ? 'Added ' + (parsed.name || formatFriendCode(parsed.code)) + '. Invite them to a room below.'
        : 'Already in your friends.';
      draw();
    };
    var shareInvite = document.getElementById('fr-share-invite');
    if (shareInvite) shareInvite.onclick = function () {
      shareText('Join my party: ' + pendingInvite.link, pendingInvite.link,
        function () { notice = 'Invite shared/copied for ' + pendingInvite.name + '.'; draw(); });
    };
    var copyInvite = document.getElementById('fr-copy-invite');
    if (copyInvite) copyInvite.onclick = function () {
      copyText(pendingInvite.link,
        function () { notice = 'Invite link copied for ' + pendingInvite.name + '.'; draw(); });
    };
    mount.querySelectorAll('[data-fr-invite]').forEach(function (b) {
      b.onclick = function () {
        var f = friends.filter(function (x) { return x.code === b.dataset.frInvite; })[0];
        if (f) invite(f);
      };
    });
    mount.querySelectorAll('[data-fr-remove]').forEach(function (b) {
      b.onclick = function () {
        var f = friends.filter(function (x) { return x.code === b.dataset.frRemove; })[0];
        friends = removeFriend(friends, b.dataset.frRemove); persist();
        notice = (f ? f.name : 'Friend') + ' removed from this device.'; draw();
      };
    });
    mount.querySelectorAll('[data-fr-block],[data-fr-report]').forEach(function (b) {
      b.onclick = function () {
        var code = b.dataset.frBlock || b.dataset.frReport;
        var f = friends.filter(function (x) { return x.code === code; })[0];
        if (!f) return;
        blockPerson(f.name);
        friends = removeFriend(friends, code); persist();
        if (b.dataset.frReport) {
          window.open('support.html?report=1&name=' + encodeURIComponent(f.name) +
            '&context=friends&ts=' + encodeURIComponent(new Date().toISOString()), '_blank');
          notice = f.name + ' blocked and removed. Send the report that opened — reviewed within 24 hours.';
        } else notice = f.name + ' blocked and removed on this device.';
        draw();
      };
    });
    document.getElementById('fr-chat-friends-only').onchange = function (ev) {
      save(CHAT_FRIENDS_ONLY_KEY, ev.target.checked ? '1' : '0');
      notice = ev.target.checked
        ? 'Friends-only chat on. Strangers in public rooms are hidden.'
        : 'Friends-only chat off. Anyone in your room can chat.';
      draw();
      if (window.__cxRenderChat) window.__cxRenderChat();
    };
  }
  // ?friend= arrival: open the collapsed Friends section so the
  // added friend is actually visible, not hidden behind the summary.
  if (/[?&]friend=/.test(location.search)) {
    var wrap = document.getElementById('friends-wrap');
    if (wrap) wrap.open = true;
  }
  // ?friend= arrival (app.js also saves it): re-read so the list shows them.
  window.addEventListener('storage', function () {
    friends = normalizeFriends(load(FRIENDS_KEY, '[]')); draw();
  });
  draw();
})();
