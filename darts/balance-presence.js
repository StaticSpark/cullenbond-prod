// End-of-game balance + nearby presence (web). No money in the app:
// who owes who, tap paid/unpaid, settle in person. Presence is a
// heartbeat on a shared MQTT topic — local/LAN-style, no GPS/account.
(function () {
  var stake = 5, paid = {};
  function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
  function debts(players, winnerId) {
    var w = players.filter(function(p){return p.id===winnerId;})[0];
    if (!w || w.bot || w.type==='bot') return [];
    return players.filter(function(p){return p.id!==winnerId && !p.bot && p.type!=='bot';})
      .map(function(p){return {key:p.id+'->'+winnerId+':'+stake,from:p.name,to:w.name,amount:stake};});
  }
  window.renderBalance = function (mount, players, winnerId) {
    if (!mount) return;
    if (!winnerId) { mount.hidden = true; mount.innerHTML=''; return; }
    var ds = debts(players, winnerId);
    var out = ds.filter(function(d){return !paid[d.key];}).reduce(function(s,d){return s+d.amount;},0);
    mount.hidden = false;
    mount.innerHTML = '<div style="border:2px solid var(--gold,#f2c14e);border-radius:14px;padding:14px;margin:12px 0;text-align:center">' +
      '<div style="font-size:20px;font-weight:800">💵 Balance — settle in person</div>' +
      '<div style="margin:10px 0"><button type="button" data-stake="1" class="'+(stake===1?'gold':'out')+'">$1 game</button> ' +
      '<button type="button" data-stake="5" class="'+(stake===5?'gold':'out')+'">$5 game</button></div>' +
      (ds.length ? ds.map(function(d){
        return '<button type="button" data-debt="'+esc(d.key)+'" style="display:block;width:100%;margin:6px 0;opacity:'+(paid[d.key]?0.55:1)+'">' +
          esc(d.from)+' owes '+esc(d.to)+' $'+d.amount+' — '+(paid[d.key]?'✅ Paid':'⬜ Unpaid, tap when paid')+'</button>';
      }).join('') : '<p>No balance — bots don\'t collect. Play a friend to keep a tab.</p>') +
      (ds.length ? '<p>'+(out>0?'$'+out+' still outstanding. ':'All settled 🎉 ')+'No money in the app — cash/Venmo in person.</p>' : '') +
      '</div>';
    mount.querySelectorAll('[data-stake]').forEach(function(b){b.onclick=function(){stake=Number(b.dataset.stake);window.renderBalance(mount,players,winnerId);};});
    mount.querySelectorAll('[data-debt]').forEach(function(b){b.onclick=function(){paid[b.dataset.debt]=!paid[b.dataset.debt];window.renderBalance(mount,players,winnerId);};});
  };
  window.startPresence = function (mount, game, getInfo, onJoin, netLib) {
    if (!mount || !netLib) return;
    var id = netLib.randomToken().slice(0,12), people = {}, topic = 'cullen-games-v1/presence/'+game;
    var net = netLib.createNet({onStatus:function(){}});
    function draw(){
      var now=Date.now(), list=Object.values(people).filter(function(p){return now-p.seen<14000;});
      mount.innerHTML = '<h2>👥 Nearby / in game</h2>' + (list.length ? list.map(function(p){
        return '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin:6px 0"><span>🟢 '+esc(p.name)+' · '+esc(p.status||'in lobby')+(p.room?' · room '+esc(p.room):'')+'</span>' +
          (p.room?'<button type="button" data-join="'+esc(p.room)+'">Join</button>':'')+'</div>';
      }).join('') : '<p class="note">Nobody else has the game open right now. You\'re visible to friends who open it.</p>');
      mount.querySelectorAll('[data-join]').forEach(function(b){b.onclick=function(){onJoin(b.dataset.join);};});
    }
    net.subscribe(topic, function(msg){
      if (!msg || !msg.id || msg.id===id) return;
      people[msg.id]=Object.assign({},msg,{seen:Date.now()}); draw();
    });
    function beat(){ var i=getInfo()||{}; net.publish(topic,{id:id,game:game,name:i.name||'Player',room:i.room||null,status:i.status||'in lobby',ts:Date.now()}); draw(); }
    setTimeout(beat,1200); setInterval(beat,5000); draw();
  };
})();
