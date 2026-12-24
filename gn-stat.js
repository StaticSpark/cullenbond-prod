/* gn-stat-20261224 STAGED, not published.
   Honest local stats ONLY: games joined + time played, on THIS phone.
   - Starts at 0 / 0h 0m. No backfill, no fake numbers, never a global
     or total-players count (that would need a server; NOT built).
   - Counted on ACTUAL successful party join: gamenight/index.html calls
     sessionStart(resumed) only after the Colyseus room is assigned.
     Creating a party counts too (host joins their own party room).
     resumed=true means a reconnect token already existed for that party
     (reload / reconnect / auto-rejoin of the same party) -> no recount.
     The party code itself is never passed here or stored.
   - Time counts only while in a party session (lobby + in-shell games),
     tab visible, with a 10-minute no-interaction idle cap (an open game
     frame counts as active: taps land inside the frame). Per-tick credit
     is capped, so sleep / hidden-tab timer gaps cannot inflate it.
     Reload gap is not credited. Solo/direct game pages are not counted.
   - Storage: one localStorage key, gn_stat_v1 = {joined, playedMs,
     active}. No names, no codes, nothing sent anywhere. The gn_ prefix
     means safety delete-my-data (every gn_/gamenight. key) clears it;
     deletion is also detected live and counting stops until next join. */
(function () {
  if (window.__gnStat) return;
  var KEY = "gn_stat_v1";
  var TICK_MS = 1000, MAX_CREDIT_MS = 2500, IDLE_MS = 10 * 60 * 1000;
  var state = { joined: 0, playedMs: 0, active: false };
  var running = false;        /* ticking right now (joined + not paused) */
  var lastTick = 0, lastActivity = 0, hadKey = false;

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      hadKey = raw !== null;
      var s = JSON.parse(raw || "null");
      if (s && isFinite(s.joined) && isFinite(s.playedMs)) {
        state.joined = Math.max(0, Math.floor(s.joined));
        state.playedMs = Math.max(0, Math.floor(s.playedMs));
        state.active = !!s.active;
      }
    } catch (e) {}
  }
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      hadKey = true;
    } catch (e) {}
  }
  function fmt(ms) {
    var mins = Math.floor(ms / 60000);
    return Math.floor(mins / 60) + "h " + (mins % 60) + "m";
  }
  function render() {
    var line = "Games joined on this phone: " + state.joined +
      " · Time played on this phone: " + fmt(state.playedMs);
    var els = document.querySelectorAll(".gnStatLine");
    for (var i = 0; i < els.length; i++) els[i].textContent = line;
  }
  function build() {
    /* Home: plain text under the 3 buttons (never a 4th button). */
    var home = document.querySelector("#gnUltraHome");
    if (home && !document.querySelector("#gnStatHome")) {
      var p = document.createElement("p");
      p.id = "gnStatHome"; p.className = "gnStatLine";
      p.setAttribute("aria-live", "off");
      home.appendChild(p);
      var note = document.createElement("p");
      note.className = "gnStatNote";
      note.textContent = "Counts party time in Game Night on this phone only.";
      home.appendChild(note);
    }
    /* Gear sheet: same text, if the sheet exists yet. */
    var gear = document.querySelector("#gnGearSheet");
    if (gear && !document.querySelector("#gnStatGear")) {
      var g = document.createElement("p");
      g.id = "gnStatGear"; g.className = "gnStatLine";
      gear.appendChild(g);
    }
    render();
  }
  function gameFrameOpen() {
    var w = document.querySelector("#gnFrameWrap");
    var f = document.querySelector("#gnFrame");
    return !!(w && w.style.display !== "none" && f && f.getAttribute("src"));
  }
  function tick() {
    /* Delete-my-data (or any external clear) wins immediately. */
    try {
      if (hadKey && localStorage.getItem(KEY) === null) {
        state = { joined: 0, playedMs: 0, active: false };
        running = false; hadKey = false; save(); render(); return;
      }
    } catch (e) {}
    var now = Date.now();
    if (running) {
      var delta = now - lastTick;
      if (gameFrameOpen()) lastActivity = now;
      if (!document.hidden && delta > 0 && now - lastActivity <= IDLE_MS) {
        state.playedMs += Math.min(delta, MAX_CREDIT_MS);
        save();
      }
    }
    lastTick = now;
    build();
  }
  function sessionStart(resumed) {
    load(); /* pick up any external clear before counting */
    if (!resumed && !running) state.joined += 1;
    state.active = true;
    running = true;
    lastTick = Date.now(); lastActivity = lastTick;
    save(); render();
  }
  function sessionPause() { /* disconnect: stop crediting, keep session */
    tick();
    running = false;
    lastTick = Date.now();
    save(); render();
  }
  function sessionStop() { /* leave / reset / switch party */
    tick();
    running = false; state.active = false;
    save(); render();
  }
  function deleteMyData() {
    state = { joined: 0, playedMs: 0, active: false };
    running = false;
    try { localStorage.removeItem(KEY); } catch (e) {}
    hadKey = false; save(); render();
  }

  ["pointerdown", "keydown", "touchstart"].forEach(function (t) {
    document.addEventListener(t, function () { lastActivity = Date.now(); }, true);
  });
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) { tick(); }
    lastTick = Date.now(); /* hidden gap never credited */
  });
  window.addEventListener("pagehide", function () { tick(); save(); });

  load();
  /* Reload mid-party: resume time from now (gap uncredited), no recount.
     The auto-rejoin hook will also call sessionStart(resumed=true). */
  var inParty = false;
  try { inParty = !!localStorage.getItem("gn_party"); } catch (e) {}
  if (state.active && inParty) {
    running = true; lastTick = Date.now(); lastActivity = lastTick;
  } else if (state.active && !inParty) {
    state.active = false;
  }
  save();
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", build);
  else build();
  setInterval(tick, TICK_MS);

  window.__gnStat = {
    version: "gn-stat-20261224",
    sessionStart: sessionStart, sessionPause: sessionPause,
    sessionStop: sessionStop, deleteMyData: deleteMyData,
    tick: tick, /* exposed so tests can step a mock clock through real logic */
    get: function () {
      return { joined: state.joined, playedMs: state.playedMs,
        active: state.active, running: running, label: fmt(state.playedMs) };
    }
  };
  /* Drain hooks queued before this script loaded (auto-rejoin race). */
  var q = window.__gnStatQ || [];
  window.__gnStatQ = [];
  q.forEach(function (item) {
    if (item[0] === "start") sessionStart(item[1]);
    else if (item[0] === "pause") sessionPause();
    else if (item[0] === "stop") sessionStop();
  });
})();
