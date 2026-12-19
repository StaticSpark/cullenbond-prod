(function(){
'use strict';

// Privacy-light active-user counting (Cullen Dec 18 2026: "can you track
// active users?"). Anonymous random install ID only. NEVER name, email,
// location/GPS, room code, message content, origin/destination, or exact
// savings amount (bucket only). Events go to a per-app MQTT topic on the
// same public broker the games already use; a collector script listens and
// aggregates. Public broker = anyone could spoof events, so counts are
// directional, not billing-grade. Swap `publish` for a private endpoint
// later without changing call sites.
const STATS_TOPIC_PREFIX = 'cullen-stats-v1';
const ALLOWED_EVENTS = {
  drive: ['app_open','heartbeat','route_computed','savings_shown'],
  darts: ['app_open','heartbeat','room_created','room_joined','game_finished'],
  dominoes: ['app_open','heartbeat','room_created','room_joined','game_finished'],
  partybus: ['app_open','heartbeat','ride_demo_joined'],
};
const INSTALL_KEY = 'cullen-stats-install-v1';
const LAST_OPEN_KEY = 'cullen-stats-last-open-v1';

function statsTopic(app){ return STATS_TOPIC_PREFIX + '/' + app + '/events'; }
function dayKey(ts){ return new Date(ts).toISOString().slice(0,10); }
function savingsBucket(amount){
  const n = Number(amount);
  if (!isFinite(n) || n <= 0) return '0';
  if (n < 1) return '<1';
  if (n < 5) return '1-5';
  return '5+';
}
function randomInstallId(rand){
  const r = rand || (() => Math.random());
  let s = '';
  for (let i=0;i<32;i++) s += Math.floor(r()*16).toString(16);
  return s;
}
function isValidInstallId(id){ return typeof id === 'string' && /^[0-9a-f]{32}$/.test(id); }

// storage: {get(key)->Promise<string|null>|string|null, set(key,value)}
// publish: (topic, payloadObject) => void  (MQTT net.publish shape)
// test: true marks events from simulators/QA so dashboards split test vs real.
function createStats(opts){
  const { app, platform, storage, publish, now, random, test } = opts || {};
  if (!ALLOWED_EVENTS[app]) throw new Error('unknown stats app: ' + app);
  if (!storage || typeof publish !== 'function') throw new Error('stats needs storage + publish');
  const clock = now || (() => Date.now());
  let installId = null;
  let timer = null;

  async function id(){
    if (installId) return installId;
    let existing = null;
    try { existing = await storage.get(INSTALL_KEY + '-' + app); } catch(e) {}
    if (isValidInstallId(existing)) { installId = existing; return installId; }
    installId = randomInstallId(random);
    try { await storage.set(INSTALL_KEY + '-' + app, installId); } catch(e) {}
    return installId;
  }

  async function track(event, extra){
    if (!ALLOWED_EVENTS[app].includes(event)) return null; // allowlist: nothing else can leak
    const ts = clock();
    const payload = { v:1, app, e:event, id: await id(), p: platform || 'unknown',
      d: dayKey(ts), ts, test: !!test };
    if (event === 'savings_shown') payload.bucket = savingsBucket(extra && extra.amount);
    // Deliberately drop every other field in `extra` (room codes, places, names).
    try { publish(statsTopic(app), payload); } catch(e) { return null; }
    return payload;
  }

  // app_open at most once per UTC day per install (collector also dedupes).
  async function appOpen(){
    const today = dayKey(clock());
    let last = null;
    try { last = await storage.get(LAST_OPEN_KEY + '-' + app); } catch(e) {}
    if (last === today) return null;
    try { await storage.set(LAST_OPEN_KEY + '-' + app, today); } catch(e) {}
    return track('app_open');
  }

  function startHeartbeat(intervalMs, setTimer, clearTimer){
    const set = setTimer || setInterval, clear = clearTimer || clearInterval;
    stopHeartbeat(clear);
    track('heartbeat');
    timer = set(() => track('heartbeat'), intervalMs || 60000);
    if (timer && typeof timer.unref === 'function') timer.unref();
    return () => stopHeartbeat(clear);
  }
  function stopHeartbeat(clearTimer){
    if (timer) { (clearTimer || clearInterval)(timer); timer = null; }
  }
  return { track, appOpen, startHeartbeat, stopHeartbeat, id, topic: statsTopic(app) };
}

var api = { STATS_TOPIC_PREFIX, ALLOWED_EVENTS, INSTALL_KEY, statsTopic, dayKey, savingsBucket, randomInstallId, isValidInstallId, createStats };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.CullenStats = api;
})();
