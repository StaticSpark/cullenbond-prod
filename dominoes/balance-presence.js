// End-of-game friendly points + opt-in presence (web). Points only:
// no money, no wagering (mirrors app). Presence opt-in only,
// worldwide (not nearby/LAN), no GPS/account, never broadcasts room code.
(function () {
  var stake = 10, paid = {};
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
      '<div style="font-size:20px;font-weight:800">Friendly points — no money</div>' +
      '<div style="margin:10px 0"><button type="button" data-stake="5" class="'+(stake===5?'gold':'out')+'">5 pts</button> ' +
      '<button type="button" data-stake="10" class="'+(stake===10?'gold':'out')+'">10 pts</button> ' +
      '<button type="button" data-stake="25" class="'+(stake===25?'gold':'out')+'">25 pts</button></div>' +
      (ds.length ? ds.map(function(d){
        return '<button type="button" data-debt="'+esc(d.key)+'" style="display:block;width:100%;margin:6px 0;opacity:'+(paid[d.key]?0.55:1)+'">' +
          esc(d.from)+' owes '+esc(d.to)+' '+d.amount+' pts — '+(paid[d.key]?'Settled':'Open, tap when settled')+'</button>';
      }).join('') : '<p>No points tally — bots don\'t collect. Play a friend to keep score.</p>') +
      (ds.length ? '<p>'+(out>0?out+' pts still open. ':'All settled. ')+'Points only — no money, no wagering, nothing to pay.</p>' : '') +
      '</div>';
    mount.querySelectorAll('[data-stake]').forEach(function(b){b.onclick=function(){stake=Number(b.dataset.stake);window.renderBalance(mount,players,winnerId);};});
    mount.querySelectorAll('[data-debt]').forEach(function(b){b.onclick=function(){paid[b.dataset.debt]=!paid[b.dataset.debt];window.renderBalance(mount,players,winnerId);};});
  };
  window.startPresence = function (mount, game, getInfo, onJoin, netLib) {
    if (!mount || !netLib) return;
    var id = netLib.randomToken().slice(0,12), people = {}, blocked = {}, visible = false, topic = 'cullen-games-v1/presence/'+game;
    var net = netLib.createNet({onStatus:function(){}});
    function draw(){
      var now=Date.now(), list=Object.values(people).filter(function(p){return now-p.seen<14000 && !blocked[p.id];});
      mount.innerHTML = '<h2>Playing now (worldwide)</h2>' +
        '<p class="note">Not nearby — no location is used. '+(visible?'Your display name'+(game==='darts'?' and room code are':' is')+' shared publicly while this is on.':'Nothing about you is shared until you tap Show me.')+'</p>' +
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
