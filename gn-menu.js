/* Game Night menu + party right panel — gn-menu-20261221 gn-plus-20261221 gn-discord-20261221
   Stays across every game, outside the lobby the whole time.
   Party/host/chat read from memory (localStorage), code only in links. */
(function () {
  if (window.__gnMenu) return; window.__gnMenu = 1;
  var GAMES = [
    ["Game Night", "/game-night/", "♢"],
    ["Dominoes", "/dominoes/", "🁢"],
    ["Darts", "/darts/", "🎯"],
    ["Spades", "/spades/", "♠"],
    ["Poker · Chips", "/poker/", "🪙"],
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
    "#gnPanel nav a{display:flex;align-items:center;gap:10px;color:#fff;text-decoration:none;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.14);border-radius:12px;padding:11px 12px;font-size:17px;font-weight:800}" +
    "#gnPanel nav a.cur{background:#ffd75e;color:#07281a}" +
    "#gnPanel nav .ic{width:30px;text-align:center;font-size:18px}" +
    "#gnClose{align-self:flex-end;background:none;border:0;color:#fff;font-size:26px;cursor:pointer;padding:2px 6px}" +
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
      '<button id="gnPlus"><span class="plus">＋</span> Invite friends</button>' +
      '<div class="who">' + (me ? "You: <b>" + esc(me) + "</b><br>" : "") +
      (host ? "Host: <b>" + esc(host) + "</b>" : "Host picks the game") + "</div></div>"
    : '<div class="party" id="gnPartyBox"><div class="who">No party yet.</div><a id="gnPlus" href="/game-night/"><span class="plus">＋</span> Invite friends</a><div class="who" style="margin-top:8px"><a href="/game-night/" style="color:#ffd75e;font-weight:900">Request to join a room →</a></div></div>';

  var ANIMALS = ["🦊","🐼","🦉","🐸","🐵","🦁","🐯","🐰"];
  function animal(name){var h=0;for(var i=0;i<String(name).length;i++)h=(h*31+String(name).charCodeAt(i))>>>0;return ANIMALS[h%ANIMALS.length];}
  var users = [];
  if (me) users.push([me, "you"]);
  if (host && host !== me) users.push([host, "host"]);
  if (!users.length) users.push(["John Smith", "you"]);
  var voiceHtml = '<div id="gnVoice"><div id="gnFaces">' + users.map(function(u,i){
      return '<div class="gnFace" id="gnFace'+i+'"><span class="animal">'+animal(u[0])+'<span class="mouth"></span></span><div class="nm">'+esc(u[0])+(u[1]==="host"?" 👑":"")+'</div></div>';
    }).join("") + '</div><div id="gnVoiceBtns"><button id="gnMic">🎤 Mic</button><button id="gnCamBtn">📷 Camera</button></div>' +
    '<video id="gnCam" autoplay muted playsinline></video><div id="gnVoiceMsg">Tap Mic — your animal mouth moves with your voice.</div></div>';
  function friendRow(name, on) {
    return '<div class="fr"><span class="dot ' + (on ? "on" : "off") + '"></span>' +
      esc(name) + '<span class="st">' + (on ? "Online" : "Offline") + "</span></div>";
  }
  var offlineFriends = savedFriends.filter(function (f) {
    return f && f.nickname && onlineNames.indexOf(f.nickname) < 0;
  });
  var friendsHtml = '<div id="gnFriends"><h3>👥 Friends<button id="gnPlusF" aria-label="Invite a friend" title="Invite" style="margin-left:auto;background:#ffd75e;color:#07281a;border:0;border-radius:50%;width:30px;height:30px;font:900 19px system-ui;cursor:pointer;line-height:1">＋</button></h3>' +
    onlineNames.map(function (n) { return friendRow(n, true); }).join("") +
    offlineFriends.map(function (f) { return friendRow(f.nickname, false); }).join("") +
    (!onlineNames.length && !offlineFriends.length
      ? '<div class="none">No friends yet — tap ＋ Invite friends.</div>' : "") +
    "</div>";
  var panel = document.createElement("aside");
  panel.id = "gnPanel"; panel.setAttribute("aria-label", "Game Night menu and party");
  panel.innerHTML =
    '<button id="gnClose" aria-label="Close menu">✕</button>' +
    "<h2>♢ Game Night</h2><div class=\"sub\">Hang out here. Party stays with you, every game.</div>" +
    '<div id="gnActions" style="display:flex;gap:8px;margin:0 0 12px">' +
    '<button id="gnChatBtn" style="flex:1;border:0;border-radius:12px;padding:12px 6px;font:900 16px system-ui;cursor:pointer;background:rgba(255,255,255,.14);color:#fff">💬 Chat</button>' +
    '<button id="gnInviteBtn" style="flex:1;border:0;border-radius:12px;padding:12px 6px;font:900 16px system-ui;cursor:pointer;background:#ffd75e;color:#07281a">＋ Invite</button></div>' +
    partyHtml + friendsHtml + voiceHtml +
    "<nav>" + GAMES.map(function (g) {
      var cur = here === g[1] ? ' class="cur"' : "";
      return '<a' + cur + ' href="' + href(g[1]) + '"><span class="ic">' + g[2] + "</span>" + g[0] + "</a>";
    }).join("") + "</nav>" + chatHtml + '<div style="margin-top:16px;opacity:.75;font-size:13px">♢ Game Night · Cullen Bond</div>';
  document.body.appendChild(panel);

  var tab = document.createElement("button");
  tab.id = "gnTab"; tab.textContent = code ? "☰ Party " + code : "☰ Game Night";
  tab.setAttribute("aria-label", "Open Game Night menu and party panel");
  document.body.appendChild(tab);
  tab.onclick = function () { panel.classList.add("open"); };
  panel.querySelector("#gnClose").onclick = function () { panel.classList.remove("open"); };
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
          '<button id="gnPlus"><span class="plus">＋</span> Invite friends</button>' +
          '<div class="who">' + (me2 ? "You: <b>" + esc(me2) + "</b><br>" : "") +
          (host2 ? "Host: <b>" + esc(host2) + "</b>" : "Host picks the game") + "</div>"
        : '<div class="who">No party yet.</div><a id="gnPlus" href="/game-night/"><span class="plus">＋</span> Invite friends</a>';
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
      fr.innerHTML = '<h3>👥 Friends<button id="gnPlusF" aria-label="Invite a friend" style="margin-left:auto;background:#ffd75e;color:#07281a;border:0;border-radius:50%;width:30px;height:30px;font:900 19px system-ui;cursor:pointer;line-height:1">＋</button></h3>' + on.map(function(n){return friendRow(n,true);}).join("") +
        off.map(function(f){return friendRow(f.nickname,false);}).join("") +
        (!on.length && !off.length ? '<div class="none">No friends yet — tap ＋ Invite friends.</div>' : "");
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
  var chatBtn = panel.querySelector("#gnChatBtn");
  if (chatBtn) chatBtn.onclick = function(){
    var input = document.querySelector("#chatIn");
    if (input) { panel.classList.remove("open"); input.scrollIntoView({block:"center"}); input.focus(); return; }
    var c = panel.querySelector("#gnChat"); if (c) c.scrollIntoView({block:"start"});
  };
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
