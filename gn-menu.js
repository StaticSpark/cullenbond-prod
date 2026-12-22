/* Game Night menu + party right panel — gn-menu-20261221 gn-plus-20261221 gn-discord-20261221 domino-icon-20261221b
   Stays across every game, outside the lobby the whole time.
   Party/host/chat read from memory (localStorage), code only in links. */
(function () {
  if (window.__gnMenu) return; window.__gnMenu = 1;
  if (window.top !== window.self) return; // inside Game Night frame: outer panel only
  var GAMES = [
    ["Game Night", "/game-night/", "♢"],
    ["Dominoes", "/dominoes/", "<img src='/domino-marble.svg?v=20261221e' alt='' width='26' height='26' style='display:block;margin:0 auto'>"],
    ["Darts", "/darts/", "🎯"],
    ["Spades", "/spades/", "♠"],
    ["Poker", "/poker/", "🃏"],
    ["Blackjack", "/blackjack/", "21"],
    ["Pong", "/pong/", "🔴"],
    ["Solitaire", "/solitaire/", "A♥"],
    ["Chips", "/chips/", "🟡"],
    ["Octagon", "/games/octagon/", "⬢"]
  ];
  function store(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  var party = null; try { party = JSON.parse(store("gn_party") || "null"); } catch (e) {}
  var code = (party && party.code) || "";
  var me = (party && party.me) || store("gn_name") || "";
  var host = (party && party.host) || "";
  var savedFriends = [];
  try { savedFriends = JSON.parse(store("gamenight.friends.v1") || "[]"); } catch (e) {}
  if (!Array.isArray(savedFriends)) savedFriends = [];
  var onlineNames = [];
  [me, host].concat((party && party.local) || []).forEach(function (n) {
    if (n && onlineNames.indexOf(n) < 0) onlineNames.push(n);
  });
  var chat = [];
  if (code) { try { chat = JSON.parse(store("gn_chat_" + code) || "[]"); } catch (e) {} }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function href(path) { return path; }
  var here = location.pathname.replace(/\/?$/, "/");

  var css = document.createElement("style");
  css.textContent =
    "#gnTab{position:fixed;right:0;top:42%;z-index:99998;background:#0b3d24;color:#ffd75e;border:2px solid #ffd75e;border-right:0;border-radius:12px 0 0 12px;padding:12px 7px;font:900 14px system-ui;writing-mode:vertical-rl;cursor:pointer;box-shadow:0 4px 18px rgba(0,0,0,.45)}" +
    "#gnPanel{position:fixed;right:0;top:0;height:100dvh;width:min(300px,82vw);z-index:99999;background:#07281a;color:#fff;font-family:system-ui;box-shadow:-8px 0 28px rgba(0,0,0,.5);transform:translateX(105%);transition:transform .22s ease;display:flex;flex-direction:column;padding:14px 14px calc(14px + env(safe-area-inset-bottom));box-sizing:border-box;overflow-y:auto}" +
    "#gnPanel.open{transform:none}" +
    "#gnPanel h2{margin:0;font-size:22px;color:#ffd75e}#gnPanel .sub{opacity:.85;font-size:13px;margin:2px 0 12px}" +
    "#gnPanel .party{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);border-radius:14px;padding:10px 12px;margin-bottom:12px}" +
    "#gnPanel .code{font-size:26px;font-weight:900;letter-spacing:3px}" +
    "#gnPanel .who{font-size:16px;line-height:1.45;margin-top:4px}#gnPanel .who b{color:#ffd75e}" +
    "#gnCopy{background:#ffd75e;color:#07281a;border:0;border-radius:10px;font-size:18px;font-weight:900;padding:6px 12px;margin-left:8px;cursor:pointer;vertical-align:3px}" +
    "#gnPanel nav{display:flex;flex-direction:column;gap:7px}" +
    "#gnPanel nav{display:grid;grid-template-columns:1fr 1fr;gap:6px}#gnPanel nav a{display:flex;align-items:center;gap:7px;color:#fff;text-decoration:none;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.14);border-radius:10px;padding:8px 9px;font-size:15px;font-weight:800;min-height:40px;box-sizing:border-box}" +
    "#gnPanel nav a.cur{background:#ffd75e;color:#07281a}" +
    "#gnPanel nav .ic{width:30px;text-align:center;font-size:18px}" +
    "#gnMinBtn,#gnMaxBtn{background:rgba(255,255,255,.14);border:0;color:#fff;border-radius:10px;font:900 15px system-ui;padding:6px 11px;cursor:pointer}" +"#gnPanel.min{height:auto;width:auto;max-width:230px;top:auto;bottom:12px;right:12px;border-radius:16px;padding:9px 11px;transform:none}" +"#gnPanel.min h2,#gnPanel.min .sub,#gnPanel.min #gnActions,#gnPanel.min #gnChatPin,#gnPanel.min #gnPartyBox,#gnPanel.min #gnFriends,#gnPanel.min nav,#gnPanel.min .gnAppsH,#gnPanel.min #gnChat,#gnPanel.min .gnFoot,#gnPanel.min #gnClose,#gnPanel.min #gnCamBtn,#gnPanel.min #gnVoiceMsg,#gnPanel.min #gnCam{display:none!important}" +"#gnPanel.min .gnFace{width:46px}#gnPanel.min .gnFace .animal{font-size:30px}#gnPanel.min .gnFace .nm{font-size:11px}" +"#gnPanel.min #gnVoice{margin:0}#gnPanel.min #gnVoiceBtns{margin-top:5px}#gnPanel.min #gnVoiceBtns button{padding:7px 6px;font-size:13px}" +"html.gn-min #gnTab{display:none}@media(min-width:900px){html.gn-min body{padding-right:0}}" +"#gnClose{align-self:flex-end;background:none;border:0;color:#fff;font-size:26px;cursor:pointer;padding:2px 6px}" +
    "#gnChat{margin-top:14px;font-size:14px;line-height:1.5}#gnChat h3{margin:0 0 6px;font-size:15px;color:#ffd75e}" +
    "#gnChat .m{background:rgba(255,255,255,.07);border-radius:10px;padding:6px 9px;margin-bottom:5px;word-break:break-word}" +
    "#gnVoice{margin-bottom:12px}#gnFaces{display:flex;gap:10px;flex-wrap:wrap}"+
    ".gnFace{text-align:center;width:72px}.gnFace .animal{font-size:44px;line-height:1;position:relative;display:inline-block}"+
    ".gnFace .mouth{position:absolute;left:50%;bottom:2px;width:16px;height:5px;margin-left:-8px;background:#3a0d12;border-radius:50%;transform:scaleY(var(--mouth,.35));transition:transform .06s}"+
    ".gnFace .nm{font-size:13px;font-weight:800;word-break:break-word}.gnFace.talking .animal{filter:drop-shadow(0 0 8px #ffd75e)}"+
    "#gnVoiceBtns{display:flex;gap:8px;margin-top:9px}#gnVoiceBtns button{flex:1;border:0;border-radius:12px;padding:11px 6px;font:900 15px system-ui;background:rgba(255,255,255,.14);color:#fff;cursor:pointer}"+
    "#gnVoiceBtns button.on{background:#ffd75e;color:#07281a}#gnCam{width:100%;border-radius:12px;margin-top:8px;display:none;background:#000}"+
    "#gnVoiceMsg{font-size:12px;opacity:.85;margin-top:6px}"+
    "#gnPlus{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;box-sizing:border-box;background:#ffd75e;color:#07281a;border:0;border-radius:14px;font:900 19px system-ui;padding:13px;margin-top:10px;cursor:pointer;text-decoration:none}" +
    "#gnPlus .plus{font-size:26px;line-height:1}" +
    "#gnFriends{margin-bottom:12px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);border-radius:14px;padding:10px 12px}" +
    "#gnFriends h3{margin:0 0 7px;font-size:15px;color:#ffd75e}" +
    "#gnFriends .fr{display:flex;align-items:center;gap:8px;font-size:16px;font-weight:700;padding:3px 0}" +
    "#gnFriends .dot{width:11px;height:11px;border-radius:50%;flex:none}" +
    "#gnFriends .on{background:#35e065;box-shadow:0 0 7px #35e065}#gnFriends .off{background:#8a9a8f}" +
    "#gnFriends .st{margin-left:auto;font-size:12px;opacity:.8;font-weight:800;text-transform:uppercase;letter-spacing:.06em}" +
    "#gnFriends .none{font-size:14px;opacity:.85}" +
    "@media(min-width:900px){#gnPanel{transform:none;width:262px}#gnTab{display:none}body{padding-right:262px;box-sizing:border-box}}";
  document.head.appendChild(css);

  var chatHtml = '<div id="gnChat"><h3>💬 Party chat</h3><div class="m">No messages yet — <a href="/game-night/" style="color:#ffd75e;font-weight:900">open Game Night to chat</a>.</div></div>';
  if (chat && chat.length) {
    chatHtml = '<div id="gnChat"><h3>💬 Party chat</h3>' + chat.slice(-5).map(function (m) {
      var who = m.name || m.from || m.who || "", text = m.text || m.msg || m.message || "";
      return '<div class="m"><b>' + esc(who) + "</b> " + esc(text) + "</div>";
    }).join("") + "</div>";
  }
  var partyHtml = code
    ? '<div class="party" id="gnPartyBox"><div><span class="code">' + esc(code) + '</span>' +
      '<button id="gnCopy" title="Copy code" aria-label="Copy code">⧉</button></div>' +
      '<div class="who">' + (me ? "You: <b>" + esc(me) + "</b><br>" : "") +
      (host ? "Host: <b>" + esc(host) + "</b>" : "Host picks the game") + "</div></div>"
    : '<div class="party" id="gnPartyBox"><div class="who">No party yet.</div><div class="who" style="margin-top:8px"><a href="/game-night/" style="color:#ffd75e;font-weight:900">Request to join a room →</a></div></div>';

  var ANIMALS = ["🦊","🐼","🦉","🐸","🐵","🦁","🐯","🐰"];
  function animal(name){var h=0;for(var i=0;i<String(name).length;i++)h=(h*31+String(name).charCodeAt(i))>>>0;return ANIMALS[h%ANIMALS.length];}
  var users = [];
  if (me) users.push([me, "you"]);
  if (host && host !== me) users.push([host, "host"]);
  var noName = !users.length;
  var voiceHtml = '<div id="gnVoice"><div id="gnFaces">' + (noName ? '<div style="font-size:14px;line-height:1.45">No name yet — <a href="/game-night/" style="color:#ffd75e;font-weight:900">pick your name in Game Night</a> and your animal shows here.</div>' : users.map(function(u,i){
      return '<div class="gnFace" id="gnFace'+i+'"><span class="animal">'+animal(u[0])+'<span class="mouth"></span></span><div class="nm">'+esc(u[0])+(u[1]==="host"?" 👑":"")+'</div></div>';
    }).join("")) + '</div><div id="gnVoiceBtns"><button id="gnMic">🎤 Mic</button><button id="gnCamBtn">📷 Camera</button></div>' +
    '<video id="gnCam" autoplay muted playsinline></video><div id="gnVoiceMsg">Tap Mic — your animal mouth moves with your voice.</div></div>';
  function friendRow(name, on) {
    return '<div class="fr"><span class="dot ' + (on ? "on" : "off") + '"></span>' +
      esc(name) + '<span class="st">' + (on ? "In party" : "Offline") + "</span></div>";
  }
  var offlineFriends = savedFriends.filter(function (f) {
    return f && f.nickname && onlineNames.indexOf(f.nickname) < 0;
  });
  var friendsHtml = '<div id="gnFriends"><h3>👥 Friends</h3>' +
    "" +
    offlineFriends.map(function (f) { return friendRow(f.nickname, false); }).join("") +
    (!onlineNames.length && !offlineFriends.length
      ? '<div class="none">No friends yet — tap ＋ Invite above.</div>' : "") +
    "</div>";
  var panel = document.createElement("aside");
  panel.id = "gnPanel"; panel.setAttribute("aria-label", "Game Night menu and party");
  panel.innerHTML =
    '<div style="display:flex;gap:7px;align-self:flex-end;align-items:center"><button id="gnMinBtn" aria-label="Minimize speaking panel" title="Minimize">– Min</button><button id="gnMaxBtn" aria-label="Maximize panel" title="Maximize" style="display:none">⤢ Max</button><button id="gnClose" aria-label="Close menu">✕</button></div>' +
    "<h2>♢ Game Night</h2><div class=\"sub\">Hang out here. Party stays with you, every game.</div>" +
    '<div id="gnActions" style="display:flex;gap:8px;margin:0 0 12px">' +
    '<button id="gnChatBtn" style="flex:1;border:0;border-radius:12px;padding:12px 6px;font:900 16px system-ui;cursor:pointer;background:rgba(255,255,255,.14);color:#fff">💬 Chat</button>' +
    '<button id="gnInviteBtn" style="flex:1;border:0;border-radius:12px;padding:12px 6px;font:900 16px system-ui;cursor:pointer;background:#ffd75e;color:#07281a">＋ Invite</button></div>' +
    partyHtml + voiceHtml + friendsHtml +'<div id="gnChatPin" style="display:flex;gap:7px;margin:0 0 12px"><input id="gnChatIn" maxlength="180" placeholder="Chat with your party…" style="flex:1;min-width:0;border-radius:10px;border:1px solid rgba(255,255,255,.3);background:rgba(0,0,0,.3);color:#fff;padding:10px;font-size:15px"><button id="gnChatSend" style="background:#ffd75e;color:#07281a;border:0;border-radius:10px;padding:0 14px;font:900 15px system-ui;cursor:pointer">Send</button></div>' +
    '<div class="gnAppsH" style="font-size:13px;font-weight:900;letter-spacing:.08em;text-transform:uppercase;color:#ffd75e;margin:2px 0 7px">Apps under Game Night</div><nav aria-label="Apps under Game Night">' + GAMES.map(function (g) {
      var cur = here === g[1] ? ' class="cur"' : "";
      return '<a' + cur + ' href="' + href(g[1]) + '"><span class="ic">' + g[2] + "</span>" + g[0] + "</a>";
    }).join("") + "</nav>" + chatHtml + '<div class="gnFoot" style="margin-top:16px;opacity:.75;font-size:13px">♢ Game Night · Cullen Bond<br>No bots in party games — practice only.</div>';
  document.body.appendChild(panel);

  var tab = document.createElement("button");
  tab.id = "gnTab"; tab.textContent = code ? "☰ Party " + code : "☰ Game Night";
  tab.setAttribute("aria-label", "Open Game Night menu and party panel");
  document.body.appendChild(tab);
  tab.onclick = function () { panel.classList.add("open"); };
  panel.querySelector("#gnClose").onclick = function () { setMin(true, true); };
  var minBtn = panel.querySelector("#gnMinBtn"), maxBtn = panel.querySelector("#gnMaxBtn");
  function setMin(min, saveIt) {
    panel.classList.toggle("min", min);
    document.documentElement.classList.toggle("gn-min", min);
    if (min) panel.classList.add("open");
    minBtn.style.display = min ? "none" : "";
    maxBtn.style.display = min ? "" : "none";
    if (saveIt) { try { localStorage.setItem("gn_panel_min", min ? "1" : "0"); } catch (e) {} }
  }
  minBtn.onclick = function () { setMin(true, true); };
  maxBtn.onclick = function () { setMin(false, true); panel.classList.add("open"); };
  var savedMin = null; try { savedMin = localStorage.getItem("gn_panel_min"); } catch (e) {}
  if (savedMin === "1" || (savedMin === null && window.innerWidth < 900)) setMin(true, false);
  var copy = panel.querySelector("#gnCopy");
  if (copy) copy.onclick = function () {
    function done() { copy.textContent = "✓"; setTimeout(function () { copy.textContent = "⧉"; }, 1200); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(done, done);
    else done();
  };
  var plus = panel.querySelector("#gnPlus");
  if (plus && code) plus.onclick = function () {
    var link = "https://cullenbond.com/game-night/?code=" + code;
    var text = "Join my Game Night party 🎉 " + link + " (party code " + code + ")";
    function done() { plus.innerHTML = "✓ Invite ready"; setTimeout(function () { plus.innerHTML = '<span class="plus">＋</span> Invite friends'; }, 1400); }
    if (navigator.share) navigator.share({ title: "Game Night", text: text, url: link }).then(done, done);
    else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(done, done);
    else done();
  };
  function refreshPanel() {
    var p2 = null; try { p2 = JSON.parse(store("gn_party") || "null"); } catch (e) {}
    var c2 = (p2 && p2.code) || "", me2 = (p2 && p2.me) || store("gn_name") || "", host2 = (p2 && p2.host) || "";
    tab.textContent = c2 ? "☰ Party " + c2 : "☰ Game Night";
    var box = panel.querySelector("#gnPartyBox");
    if (box) {
      box.innerHTML = c2
        ? '<div><span class="code">' + esc(c2) + '</span><button id="gnCopy" title="Copy code" aria-label="Copy code">⧉</button></div>' +
          '<div class="who">' + (me2 ? "You: <b>" + esc(me2) + "</b><br>" : "") +
          (host2 ? "Host: <b>" + esc(host2) + "</b>" : "Host picks the game") + "</div>"
        : '<div class="who">No party yet.</div>';
      var cp = box.querySelector("#gnCopy");
      if (cp) cp.onclick = function () { cp.textContent = "✓"; setTimeout(function(){cp.textContent="⧉";},1200);
        if (navigator.clipboard) navigator.clipboard.writeText(c2).catch(function(){}); };
      var pl = box.querySelector("#gnPlus");
      if (pl && c2) pl.onclick = function () {
        var link = "https://cullenbond.com/game-night/?code=" + c2;
        var text = "Join my Game Night party 🎉 " + link + " (party code " + c2 + ")";
        if (navigator.share) navigator.share({title:"Game Night",text:text,url:link}).catch(function(){});
        else if (navigator.clipboard) navigator.clipboard.writeText(c2).then(function(){pl.innerHTML="✓ Code copied";});
        else done();
      };
    }
    var fr = panel.querySelector("#gnFriends");
    if (fr) {
      var on = []; [me2, host2].concat((p2 && p2.local) || []).forEach(function(n){ if(n && on.indexOf(n)<0) on.push(n); });
      var sf = []; try { sf = JSON.parse(store("gamenight.friends.v1") || "[]"); } catch(e) {}
      var off = (Array.isArray(sf)?sf:[]).filter(function(f){ return f && f.nickname && on.indexOf(f.nickname)<0; });
      fr.innerHTML = "<h3>👥 Friends</h3>" + "" +
        off.map(function(f){return friendRow(f.nickname,false);}).join("") +
        (!on.length && !off.length ? '<div class="none">No friends yet — tap ＋ Invite above.</div>' : "");
    }
  }
  function gnInvite(btn) {
    var p3 = null; try { p3 = JSON.parse(store("gn_party") || "null"); } catch (e) {}
    var c3 = (p3 && p3.code) || code;
    if (!c3) { location.href = "/game-night/"; return; }
    var link = "https://cullenbond.com/game-night/?code=" + c3;
    function done(l) { var o = btn.textContent; btn.textContent = l; setTimeout(function(){ btn.textContent = o; }, 1400); }
    if (navigator.share) navigator.share({title:"Game Night", text:"Join my Game Night party 🎉 " + link, url:link}).then(function(){done("✓ Shared");}, function(){});
    else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(c3).then(function(){done("✓ Code copied");}, function(){done(c3);});
    else done(c3);
  }
  ["#gnInviteBtn"].forEach(function(sel){
    var b = panel.querySelector(sel);
    if (b && sel === "#gnInviteBtn") b.onclick = function(){ gnInvite(b); };
    else if (b && !code) b.onclick = function(){ gnInvite(b); };
  });
  panel.addEventListener("click", function(e){ if (e.target && e.target.id === "gnPlusF") gnInvite(e.target); });
  var pinIn = panel.querySelector("#gnChatIn");
  function sendPin() {
    var v = pinIn.value.trim(); if (!v) { pinIn.focus(); return; }
    try { localStorage.setItem("gn_chat_draft", v); } catch (e) {}
    location.href = "/game-night/";
  }
  panel.querySelector("#gnChatSend").onclick = sendPin;
  pinIn.addEventListener("keydown", function(e){ if (e.key === "Enter") sendPin(); });
  var chatBtn = panel.querySelector("#gnChatBtn");
  if (chatBtn) chatBtn.onclick = function(){
    var input = document.querySelector("#chatIn");
    if (input) { panel.classList.remove("open"); input.scrollIntoView({block:"center"}); input.focus(); return; }
    pinIn.scrollIntoView({block:"center"}); pinIn.focus();
  };
  var SLUGS = {"dominoes":"/dominoes/","darts":"/darts/","spades":"/spades/","poker":"/poker/",
    "blackjack":"/blackjack/","pong":"/pong/","solitaire":"/solitaire/","chips":"/chips/","octagon":"/games/octagon/"};
  var frameWrap = null, framePushed = false;
  function slugOf(path) { for (var k in SLUGS) if (SLUGS[k] === path) return k; return ""; }
  function openGame(path, push) {
    if (!frameWrap) {
      frameWrap = document.createElement("div"); frameWrap.id = "gnFrameWrap";
      frameWrap.style.cssText = "position:fixed;inset:0;z-index:99990;background:#07281a;display:flex;flex-direction:column";
      frameWrap.innerHTML = '<div style="display:flex;align-items:center;gap:10px;padding:8px 12px;background:#0b3d24;color:#fff;font:900 15px system-ui">' +
        '<button id="gnFrameBack" style="background:#ffd75e;color:#07281a;border:0;border-radius:10px;padding:8px 14px;font:900 15px system-ui;cursor:pointer">← Party</button>' +
        '<span id="gnFrameTitle">Game Night</span><span style="margin-left:auto;opacity:.85;font-size:13px">inside Game Night</span></div>' +
        '<iframe id="gnFrame" title="Game inside Game Night" style="flex:1;border:0;width:100%;background:#fff" allow="microphone; camera; autoplay"></iframe>';
      document.body.appendChild(frameWrap);
      frameWrap.querySelector("#gnFrameBack").onclick = function () {
        if (framePushed) history.back(); else closeGame();
      };
    }
    frameWrap.style.display = "flex";
    var fr = frameWrap.querySelector("#gnFrame");
    if (fr.getAttribute("src") !== path) fr.setAttribute("src", path); // clean URL, party in memory
    var g = GAMES.filter(function (x) { return x[1] === path; })[0];
    frameWrap.querySelector("#gnFrameTitle").textContent = g ? g[0] : "Game";
    setMin(true, false); // game big, speaking panel small
    if (push) { history.pushState({gnGame: path}, "", "?game=" + slugOf(path)); framePushed = true; }
  }
  function closeGame() {
    if (frameWrap) frameWrap.style.display = "none";
    framePushed = false;
    if (new URLSearchParams(location.search).get("game")) history.replaceState(null, "", location.pathname);
  }
  panel.querySelectorAll("nav a").forEach(function (a) {
    var path = a.getAttribute("href");
    if (!slugOf(path)) return; // Game Night itself navigates normally
    a.addEventListener("click", function (e) { e.preventDefault(); openGame(path, true); });
  });
  window.addEventListener("popstate", function (e) {
    var slug = new URLSearchParams(location.search).get("game");
    if (slug && SLUGS[slug]) openGame(SLUGS[slug], false);
    else closeGame();
  });
  var startSlug = new URLSearchParams(location.search).get("game");
  if (startSlug && SLUGS[startSlug]) openGame(SLUGS[startSlug], false);
  tab.addEventListener("click", refreshPanel);
  window.addEventListener("storage", refreshPanel);
  setInterval(refreshPanel, 2000);
  refreshPanel();
  if (/[?&]mode=panel\b/.test(location.search)) panel.classList.add("open");
  var stream = null, audioCtx = null, raf = 0;
  var micBtn = panel.querySelector("#gnMic"), camBtn = panel.querySelector("#gnCamBtn");
  var msg = panel.querySelector("#gnVoiceMsg"), face0 = panel.querySelector("#gnFace0");
  function setMouth(v){ if(face0){ face0.style.setProperty("--mouth", String(v)); face0.classList.toggle("talking", v > 0.7); } }
  function stopStream(kind){
    if(!stream) return;
    stream.getTracks().forEach(function(tr){ if(tr.kind===kind) tr.stop(); });
  }
  micBtn.onclick = function(){
    if (micBtn.classList.contains("on")) {
      stopStream("audio"); cancelAnimationFrame(raf); setMouth(.35);
      micBtn.classList.remove("on"); micBtn.textContent="🎤 Mic"; msg.textContent="Mic off."; return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg.textContent="Mic not available in this browser."; return; }
    navigator.mediaDevices.getUserMedia({audio:true}).then(function(s){
      stream = s; micBtn.classList.add("on"); micBtn.textContent="🎤 On";
      msg.textContent="Mic on — talk, watch the mouth.";
      try{
        audioCtx = new (window.AudioContext||window.webkitAudioContext)();
        var src = audioCtx.createMediaStreamSource(s), an = audioCtx.createAnalyser();
        an.fftSize = 256; src.connect(an);
        var data = new Uint8Array(an.frequencyBinCount);
        (function tick(){ an.getByteTimeDomainData(data); var sum=0;
          for(var i=0;i<data.length;i++){var d=(data[i]-128)/128; sum+=d*d;}
          var rms=Math.sqrt(sum/data.length);
          setMouth(Math.min(2.4, .35 + rms*9)); raf=requestAnimationFrame(tick); })();
      }catch(e){ setMouth(1.4); }
    }).catch(function(){ msg.textContent="Mic blocked — allow microphone to talk."; });
  };
  camBtn.onclick = function(){
    var vid = panel.querySelector("#gnCam");
    if (camBtn.classList.contains("on")) {
      stopStream("video"); vid.style.display="none"; vid.srcObject=null;
      camBtn.classList.remove("on"); camBtn.textContent="📷 Camera"; return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg.textContent="Camera not available in this browser."; return; }
    navigator.mediaDevices.getUserMedia({video:{facingMode:"user"}}).then(function(s){
      stream = s; vid.srcObject=s; vid.style.display="block";
      camBtn.classList.add("on"); camBtn.textContent="📷 On";
    }).catch(function(){ msg.textContent="Camera blocked — allow camera to show your face."; });
  };
})();
