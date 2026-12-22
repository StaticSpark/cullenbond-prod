// Game Night shared identity — local-first, no backend, no account.
// Works web (localStorage) + Expo (pass AsyncStorage adapter). CommonJS + browser global.
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.GameNightIdentity = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var PROFILE_KEY = 'gamenight.profile.v1';
  var FRIENDS_KEY = 'gamenight.friends.v1';
  var ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I,L,O,0,1 confusion

  function sanitizeName(n) {
    return String(n || '').trim().replace(/\s+/g, ' ').slice(0, 20);
  }
  function codePrefix(name) {
    var s = sanitizeName(name).toUpperCase().replace(/[^A-Z0-9]/g, '');
    return (s.slice(0, 8) || 'PLAYER');
  }
  function randomSuffix(rng) {
    rng = rng || Math.random; var out = '';
    for (var i = 0; i < 4; i++) out += ALPHABET[Math.floor(rng() * ALPHABET.length) % ALPHABET.length];
    return out;
  }
  function makeFriendCode(name, rng) { return codePrefix(name) + '-' + randomSuffix(rng); }
  function parseFriendCode(code) {
    var m = String(code || '').trim().toUpperCase().match(/^([A-Z0-9]{2,8})-([A-Z0-9]{4})$/);
    return m ? { namePart: m[1], suffix: m[2], code: m[1] + '-' + m[2] } : null;
  }
  function isValidFriendCode(c) { return !!parseFriendCode(c); }

  // storage: {getItem(k),setItem(k,v)} sync (localStorage) — async adapters wrap outside
  function memoryStorage() { var m = {}; return { getItem: function(k){return k in m?m[k]:null;}, setItem:function(k,v){m[k]=String(v);}, removeItem:function(k){delete m[k];} }; }
  function defaultStorage() {
    try { if (typeof localStorage !== 'undefined') return localStorage; } catch (e) {}
    return memoryStorage();
  }
  function readJSON(storage, key, fallback) {
    try { var v = storage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
  }
  function getOrCreateProfile(storage, nickname, rng) {
    storage = storage || defaultStorage();
    var p = readJSON(storage, PROFILE_KEY, null);
    if (p && p.friendCode && isValidFriendCode(p.friendCode)) {
      if (nickname && sanitizeName(nickname) && sanitizeName(nickname) !== p.nickname) {
        p.nickname = sanitizeName(nickname); // keep code stable across renames
        storage.setItem(PROFILE_KEY, JSON.stringify(p));
      }
      return p;
    }
    var name = sanitizeName(nickname) || 'Player';
    p = { v: 1, nickname: name, friendCode: makeFriendCode(name, rng), createdAt: new Date().toISOString() };
    storage.setItem(PROFILE_KEY, JSON.stringify(p));
    return p;
  }
  function listFriends(storage) {
    storage = storage || defaultStorage();
    var f = readJSON(storage, FRIENDS_KEY, []);
    return Array.isArray(f) ? f.filter(function(x){return x && isValidFriendCode(x.friendCode);}) : [];
  }
  function addFriend(storage, code, nickname) {
    storage = storage || defaultStorage();
    var parsed = parseFriendCode(code);
    if (!parsed) return { ok: false, error: 'invalid-code' };
    var me = readJSON(storage, PROFILE_KEY, null);
    if (me && me.friendCode === parsed.code) return { ok: false, error: 'self' };
    var friends = listFriends(storage);
    if (friends.some(function(f){return f.friendCode===parsed.code;})) return { ok: false, error: 'duplicate', friends: friends };
    var friend = { friendCode: parsed.code, nickname: sanitizeName(nickname) || parsed.namePart, addedAt: new Date().toISOString() };
    friends.push(friend);
    storage.setItem(FRIENDS_KEY, JSON.stringify(friends));
    return { ok: true, friend: friend, friends: friends };
  }
  function removeFriend(storage, code) {
    storage = storage || defaultStorage();
    var parsed = parseFriendCode(code); if (!parsed) return { ok:false, error:'invalid-code' };
    var friends = listFriends(storage).filter(function(f){return f.friendCode!==parsed.code;});
    storage.setItem(FRIENDS_KEY, JSON.stringify(friends));
    return { ok:true, friends:friends };
  }
  // Invite / cross-game links. base e.g. https://cullenbond.com/games/dominoes/
  function buildInviteUrl(base, opts) {
    opts = opts || {}; var u = new URL(base);
    if (opts.friendCode) u.searchParams.set('friend', opts.friendCode);
    if (opts.party) u.searchParams.set('party', String(opts.party));
    if (opts.name) u.searchParams.set('name', sanitizeName(opts.name));
    if (opts.game) u.searchParams.set('game', String(opts.game));
    return u.toString();
  }
  function parseInviteParams(search) {
    var q = typeof search === 'string' ? search : (search && search.search) || '';
    var p = new URLSearchParams(q.charAt(0)==='?'?q.slice(1):q);
    var friend = p.get('friend');
    return {
      friend: friend && isValidFriendCode(friend) ? parseFriendCode(friend).code : null,
      party: p.get('party') || null,
      name: p.get('name') ? sanitizeName(p.get('name')) : null,
      game: p.get('game') || null,
    };
  }
  function smsInviteText(opts) {
    // For sms: link body / share sheet — user sends it, we never send.
    return 'Join my Game Night game: ' + buildInviteUrl(opts.base, opts) +
      (opts.friendCode ? ' (my friend code: ' + opts.friendCode + ')' : '');
  }
  return { PROFILE_KEY:PROFILE_KEY, FRIENDS_KEY:FRIENDS_KEY, sanitizeName:sanitizeName,
    makeFriendCode:makeFriendCode, parseFriendCode:parseFriendCode, isValidFriendCode:isValidFriendCode,
    memoryStorage:memoryStorage, getOrCreateProfile:getOrCreateProfile,
    listFriends:listFriends, addFriend:addFriend, removeFriend:removeFriend,
    buildInviteUrl:buildInviteUrl, parseInviteParams:parseInviteParams, smsInviteText:smsInviteText };
});
