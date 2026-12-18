// Mock-$ balance ledger + opt-in presence (web, mirrors app).
// Three separate things: POINTS win the match (first to 150, scoreboard);
// BALANCE is a friend bet tally ($5/round default, locked pre-match,
// running net + history from engine state, host-synced) — mock only,
// no real money, settle in person; CREDITS: none in Dominoes, the
// supporter unlock is not credits. Bots never tally.
// Presence opt-in only, worldwide (not nearby/LAN), no GPS/account,
// never broadcasts room code.
(function () {
  function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
  function money(n){var v=Math.round((Number(n)||0)*100)/100;return (v<0?'-$':'$')+Math.abs(v).toFixed(v%1?2:0);}
  function isBot(p){return !p||p.bot||p.type==='bot';}
  // renderBalance(mount, players, balance, onSettle): always-visible
  // separate ledger strip; full history at round/match end is the same
  // mount (app.js shows it whenever a game is running).
  window.renderBalance = function (mount, players, balance, onSettle, phase) {
    if (!mount) return;
    if (!players || !players.length || !balance) { mount.hidden = true; mount.innerHTML=''; return; }
    var stake = balance.stake != null ? balance.stake : 5;
    var entries = balance.entries || [];
    var net = {}, pair = {};
    entries.forEach(function(e){ (e.debts||[]).forEach(function(d){
      net[d.fromId]=(net[d.fromId]||0)-d.amount; net[d.toId]=(net[d.toId]||0)+d.amount;
      var key=[d.fromId,d.toId].sort().join('|');
      if(!pair[key]) pair[key]={aId:d.fromId,aName:d.fromName,bId:d.toId,bName:d.toName,net:0};
      var pr=pair[key];
      if(d.fromId===pr.aId){pr.net+=d.amount;pr.aName=d.fromName;pr.bName=d.toName;}
      else{pr.net-=d.amount;pr.bName=d.fromName;pr.aName=d.toName;}
    });});
    var debts = Object.keys(pair).map(function(k){var pr=pair[k];
      if(Math.abs(pr.net)<=0.004) return null;
      return pr.net>0 ? {fromId:pr.aId,fromName:pr.aName,toId:pr.bId,toName:pr.bName,amount:Math.abs(pr.net)}
                      : {fromId:pr.bId,fromName:pr.bName,toId:pr.aId,toName:pr.aName,amount:Math.abs(pr.net)};
    }).filter(Boolean);
    var humans = players.filter(function(p){return !isBot(p);});
    var rounds = entries.filter(function(e){return e.kind==='round';}).length;
    var history = entries.slice(-6).reverse().map(function(e){
      if(e.kind==='settle') return '<div>Settled: '+e.debts.map(function(d){return esc(d.fromName)+' \u2190 '+money(d.amount)+' from '+esc(d.toName);}).join(', ')+'</div>';
      var deltas = Object.keys(e.deltas||{}).map(function(id){
        var pl=players.filter(function(x){return x.id===id;})[0]; var v=e.deltas[id];
        return esc(pl?pl.name:id)+' '+(v>0?'+':'')+money(v);
      }).join(' \u00b7 ');
      return '<div>Round '+(e.round||'?')+': '+esc(e.winnerName)+' won'+(deltas?' \u00b7 '+deltas:'')+'</div>';
    }).join('');
    if ((phase === 'playing' || phase === 'opening' || phase === 'drawing') && humans.length < 2) {
      mount.hidden = true; mount.innerHTML = ''; return;
    }
    mount.hidden = false;
    if (phase === 'playing' || phase === 'opening' || phase === 'drawing') {
      // Compact one-line strip during play; full ledger at round end.
      mount.innerHTML = '<div class="balance-strip">\u{1F4B5} Mock $ balance (' +
        (stake > 0 ? money(stake) + '/round locked' : 'tally off') +
        ' \u00b7 no real money): ' +
        (humans.length < 2 ? "bots don't tally"
          : humans.map(function(p){ var n = net[p.id] || 0;
              return esc(p.name) + ' ' + (n > 0 ? '+' : '') + money(n); }).join(' \u00b7 ')) +
        '</div>';
      return;
    }
    mount.innerHTML = '<div class="balance-card">' +
      '<div class="balance-title">\u{1F4B5} Mock $ balance \u2014 '+(stake>0?money(stake)+'/round locked':'tally off')+'</div>' +
      '<div class="balance-note">Friend bet tally only \u2014 not points, not credits. No real money in the app; settle in person.</div>' +
      '<div class="balance-note">\u{1FA99} Credits: none in Dominoes \u2014 Supporter is not credits</div>' +
      (humans.length<2
        ? '<p class="balance-note">No tally vs bots \u2014 bots don\'t owe or collect. Play a friend at '+money(stake||5)+'/round and it tallies here.</p>'
        : '<div class="balance-net">'+humans.map(function(p){
            var n=net[p.id]||0; return esc(p.name)+' '+(n>0?'+':'')+money(n);
          }).join(' \u00b7 ')+'</div>' +
          (debts.length ? debts.map(function(d){
            return '<button type="button" class="balance-debt" data-from="'+esc(d.fromId)+'" data-to="'+esc(d.toId)+'">' +
              esc(d.fromName)+' owes '+esc(d.toName)+' '+money(d.amount)+' (mock $) \u2014 tap when settled in person</button>';
          }).join('') : '<p class="balance-note">'+(rounds?rounds+(rounds===1?' round':' rounds')+' tallied \u2014 all settled.':'Nothing tallied yet.')+'</p>') +
          (history ? '<div class="balance-history">'+history+'</div>' : '')) +
      '</div>';
    mount.querySelectorAll('[data-from]').forEach(function(b){
      b.onclick=function(){ if(onSettle) onSettle(b.dataset.from, b.dataset.to); };
    });
  };
  window.startPresence = function (mount, game, getInfo, onJoin, netLib) {
    if (!mount || !netLib) return;
    var id = netLib.randomToken().slice(0,12), people = {}, blocked = {}, visible = false, topic = 'cullen-games-v1/presence/'+game;
    var net = netLib.createNet({onStatus:function(){}});
    if (net.connect) { var cp = net.connect(); if (cp && cp.catch) cp.catch(function(){}); }
    function draw(){
      var now=Date.now(), list=Object.values(people).filter(function(p){return now-p.seen<14000 && !blocked[p.id];});
      mount.innerHTML = '<h2>Playing now (worldwide)</h2>' +
        '<p class="note">Not nearby — no location is used. '+(visible?'Your display name is shared publicly while this is on. Room codes are never shared.':'Nothing about you is shared until you tap Show me.')+'</p>' +
        '<button type="button" data-visible="1">'+(visible?'Hide me / stop sharing':'Show me as playing')+'</button>' +
        (list.length ? list.map(function(p){
        return '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin:6px 0"><span>\u25cf '+esc(p.name)+' \u00b7 '+esc(p.status||'in lobby')+(p.room?' \u00b7 room '+esc(p.room):'')+'</span>' +
          '<span>'+(p.room?'<button type="button" data-join="'+esc(p.room)+'">Join</button> ':'')+'<button type="button" data-block="'+esc(p.id)+'">Block</button></span></div>';
      }).join('') : '<p class="note">Nobody else is showing right now.</p>');
      mount.querySelectorAll('[data-visible]').forEach(function(b){b.onclick=function(){visible=!visible; if(visible) beat(); draw();};});
      mount.querySelectorAll('[data-join]').forEach(function(b){b.onclick=function(){onJoin(b.dataset.join);};});
      mount.querySelectorAll('[data-block]').forEach(function(b){b.onclick=function(){blocked[b.dataset.block]=true; draw();};});
    }
    net.subscribe(topic, function(msg){
      if (!msg || !msg.id || msg.id===id) return;
      people[msg.id]=Object.assign({},msg,{seen:Date.now()}); draw();
    });
    function beat(){ if(!visible) return; var i=getInfo()||{}; net.publish(topic,{id:id,game:game,name:i.name||'Player',status:i.status||'in lobby',ts:Date.now()}); }
    setInterval(function(){beat(); draw();},5000); draw();
  };
})();
