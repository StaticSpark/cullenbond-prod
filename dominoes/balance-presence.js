// Credits tally + opt-in presence (web, mirrors app).
// running net + history from engine state, host-synced) — mock only,
// Presence opt-in only, worldwide (not nearby/LAN), no GPS/account,
// never broadcasts room code.
(function () {
  function esc(s){return String(s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function money(n){var v=Math.round((Number(n)||0)*100)/100;return (v<0?'-$':'$')+Math.abs(v).toFixed(v%1?2:0);}
  function isBot(p){return !p||p.bot||p.type==='bot';}
  // renderBalance(mount, players, balance, onSettle): always-visible
  // separate ledger strip; full history at round/match end is the same
  // mount (app.js shows it whenever a game is running).
  // Credits only (Cullen 2026-12-20): simple per-player credit tally,
  // no mock-$ ledger, no settle/history wall, no real money.
  window.renderBalance = function (mount, players, balance, onSettle, phase) {
    if (!mount) return;
    if (!players || !players.length || !balance) { mount.hidden = true; mount.innerHTML=''; return; }
    var stake = balance.stake != null ? balance.stake : 5;
    var entries = balance.entries || [];
    var net = {};
    entries.forEach(function(e){ (e.debts||[]).forEach(function(d){
      net[d.fromId]=(net[d.fromId]||0)-d.amount; net[d.toId]=(net[d.toId]||0)+d.amount;
    });});
    var humans = players.filter(function(p){return !isBot(p);});
    if (humans.length < 2 || !stake) { mount.hidden = true; mount.innerHTML=''; return; }
    mount.hidden = false;
    // 21h: credits read as a ranked scoreboard (name + score first).
    var ranked = humans.slice().sort(function(a,b){
      return ((b.score||0)-(a.score||0)) || ((net[b.id]||0)-(net[a.id]||0)); });
    mount.innerHTML = '<div class="balance-strip">\u{1F3C6} Scoreboard: ' +
      ranked.map(function(p,i){ var n = net[p.id] || 0;
        return (i+1) + '. ' + esc(p.name) + ' ' + (p.score||0) + ' pts' +
          ' (credits ' + (n > 0 ? '+' : '') + n + ')'; }).join(' \u00b7 ') + '</div>';
  };
  window.startPresence = function (mount, game, getInfo, onJoin, netLib) {
    if (!mount || !netLib) return;
    var id = netLib.randomToken().slice(0,12), people = {}, visible = false, topic = 'cullen-games-v1/presence/'+game;
    // Persistent block (mirrors app src/moderation.js): keyed by cleaned
    // display name in localStorage, survives restart + new ephemeral id.
    var BLOCKED_KEY='dominoes-blocked-v1', blocked=[];
    try{ blocked=JSON.parse(localStorage.getItem(BLOCKED_KEY)||'[]'); if(!Array.isArray(blocked)) blocked=[]; }catch(e){ blocked=[]; }
    function nameKey(n){ return String(n||'Player').trim().toLowerCase().slice(0,16); }
    function isBlocked(person){ return blocked.some(function(b){ return b.nameKey===nameKey(person.name)||(person.id&&b.id===person.id); }); }
    function persist(){ try{ localStorage.setItem(BLOCKED_KEY, JSON.stringify(blocked.slice(-200))); }catch(e){} }
    function addBlock(person){ if(!isBlocked(person)) blocked.push({name:String(person.name||'Player').slice(0,16),nameKey:nameKey(person.name),id:person.id||null,ts:Date.now()}); persist(); }
    var notice='';
    var net = netLib.createNet({onStatus:function(){}});
    if (net.connect) { var cp = net.connect(); if (cp && cp.catch) cp.catch(function(){}); }
    function draw(){
      var now=Date.now(), list=Object.values(people).filter(function(p){return now-p.seen<14000 && !isBlocked(p);});
      mount.innerHTML = '<h2>Playing now (worldwide)</h2>' +
        '<p class="note">No location. '+(visible?'Your display name is public while on. Room codes are never shared.':'Nothing shared until you tap Show me.')+'</p>' +
        (notice?'<p class="note" role="status">'+esc(notice)+'</p>':'') +
        '<button type="button" data-visible="1">'+(visible?'Hide me':'Show me')+'</button>' +
        (list.length ? list.map(function(p){
        return '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin:6px 0"><span>\u25cf '+esc(p.name)+' \u00b7 '+esc(p.status||'in lobby')+'</span>' +
          '<span><button type="button" data-block="'+esc(p.id)+'">Block</button> <button type="button" data-report="'+esc(p.id)+'">Report</button></span></div>';
      }).join('') : '<p class="note">Nobody else right now. Block / Report sit by each name.</p>') +
        (blocked.length?'<p class="note">Blocked on this device ('+blocked.length+') — tap to unblock: '+blocked.map(function(b){return '<button type="button" data-unblock="'+esc(b.nameKey)+'">'+esc(b.name)+' · Unblock</button>';}).join(' ')+'</p>':'');
      mount.querySelectorAll('[data-visible]').forEach(function(b){b.onclick=function(){visible=!visible; if(visible) beat(); draw();};});
      mount.querySelectorAll('[data-join]').forEach(function(b){b.onclick=function(){onJoin(b.dataset.join);};});
      mount.querySelectorAll('[data-block]').forEach(function(b){b.onclick=function(){var person=people[b.dataset.block]; if(person){addBlock(person); notice=person.name+' blocked on this device.';} draw();};});
      mount.querySelectorAll('[data-report]').forEach(function(b){b.onclick=function(){var person=people[b.dataset.report]; if(!person)return; addBlock(person); notice='Blocked. Send the report that opened — reviewed within 24 hours.';
        window.open('support.html?report=1&name='+encodeURIComponent(String(person.name||'Player').slice(0,16))+'&id='+encodeURIComponent(person.id||'')+'&context=presence&ts='+encodeURIComponent(new Date().toISOString()),'_blank'); draw();};});
      mount.querySelectorAll('[data-unblock]').forEach(function(b){b.onclick=function(){blocked=blocked.filter(function(x){return x.nameKey!==b.dataset.unblock;}); persist(); draw();};});
    }
    var lastMsgAt={};
    net.subscribe(topic, function(msg){
      if (!msg || !msg.id || msg.id===id) return;
      var now=Date.now(); // rate limit: one accepted beat per id / 2s, cap roster
      if (lastMsgAt[msg.id] && now-lastMsgAt[msg.id]<2000) return;
      if (!people[msg.id] && Object.keys(people).length>=50) return;
      lastMsgAt[msg.id]=now;
      people[msg.id]={id:String(msg.id).slice(0,32),name:String(msg.name||'Player').slice(0,16),
        status:(msg.status==='in a room'?'in a room':'in lobby'),seen:now}; draw();
    });
    function beat(){ if(!visible) return; var i=getInfo()||{}; net.publish(topic,{id:id,game:game,name:i.name||'Player',status:i.status||'in lobby',ts:Date.now()}); }
    setInterval(function(){beat(); draw();},5000); draw();
  };
})();
