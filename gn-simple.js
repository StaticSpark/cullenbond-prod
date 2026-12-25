/* gn-simple-20261224+gn-backfix-20261224 STAGED, not published.
   Bottom bar: Play / Party / Chat / Call / Gear. Wires to the real
   existing controls (gn-menu panel, call pill buttons, lobby chat) —
   no fake state. Character picker + friends + invite + camera + mic
   + leave live in Gear / Party, not on the main screen. */
(function () {
  if (window.__gnSimple) return; window.__gnSimple = "gn-simple-20261224+gn-backfix-20261224";
  function $(s, r) { return (r || document).querySelector(s); }
  function clickEl(el) { if (el) { el.click(); return true; } return false; }

  var bar = document.createElement("nav");
  bar.id = "gnSimpleBar"; bar.setAttribute("aria-label", "Game Night");
  bar.innerHTML =
    '<button id="gsPlay"><span class="gi">▶</span>Play</button>' +
    '<button id="gsParty"><span class="gi">👥</span>Party</button>' +
    '<button id="gsChat"><span class="gi">💬</span>Chat</button>' +
    '<button id="gsCall"><span class="gi">📞</span>Call</button>' +
    '<button id="gsGear" aria-haspopup="true" aria-expanded="false"><span class="gi">⚙</span>Gear</button>';

  var sheet = document.createElement("div");
  sheet.id = "gnGearSheet"; sheet.hidden = true;
  sheet.setAttribute("role", "dialog"); sheet.setAttribute("aria-label", "Settings");
  sheet.innerHTML =
    '<h2>⚙ Gear</h2><p class="gsub">The extra stuff lives here.</p>' +
    '<div id="gsCharSlot"></div>' +
    '<div class="grow">' +
    '<button id="gsMic">🎤 Mic</button>' +
    '<button id="gsCam">📷 Camera</button>' +
    '<button id="gsInvite">📤 Add me</button>' +
    '<button id="gsFriends">👥 Friends</button>' +
    '<button id="gsPartyInvite">🎉 Invite to game</button>' +
    '</div><div class="grow">' +
    '<a href="/gamenight/">♞ Game Night lobby</a>' +
    '<button id="gsLeave">🚪 Leave party</button>' +
    '</div><button id="gnGearClose">Done</button>';


  var GAME_PATHS = ["/dominoes/","/darts/","/spades/","/poker/","/blackjack/","/reverse/","/pong/","/solitaire/","/chips/","/games/octagon/"];
  function inGame() {
    var w = $("#gnFrameWrap");
    if (w && w.style.display !== "none" && $("#gnFrame") && $("#gnFrame").getAttribute("src")) return true;
    return GAME_PATHS.indexOf(location.pathname) >= 0;
  }
  function isHost() {
    try { var p = JSON.parse(localStorage.getItem("gn_party") || "null");
      return !!(p && p.me && p.me === p.host); } catch (e) { return false; }
  }
  function refreshBack() {
    var play = $("#gsPlay"), game = inGame();
    if (play) {
      play.innerHTML = game ? '<span class="gi">🎮</span>Games' : '<span class="gi">▶</span>Play';
      play.classList.toggle("on", game);
      play.setAttribute("aria-label", game ? "Back to lobby, pick another game" : "Play, pick a game");
    }
    var back = $("#gnFrameBack");
    if (back) back.textContent = isHost() ? "🎮 Other game" : "← Lobby";
    var bl = $("#backLobby");
    if (bl) bl.textContent = "← Lobby — party & chat";
  }
  function openPanel() {
    var p = $("#gnPanel");
    if (p) { p.classList.remove("min"); p.classList.add("open"); }
    return p;
  }
  function toggleGear(force) {
    var show = typeof force === "boolean" ? force : sheet.hidden;
    sheet.hidden = !show;
    var g = $("#gsGear"); if (g) { g.classList.toggle("on", show); g.setAttribute("aria-expanded", String(show)); }
  }
  function wire() {
    if (window.parent !== window) return; /* gn-backfix: no duplicate bar inside game iframe; outer bar is the way back */
    if (!document.body || $("#gnSimpleBar")) return;
    document.body.appendChild(bar); document.body.appendChild(sheet);
    /* Move (not copy) the home character picker into Gear: listeners stay. */
    var wrap = $("#scr-home .charPickWrap"), slot = $("#gsCharSlot");
    if (wrap && slot) slot.appendChild(wrap);
    $("#gsPlay").onclick = function () {
      toggleGear(false);
      /* gn-backfix: in a game, first button = back to lobby/other game.
         Frame top bar does host-brings-all / guest-returns; inside the
         iframe ask parent (existing gn-leave-game handler). */
      if (inGame()) {
        /*oct-controller-20261224 direct back, not only synthetic click*/
        if (isHost() && window.__gnPartyBack && window.__gnPartyBack()) return;
        if (window.__gnCloseGame) { window.__gnCloseGame(true); return; }
        if (clickEl($("#gnFrameBack"))) return;
        if (window.parent !== window) { window.parent.postMessage({type:"gn-leave-game"}, location.origin); return; }
        location.href = "/gamenight/"; return;
      }
      if (!clickEl($("#toGames")) && !clickEl($("#primary"))) location.href = "/gamenight/";
    };
    $("#gsParty").onclick = function () { toggleGear(false); openPanel(); };
    $("#gsChat").onclick = function () {
      toggleGear(false); openPanel();
      var i = $("#gnChatIn") || $("#chatIn"); if (i) i.focus();
    };
    $("#gsCall").onclick = function () { toggleGear(false); clickEl($("#gnCallBtn")); };
    $("#gsGear").onclick = function () { toggleGear(); };
    $("#gnGearClose").onclick = function () { toggleGear(false); };
    $("#gsMic").onclick = function () { if (!clickEl($("#gnPillMic"))) clickEl($("#gnMic")); };
    $("#gsCam").onclick = function () { toggleGear(false); openPanel(); clickEl($("#gnCamBtn")); };
    $("#gsInvite").onclick = function () { toggleGear(false);
      if (window.__gnFlow) window.__gnFlow.shareAddMe(this); };
    $("#gsFriends").onclick = function () { toggleGear(false);
      /* gn-friendsflow: Gear->Friends opens the real Friends screen,
         not the old party panel (QA bug Dec24). */
      if (window.__gnFlow) window.__gnFlow.openFriends();
      else location.href = "/gamenight/?friends=1"; };
    var gpi = $("#gsPartyInvite");
    if (gpi) gpi.onclick = function () { toggleGear(false);
      if (window.__gnFlow) window.__gnFlow.openFriends(3);
      else location.href = "/gamenight/?friends=1&section=3"; };
    $("#gsLeave").onclick = function () {
      toggleGear(false);
      if (!clickEl($("#footerLeave"))) location.href = "/gamenight/";
    };
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
  /* gn-menu builds late; keep bar last/on top, panel starts hidden-min */
  setInterval(function () {
    if (!$("#gnSimpleBar")) wire();
    var p = $("#gnPanel");
    if (p && !p.classList.contains("open")) p.classList.add("min");
    refreshBack();
  }, 800);
})();

/* gn-ultra-20261224 STAGED, not published. Cullen Dec24: messy,
   3 buttons too many, join simpler, invite friend to add me instead
   of party code; if code sent to everyone do they join each other
   or just me? Home = name + exactly 3 buttons: Play / Friends /
   Join. No bottom bar on home/join/friends. Plain code semantics:
   same code = same party, everyone together. Friend add-me shares
   friend code via share sheet/copy; no fake presence, no in-app
   messaging claim (presence room still owed). */
(function () {
  if (window.__gnUltra) return; window.__gnUltra = "gn-ultra-20261224";
  function $(s) { return document.querySelector(s); }
  function el(tag, id, html) { var e = document.createElement(tag); if (id) e.id = id; e.innerHTML = html; return e; }
  function myFriendCode() {
    try { var p = JSON.parse(localStorage.getItem("gamenight.profile.v1") || "null");
      return (p && p.friendCode) || ""; } catch (e) { return ""; }
  }
  function shareText(text, btn, doneLabel) {
    function done() { if (btn) { var o = btn.textContent; btn.textContent = doneLabel;
      setTimeout(function () { btn.textContent = o; }, 1800); } }
    if (navigator.share) { navigator.share({ title: "Game Night", text: text }).then(done, function () {}); return; }
    if (navigator.clipboard && navigator.clipboard.writeText)
      navigator.clipboard.writeText(text).then(done, function () { prompt("Copy this:", text); });
    else prompt("Copy this:", text);
  }
  function build() {
    var home = $("#scr-home"); if (!home || $("#gnUltraHome")) return;
    /* --- Home: exactly Play / Friends / Join --- */
    var box = el("div", "gnUltraHome",
      '<button class="guBtn guPlay" id="guPlay">▶ Play</button>' +
      '<button class="guBtn" id="guFriends">👥 Friends</button>' +
      '<button class="guBtn" id="guJoin">🔑 Join</button>' +
      '<p class="guNote">Same party code = same party.<br>' +
      'Send it to everyone and you all join <b>together</b>.</p>');
    var anchor = $("#primary");
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(box, anchor);
    else home.appendChild(box);
    $("#guPlay").onclick = function () { var p = $("#primary"); if (p) p.click(); };
    $("#guFriends").onclick = function () {
      var n = $("#name");
      if (n && !n.value.trim()) { n.focus(); n.placeholder = "Type your name first"; return; }
      var f = $("#friendsLink"); if (f) f.click();
    };
    $("#guJoin").onclick = function () {
      var card = $("#inviteCard");
      if (card && !card.hidden) { var j = $("#inviteJoin"); if (j) { j.click(); return; } }
      var l = $("#joinLink"); if (l) l.click();
    };
    /* --- Join screen: one plain explanation --- */
    var join = $("#scr-join");
    if (join && !$("#guJoinNote")) {
      var jn = el("p", "guJoinNote",
        'Type the party code.<br><b>Same code = same party</b> — ' +
        'everyone with that code joins together, not just one person.');
      jn.className = "guNote";
      var jc = $("#joinCode");
      if (jc && jc.parentNode) jc.parentNode.insertBefore(jn, jc);
    }
    var jb = $("#joinBtn"); if (jb) jb.textContent = "▶ Join party";
    /* --- Friends: invite friend to add me --- */
    var fr = $("#scr-friends");
    if (fr && !$("#guAddMe")) {
      var card2 = el("div", "guAddMe",
        '<div class="guAddTitle">Add me on Game Night</div>' +
        '<div class="gfHandleName" id="gfHandleName">—</div>' +
        '<div class="guAddCode" id="guAddCode">—</div>' +
        '<button class="guBtn guPlay" id="guInviteApp">📤 Invite to app — Add me</button>' +
        '<p class="guNote">Share this and they add you as a friend.<br>' +
        'No party code in it — they do <b>not</b> join your party.</p>');
      var list = $("#friendList");
      if (list && list.parentNode) list.parentNode.insertBefore(card2, list);
      else fr.appendChild(card2);
      $("#guInviteApp").onclick = function () {
        if (window.__gnFlow) window.__gnFlow.shareAddMe(this); };
    }
    /* --- Lobby: code semantics where the code is --- */
    var lobby = $("#scr-lobby");
    if (lobby && !$("#guLobbyNote")) {
      var ln = el("p", "guLobbyNote",
        '👥 <b>Same code = same party.</b> Everyone you send it to joins together here.');
      ln.className = "guNote";
      var ls = $("#partyHead");
      if (ls && ls.parentNode) ls.parentNode.insertBefore(ln, ls);
      else lobby.appendChild(ln);
    }
  }
  function sync() {
    build();
    /* Bottom bar only in lobby/games/in-game, never home/join/friends. */
    var simple = $("#scr-home.on") || $("#scr-join.on") || $("#scr-friends.on");
    document.body.classList.toggle("guSimple", !!simple);
    /* Invite-link arrival: Join button says what it joins. */
    var card = $("#inviteCard"), gj = $("#guJoin");
    if (gj) gj.textContent = (card && !card.hidden) ? "🔑 Join party" : "🔑 Join";
    /* Add-me code stays current. */
    var ac = $("#guAddCode");
    if (ac) ac.textContent = myFriendCode() || "Type your name on Home first";
    /* Honest presence: Offline really means not in this party. */
    var fl = $("#friendList");
    if (fl && /Offline/.test(fl.textContent)) {
      fl.querySelectorAll("*").forEach(function (n) {
        if (n.children.length === 0 && n.textContent.indexOf("Offline") >= 0)
          n.textContent = n.textContent.replace(/Offline/g, "Not in this party");
      });
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", sync);
  else sync();
  setInterval(sync, 500);
})();


/* gn-friends-20261224 STAGED, not published. Discord-like friends:
   friend code -> request -> accept/decline -> friends list (honest
   presence) -> tap friend Invite later -> popup Join party;
   request-to-join; block/unblock.
   TRANSPORT HONESTY: there is NO live presence server yet. Messages
   go to an outbox; delivery needs the Colyseus presence room
   (merge/deploy = Cullen's tap) or, in tests, a labelled TEST
   DOUBLE relay that forwards outbox -> __gnFriendDeliver.
   No fake online, no push claim: presence = "In this party" /
   "In Game Night now" only on a fresh heartbeat via transport /
   otherwise "Not in this party — can't tell if app is open".
   Identity = friend code + device secret hash claim (design);
   code alone is self-asserted until presence room binds secret. */
(function () {
  if (window.__gnFriends) return; window.__gnFriends = "gn-friends-20261224";
  function $(s){return document.querySelector(s);}
  function esc(s){return String(s||"").replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
  var KEY="gn_friends_sys_v1";
  function load(){try{return JSON.parse(localStorage.getItem(KEY)||"null")||{reqIn:[],reqOut:[],blocked:[],seen:{},presence:{},outbox:[]};}catch(e){return{reqIn:[],reqOut:[],blocked:[],seen:{},presence:{},outbox:[]};}}
  function save(s){try{localStorage.setItem(KEY,JSON.stringify(s));}catch(e){}}
  function profile(){try{return JSON.parse(localStorage.getItem("gamenight.profile.v1")||"null")||{};}catch(e){return{};}}
  function me(){var p=profile();return{code:p.friendCode||"",name:p.nickname||(($("#name")||{}).value||"").trim()};}
  function party(){try{return JSON.parse(localStorage.getItem("gn_party")||"null");}catch(e){return null;}}
  function friendsList(){try{return JSON.parse(localStorage.getItem("gamenight.friends.v1")||"[]");}catch(e){return[];}}
  function addLocalFriend(code,name){
    if(window.GameNightIdentity){window.GameNightIdentity.addFriend(localStorage,code,name);return;}
    var f=friendsList();if(!f.some(function(x){return x.friendCode===code;})){
      f.push({friendCode:code,nickname:name||code.split("-")[0],addedAt:new Date().toISOString()});
      localStorage.setItem("gamenight.friends.v1",JSON.stringify(f));}}
  function uid(){return "m"+Date.now().toString(36)+Math.random().toString(36).slice(2,8);}
  function send(type,to,extra){
    var m=me();if(!m.code||!to)return null;
    var msg={id:uid(),type:type,fromCode:m.code,fromName:m.name,toCode:to,at:Date.now()};
    for(var k in extra)msg[k]=extra[k];
    var s=load();s.outbox.push(msg);save(s);
    if(window.__gnFriendTransport)try{window.__gnFriendTransport(msg);}catch(e){}
    return msg;}
  function toast2(t){var el=$("#toast");if(el){el.textContent=t;el.classList.add("on");
    setTimeout(function(){el.classList.remove("on");},2800);}}

  /* ---- popup (invite / request / ask-to-join) ---- */
  function popup(html){
    var old=$("#gfPop");if(old)old.remove();
    var d=document.createElement("div");d.id="gfPop";d.setAttribute("role","dialog");
    d.innerHTML='<div class="gfCard">'+html+'</div>';document.body.appendChild(d);return d;}
  function closePop(){var d=$("#gfPop");if(d)d.remove();}

  /* ---- incoming delivery (presence room in prod; test double now) ---- */
  window.__gnFriendDeliver=function(msg){
    var s=load(),m=me();
    if(!msg||msg.toCode!==m.code||s.seen[msg.id])return false;
    s.seen[msg.id]=1;
    if(s.blocked.indexOf(msg.fromCode)>=0){save(s);return true;} /* blocked: silently drop ALL (request/dm/call/invite) */
    if((msg.type==="dm"||msg.type==="call-ring")&&window.__gnFlow&&window.__gnFlow.isMuted(msg.fromCode)){save(s);return true;} /* muted: no popup */
    if(msg.type==="dm"){save(s);if(window.__gnFlow)window.__gnFlow.onDm(msg);return true;}
    if(msg.type==="dm-ack"){save(s);if(window.__gnFlow)window.__gnFlow.onDmAck(msg);return true;}
    if(msg.type==="call-ring"){save(s);if(window.__gnFlow)window.__gnFlow.onCallRing(msg);return true;}
    if(msg.type==="call-response"){save(s);if(window.__gnFlow)window.__gnFlow.onCallResponse(msg);return true;}
    if(msg.type==="heartbeat"){s.presence[msg.fromCode]={name:msg.fromName,at:Date.now(),party:msg.partyCode||""};save(s);render();return true;}
    if(msg.type==="friend-request"){
      if(!s.reqIn.some(function(r){return r.fromCode===msg.fromCode&&r.status==="pending";}))
        s.reqIn.push({id:msg.id,fromCode:msg.fromCode,fromName:msg.fromName,status:"pending",at:msg.at});
      save(s);render();
      var d=popup("<h2>👥 Friend request</h2><p><b>"+esc(msg.fromName)+"</b> ("+esc(msg.fromCode)+") wants to add you.</p>"+
        '<button class="gfBtn gfGo" id="gfAcc">✓ Accept</button><button class="gfBtn" id="gfDec">Decline</button>');
      d.querySelector("#gfAcc").onclick=function(){respondRequest(msg,"accepted");closePop();};
      d.querySelector("#gfDec").onclick=function(){respondRequest(msg,"declined");closePop();};
      return true;}
    if(msg.type==="friend-response"){
      s.reqOut=s.reqOut.map(function(r){return r.toCode===msg.fromCode?{toCode:r.toCode,status:msg.status,at:r.at}:r;});
      save(s);
      if(msg.status==="accepted"){addLocalFriend(msg.fromCode,msg.fromName);toast2(msg.fromName+" accepted 👥 You're friends");}
      else toast2(msg.fromName+" declined the friend request");
      render();return true;}
    if(msg.type==="party-invite"){
      save(s);
      var d2=popup("<h2>🎉 Party invite</h2><p><b>"+esc(msg.fromName)+"</b> invited you to their party.</p>"+
        '<button class="gfBtn gfGo" id="gfJoin">▶ Join party</button><button class="gfBtn" id="gfLater">Not now</button>');
      d2.querySelector("#gfJoin").onclick=function(){closePop();joinParty(msg.partyCode);}; /* explicit invite: joinParty stamps approval */
      d2.querySelector("#gfLater").onclick=function(){closePop();send("invite-response",msg.fromCode,{status:"declined",partyCode:msg.partyCode});};
      return true;}
    if(msg.type==="request-to-join"){
      save(s);var p=party();
      var d3=popup("<h2>🙋 Ask to join</h2><p><b>"+esc(msg.fromName)+"</b> asks to join your party.</p>"+
        '<button class="gfBtn gfGo" id="gfLet">✓ Let them join</button><button class="gfBtn" id="gfNo">Decline</button>');
      d3.querySelector("#gfLet").onclick=function(){closePop();
        if(p&&p.code)send("party-invite",msg.fromCode,{partyCode:p.code});
        else toast2("Start a party first, then invite them");};
      d3.querySelector("#gfNo").onclick=function(){closePop();send("invite-response",msg.fromCode,{status:"declined",partyCode:msg.partyCode||(p&&p.code)||""});};
      return true;}
    if(msg.type==="invite-response"){save(s);
      if(msg.status==="declined"&&msg.partyCode&&window.__gnFlow)window.__gnFlow.onJoinDeclined(msg.partyCode);
      toast2(msg.fromName+" said not now");return true;}
    save(s);return true;};
  function respondRequest(msg,status){
    var s=load();
    s.reqIn=s.reqIn.map(function(r){return r.fromCode===msg.fromCode?{id:r.id,fromCode:r.fromCode,fromName:r.fromName,status:status,at:r.at}:r;});
    save(s);
    if(status==="accepted")addLocalFriend(msg.fromCode,msg.fromName);
    send("friend-response",msg.fromCode,{status:status});render();}
  function joinParty(code){
    try{sessionStorage.setItem("gfApprovedParty",code);}catch(e){} /* explicit party invite / call accept only */
    var name=(($("#name")||{}).value||"").trim()||me().name;
    if(!name){toast2("Type your name on Home first");return;}
    /* Drive the real join screen (no navigation, name kept). */
    var jn=$("#joinName"),jc=$("#joinCode"),jb=$("#joinBtn"),nm=$("#name");
    if(nm)nm.value=name;
    if(jn&&jc&&jb){jn.value=name;jc.value=code;
      jc.dispatchEvent(new Event("input",{bubbles:true}));
      setTimeout(function(){if(!$("#scr-lobby.on"))jb.click();},400);return;}
    location.href="/gamenight/?code="+encodeURIComponent(code);}
  function requestFriend(code){
    code=String(code||"").trim().toUpperCase();var m=me();
    if(!/^[A-Z0-9]{2,8}-[A-Z0-9]{4}$/.test(code)){toast2("Type a friend code like NAME-AB12");return false;}
    if(code===m.code){toast2("That's your own code 🙂");return false;}
    var s=load();
    if(s.blocked.indexOf(code)>=0){toast2("You blocked that code — unblock below first");return false;}
    if(friendsList().some(function(f){return f.friendCode===code;})){toast2("Already your friend ✓");return false;}
    s.reqOut=s.reqOut.filter(function(r){return r.toCode!==code;});
    s.reqOut.push({toCode:code,status:"pending",at:Date.now()});save(s);
    send("friend-request",code,{});
    toast2("Request sent to "+code+" — they accept in Friends");
    render();return true;}
  function inviteFriend(f){
    var p=party();
    if(!p||!p.code){toast2("Tap ▶ Play first to start your party, then invite "+f.nickname);return;}
    send("party-invite",f.friendCode,{partyCode:p.code});
    toast2("Invite sent to "+f.nickname+" 🎉 (needs their app open until push exists)");}
  function askJoin(f){send("request-to-join",f.friendCode,{});toast2("Asked "+f.nickname+" to join their party 🙋");}
  function block(code,name){
    var s=load();if(s.blocked.indexOf(code)<0)s.blocked.push(code);
    s.reqIn=s.reqIn.filter(function(r){return r.fromCode!==code;});save(s);
    if(window.GameNightIdentity)window.GameNightIdentity.removeFriend(localStorage,code);
    toast2("Blocked "+(name||code)+" 🚫");render();}
  function unblock(code){var s=load();s.blocked=s.blocked.filter(function(c){return c!==code;});save(s);render();}
  function presenceLabel(f,s){
    var p=party();
    if(p&&p.local&&p.local.some(function(n){return String(n).toLowerCase()===String(f.nickname).toLowerCase();}))
      return "🟢 In this party";
    var hb=s.presence[f.friendCode];
    if(hb&&Date.now()-hb.at<90000)return "🟢 In Game Night now"+(hb.party?" · in a party":"");
    return "⚪ Not in this party — can't tell if their app is open";}
  function render(){
    var fr=$("#scr-friends");if(!fr)return;
    var box=$("#gfSys");
    if(!box){box=document.createElement("div");box.id="gfSys";
      var list=$("#friendList");
      if(list&&list.parentNode)list.parentNode.insertBefore(box,list.nextSibling);else fr.appendChild(box);}
    var s=load(),pendIn=s.reqIn.filter(function(r){return r.status==="pending";});
    var pendOut=s.reqOut.filter(function(r){return r.status==="pending";});
    var fl=friendsList();
    var h="";
    if(pendIn.length){h+='<div class="gfHead">Friend requests</div>'+pendIn.map(function(r){
      return '<div class="gfRow"><span><b>'+esc(r.fromName)+'</b><br><small>'+esc(r.fromCode)+'</small></span>'+
      '<button class="gfMini gfGo" data-gf-acc="'+esc(r.fromCode)+'" data-gf-name="'+esc(r.fromName)+'">✓ Accept</button>'+
      '<button class="gfMini" data-gf-dec="'+esc(r.fromCode)+'" data-gf-name="'+esc(r.fromName)+'">Decline</button>'+
      '<button class="gfMini" data-gf-block="'+esc(r.fromCode)+'" data-gf-name="'+esc(r.fromName)+'">🚫 Block</button></div>';}).join("");}
    if(pendOut.length)h+='<div class="gfHead">Waiting to accept you</div>'+pendOut.map(function(r){
      return '<div class="gfRow"><span>'+esc(r.toCode)+'</span><small>request sent — no reply yet</small></div>';}).join("");
    h+='<div class="gfHead">Your friends — Call · Message · Invite to game</div>';
    h+=fl.length?fl.map(function(f){
      return '<div class="gfRow"><span><b>'+esc(f.nickname)+'</b><br><small>'+esc(f.friendCode)+"<br>"+presenceLabel(f,s)+'</small></span>'+
      '<button class="gfMini" data-gf-call="'+esc(f.friendCode)+'">📞 Call</button>'+
      '<button class="gfMini" data-gf-msg="'+esc(f.friendCode)+'">💬 Message</button>'+
      '<button class="gfMini gfGo" data-gf-invite="'+esc(f.friendCode)+'">🎉 Invite to game</button>'+
      '<button class="gfMini" data-gf-ask="'+esc(f.friendCode)+'">🙋 Ask to join</button>'+
      '<button class="gfMini" data-gf-mute="'+esc(f.friendCode)+'">'+(((s.muted||[]).indexOf(f.friendCode)>=0)?"🔊 Unmute":"🔇 Mute")+'</button>'+
      '<button class="gfMini" data-gf-block="'+esc(f.friendCode)+'" data-gf-name="'+esc(f.nickname)+'">🚫 Block</button></div>';}).join("")
      :'<p class="guNote">No friends yet. Add a friend in card 1, or Invite to app in card 2 — they accept, then Call / Message / Invite to game here.</p>';
    if(s.blocked.length)h+='<div class="gfHead">Blocked</div>'+s.blocked.map(function(c){
      return '<div class="gfRow"><span>'+esc(c)+'</span><button class="gfMini" data-gf-unblock="'+esc(c)+'">Unblock</button></div>';}).join("");
    h+='<p class="guNote">Calls, messages and invites pop up only while their app is open. '+
       'Closed-app push + live presence need the server presence room (not live yet — merge is Cullen\'s tap).</p>';
    if(box.innerHTML!==h)box.innerHTML=h;
    box.querySelectorAll("[data-gf-acc]").forEach(function(b){b.onclick=function(){
      respondRequest({fromCode:b.getAttribute("data-gf-acc"),fromName:b.getAttribute("data-gf-name")},"accepted");};});
    box.querySelectorAll("[data-gf-dec]").forEach(function(b){b.onclick=function(){
      respondRequest({fromCode:b.getAttribute("data-gf-dec"),fromName:b.getAttribute("data-gf-name")},"declined");};});
    box.querySelectorAll("[data-gf-block]").forEach(function(b){b.onclick=function(){
      block(b.getAttribute("data-gf-block"),b.getAttribute("data-gf-name"));};});
    box.querySelectorAll("[data-gf-unblock]").forEach(function(b){b.onclick=function(){unblock(b.getAttribute("data-gf-unblock"));};});
    box.querySelectorAll("[data-gf-invite]").forEach(function(b){b.onclick=function(){
      var f=fl.filter(function(x){return x.friendCode===b.getAttribute("data-gf-invite");})[0];if(f)inviteFriend(f);};});
    box.querySelectorAll("[data-gf-ask]").forEach(function(b){b.onclick=function(){
      var f=fl.filter(function(x){return x.friendCode===b.getAttribute("data-gf-ask");})[0];if(f)askJoin(f);};});
    box.querySelectorAll("[data-gf-call]").forEach(function(b){b.onclick=function(){
      var f=fl.filter(function(x){return x.friendCode===b.getAttribute("data-gf-call");})[0];
      if(f&&window.__gnFlow)window.__gnFlow.callFriend(f);};});
    box.querySelectorAll("[data-gf-msg]").forEach(function(b){b.onclick=function(){
      var f=fl.filter(function(x){return x.friendCode===b.getAttribute("data-gf-msg");})[0];
      if(f&&window.__gnFlow)window.__gnFlow.openDm(f);};});
    box.querySelectorAll("[data-gf-mute]").forEach(function(b){b.onclick=function(){
      var f=fl.filter(function(x){return x.friendCode===b.getAttribute("data-gf-mute");})[0];
      if(f&&window.__gnFlow)window.__gnFlow.toggleMute(f);};});
    var legacy=$("#friendList");if(legacy)legacy.style.display="none";
  }
  function wire(){
    var add=$("#friendAdd");
    if(add&&!add.__gf){add.__gf=1;
      add.addEventListener("click",function(e){
        e.preventDefault();e.stopImmediatePropagation();
        var inp=$("#friendCodeIn");
        if(requestFriend(inp?inp.value:"")&&inp)inp.value="";
      },true);}
    render();
  }
  /* heartbeat to friends via transport (presence room / test double) */
  setInterval(function(){
    var m=me();if(!m.code)return;
    friendsList().forEach(function(f){send("heartbeat",f.friendCode,{partyCode:(party()||{}).code||""});});
  },20000);
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",wire);else wire();
  setInterval(function(){render();
    /* popup Join party = actually join: on invite-link landing,
       fill saved name and tap the real Join once. */
    try{var aj=sessionStorage.getItem("gfAutoJoin");
      if(aj&&location.search.indexOf("code="+aj)>=0){
        var n=$("#name"),saved=localStorage.getItem("gn_name")||"";
        if(n&&saved&&!n.value)n.value=saved;
        var card=$("#inviteCard"),j=$("#inviteJoin")||$("#guJoin");
        if(card&&!card.hidden&&j&&j.onclick&&n&&n.value){j.click();if($("#scr-lobby.on"))sessionStorage.removeItem("gfAutoJoin");}
      }}catch(e){}
  },700);
  window.__gnFriendSys={requestFriend:requestFriend,render:render,load:load,save:save,send:send,me:me,party:party,
    friendsList:friendsList,inviteFriend:inviteFriend,joinParty:joinParty,popup:popup,closePop:closePop,toast:toast2,
    heartbeat:function(){var m=me();friendsList().forEach(function(f){send('heartbeat',f.friendCode,{partyCode:(party()||{}).code||''});});}};
})();

/* gn-friendsflow-20261224 STAGED, not published. Cullen Dec24:
   3 distinct flows, never mixed:
   1) Add friend (code -> request -> Accept/Decline)
   2) Invite to app = DEFAULT share "Add me on Game Night"
      (name + character + friend code + app link; NO party code,
      recipient lands NOT in any party, then can add)
   3) Invite to game/party = explicit separate action only
      (friend row / Friends card 3; popup Join party).
   gn-codejoin-20261224b: typed code/link/QR = explicit party
   invite, joins directly (presence not merged; ask-host would
   strand mom/friend). Default share = Add me. Friend rows: Call /
   Message / Invite to game (WhatsApp-like). Notify = popup while
   app open only; closed-app push NOT built/not claimed; presence
   server merge = Cullen tap (safety lane patch). Transport here =
   outbox + labelled test-double relay until presence room ships.
   Client gate only until server enforces (honest: a modified
   client / direct game room link can still reach the room server;
   server-side host-accept is owed with presence merge). */
(function () {
  if (window.__gnFlow) return; window.__gnFlow = "gn-friendsflow-20261224";
  function $(s, r) { return (r || document).querySelector(s); }
  function esc(s) { return String(s || "").replace(/[&<>"']/g, function (c) {
    return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
  var CHARS = ["🦊","🐼","🦉","🐸","🐵","🦁","🐯","🐰"];
  function profile() { try { return JSON.parse(localStorage.getItem("gamenight.profile.v1") || "null") || {}; } catch (e) { return {}; } }
  function myName() { var p = profile(); return p.nickname || (($("#name") || {}).value || "").trim() || localStorage.getItem("gn_name") || ""; }
  function myCode() { return profile().friendCode || ""; }
  function myChar() {
    var a = ""; try { a = localStorage.getItem("gn_animal") || ""; } catch (e) {}
    if (CHARS.concat(["🐱","🐶","🐧"]).indexOf(a) >= 0) return a;
    var n = myName() || "you", h = 0;
    for (var i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0;
    return CHARS[h % 8];
  }
  function party() { try { return JSON.parse(localStorage.getItem("gn_party") || "null"); } catch (e) { return null; } }
  function toast(t) { var el = $("#toast"); if (el) { el.textContent = t; el.classList.add("on");
    setTimeout(function () { el.classList.remove("on"); }, 3200); } }
  /* ---- 2) Invite to app: the DEFAULT share. Friend code only. ---- */
  function appLink() {
    return "https://cullenbond.com/gamenight/?friend=" + encodeURIComponent(myCode()) +
      "&name=" + encodeURIComponent(myName()) + "&char=" + encodeURIComponent(myChar());
  }
  function addMePayload() {
    return "Add me on Game Night\n" + myChar() + " " + myName() +
      "\nFriend code: " + myCode() + "\n" + appLink() +
      "\nTap the link, type your name, send me a friend request. (This does not join a party.)";
  }
  function shareAddMe(btn) {
    if (!myCode()) { toast("Type your name on Home first, then share Add me"); openFriends(); return null; }
    var text = addMePayload();
    window.__gnLastShare = text; /* test/audit hook: exact payload */
    function done() { if (btn) { var o = btn.textContent; btn.textContent = "✓ Add-me invite ready";
      setTimeout(function () { btn.textContent = o; }, 1800); } }
    if (navigator.share) { navigator.share({ title: "Add me on Game Night", text: text }).then(done, function () {}); }
    else if (navigator.clipboard && navigator.clipboard.writeText)
      navigator.clipboard.writeText(text).then(done, function () { prompt("Copy this:", text); });
    else prompt("Copy this:", text);
    return text;
  }
  /* ---- Friends screen routing (Gear -> Friends bug fix) ---- */
  function openFriends(section) {
    var fr = $("#scr-friends");
    if (!fr) { location.href = "/gamenight/?friends=1" + (section ? "&section=" + section : ""); return false; }
    document.querySelectorAll(".screen").forEach(function (s) { s.classList.toggle("on", s.id === "scr-friends"); });
    var p = $("#gnPanel"); if (p) { p.classList.remove("open"); p.classList.add("min"); }
    var sheet = $("#gnGearSheet"); if (sheet) sheet.hidden = true;
    if (window.__gnFriendSys) window.__gnFriendSys.render();
    buildCards();
    if (section) { var c = $("#gfCard" + section); if (c) c.scrollIntoView({ block: "start" }); }
    return true;
  }
  /* ---- 3 cards on Friends screen ---- */
  function buildCards() {
    var fr = $("#scr-friends"); if (!fr) return;
    if (!$("#gfFlow")) {
      var wrap = document.createElement("div"); wrap.id = "gfFlow";
      wrap.innerHTML =
        '<section class="gfCardBox" id="gfCard1"><h2>1 · 👥 Add friend</h2>' +
        '<p class="gfNote">Type their friend code. They tap <b>Accept</b> — not instant, no party.</p><div id="gfAddSlot"></div></section>' +
        '<section class="gfCardBox" id="gfCard2"><h2>2 · 📤 Invite to app</h2><div id="gfAppSlot"></div></section>' +
        '<section class="gfCardBox" id="gfCard3"><h2>3 · 🎉 Invite to game</h2>' +
        '<p class="gfNote" id="gfPartyNote"></p>' +
        '<button class="gfMini gfGo" id="gfShareParty" hidden>🎉 Share party invite link (explicit)</button>' +
        '<p class="gfNote">Only this card invites someone into your party. ' +
        'Add-me / app invites never carry your party code.</p></section>' +
        '<section class="gfCardBox" id="gfDmBox" hidden></section>';
      var h1 = fr.querySelector("h1");
      if (h1 && h1.nextSibling) fr.insertBefore(wrap, h1.nextSibling); else fr.appendChild(wrap);
      var addRow = fr.querySelector(".addrow"), slot = $("#gfAddSlot");
      if (addRow && slot) slot.appendChild(addRow);
      var addBtn = $("#friendAdd"); if (addBtn) addBtn.textContent = "Send request";
      var inp = $("#friendCodeIn"); if (inp) inp.placeholder = "Their friend code, like NAME-AB12";
      $("#gfShareParty").onclick = function () {
        var p = party(); if (!p || !p.code) { toast("Start a party first (▶ Play), then invite to game"); return; }
        var link = "https://cullenbond.com/gamenight/?code=" + p.code;
        var text = "Join my Game Night party 🎉 " + link +
          "\nTap the link to join my party. (Party code " + p.code + ")";
        window.__gnLastShare = text;
        if (navigator.share) navigator.share({ title: "Game Night party invite", text: text, url: link }).catch(function () {});
        else if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { toast("Party invite copied 🎉"); });
      };
    }
    var app = $("#guAddMe"), appSlot = $("#gfAppSlot");
    if (app && appSlot && app.parentNode !== appSlot) appSlot.appendChild(app);
    var sys = $("#gfSys");
    if (sys && sys.parentNode !== fr) fr.appendChild(sys);
    if (sys && $("#gfFlow") && sys.previousSibling !== $("#gfFlow"))
      fr.insertBefore(sys, $("#gfFlow").nextSibling);
    /* handle card: name + character + friend code, clean */
    var hn = $("#gfHandleName"), hc = $("#gfHandleCode");
    if (hn) hn.textContent = myChar() + " " + (myName() || "Type your name on Home first");
    if (hc) hc.textContent = myCode() || "—";
    var p = party(), note = $("#gfPartyNote"), sp = $("#gfShareParty");
    if (note) note.innerHTML = (p && p.code)
      ? "You're in party <b>" + esc(p.code) + "</b>. Tap <b>🎉 Invite to game</b> on a friend below — they get a popup, tap Join party."
      : "You're not in a party. Tap <b>▶ Play</b> to start one, then invite friends to the game here. (Invite to app above works any time and joins nothing.)";
    if (sp) sp.hidden = !(p && p.code);
  }
  /* ---- party join gate: code/link/QR = ask host first ---- */
  function approvedCode() { try { return sessionStorage.getItem("gfApprovedParty") || ""; } catch (e) { return ""; } }
  function normParty(raw) {
    var m = String(raw || "").match(/[?&](?:party|code|join)=([A-Za-z0-9-]+)/i);
    var s = (m ? m[1] : String(raw || "")).toUpperCase().replace(/[^A-Z0-9]/g, "");
    return s.length === 4 ? s : (s.length === 8 ? s.slice(0, 4) : "");
  }
  function joinBanner(text) {
    var b = $("#gfJoinPending");
    if (!b) { b = document.createElement("div"); b.id = "gfJoinPending"; b.setAttribute("role", "status");
      var host = $("#scr-join") || $("#scr-home") || document.body; host.appendChild(b); }
    b.textContent = text; b.hidden = false; return b;
  }
  function requestJoinParty(code) {
    code = normParty(code); if (!code) return false;
    var name = (($("#joinName") || {}).value || "").trim() || myName();
    if (!name) { toast("Type your name first, then ask to join 🙂");
      var jn = $("#joinName"); if (jn) jn.focus(); return false; }
    if (!myCode()) { /* profile from name so host can reply */
      var nm = $("#name"); if (nm && !nm.value) nm.value = name;
      if (window.GameNightIdentity) try { window.GameNightIdentity.getOrCreateProfile(localStorage, name); } catch (e) {} }
    var sys = window.__gnFriendSys, host = null;
    if (sys) { var s = sys.load();
      sys.friendsList().forEach(function (f) {
        var hb = (s.presence || {})[f.friendCode];
        if (hb && hb.party === code) host = f; }); }
    try { localStorage.setItem("gfJoinRequest", JSON.stringify({ code: code, status: "pending", at: Date.now() })); } catch (e) {}
    if (host && sys) {
      sys.send("request-to-join", host.friendCode, { partyCode: code });
      joinBanner("🙋 Request sent to " + host.nickname + " — waiting for the host to accept. You're not in party " + code + " yet.");
      toast("🙋 Asked host to join — waiting for accept");
    } else {
      joinBanner("🙋 Request saved on this phone for party " + code + " — not delivered yet. " +
        "Add the host as a friend first (Friends), or ask them to tap 🎉 Invite to game on you. " +
        "You're not in the party. (Live delivery needs the presence server — not live yet.)");
      toast("Not joined — host must accept first 🙋");
    }
    return true;
  }
  function onJoinDeclined(code) {
    try { localStorage.setItem("gfJoinRequest", JSON.stringify({ code: code || "", status: "declined", at: Date.now() })); } catch (e) {}
    joinBanner("Host declined — you're not in the party. Ask them to tap 🎉 Invite to game if that changes.");
  }
  /* ---- filter (send + receive): phone / links / severe words ---- */
  function filterText(t) {
    t = String(t || "").slice(0, 300);
    t = t.replace(/https?:\/\/\S+|www\.\S+|\b\S+\.(com|net|org|io|gg|xyz)\b/gi, "[link removed]");
    t = t.replace(/(\+?\d[\s().-]?){7,}\d/g, "[number removed]");
    t = t.replace(/\b(fuck|shit|bitch|cunt|nigger|faggot)\w*/gi, "•••");
    return t;
  }
  /* ---- Message (DM) ---- */
  var dmWith = null;
  function dmStore() { var s = window.__gnFriendSys.load(); s.dms = s.dms || {}; s.muted = s.muted || []; return s; }
  function openDm(f) {
    dmWith = f; buildCards();
    var box = $("#gfDmBox"); if (!box) return; box.hidden = false;
    var s = dmStore(), thread = (s.dms[f.friendCode] || []);
    var hb = (s.presence || {})[f.friendCode];
    var fresh = hb && Date.now() - hb.at < 90000;
    box.innerHTML = "<h2>💬 " + esc(f.nickname) + "</h2>" +
      '<div id="gfDmThread">' + (thread.length ? thread.map(function (m) {
        return '<div class="gfDmMsg' + (m.from === "me" ? " mine" : "") + '">' + esc(m.text) + "</div>"; }).join("")
        : '<p class="gfNote">No messages yet.</p>') + "</div>" +
      '<div class="addrow"><input id="gfDmIn" maxlength="300" placeholder="Message ' + esc(f.nickname) + '…" autocomplete="off">' +
      '<button class="addbtn" id="gfDmSend">Send</button></div>' +
      '<p class="gfNote" id="gfDmStatus">' + ((window.__gfDmDelivered||{})[f.friendCode]
        ? "✓ Delivered to their open app." : fresh
        ? "🟢 In Game Night now — message pops up in their open app."
        : "⚪ Can't tell if their app is open. If closed, this queues on your phone — not delivered, no push yet.") + "</p>";
    box.scrollIntoView({ block: "start" });
    $("#gfDmSend").onclick = function () {
      var inp = $("#gfDmIn"), text = filterText(inp.value.trim()); if (!text) return;
      var st = dmStore(); st.dms[f.friendCode] = (st.dms[f.friendCode] || []).concat([{ from: "me", text: text, at: Date.now() }]);
      window.__gnFriendSys.save(st);
      window.__gfDmDelivered = window.__gfDmDelivered || {}; delete window.__gfDmDelivered[f.friendCode];
      window.__gnFriendSys.send("dm", f.friendCode, { text: text });
      inp.value = ""; openDm(f);
      var status = $("#gfDmStatus");
      if (status) status.textContent = fresh
        ? "Sent — waiting for their app to confirm…"
        : "Queued on this phone — not delivered until their app is open / presence server ships. No push yet.";
    };
  }
  function onDm(msg) {
    var s = dmStore();
    s.dms[msg.fromCode] = (s.dms[msg.fromCode] || []).concat(
      [{ from: msg.fromCode, text: filterText(msg.text), at: Date.now() }]);
    window.__gnFriendSys.save(s);
    window.__gnFriendSys.send("dm-ack", msg.fromCode, {});
    if (dmWith && dmWith.friendCode === msg.fromCode && $("#gfDmBox") && !$("#gfDmBox").hidden) { openDm(dmWith); return; }
    var d = window.__gnFriendSys.popup("<h2>💬 Message</h2><p><b>" + esc(msg.fromName) + "</b>: " +
      esc(filterText(msg.text)) + "</p>" +
      '<button class="gfBtn gfGo" id="gfDmReply">Reply</button><button class="gfBtn" id="gfDmClose">Close</button>');
    d.querySelector("#gfDmReply").onclick = function () {
      window.__gnFriendSys.closePop(); openFriends();
      openDm({ friendCode: msg.fromCode, nickname: msg.fromName }); };
    d.querySelector("#gfDmClose").onclick = function () { window.__gnFriendSys.closePop(); };
  }
  function onDmAck(msg) {
    window.__gfDmDelivered = window.__gfDmDelivered || {};
    window.__gfDmDelivered[msg.fromCode] = Date.now();
    var status = $("#gfDmStatus");
    if (status && dmWith && dmWith.friendCode === msg.fromCode)
      status.textContent = "✓ Delivered to their open app.";
  }
  /* ---- Call (ringing popup; voice hearing NOT claimed) ---- */
  function callFriend(f) {
    var p = party();
    if (!p || !p.code) { toast("Tap ▶ Play to start your party first — a call brings them into your party/voice"); return; }
    window.__gnFriendSys.send("call-ring", f.friendCode, { partyCode: p.code });
    var d = window.__gnFriendSys.popup("<h2>📞 Calling " + esc(f.nickname) + "…</h2>" +
      "<p>Ringing their open app. If their app is closed, no ring — push is not built yet.</p>" +
      '<button class="gfBtn" id="gfCallCancel">Cancel call</button>');
    d.querySelector("#gfCallCancel").onclick = function () {
      window.__gnFriendSys.send("call-response", f.friendCode, { status: "cancelled" });
      window.__gnFriendSys.closePop(); };
  }
  function onCallRing(msg) {
    var d = window.__gnFriendSys.popup("<h2>📞 " + esc(msg.fromName) + " is calling</h2>" +
      "<p>Accept joins their party, then tap 📞 Call in the lobby for voice. " +
      "(Headless test uses a fake mic — real voice hearing is not proven here.)</p>" +
      '<button class="gfBtn gfGo" id="gfCallAcc">✓ Accept call</button>' +
      '<button class="gfBtn" id="gfCallDec">Decline</button>');
    d.querySelector("#gfCallAcc").onclick = function () {
      window.__gnFriendSys.closePop();
      window.__gnFriendSys.send("call-response", msg.fromCode, { status: "accepted", partyCode: msg.partyCode });
      if (msg.partyCode) window.__gnFriendSys.joinParty(msg.partyCode);
    };
    d.querySelector("#gfCallDec").onclick = function () {
      window.__gnFriendSys.closePop();
      window.__gnFriendSys.send("call-response", msg.fromCode, { status: "declined" });
    };
  }
  function onCallResponse(msg) {
    if (msg.status === "accepted") {
      window.__gnFriendSys.closePop();
      toast("📞 " + msg.fromName + " accepted — joining your party. Tap 📞 Call for voice (fake mic in headless test).");
    } else if (msg.status === "declined") {
      window.__gnFriendSys.closePop(); toast("📞 " + msg.fromName + " declined the call");
    } else if (msg.status === "cancelled") {
      window.__gnFriendSys.closePop(); toast("📞 Call cancelled");
    }
  }
  function toggleMute(f) {
    var s = dmStore(), i = s.muted.indexOf(f.friendCode);
    if (i >= 0) { s.muted.splice(i, 1); toast("Unmuted " + f.nickname); }
    else { s.muted.push(f.friendCode); toast("Muted " + f.nickname + " 🔇 — messages/calls won't pop up"); }
    window.__gnFriendSys.save(s); window.__gnFriendSys.render();
  }
  function isMuted(code) { return dmStore().muted.indexOf(code) >= 0; }
  /* ---- friend-link landing: ?friend=CODE (app invite, no party) ---- */
  function friendLanding() {
    var q = new URLSearchParams(location.search);
    var code = (q.get("friend") || "").toUpperCase();
    if (!/^[A-Z0-9]{2,8}-[A-Z0-9]{4}$/.test(code)) return;
    if ($("#gfFriendLanding")) return;
    var name = q.get("name") || code.split("-")[0], ch = q.get("char") || "👥";
    var home = $("#scr-home"); if (!home) return;
    var b = document.createElement("div"); b.id = "gfFriendLanding";
    b.innerHTML = "<div class='gfLandTitle'>" + esc(ch) + " Add " + esc(name) + "?</div>" +
      "<p>Friend code <b>" + esc(code) + "</b>. This does <b>not</b> join a party. " +
      "Type your name, send a friend request — they tap Accept.</p>" +
      '<button class="gfBtn gfGo" id="gfLandAdd">👥 Send friend request</button>' +
      '<button class="gfBtn" id="gfLandNo">Not now</button>';
    var anchor = $("#gnUltraHome");
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(b, anchor); else home.appendChild(b);
    $("#gfLandAdd").onclick = function () {
      var n = $("#name");
      if (n && !n.value.trim()) { n.focus(); n.placeholder = "Type your name first"; return; }
      if (window.GameNightIdentity) try { window.GameNightIdentity.getOrCreateProfile(localStorage, n.value.trim()); } catch (e) {}
      openFriends(1);
      var inp = $("#friendCodeIn"); if (inp) inp.value = code;
      var add = $("#friendAdd"); if (add) add.click();
      b.remove();
    };
    $("#gfLandNo").onclick = function () { b.remove(); };
  }
  /* ---- relabel generic invites to default Add-me; explicit party stays labelled ---- */
  function relabel() {
    [["#textBtn", "📤 Add me"], ["#shareBtn", "📤 Add me"],
     ["#gnInviteBtn", "📤 Add me"], ["#gsInvite", "📤 Add me"]].forEach(function (pair) {
      var el = $(pair[0]); if (el && el.textContent !== pair[1]) el.textContent = pair[1]; });
    var copy = $("#copyBtn");
    if (copy) { copy.title = "Copy party code (explicit party invite)"; copy.setAttribute("aria-label", copy.title); }
    var qrT = $(".qrTitle");
    if (qrT) qrT.textContent = "🎉 Party QR — scan to join my party";
    var qrSub = $("#qrSub");
    if (qrSub && /Point a camera|Scan to join/.test(qrSub.textContent))
      qrSub.textContent = "Explicit party invite · scan to join";
    var jb = $("#joinBtn");
    if (jb) jb.textContent = "🎉 Join party";
    var ij = $("#inviteJoin");
    if (ij) ij.textContent = "🎉 Join party";
    document.querySelectorAll("#scr-friends .hint").forEach(function (n) {
      if (/Invite works now/.test(n.textContent))
        n.textContent = "Friends are saved on this phone. Add-me invites never join a party; Invite to game does, only when you tap it."; });
    /* honest presence: never Offline */
    document.querySelectorAll("#gnPanel *, #scr-friends *").forEach(function (n) {
      if (n.children.length === 0 && /Offline|OFFLINE/.test(n.textContent))
        n.textContent = n.textContent.replace(/Offline|OFFLINE/g, "Not in this party"); });
    buildCards();
  }
  /* capture intercepts: defaults + gate (before inline handlers) */
  document.addEventListener("click", function (e) {
    var t = e.target;
    function hit(sel) { return t.closest && t.closest(sel); }
    if (hit("#textBtn") || hit("#shareBtn") || hit("#gnInviteBtn") || hit("#gsInvite") || hit("#guInviteApp")) {
      e.preventDefault(); e.stopImmediatePropagation(); shareAddMe(hit("button,a")); return; }
    var legacy = hit("[data-invite]");
    if (legacy) { e.preventDefault(); e.stopImmediatePropagation();
      var p = party();
      if (!p || !p.code) { toast("Tap ▶ Play first to start your party, then 🎉 Invite to game"); openFriends(3); }
      else if (window.__gnFriendSys) {
        var f = window.__gnFriendSys.friendsList().filter(function (x) {
          return x.friendCode === legacy.getAttribute("data-invite"); })[0];
        if (f) window.__gnFriendSys.inviteFriend(f); }
      return; }
  }, true);
  function sync() {
    relabel(); friendLanding();
    var q = new URLSearchParams(location.search);
    if (q.get("friends") === "1" && $("#scr-friends") && !$("#scr-friends").classList.contains("on")
        && !window.__gfFriendsOpened) {
      window.__gfFriendsOpened = 1; openFriends(q.get("section") || undefined); }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", sync); else sync();
  setInterval(sync, 600);
  window.__gnFlow = { shareAddMe: shareAddMe, addMePayload: addMePayload, openFriends: openFriends,
    requestJoinParty: requestJoinParty, onJoinDeclined: onJoinDeclined, filterText: filterText,
    openDm: openDm, onDm: onDm, onDmAck: onDmAck, callFriend: callFriend,
    onCallRing: onCallRing, onCallResponse: onCallResponse, toggleMute: toggleMute, isMuted: isMuted };
})();
