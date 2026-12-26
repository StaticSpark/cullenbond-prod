/* Game Night menu + party right panel — gn-menu-20261221 gn-plus-20261221 gn-discord-20261221 gn-voice-20261221 domino-icon-20261221b gn-callbtn-20261222 gn-partyflow-20261222 gn-character-20261222 gn-fixlane1-20261222 gn-voicefix-20261222 gn-overlap-20261222 gn-party-autojoin-20261222 gn-startdup-20261223 gn-video-20261224 gn-video2-20261225
   Stays across every game, outside the lobby the whole time.
   Party/host/chat read from memory (localStorage), code only in links. */
(function () {
  if (window.__gnMenu) return; window.__gnMenu = 1;
  if (window.top !== window.self) return; // inside Game Night frame: outer panel only
  var GAMES = [
    ["Game Night", "/gamenight/", "♢"],
    ["Dominoes", "/dominoes/", "<img src='/domino-marble.svg?v=20261221e' alt='' width='26' height='26' style='display:block;margin:0 auto'>"],
    ["Darts", "/darts/", "🎯"],
    ["Spades", "/spades/", "♠"],
    ["Poker", "/poker/", "🃏"],
    ["Blackjack", "/blackjack/", "21"],
    ["Pong", "/pong/", "🔴"],
    ["Solitaire", "/solitaire/", "A♥"],
    ["Chips — Poker + Blackjack · free", "/chips/", "A♠"] /*gn-webfix-20261225 cards, not yellow circle*/, /*gn-video2 chips label*/
    ["Reverse", "/reverse/", "⇄"],
    ["Chess", "/chess/", "♞"],
    ["Checkers", "/checkers/", "🔴⚫"],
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
  onlineNames = dedupeNames([me, host].concat((party && party.local) || []));
  var chat = [];
  if (code) { try { chat = JSON.parse(store("gn_chat_" + code) || "[]"); } catch (e) {} }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function href(path) { return path; }
  /*gn-emu-20261225: duplicate Andy icon — ghost/reconnect entries repeat a name
     in S.local / voice peers while the Party list (members()) dedupes.
     Every face/friend list here dedupes by name (+character) too. */
  function nameKey(n) { return String(n || "").trim().toLowerCase(); }
  function dedupeNames(list) { var out = [], seen = {};
    (list || []).forEach(function (n) { var k = nameKey(n);
      if (k && !seen[k]) { seen[k] = 1; out.push(String(n).trim()); } });
    return out; }
  var here = location.pathname.replace(/\/?$/, "/");

  var css = document.createElement("style");
  css.textContent =
    "#gnTab{position:fixed;right:0;top:42%;z-index:99998;background:#0b3d24;color:#ffd75e;border:2px solid #ffd75e;border-right:0;border-radius:12px 0 0 12px;padding:12px 7px;font:900 0.875rem system-ui;writing-mode:vertical-rl;cursor:pointer;box-shadow:0 4px 18px rgba(0,0,0,.45)}" +
    "#gnPanel{position:fixed;right:0;top:0;height:100dvh;width:min(300px,82vw);z-index:99999;background:#07281a;color:#fff;font-family:system-ui;box-shadow:-8px 0 28px rgba(0,0,0,.5);transform:translateX(105%);transition:transform .22s ease;display:flex;flex-direction:column;padding:14px 14px calc(14px + env(safe-area-inset-bottom));box-sizing:border-box;overflow-y:auto}" +
    "#gnPanel.open{transform:none}" +
    "#gnPanel h2{margin:0;font-size:1.375rem;color:#ffd75e}#gnPanel .sub{opacity:.85;font-size:0.8125rem;margin:2px 0 12px}" +
    "#gnPanel .party{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);border-radius:14px;padding:10px 12px;margin-bottom:12px}" +
    "#gnPanel .code{font-size:1.625rem;font-weight:900;letter-spacing:3px}" +
    "#gnPanel .who{font-size:1rem;line-height:1.45;margin-top:4px}#gnPanel .who b{color:#ffd75e}" +
    "#gnCopy{background:#ffd75e;color:#07281a;border:0;border-radius:10px;font-size:1.125rem;font-weight:900;padding:6px 12px;margin-left:8px;cursor:pointer;vertical-align:3px}" +
    "#gnPanel nav{display:flex;flex-direction:column;gap:7px}" +
    "#gnPanel nav{display:grid;grid-template-columns:1fr 1fr;gap:6px}#gnPanel nav a{display:flex;align-items:center;gap:7px;color:#fff;text-decoration:none;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.14);border-radius:10px;padding:8px 9px;font-size:0.9375rem;font-weight:800;min-height:40px;box-sizing:border-box}" +
    "#gnPanel nav a.cur{background:#ffd75e;color:#07281a}" +
    "#gnPanel nav .ic{width:30px;text-align:center;font-size:1.125rem}" +
    "#gnMinBtn,#gnMaxBtn{background:rgba(255,255,255,.14);border:0;color:#fff;border-radius:10px;font:900 0.9375rem system-ui;padding:6px 11px;cursor:pointer}" +"#gnPanel.min{height:auto;width:auto;max-width:230px;top:auto;bottom:12px;right:12px;border-radius:16px;padding:9px 11px;transform:none}" +"#gnPanel.min h2,#gnPanel.min .sub,#gnPanel.min #gnActions,#gnPanel.min #gnChatPin,#gnPanel.min #gnPartyBox,#gnPanel.min #gnFriends,#gnPanel.min nav,#gnPanel.min .gnAppsH,#gnPanel.min #gnChat,#gnPanel.min .gnFoot,#gnPanel.min #gnClose,#gnPanel.min #gnCamBtn,#gnPanel.min #gnVoiceMsg,#gnPanel.min #gnCam{display:none!important}" +"#gnPanel.min .gnFace{width:46px}#gnPanel.min .gnFace .animal{font-size:1.875rem}#gnPanel.min .gnFace .nm{font-size:0.6875rem}" +"#gnPanel.min #gnVoice{margin:0}#gnPanel.min #gnVoiceBtns{margin-top:5px}#gnPanel.min #gnVoiceBtns button{padding:7px 6px;font-size:0.8125rem}" +"html.gn-min #gnTab{display:none}@media(min-width:900px){html.gn-min body{padding-right:0}}" +"#gnClose{align-self:flex-end;background:none;border:0;color:#fff;font-size:1.625rem;cursor:pointer;padding:2px 6px}" +
    "#gnChat{margin-top:14px;font-size:0.875rem;line-height:1.5}#gnChat h3{margin:0 0 6px;font-size:0.9375rem;color:#ffd75e}" +
    "#gnChat .m{background:rgba(255,255,255,.07);border-radius:10px;padding:6px 9px;margin-bottom:5px;word-break:break-word}" +
    "#gnVoice{margin-bottom:12px}#gnFaces{display:flex;gap:10px;flex-wrap:wrap}"+
    ".gnFace{text-align:center;width:72px}.gnFace .animal{font-size:2.75rem;line-height:1;position:relative;display:inline-block}"+
    ".gnFace .mouth{position:absolute;left:50%;bottom:2px;width:16px;height:5px;margin-left:-8px;background:#3a0d12;border-radius:50%;transform:scaleY(var(--mouth,.35));transition:transform .06s}"+
    ".gnFace .nm{font-size:0.8125rem;font-weight:800;word-break:break-word}.gnFace.talking .animal{filter:drop-shadow(0 0 8px #ffd75e)}"+
    "#gnVoiceBtns{display:flex;gap:8px;margin-top:9px}#gnVoiceBtns button{flex:1;border:0;border-radius:12px;padding:11px 6px;font:900 0.9375rem system-ui;background:rgba(255,255,255,.14);color:#fff;cursor:pointer}"+
    "#gnVoiceBtns button.on{background:#ffd75e;color:#07281a}#gnCallPill{position:fixed;top:12px;right:12px;z-index:99999;display:flex;flex-direction:column;gap:4px;background:rgba(20,24,22,.88);border:1px solid rgba(255,255,255,.18);border-radius:999px;padding:6px;box-shadow:0 6px 22px rgba(0,0,0,.45);backdrop-filter:blur(8px)}#gnCallPill button{width:48px;height:48px;border:0;border-radius:50%;cursor:pointer;font-size:1.375rem;display:flex;align-items:center;justify-content:center;background:transparent;color:#fff;padding:0}#gnCallBtn{background:#22c55e!important;box-shadow:0 3px 12px rgba(34,197,94,.55)}#gnCallBtn.incall{background:#e5484d!important;box-shadow:0 3px 12px rgba(229,72,77,.55)}#gnCallBtn .ph{display:inline-block;transition:transform .25s}#gnCallBtn.incall .ph{transform:rotate(135deg)}#gnPillMic.off{opacity:.38}#gnPillMic.live{background:#ffd75e;color:#07281a}#gnPillExpand{font-size:1.1875rem;font-weight:900}#gnMic:disabled{opacity:.45;cursor:default}#gnCam{width:100%;border-radius:12px;margin-top:8px;display:none;background:#000}"+
    "#gnVoiceMsg{font-size:0.75rem;opacity:.85;margin-top:6px}"+
    "/*gn-video-20261224 remote+local tiles*/#gnVideoTiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(118px,100%),1fr));gap:8px;margin-top:8px}.gnTile{position:relative;border-radius:12px;overflow:hidden;background:#000;aspect-ratio:4/3;min-height:88px}.gnTile video{width:100%;height:100%;object-fit:cover;display:block}.gnTile.local video{transform:scaleX(-1)}.gnTile .tn{position:absolute;left:6px;bottom:6px;background:rgba(0,0,0,.65);color:#fff;font:800 0.875rem system-ui;padding:3px 8px;border-radius:999px;max-width:92%;overflow-wrap:anywhere}.gnTile .off{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:2.5rem;background:rgba(255,255,255,.08)}#gnVideoTiles{max-height:46dvh;overflow-y:auto}.gnTile.talking{outline:3px solid #ffd75e}"+
    "/*gn-character-20261222*/#gnCharBtn{width:100%;border:0;border-radius:12px;padding:11px 6px;margin-top:9px;font:900 0.9375rem system-ui;background:rgba(255,255,255,.14);color:#fff;cursor:pointer;white-space:normal;overflow-wrap:break-word;height:auto}"+
    "#gnCharGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(62px,100%),1fr));gap:7px;margin-top:8px}"+
    "#gnCharGrid[hidden]{display:none}"+
    "#gnCharGrid button{border:2px solid rgba(255,255,255,.18);background:rgba(255,255,255,.07);color:#fff;border-radius:12px;padding:8px 2px;cursor:pointer;font:800 0.75rem system-ui;min-height:58px}"+
    "#gnCharGrid button .ce{display:block;font-size:1.875rem;line-height:1.15}"+
    "#gnCharGrid button.sel{border-color:#ffd75e;background:rgba(255,215,94,.22);box-shadow:0 0 0 2px #ffd75e inset}"+
    "#gnPanel.min #gnCharBtn,#gnPanel.min #gnCharGrid{display:none!important}"+
    "#gnPlus{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;box-sizing:border-box;background:#ffd75e;color:#07281a;border:0;border-radius:14px;font:900 1.1875rem system-ui;padding:13px;margin-top:10px;cursor:pointer;text-decoration:none}" +
    "#gnPlus .plus{font-size:1.625rem;line-height:1}" +
    "#gnFriends{margin-bottom:12px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);border-radius:14px;padding:10px 12px}" +
    "#gnFriends h3{margin:0 0 7px;font-size:0.9375rem;color:#ffd75e}" +
    "#gnFriends .fr{display:flex;align-items:center;gap:8px;font-size:1rem;font-weight:700;padding:3px 0}" +
    "#gnFriends .dot{width:11px;height:11px;border-radius:50%;flex:none}" +
    "#gnFriends .on{background:#35e065;box-shadow:0 0 7px #35e065}#gnFriends .off{background:#8a9a8f}" +
    "#gnFriends .st{margin-left:auto;font-size:0.75rem;opacity:.8;font-weight:800;text-transform:uppercase;letter-spacing:.06em}" +
    "#gnFriends .none{font-size:0.875rem;opacity:.85}" +
    "@media(min-width:900px){#gnPanel{transform:none;width:262px}#gnTab{display:none}body{padding-right:262px;box-sizing:border-box}}" +
    "/*gn-bigtext-20261222*/#gnPanel{width:min(340px,94vw);overflow-x:hidden}#gnPanel h2,#gnPanel .sub,#gnPanel .who,#gnFriends .fr,#gnChat .m{overflow-wrap:break-word}#gnPanel .code{overflow-wrap:anywhere}#gnPanel nav{grid-template-columns:repeat(auto-fit,minmax(min(118px,100%),1fr))}#gnPanel nav a{min-width:0;overflow-wrap:anywhere;height:auto}#gnPanel nav .ic{width:auto;flex:none}#gnPanel.min{max-width:min(250px,80vw);max-height:34dvh;overflow-y:auto;bottom:58px}#gnVoiceBtns{flex-wrap:wrap}#gnVoiceBtns button{flex:1 1 96px;white-space:normal;overflow-wrap:break-word;height:auto}#gnActions{flex-wrap:wrap}#gnActions>*{flex:1 1 100px;min-width:0;white-space:normal;overflow-wrap:break-word;height:auto}#gnChatPin{flex-wrap:wrap}#gnChatIn{flex:1 1 130px!important;min-width:0}#gnChatSend{flex:0 1 auto;white-space:normal}#gnFaces{flex-wrap:wrap}.gnFace{max-width:44%}#gnFriends .fr{flex-wrap:wrap}#gnFriends .st{margin-left:0}#gnCallPill button{overflow:hidden}"+"/*gn-overlap-20261222 tap>=44, pill/min-panel stop covering HUD+hand*/#gnPanel nav a{min-height:44px}#gnMinBtn,#gnMaxBtn{min-height:44px;min-width:64px}#gnClose{min-width:44px;min-height:44px}#gnCopy{min-height:44px;min-width:44px}#gnChatSend{min-height:44px;min-width:64px}#gnChatIn{min-height:44px;box-sizing:border-box}#gnFrameBack{min-height:44px}#gnTab{min-width:44px;min-height:72px}#gnVoiceBtns button,#gnCharBtn{min-height:48px}#gnCallPill{top:calc(8px + env(safe-area-inset-top));right:8px;padding:4px;gap:2px}#gnCallPill button{width:44px;height:44px}html.gn-frame-open #gnCallPill{top:calc(62px + env(safe-area-inset-top))}#gnPanel.min{bottom:calc(8px + env(safe-area-inset-bottom));right:8px;max-width:min(212px,60vw);max-height:none;padding:6px 8px}#gnPanel.min #gnVoiceBtns{display:none!important}#gnPanel.min #gnFaces{flex-wrap:nowrap;overflow-x:auto;gap:6px;scrollbar-width:none}#gnPanel.min .gnFace{width:44px;flex:0 0 44px;max-width:44px}#gnPanel.min .gnFace .animal{font-size:1.75rem}#gnPanel.min .gnFace .nm{font-size:0.625rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#gnPanel.min{display:flex;flex-direction:row;align-items:center;gap:6px}#gnPanel.min>div:first-child{order:2;flex:none}#gnPanel.min #gnVoice{order:1;min-width:0;margin:0}#gnPanel.min #gnMaxBtn{min-width:44px;padding:6px 8px}/*gn-voicefix-20261222 visible call status, never hidden in min panel*/#gnVoiceToast{position:fixed;top:calc(158px + env(safe-area-inset-top));right:8px;z-index:100000;max-width:min(250px,72vw);background:#fff8ea;color:#0a2e1a;font:800 0.875rem/1.35 system-ui;border-radius:14px;padding:10px 12px;box-shadow:0 8px 26px rgba(0,0,0,.45);opacity:0;pointer-events:none;transition:opacity .2s}html.gn-frame-open #gnVoiceToast{top:calc(212px + env(safe-area-inset-top))}#gnVoiceToast.on{opacity:1}#gnCallBtn.joining{background:#f5c451!important;box-shadow:0 3px 12px rgba(245,196,81,.65)}#gnPanel.min{max-height:72px}#gnPanel.min #gnFaces>div{font-size:0.75rem!important;line-height:1.3!important;max-height:56px;overflow:hidden}@media(max-width:640px){#gnPanel.min{max-width:min(150px,42vw)}}/*gn-pillbig-20261223 pill icons + min-panel names grow at 200% text, never clip*/#gnCallPill button{width:auto;height:auto;min-width:44px;min-height:44px;overflow:visible}#gnPanel.min{max-height:none}#gnPanel.min .gnFace{width:auto;flex:0 1 auto;max-width:96px}#gnPanel.min .gnFace .nm{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere}#gnPanel.min #gnFaces>div{max-height:none;overflow:visible}";
  document.head.appendChild(css);
  /*gn-bigtext-20261222: detect iPhone big text / page zoom, tag <html>*/
  function gnBigText(){try{var sp=document.createElement("span");
    sp.style.cssText="position:absolute;visibility:hidden;font:-apple-system-body";
    sp.textContent="x";document.body.appendChild(sp);
    var fs=parseFloat(getComputedStyle(sp).fontSize)||16;sp.remove();
    return fs>20||(window.visualViewport&&visualViewport.scale>1.25)||window.innerWidth<320;
  }catch(e){return false;}}
  function gnMarkBig(){document.documentElement.classList.toggle("gn-big",gnBigText());}
  gnMarkBig();window.addEventListener("resize",gnMarkBig);
  if(window.visualViewport)visualViewport.addEventListener("resize",gnMarkBig);


  var chatHtml = '<div id="gnChat"><h3>💬 Party chat</h3><div class="m">No messages yet.</div></div>';
  if (chat && chat.length) {
    chatHtml = '<div id="gnChat"><h3>💬 Party chat</h3>' + chat.slice(-5).map(function (m) {
      var who = m.name || m.from || m.who || "", text = m.text || m.msg || m.message || "";
      return '<div class="m"><b>' + esc(who) + "</b> " + esc(text) + "</div>";
    }).join("") + "</div>";
  }
  var partyHtml = code
    ? '<div class="party" id="gnPartyBox"><div><span class="code">' + esc(code) + '</span>' +
      '<button id="gnCopy" title="Copy party code (explicit party invite)" aria-label="Copy party code">⧉</button></div>' +
      '<div class="who">' + (me ? "You: <b>" + esc(me) + "</b><br>" : "") +
      (host ? "Host: <b>" + esc(host) + "</b>" : "Host picks the game") + "</div></div>"
    : '<div class="party" id="gnPartyBox"><div class="who">No party yet.</div><div class="who" style="margin-top:8px"><a href="/gamenight/" style="color:#ffd75e;font-weight:900">Join a party</a></div></div>';

  var CHARACTERS = [["🦊", "Fox"], ["🐼", "Panda"], ["🦉", "Owl"], ["🐸", "Frog"], ["🐵", "Monkey"], ["🦁", "Lion"], ["🐯", "Tiger"], ["🐰", "Bunny"], ["🐻", "Bear"], ["🐱", "Cat"], ["🐶", "Dog"], ["🐧", "Penguin"]];
  var ANIMALS = CHARACTERS.slice(0,8).map(function(c){return c[0];});
  function animal(name){var h=0;for(var i=0;i<String(name).length;i++)h=(h*31+String(name).charCodeAt(i))>>>0;return ANIMALS[h%ANIMALS.length];}
  function charName(e){for(var i=0;i<CHARACTERS.length;i++)if(CHARACTERS[i][0]===e)return CHARACTERS[i][1];return "";}
  function myNameNow(){var p=null;try{p=JSON.parse(store("gn_party")||"null");}catch(e){}return (p&&p.me)||store("gn_name")||"";}
  function myAnimal(){var a=store("gn_animal");return charName(a)?a:animal(myNameNow()||"you");}
  function animalFor(name){if(name&&name===myNameNow())return myAnimal();
    try{var m=JSON.parse(store("gn_chars")||"{}");if(m&&charName(m[name]))return m[name];}catch(e){}
    return animal(name);}
  function saveMyAnimal(e){try{localStorage.setItem("gn_animal",e);
    var m={};try{m=JSON.parse(store("gn_chars")||"{}")||{};}catch(x){}
    var n=myNameNow();if(n)m[n]=e;localStorage.setItem("gn_chars",JSON.stringify(m));}catch(x){}}
  var users = [];
  if (me) users.push([me, "you"]);
  if (host && nameKey(host) !== nameKey(me)) users.push([host, "host"]);
  var noName = !users.length;
  var voiceHtml = '<div id="gnVoice"><div id="gnFaces">' + (noName ? '<div style="font-size:0.875rem;line-height:1.45">No name yet — <a href="/gamenight/" style="color:#ffd75e;font-weight:900">type your name</a> and pick a character.</div>' : users.map(function(u,i){
      return '<div class="gnFace" id="gnFace'+i+'" data-vname="'+esc(u[0])+'"><span class="animal">'+animalFor(u[0])+'<span class="mouth"></span></span><div class="nm">'+esc(u[0])+(u[1]==="host"?" 👑":"")+'</div></div>';
    }).join("")) + '</div>' +
    '<button id="gnCharBtn" aria-haspopup="true" aria-expanded="false">🎭 Your character: <span id="gnCharCur">' + myAnimal() + " " + charName(myAnimal()) + '</span> ▾</button>' +
    '<div id="gnCharGrid" role="menu" aria-label="Pick your character" hidden>' +
    CHARACTERS.map(function(c){var sel=c[0]===myAnimal();
      return '<button role="menuitemradio" aria-checked="'+sel+'" data-char="'+c[0]+'" class="'+(sel?'sel':'')+'" aria-label="'+c[1]+'"><span class="ce">'+c[0]+'</span>'+c[1]+'</button>';}).join("") +
    '</div><div id="gnVoiceBtns"><button id="gnMic" disabled>🔇 Muted</button><button id="gnCamBtn">📷 Camera</button></div>' +
    '<div id="gnVideoTiles" aria-label="Video call"></div><video id="gnCam" autoplay muted playsinline hidden></video><div id="gnVoiceMsg">Tap Call at the top to join. You start muted. Tap Mic to talk.</div></div>';
  function friendRow(name, on) {
    return '<div class="fr"><span class="dot ' + (on ? "on" : "off") + '"></span>' +
      esc(name) + '<span class="st">' + (on ? "In party" : "Not in this party") + "</span></div>"; /* gn-friendsflow honest presence */
  }
  var offlineFriends = savedFriends.filter(function (f) {
    return f && f.nickname && onlineNames.indexOf(f.nickname) < 0;
  });
  var friendsHtml = '<div id="gnFriends"><h3>👥 Friends</h3>' +
    (code ? onlineNames.map(function (n) { return friendRow(n, true); }).join("") : "") +
    offlineFriends.map(function (f) { return friendRow(f.nickname, false); }).join("") +
    (!onlineNames.length && !offlineFriends.length
      ? '<div class="none">No recent people yet.</div>' : "") +
    "</div>";
  var panel = document.createElement("aside");
  panel.id = "gnPanel"; panel.setAttribute("aria-label", "Game Night menu and party");
  panel.innerHTML =
    '<div style="display:flex;gap:7px;align-self:flex-end;align-items:center"><button id="gnMinBtn" aria-label="Minimize speaking panel" title="Minimize">– Min</button><button id="gnMaxBtn" aria-label="Maximize panel" title="Maximize" style="display:none">⤢ Max</button><button id="gnClose" aria-label="Close menu">✕</button></div>' +
    "<h2>♢ Game Night</h2><div class=\"sub\">Your party and chat stay here in every game.</div>" +
    '<div id="gnActions" style="display:flex;gap:8px;margin:0 0 12px">' +
    '<button id="gnChatBtn" style="flex:1;border:0;border-radius:12px;padding:12px 6px;font:900 1rem system-ui;cursor:pointer;background:rgba(255,255,255,.14);color:#fff">💬 Party chat</button>' +
    '<button id="gnInviteBtn" style="flex:1;border:0;border-radius:12px;padding:12px 6px;font:900 1rem system-ui;cursor:pointer;background:#ffd75e;color:#07281a">📤 Share</button></div>' +
    partyHtml + voiceHtml + friendsHtml +'<div id="gnChatPin" style="display:flex;gap:7px;margin:0 0 12px"><input id="gnChatIn" maxlength="180" placeholder="Chat…" aria-label="Chat with your party" style="flex:1;min-width:0;border-radius:10px;border:1px solid rgba(255,255,255,.3);background:rgba(0,0,0,.3);color:#fff;padding:10px;font-size:0.9375rem"><button id="gnChatSend" style="background:#ffd75e;color:#07281a;border:0;border-radius:10px;padding:0 14px;font:900 0.9375rem system-ui;cursor:pointer">Send</button></div>' +
    '<div class="gnAppsH" style="font-size:0.8125rem;font-weight:900;letter-spacing:.08em;text-transform:uppercase;color:#ffd75e;margin:2px 0 7px">Games</div><nav aria-label="Games">' + GAMES.map(function (g) {
      var cur = here === g[1] ? ' class="cur"' : "";
      return '<a' + cur + ' href="' + href(g[1]) + '"><span class="ic">' + g[2] + "</span>" + g[0] + "</a>";
    }).join("") + "</nav>" + chatHtml + '<div class="gnFoot" style="margin-top:16px;opacity:.75;font-size:0.8125rem">♢ Game Night · Cullen Bond<br>No bots in party games — practice only.</div>';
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
    var link = "https://cullenbond.com/gamenight/?code=" + code; var text = "Join my party: " + link;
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
        ? '<div><span class="code">' + esc(c2) + '</span><button id="gnCopy" title="Copy party code (explicit party invite)" aria-label="Copy party code">⧉</button></div>' +
          '<div class="who">' + (me2 ? "You: <b>" + esc(me2) + "</b><br>" : "") +
          (host2 ? "Host: <b>" + esc(host2) + "</b>" : "Host picks the game") + "</div>"
        : '<div class="who">No party yet.</div>';
      var cp = box.querySelector("#gnCopy");
      if (cp) cp.onclick = function () { cp.textContent = "✓"; setTimeout(function(){cp.textContent="⧉";},1200);
        if (navigator.clipboard) navigator.clipboard.writeText(c2).catch(function(){}); };
      var pl = box.querySelector("#gnPlus");
      if (pl && c2) pl.onclick = function () {
        var link = "https://cullenbond.com/gamenight/?code=" + c2; var text = "Join my party: " + link;
        if (navigator.share) navigator.share({title:"Game Night",text:text,url:link}).catch(function(){});
        else if (navigator.clipboard) navigator.clipboard.writeText(c2).then(function(){pl.innerHTML="✓ Code copied";});
        else done();
      };
    }
    var ch = panel.querySelector("#gnChat");
    if (ch && c2) {
      var msgs = []; try { msgs = JSON.parse(store("gn_chat_" + c2) || "[]"); } catch (e) {}
      ch.innerHTML = "<h3>💬 Party chat</h3>" + (msgs.length
        ? msgs.slice(-5).map(function (m) {
            return '<div class="m"><b>' + esc(m.name || "") + "</b> " + esc(m.text || "") + "</div>";
          }).join("")
        : '<div class="m">No messages yet — say hi below.</div>');
    }
    var fr = panel.querySelector("#gnFriends");
    if (fr) {
      var on = dedupeNames([me2, host2].concat((p2 && p2.local) || []));
      var sf = []; try { sf = JSON.parse(store("gamenight.friends.v1") || "[]"); } catch(e) {}
      var off = (Array.isArray(sf)?sf:[]).filter(function(f){ return f && f.nickname && on.indexOf(f.nickname)<0; });
      fr.innerHTML = "<h3>👥 Friends</h3>" +
        (c2 ? on.map(function(n){return friendRow(n,true);}).join("") : "") +
        off.map(function(f){return friendRow(f.nickname,false);}).join("") +
        (!on.length && !off.length ? '<div class="none">No recent people yet.</div>' : "");
    }
    /*gn-voicefix-20261222: faces follow the live name/party, not load-time.
      Skipped while in a call (voice roster owns faces then).*/
    var fc = panel.querySelector("#gnFaces");
    if (fc && !(window.__gnVoice && window.__gnVoice.joined)) {
      var typed = "";
      var ni = document.querySelector("#joinName") || document.querySelector("#name");
      if (ni && ni.value) typed = ni.value.trim();
      var shownMe = me2 || typed;
      var list = [], seenFace = {};
      function pushFace(n, role) { var k = nameKey(n); /* local list has no ids; derived char varies with case/spacing */
        if (n && !seenFace[k]) { seenFace[k] = 1; list.push([String(n).trim(), role]); } }
      pushFace(shownMe, "you");
      if (nameKey(host2) !== nameKey(shownMe)) pushFace(host2, "host");
      ((p2 && p2.local) || []).forEach(function(n){ pushFace(n, ""); });
      fc.innerHTML = list.length ? list.map(function(u){
        return '<div class="gnFace" data-vname="' + esc(u[0]) + '"><span class="animal">' +
          animalFor(u[0]) + '<span class="mouth"></span></span><div class="nm">' + esc(u[0]) +
          (u[1] === "host" ? " 👑" : u[1] === "you" ? " (you)" : "") + "</div></div>";
      }).join("") : '<div style="font-size:0.875rem;line-height:1.45">No name yet — <a href="/gamenight/" style="color:#ffd75e;font-weight:900">type your name</a> and pick a character.</div>';
    }
  }
  function gnInvite(btn) { /* gn-noaddme-20261224 simple share */
    if (window.__gnFlow && window.__gnFlow.shareAddMe) { window.__gnFlow.shareAddMe(btn); return; }
    var p2=null; try{p2=JSON.parse(store("gn_party")||"null");}catch(e){}
    var link=(p2&&p2.code)?"https://cullenbond.com/gamenight/?code="+p2.code:"https://cullenbond.com/gamenight/";
    var text=(p2&&p2.code)?"Join my party: "+link:"Game Night: "+link;
    window.__gnLastShare=text;
    function done(l){var o=btn.textContent;btn.textContent=l;setTimeout(function(){btn.textContent=o;},1400);}
    if(navigator.share)navigator.share({title:"Game Night",text:text}).then(function(){done("✓ Shared");},function(){});
    else if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(text).then(function(){done("✓ Link copied");},function(){done("Copy failed");});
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
    if (window.__gnSendChat && window.__gnSendChat(v)) { pinIn.value = ""; return; }
    try { localStorage.setItem("gn_chat_draft", v); } catch (e) {}
    location.href = "/gamenight/";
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
    "blackjack":"/blackjack/","reverse":"/reverse/","pong":"/pong/","solitaire":"/solitaire/","chips":"/chips/","chess":"/chess/","checkers":"/checkers/","octagon":"/games/octagon/"}; /*gn-fix-sim-bugs-20261224*/
  var frameWrap = null, framePushed = false, framePath = "";
  function slugOf(path) { for (var k in SLUGS) if (SLUGS[k] === path) return k; return ""; }
  function openGame(path, push) {
    if (!frameWrap) {
      frameWrap = document.createElement("div"); frameWrap.id = "gnFrameWrap";
      frameWrap.style.cssText = "position:fixed;inset:0;z-index:99990;background:#07281a;display:flex;flex-direction:column";
      frameWrap.innerHTML = '<div style="display:flex;align-items:center;gap:10px;padding:8px 12px;background:#0b3d24;color:#fff;font:900 0.9375rem system-ui">' +
        '<button id="gnFrameBack" style="background:#ffd75e;color:#07281a;border:0;border-radius:10px;padding:8px 14px;min-height:44px;font:900 0.9375rem system-ui;cursor:pointer">← Party</button>' +
        '<span id="gnFrameTitle">Game Night</span><span style="margin-left:auto;opacity:.85;font-size:0.8125rem">inside Game Night</span></div>' +
        '<iframe id="gnFrame" title="Game inside Game Night" style="flex:1;border:0;width:100%;background:#fff" allow="microphone; camera; autoplay"></iframe>';
      document.body.appendChild(frameWrap);
      frameWrap.querySelector("#gnFrameBack").onclick = function () {
        var p = null; try { p = JSON.parse(store("gn_party") || "null"); } catch (e) {}
        if (p && p.me && p.me === p.host && window.__gnPartyBack && window.__gnPartyBack()) return;
        if (framePushed) history.back(); else closeGame();
      };
    }
    frameWrap.style.display = "flex"; document.documentElement.classList.add("gn-frame-open"); /*gn-overlap-20261222*/
    var fr = frameWrap.querySelector("#gnFrame");
    // gn-startdup-20261223: already open on this game -> do NOT reset
    // src. A duplicate auto-move used to reload the game and the
    // guest took a second (ghost) seat in the room.
    if (framePath !== path || !fr.getAttribute("src")) {
      fr.removeAttribute("src"); fr.setAttribute("src", path); // clean URL, party in memory; fresh so the game re-reads gn_party and auto-joins
      framePath = path;
    }
    var g = GAMES.filter(function (x) { return x[1] === path; })[0];
    frameWrap.querySelector("#gnFrameTitle").textContent = g ? g[0] : "Game";
    var p2 = null; try { p2 = JSON.parse(store("gn_party") || "null"); } catch (e) {}
    frameWrap.querySelector("#gnFrameBack").textContent =
      (p2 && p2.me && p2.me === p2.host) ? "← Lobby for all" : "← Party";
    setMin(true, false); // game big, speaking panel small
    if (push) { history.pushState({gnGame: path}, "", "?game=" + slugOf(path)); framePushed = true; }
  }
  function closeGame(unload) {
    document.documentElement.classList.remove("gn-frame-open");
    if (frameWrap) {
      frameWrap.style.display = "none";
      var fr2 = frameWrap.querySelector("#gnFrame");
      if (fr2) fr2.removeAttribute("src"); // next game starts fresh, always
      framePath = "";
    }
    framePushed = false;
    if (new URLSearchParams(location.search).get("game")) history.replaceState(null, "", location.pathname);
  }
  /* gn-partyflow: lobby drives the frame without reloading the page,
     so the voice call, text chat and lobby room all carry through. */
  window.__gnOpenGameBySlug = function (slug) {
    if (SLUGS[slug]) { openGame(SLUGS[slug], true); return true; } return false; };
  window.__gnCloseGame = function (unload) { closeGame(!!unload); };
  window.addEventListener("message", function (e) {
    if (e.origin !== location.origin || !e.data) return;
    if (e.data.type === "gn-invite-party" || e.data.type === "gn-add-me") { /*gn-noaddme Y = invite to party*/
      if (window.__gnFlow && window.__gnFlow.shareAddMe) window.__gnFlow.shareAddMe(null); return; }
    if (e.data.type !== "gn-leave-game") return;
    var p = null; try { p = JSON.parse(store("gn_party") || "null"); } catch (x) {}
    if (p && p.me && p.me === p.host && window.__gnPartyBack && window.__gnPartyBack()) return;
    if (framePushed) history.back(); else closeGame(true);
  });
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
  /* ---- Multi-user voice (gn-voice-20261221) ----
     WebRTC mesh (max 4). Signaling rides the existing Colyseus chat relay
     in a voice-only private room GNV-<partycode> on the same Railway
     server — no server change. Chat caps 200 chars / 5 per 5s, so SDP is
     deflated+base64, chunked, and paced. Muted by default: joining voice
     never opens a live mic; tap again to talk. No TURN server yet, so
     some strict NATs may fail to connect (said honestly in the panel). */
  var vRoom = null, vStream = null, vMuted = true, vJoined = false, vJoining = false, vListenOnly = false; /*gn-voicefix-20261222*/
  var vPeers = {}; // sessionId -> {pc,name,el,an,muted,camOn,videoStream,vSender}
  var vCamStream = null; /*gn-video-20261224 real peer video, was local preview only*/
  var vChunks = {}; // from|id -> {parts:[],n,kind}
  var vSendQ = [], vSendTimes = [], vSeq = 0;
  var micBtn = panel.querySelector("#gnMic"), camBtn = panel.querySelector("#gnCamBtn");
  var pill = document.createElement("div"); pill.id = "gnCallPill"; pill.setAttribute("aria-label", "Voice call");
  pill.innerHTML = '<button id="gnCallBtn" aria-label="Join voice call" title="Join voice call"><span class="ph">📞</span></button>'
    + '<button id="gnPillMic" class="off" aria-label="Mute mic" title="Mute mic">🔇</button>'
    + '<button id="gnPillExpand" aria-label="Expand panel" title="Expand">⤢</button>';
  document.body.appendChild(pill);
  var callBtn = pill.querySelector("#gnCallBtn"), pillMic = pill.querySelector("#gnPillMic");
  pill.querySelector("#gnPillExpand").onclick = function () { var min = panel.classList.contains("min"); setMin(!min, true); if (min) panel.classList.add("open"); };
  var msg = panel.querySelector("#gnVoiceMsg");
  /*gn-voicefix-20261222: status the user can SEE even with panel minimized*/
  var vToast = document.createElement("div"); vToast.id = "gnVoiceToast";
  vToast.setAttribute("role", "status"); document.body.appendChild(vToast);
  var vToastT = null;
  function showVoiceToast(text, ms) {
    vToast.textContent = text; vToast.classList.add("on");
    clearTimeout(vToastT);
    vToastT = setTimeout(function(){ vToast.classList.remove("on"); }, ms || 5200);
  }
  function withTimeout(p, ms, label) {
    return Promise.race([p, new Promise(function(_, rej){
      setTimeout(function(){ rej(new Error(label || "timeout")); }, ms); })]);
  }
  var facesEl = panel.querySelector("#gnFaces");
  function vMe() {
    var p = null; try { p = JSON.parse(store("gn_party") || "null"); } catch (e) {}
    var typed = "";
    var ni = document.querySelector("#joinName") || document.querySelector("#name");
    if (ni && ni.value) typed = ni.value.trim();
    return { code: (p && p.code) || "", me: (p && p.me) || store("gn_name") || typed };
  }
  function renderFaces(list) {
    if (!facesEl) return;
    var seenF = {};
    list = list.filter(function (u) {
      var k = (u.id ? "id:" + u.id + "|" : "") + nameKey(u.name) + "|" +
        (u.animal || animalFor(u.name));
      var nk = nameKey(u.name) + "|" + (u.animal || animalFor(u.name));
      if (seenF[nk]) return false; seenF[nk] = 1; return true; });
    facesEl.innerHTML = list.map(function (u) {
      return '<div class="gnFace" data-vname="' + esc(u.name) + '"><span class="animal">' + (u.animal || animalFor(u.name)) +
        '<span class="mouth"></span></span><div class="nm">' + esc(u.name) +
        (u.me ? " (you)" : "") + (u.muted ? " 🔇" : "") + "</div></div>";
    }).join("");
  }
  function faceOf(name) { return facesEl ? facesEl.querySelector('[data-vname="' + name.replace(/"/g, "") + '"]') : null; }
  function setMouthEl(face, v) {
    if (!face) return;
    face.style.setProperty("--mouth", String(v));
    face.classList.toggle("talking", v > 0.7);
  }
  var vCtx = null;
  /*gn-video2 mouth: drive from RTC stats audioLevel — the WebAudio
    analyser reads silence for remote WebRTC streams on iOS and for
    the muted-by-default local track, so mouths never moved. Stats
    work both ways; analyser stays as a secondary local source.*/
  var vMouthTimer = null;
  function mouthPoll() {
    if (!vJoined) { vMouthTimer = null; return; }
    var mine = vMe().me;
    Object.keys(vPeers).forEach(function (sid) {
      var pr = vPeers[sid]; if (!pr.pc) return;
      pr.pc.getStats().then(function (rep) {
        var inLvl = 0, outLvl = 0;
        rep.forEach(function (st) {
          if (st.kind !== "audio" && st.mediaType !== "audio") return;
          if (st.type === "inbound-rtp" && typeof st.audioLevel === "number")
            inLvl = Math.max(inLvl, st.audioLevel);
          if (st.type === "media-source" && typeof st.audioLevel === "number")
            outLvl = Math.max(outLvl, st.audioLevel);
        });
        setMouthEl(faceOf(pr.name), Math.min(2.4, 0.35 + inLvl * 6));
        if (!vMuted) setMouthEl(faceOf(mine), Math.min(2.4, 0.35 + outLvl * 6));
        window.__gnMouth = { remote: inLvl, local: outLvl };
      }).catch(function () {});
    });
    vMouthTimer = setTimeout(mouthPoll, 140);
  }
  function analyserFor(stream, faceName) {
    try {
      vCtx = vCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (vCtx.state === "suspended") vCtx.resume();
      var src = vCtx.createMediaStreamSource(stream), an = vCtx.createAnalyser();
      an.fftSize = 256; src.connect(an);
      var data = new Uint8Array(an.frequencyBinCount);
      (function tick() {
        if (!vJoined && faceName === vMe().me) return;
        an.getByteTimeDomainData(data); var sum = 0;
        for (var i = 0; i < data.length; i++) { var d = (data[i] - 128) / 128; sum += d * d; }
        var rms = Math.sqrt(sum / data.length);
        setMouthEl(faceOf(faceName), Math.min(2.4, 0.35 + rms * 9));
        requestAnimationFrame(tick);
      })();
      return an;
    } catch (e) { return null; }
  }
  function b64(buf) { var s = "", b = new Uint8Array(buf); for (var i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return btoa(s); }
  function unb64(s) { var bin = atob(s), b = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return b; }
  function packSdp(sdp) {
    if (window.CompressionStream) {
      var cs = new CompressionStream("deflate-raw");
      return new Response(new Blob([sdp]).stream().pipeThrough(cs)).arrayBuffer()
        .then(function (buf) { return "z" + b64(buf); })
        .catch(function () { return "r" + b64(new TextEncoder().encode(sdp)); });
    }
    return Promise.resolve("r" + b64(new TextEncoder().encode(sdp)));
  }
  function unpackSdp(data) {
    if (data[0] === "z" && window.DecompressionStream) {
      var ds = new DecompressionStream("deflate-raw");
      return new Response(new Blob([unb64(data.slice(1))]).stream().pipeThrough(ds)).text();
    }
    return Promise.resolve(new TextDecoder().decode(unb64(data.slice(1))));
  }
  function vPump() {
    if (!vRoom || !vSendQ.length) return;
    var now = Date.now();
    vSendTimes = vSendTimes.filter(function (t) { return now - t < 5200; });
    while (vSendQ.length && vSendTimes.length < 5) {
      try { vRoom.send("chat", { text: vSendQ.shift() }); } catch (e) {}
      vSendTimes.push(Date.now());
    }
    if (vSendQ.length) setTimeout(vPump, 1100);
  }
  function vSignal(to, kind, data) {
    var id = (++vSeq).toString(36) + Math.random().toString(36).slice(2, 6);
    var head = "GNV1|" + to + "|" + kind + "|" + id + "|";
    var room = 188 - head.length - 6; // stay under server 200 cap
    var n = Math.max(1, Math.ceil(data.length / room));
    for (var i = 0; i < n; i++)
      vSendQ.push(head + i + "/" + n + "|" + data.slice(i * room, (i + 1) * room));
    vPump();
  }
  function waitIce(pc) {
    return new Promise(function (res) {
      if (pc.iceGatheringState === "complete") return res();
      var done = false;
      function fin() { if (!done) { done = true; res(); } }
      pc.addEventListener("icegatheringstatechange", function () {
        if (pc.iceGatheringState === "complete") fin();
      });
      setTimeout(fin, 4000);
    });
  }
  function vStatus() {
    var names = Object.keys(vPeers).map(function (k) { return vPeers[k].name; });
    var connected = Object.keys(vPeers).filter(function (k) {
      return vPeers[k].pc && vPeers[k].pc.connectionState === "connected";
    }).length;
    if (!vJoined) return;
    msg.textContent = (vListenOnly ? "🎧 Listening only (no mic). Tap Mic to try again. "
                        : vMuted ? "🔇 You're muted. " : "🎤 Your mic is on. ") +
      (names.length ? "In voice: " + names.join(", ") + (connected ? " · connected ✓" : " · connecting…")
                    : "You're first in the call — friends tap Call to join.");
    window.__gnVoice = { joined: vJoined, muted: vMuted, listenOnly: vListenOnly, peers: names, connected: connected,
      states: Object.keys(vPeers).map(function (k) { return vPeers[k].pc ? vPeers[k].pc.connectionState : "?"; }) };
  }
  function renderVideoTiles() {
    var box = panel.querySelector("#gnVideoTiles"); if (!box) return;
    var tiles = [];
    if (vCamStream) tiles.push({ name: (vMe().me || "You") + " (you)", stream: vCamStream, local: true });
    Object.keys(vPeers).forEach(function (k) {
      var pr = vPeers[k];
      if (pr.camOn && pr.videoStream) tiles.push({ name: pr.name, stream: pr.videoStream, local: false });
      else if (vJoined && pr.pc) tiles.push({ name: pr.name, stream: null, local: false, animal: pr.animal || animalFor(pr.name) });
    });
    box.innerHTML = tiles.map(function (t, i) {
      return '<div class="gnTile' + (t.local ? " local" : "") + '" data-tile="' + i + '" data-name="' + esc(t.name) + '">' +
        (t.stream ? '<video autoplay playsinline' + (t.local ? " muted" : "") + '></video>'
                  : '<div class="off">' + esc(t.animal || "🐸") + "</div>") +
        '<span class="tn">' + esc(t.name) + (t.stream ? "" : " · camera off") + "</span></div>";
    }).join("");
    tiles.forEach(function (t, i) {
      if (!t.stream) return;
      var v = box.querySelector('[data-tile="' + i + '"] video');
      if (v) { v.srcObject = t.stream; v.play().catch(function () {}); }
    });
    window.__gnVideo = { camOn: !!vCamStream,
      remoteVideo: tiles.filter(function (t) { return !t.local && t.stream; }).map(function (t) { return t.name; }),
      tiles: tiles.map(function (t) { return t.name; }) };
  }
  function refreshVoiceFaces() {
    var mine = vMe().me;
    var list = [{ id: "me", name: mine, me: true, muted: vMuted, animal: myAnimal() }];
    Object.keys(vPeers).forEach(function (k) {
      if (nameKey(vPeers[k].name) === nameKey(mine)) return; // ghost of self
      list.push({ id: k, name: vPeers[k].name, muted: vPeers[k].muted !== false, animal: vPeers[k].animal });
    });
    renderFaces(list); renderVideoTiles(); vStatus();
  }
  /*gn-video2 TURN: STUN alone fails strict NAT / carrier CGNAT (other
    person's video never arrives). ICE servers come from the voice
    server GET /ice (TURN_* env on Railway, his tap) or a gn_turn
    localStorage override; STUN-only fallback is labelled in status.*/
  var vIce = null, vTurnOn = false;
  function iceServersNow() {
    if (vIce) return vIce;
    try { var t = JSON.parse(store("gn_turn") || "null");
      if (Array.isArray(t) && t.length) { vTurnOn = true; return t; } } catch (e) {}
    return [{ urls: "stun:stun.l.google.com:19302" },
            { urls: "stun:stun1.l.google.com:19302" },
            { urls: "stun:stun.cloudflare.com:3478" }];
  }
  function fetchIce(server) {
    var http = String(server || "").replace(/^wss:/, "https:").replace(/^ws:/, "http:");
    if (!/^https?:/.test(http) || !window.fetch) return Promise.resolve();
    return withTimeout(fetch(http + "/ice").then(function (r) { return r.json(); }),
      4000, "ice-timeout").then(function (j) {
        if (j && Array.isArray(j.iceServers) && j.iceServers.length) {
          vIce = j.iceServers; vTurnOn = !!j.turnConfigured;
          window.__gnIce = { turnConfigured: vTurnOn, servers: vIce.length };
        }
      }).catch(function () { window.__gnIce = { turnConfigured: false, servers: 0 }; });
  }
  function makePeer(sid, name) {
    var pc = new RTCPeerConnection({ iceServers: iceServersNow(),
      iceCandidatePoolSize: 4 });
    var peer = { pc: pc, name: name, muted: true, el: null, camOn: false, videoStream: null, vSender: null };
    vPeers[sid] = peer;
    if (vStream) vStream.getAudioTracks().forEach(function (tr) { pc.addTrack(tr, vStream); });
    else { try { pc.addTransceiver("audio", { direction: "recvonly" }); } catch (e) {} } /*gn-voicefix listen-only can hear*/
    /*gn-video-20261224: always a sendrecv video m-line (same order both
      sides) so camera on/off is replaceTrack, no renegotiation. Before
      this the camera was a local mirror never added to any peer — the
      other person was never sent and never shown.*/
    try {
      var vTrack = vCamStream && vCamStream.getVideoTracks()[0];
      if (vTrack) peer.vSender = pc.addTrack(vTrack, vCamStream);
      else peer.vSender = pc.addTransceiver("video", { direction: "sendrecv" }).sender;
    } catch (e) {}
    pc.ontrack = function (ev) {
      var stream = ev.streams[0] || new MediaStream([ev.track]);
      if (ev.track.kind === "video") {
        peer.videoStream = stream; peer.camOn = true;
        ev.track.onmute = function () { peer.camOn = false; renderVideoTiles(); };
        ev.track.onunmute = function () { peer.camOn = true; renderVideoTiles(); };
        ev.track.onended = function () { peer.camOn = false; peer.videoStream = null; renderVideoTiles(); };
        renderVideoTiles(); vStatus(); return;
      }
      if (!peer.el) {
        var el = document.createElement("audio");
        el.autoplay = true; el.playsInline = true; el.style.display = "none";
        panel.appendChild(el); peer.el = el;
      }
      peer.el.srcObject = stream;
      peer.el.play().catch(function () {});
      analyserFor(stream, name);
    };
    pc.onconnectionstatechange = function () {
      if (pc.connectionState === "failed") {
        msg.textContent = "Call couldn't connect to " + name + " (network blocks it" +
          (vTurnOn ? "" : " — no TURN relay set up yet") + "). Chat still works.";
        /*gn-video2: one ICE restart from the offerer (lower sessionId)*/
        if (vRoom && vRoom.sessionId < sid && !peer.restarted) {
          peer.restarted = true;
          setTimeout(function () { if (vJoined && vPeers[sid] === peer) offerTo(sid, name, true); }, 800);
        }
      }
      if (pc.connectionState === "connected") peer.restarted = false;
      vStatus();
    };
    return peer;
  }
  function dropPeer(sid) {
    var p = vPeers[sid]; if (!p) return;
    try { p.pc.close(); } catch (e) {}
    if (p.el) p.el.remove();
    delete vPeers[sid]; renderVideoTiles();
  }
  function offerTo(sid, name, restart) {
    var peer = (vPeers[sid] && vPeers[sid].pc) ? vPeers[sid] : makePeer(sid, name);
    peer.pc.createOffer(restart ? { iceRestart: true } : undefined).then(function (o) { return peer.pc.setLocalDescription(o); })
      .then(function () { return waitIce(peer.pc); })
      .then(function () { return packSdp(peer.pc.localDescription.sdp); })
      .then(function (data) { vSignal(sid, "o", data); vStatus(); })
      .catch(function () {});
  }
  function onSignal(from, name, kind, data) {
    if (kind === "m") { if (vPeers[from]) { vPeers[from].muted = data === "1"; refreshVoiceFaces(); } return; }
    if (kind === "v") { if (vPeers[from]) { vPeers[from].camOn = data === "1" && !!vPeers[from].videoStream; renderVideoTiles(); } return; } /*gn-video-20261224*/
    if (kind === "c") { if (vPeers[from] && charName(data)) { vPeers[from].animal = data;
      try{var cm={};try{cm=JSON.parse(store("gn_chars")||"{}")||{};}catch(x){}cm[name]=data;localStorage.setItem("gn_chars",JSON.stringify(cm));}catch(x){}
      refreshVoiceFaces(); } return; }
    unpackSdp(data).then(function (sdp) {
      var peer = (vPeers[from] && vPeers[from].pc) ? vPeers[from] : makePeer(from, name);
      if (kind === "o") {
        /*gn-video2 perfect-negotiation lite: cam-on renegotiation can
          glare; higher sessionId rolls back and answers.*/
        var pre = (peer.pc.signalingState !== "stable" && vRoom && vRoom.sessionId > from)
          ? peer.pc.setLocalDescription({ type: "rollback" }).catch(function () {})
          : Promise.resolve();
        pre.then(function () { return peer.pc.setRemoteDescription({ type: "offer", sdp: sdp }); })
          .then(function () { return peer.pc.createAnswer(); })
          .then(function (a) { return peer.pc.setLocalDescription(a); })
          .then(function () { return waitIce(peer.pc); })
          .then(function () { return packSdp(peer.pc.localDescription.sdp); })
          .then(function (d) { vSignal(from, "a", d); vSignal(from, "m", vMuted ? "1" : "0"); vSignal(from, "v", vCamStream ? "1" : "0"); vSignal(from, "c", myAnimal()); refreshVoiceFaces(); })
          .catch(function () {});
      } else if (kind === "a") {
        peer.pc.setRemoteDescription({ type: "answer", sdp: sdp })
          .then(function () { vSignal(from, "m", vMuted ? "1" : "0"); vSignal(from, "v", vCamStream ? "1" : "0"); vSignal(from, "c", myAnimal()); refreshVoiceFaces(); })
          .catch(function () {});
      }
    }).catch(function () {});
  }
  function loadColyseus() {
    if (window.Colyseus && window.Colyseus.Client) return Promise.resolve();
    return new Promise(function (res, rej) {
      var s = document.createElement("script");
      s.src = "/gamenight/colyseus.js"; s.onload = res; s.onerror = rej;
      document.head.appendChild(s);
    });
  }
  function setMicBtn() {
    micBtn.classList.toggle("on", vJoined && !vMuted);
    micBtn.disabled = !vJoined;
    micBtn.textContent = !vJoined ? "🔇 Muted" : vListenOnly ? "🎧 Listening only · tap Mic"
      : (vMuted ? "🔇 Muted · tap to talk" : "🎤 Talking · tap to mute");
    callBtn.classList.toggle("incall", vJoined);
    callBtn.classList.toggle("joining", !!vJoining); /*gn-voicefix yellow while joining*/
    callBtn.setAttribute("aria-label", vJoined ? "Hang up" : "Join voice call");
    callBtn.title = vJoined ? "Hang up" : "Join voice call";
    pillMic.textContent = vJoined && !vMuted ? "🎤" : "🔇";
    pillMic.classList.toggle("off", !vJoined);
    pillMic.classList.toggle("live", vJoined && !vMuted);
    pillMic.title = !vJoined ? "Join the call first" : vListenOnly ? "Tap to try your microphone"
      : (vMuted ? "Tap to talk" : "Mute mic");
  }
  function leaveVoice() {
    Object.keys(vPeers).forEach(dropPeer);
    if (vStream) vStream.getTracks().forEach(function (t) { t.stop(); });
    vStream = null;
    if (vCamStream) vCamStream.getTracks().forEach(function (t) { t.stop(); }); /*gn-video hang up = camera off*/
    vCamStream = null; camBtn.classList.remove("on"); camBtn.textContent = "📷 Camera";
    renderVideoTiles();
    if (vRoom) { try { vRoom.leave(); } catch (e) {} vRoom = null; }
    vJoined = false; vMuted = true; vSendQ = []; vListenOnly = false; vJoining = false;
    setMicBtn(); msg.textContent = "Call ended. Tap Call to join again.";
    showVoiceToast("Call ended. Tap Call to join again.", 3200);
    window.__gnVoice = { joined: false, muted: true, listenOnly: false, peers: [], connected: 0, states: [] };
  }
  function joinVoice() {
    var who = vMe();
    if (!who.code || !who.me) {
      msg.textContent = "Join a party first — voice is for your party.";
      showVoiceToast("Join a party first — voice is for your party. 🎉");
      return;
    }
    if (!window.RTCPeerConnection) {
      msg.textContent = "Voice not available in this browser.";
      showVoiceToast("Voice isn't available in this browser.");
      return;
    }
    vJoining = true; vListenOnly = false; window.__gnVoiceStage = "mic"; setMicBtn();
    msg.textContent = "📞 Joining call…";
    showVoiceToast("📞 Joining call…", 9000);
    /*gn-voicefix-20261222: no mic (emulator/blocked/hung permission) must
      not strand the phone green — join listening-only, red in-call,
      hear the party; mic tap retries the microphone.*/
    var micP = (navigator.mediaDevices && navigator.mediaDevices.getUserMedia)
      ? withTimeout(navigator.mediaDevices.getUserMedia(
          { audio: { echoCancellation: true, noiseSuppression: true } }), 8000, "mic-timeout")
      : Promise.reject(new Error("no-media-devices"));
    micP
      .then(function (s) {
        vStream = s; vMuted = true; vListenOnly = false;
        s.getAudioTracks().forEach(function (t) { t.enabled = false; }); // muted by default
      })
      .catch(function () {
        vStream = null; vMuted = true; vListenOnly = true;
        showVoiceToast("🎧 No microphone — joining listening-only. You can hear your party; tap the mic to try again.", 7000);
      })
      .then(function () { window.__gnVoiceStage = "sdk";
        return withTimeout(loadColyseus(), 10000, "sdk-timeout"); })
      .then(function () {
        var server = store("gn_voice_server") || "wss://colyseus-server-production-41edf067.up.railway.app";
        window.__gnVoiceStage = "ice";
        return fetchIce(server).then(function () { return server; });
      })
      .then(function (server) {
        window.__gnVoiceStage = "join";
        function tryJoin() {
          var client = new window.Colyseus.Client(server);
          return withTimeout(client.joinOrCreate("darts",
            { queue: "private", code: "GNV-" + who.code, name: who.me }), 12000, "join-timeout");
        }
        return tryJoin().catch(function () {
          return new Promise(function (r) { setTimeout(r, 1500); }).then(tryJoin);
        });
      })
      .then(function (room) {
        vRoom = room; vJoined = true; vJoining = false;
        setMicBtn(); refreshVoiceFaces();
        if (!vMouthTimer) mouthPoll(); /*gn-video2*/
        showVoiceToast(vListenOnly
          ? "🎧 You're in the call, listening only. Tap the mic to try your microphone."
          : "📞 You're in the call — muted. Tap the mic to talk.", 5200);
        if (vStream) analyserFor(vStream, who.me);
        room.onMessage("chat", function (m) {
          if (!m || typeof m.text !== "string" || m.text.indexOf("GNV1|") !== 0) return;
          if (m.from === room.sessionId) return;
          var parts = m.text.split("|");
          if (parts.length < 6) return;
          var to = parts[1], kind = parts[2], id = parts[3], frac = parts[4].split("/");
          var data = parts.slice(5).join("|");
          if (to !== room.sessionId && to !== "*") return;
          var key = m.from + "|" + id, i = +frac[0], n = +frac[1];
          if (!vChunks[key]) vChunks[key] = { parts: [], n: n, kind: kind, name: m.name };
          vChunks[key].parts[i] = data;
          if (vChunks[key].parts.filter(Boolean).length === n) {
            var full = vChunks[key].parts.join(""); delete vChunks[key];
            onSignal(m.from, m.name, kind, full);
          }
        });
        function syncRoster() {
          if (!room.state || !room.state.players) return;
          var seen = {};
          room.state.players.forEach(function (p, sid) {
            if (sid === room.sessionId || p.connected === false) return;
            seen[sid] = p.name;
            Object.keys(vPeers).forEach(function (old) {
              if (old !== sid && nameKey(vPeers[old].name) === nameKey(p.name)) dropPeer(old); });
            if (!vPeers[sid]) {
              vPeers[sid] = { pc: null, name: p.name, muted: true, el: null };
              // lower sessionId offers, so exactly one side starts
              if (room.sessionId < sid) setTimeout(function () { if (vJoined && vPeers[sid] && !vPeers[sid].pc) offerTo(sid, p.name); }, 400);
            } else vPeers[sid].name = p.name;
          });
          Object.keys(vPeers).forEach(function (sid) { if (!seen[sid]) dropPeer(sid); });
          refreshVoiceFaces();
        }
        room.onStateChange(syncRoster); syncRoster();
        room.onLeave(function () { if (vJoined) { leaveVoice(); msg.textContent = "Call disconnected — tap Call to rejoin."; } });
      })
      .catch(function (e) {
        vJoining = false; vJoined = false; vListenOnly = false;
        if (vStream) { vStream.getTracks().forEach(function(t){ t.stop(); }); vStream = null; }
        setMicBtn();
        var why = (window.__gnVoiceStage || "?") + ": " +
          String((e && e.message) || e || "error").slice(0, 90);
        msg.textContent = "Couldn't join the call (" + why + ") — tap Call again.";
        showVoiceToast("Couldn't join the call (" + why + ") — tap Call again.", 8000);
        window.__gnVoice = { joined: false, muted: true, listenOnly: false, peers: [], connected: 0, states: [] };
      });
  }
  callBtn.onclick = function () {
    if (vJoining) return;
    if (!vJoined) { joinVoice(); return; }
    leaveVoice();
  };
  function toggleMute() {
    if (vJoining || !vJoined) return;
    if (vListenOnly || !vStream) { /*gn-voicefix: retry mic, then re-offer*/
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showVoiceToast("🎧 Still no microphone here — you're listening only."); return;
      }
      showVoiceToast("🎤 Trying your microphone…", 9000);
      withTimeout(navigator.mediaDevices.getUserMedia(
        { audio: { echoCancellation: true, noiseSuppression: true } }), 8000, "mic-timeout")
        .then(function (s) {
          vStream = s; vListenOnly = false; vMuted = false;
          s.getAudioTracks().forEach(function (t) { t.enabled = true; });
          Object.keys(vPeers).forEach(function (sid) {
            var peer = vPeers[sid];
            if (peer && peer.pc) {
              s.getTracks().forEach(function (tr) {
                try { peer.pc.addTrack(tr, s); } catch (e) {} });
              offerTo(sid, peer.name);
              vSignal(sid, "m", "0");
            }
          });
          setMicBtn(); refreshVoiceFaces(); analyserFor(vStream, vMe().me);
          showVoiceToast("🎤 Microphone on — you're live.");
        })
        .catch(function () {
          showVoiceToast("🎧 Microphone still unavailable — listening only. Allow mic, then tap mic again.", 7000);
        });
      return;
    }
    vMuted = !vMuted;
    if (vStream) vStream.getAudioTracks().forEach(function (t) { t.enabled = !vMuted; });
    setMicBtn(); refreshVoiceFaces();
    Object.keys(vPeers).forEach(function (sid) { vSignal(sid, "m", vMuted ? "1" : "0"); });
  }
  micBtn.onclick = toggleMute;
  pillMic.onclick = toggleMute;
  window.addEventListener("beforeunload", function () { if (vRoom) try { vRoom.leave(); } catch (e) {} });
  setMicBtn();
  var stream = null;
  function stopStream(kind) {
    if (!stream) return;
    stream.getTracks().forEach(function (tr) { if (tr.kind === kind) tr.stop(); });
  }
  /*gn-character-20261222 picker wiring*/
  var charBtn = panel.querySelector("#gnCharBtn"), charGrid = panel.querySelector("#gnCharGrid");
  function syncCharUI(){
    var cur = panel.querySelector("#gnCharCur");
    if (cur) cur.textContent = myAnimal() + " " + charName(myAnimal());
    if (charGrid) charGrid.querySelectorAll("[data-char]").forEach(function(b){
      var sel = b.getAttribute("data-char") === myAnimal();
      b.classList.toggle("sel", sel); b.setAttribute("aria-checked", String(sel)); });
    var mine = myNameNow(), face = mine ? faceOf(mine) : null;
    if (face) { var a = face.querySelector(".animal");
      if (a) a.innerHTML = myAnimal() + '<span class="mouth"></span>'; }
    if (typeof vJoined !== "undefined" && vJoined) refreshVoiceFaces();
  }
  if (charBtn && charGrid) {
    charBtn.onclick = function(){
      var open = charGrid.hidden; charGrid.hidden = !open;
      charBtn.setAttribute("aria-expanded", String(open)); };
    charGrid.querySelectorAll("[data-char]").forEach(function(b){
      b.onclick = function(){
        var e = b.getAttribute("data-char"); if (!charName(e)) return;
        saveMyAnimal(e); syncCharUI();
        charGrid.hidden = true; charBtn.setAttribute("aria-expanded", "false");
        try { window.dispatchEvent(new CustomEvent("gn-character", {detail:e})); } catch(x){}
        if (typeof vJoined !== "undefined" && vJoined)
          Object.keys(vPeers).forEach(function(sid){ vSignal(sid, "c", e); });
      }; });
  }
  window.addEventListener("gn-character", syncCharUI);
  window.addEventListener("storage", function(ev){ if (ev.key === "gn_animal" || ev.key === "gn_chars") syncCharUI(); });
  syncCharUI();
  camBtn.onclick = function(){ /*gn-video-20261224*/
    if (vCamStream) {
      vCamStream.getTracks().forEach(function (t) { t.stop(); }); vCamStream = null;
      Object.keys(vPeers).forEach(function (sid) {
        var pr = vPeers[sid];
        if (pr.vSender) pr.vSender.replaceTrack(null).catch(function () {});
        vSignal(sid, "v", "0");
      });
      camBtn.classList.remove("on"); camBtn.textContent = "📷 Camera";
      renderVideoTiles(); msg.textContent = "📷 Camera off — friends see your animal.";
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      msg.textContent = "Camera not available in this browser — friends see your animal.";
      showVoiceToast("📷 No camera here — friends see your animal."); return;
    }
    camBtn.textContent = "📷 …";
    withTimeout(navigator.mediaDevices.getUserMedia(
      { video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } } }),
      8000, "cam-timeout").then(function (s2) {
      vCamStream = s2;
      camBtn.classList.add("on"); camBtn.textContent = "📷 On · tap off";
      var track = s2.getVideoTracks()[0];
      Object.keys(vPeers).forEach(function (sid) {
        var pr = vPeers[sid];
        if (pr.vSender) pr.vSender.replaceTrack(track).catch(function () {});
        else if (pr.pc) { try { pr.vSender = pr.pc.addTrack(track, s2); } catch (e) {} }
        /*gn-video: answerer with cam off sent no msid, so offerer never
          got ontrack. Renegotiate now that a real track exists.*/
        if (pr.pc) offerTo(sid, pr.name);
        vSignal(sid, "v", "1");
      });
      renderVideoTiles();
      msg.textContent = vJoined ? "📷 Camera on — your party can see you."
        : "📷 Camera on — tap Call to join so friends see you.";
      showVoiceToast(vJoined ? "📷 Camera on — your party can see you."
        : "📷 Camera on — tap Call so friends see you.");
    }).catch(function () {
      camBtn.classList.remove("on"); camBtn.textContent = "📷 Camera";
      msg.textContent = "📷 Camera blocked — allow camera in your browser settings, then tap Camera again. Friends see your animal for now.";
      showVoiceToast("📷 Camera blocked — allow it in browser settings, then tap Camera again.", 7000);
    });
  };
})();

/* gn-friendsflow-20261224 (see gn-simple.js flow IIFE) */
