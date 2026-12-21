(function(){
  if('serviceWorker' in navigator){window.addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));}
  const standalone=window.matchMedia('(display-mode: standalone)').matches||navigator.standalone;
  if(standalone)return;
  let deferred=null;
  const bar=document.createElement('div');
  bar.id='install-bar';
  bar.innerHTML='<button id="install-btn" type="button">\u2B07 Install Darts as an app</button><button id="install-x" type="button" aria-label="Dismiss">\u2715</button><div id="install-help" hidden></div>';
  bar.style.cssText='position:fixed;left:12px;right:12px;bottom:12px;z-index:9999;display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:#1C1917;border:2px solid #F2B33D;border-radius:12px;padding:10px;box-shadow:0 8px 24px rgba(0,0,0,.5)';
  document.body.appendChild(bar);
  const btn=bar.querySelector('#install-btn'),help=bar.querySelector('#install-help');
  btn.style.cssText='flex:1;min-height:52px;font-size:17px;background:#C7431F;color:#fff;border-radius:8px';
  bar.querySelector('#install-x').style.cssText='min-height:52px;min-width:52px;background:transparent;color:#FAF6EF;border:2px solid #3A342E;border-radius:8px';
  help.style.cssText='flex-basis:100%;color:#FAF6EF;font-size:16px;line-height:1.5;padding:4px 6px';
  function syncBar(){var playing=document.body.classList.contains('playing')||document.body.classList.contains('over');var nl=document.getElementById('next-leg');var rm=document.getElementById('rematch');if((nl&&!nl.hidden)||(rm&&!rm.hidden)){bar.style.display='none';return;}var room=document.getElementById('room');var roomOpen=room&&!room.hidden;var finished=false;try{finished=!!localStorage.getItem('darts-finished-game');}catch(e){}bar.style.display=(localStorage.getItem('install-dismissed')||playing||roomOpen||!finished)?'none':'flex';}
syncBar();new MutationObserver(syncBar).observe(document.body,{attributes:true,attributeFilter:['class']});var roomEl=document.getElementById('room');if(roomEl)new MutationObserver(syncBar).observe(roomEl,{attributes:true,attributeFilter:['hidden']});setInterval(syncBar,2000);
  bar.querySelector('#install-x').onclick=()=>{bar.style.display='none';localStorage.setItem('install-dismissed','1');};
  window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferred=e;syncBar();});
  window.addEventListener('appinstalled',()=>{bar.style.display='none';});
  btn.onclick=async()=>{
    if(deferred){deferred.prompt();await deferred.userChoice;deferred=null;bar.style.display='none';return;}
    const ios=/iphone|ipad|ipod/i.test(navigator.userAgent);
    help.hidden=false;
    help.innerHTML=ios?'On iPhone/iPad: tap <b>Share</b> (square with arrow) \u2192 <b>Add to Home Screen</b> \u2192 <b>Add</b>. Darts then opens like an app — no App Store needed.'
      :'On Android: tap the browser menu (\u22EE) \u2192 <b>Install app</b> or <b>Add to Home screen</b>. No Play Store needed. You can also just keep playing in the browser.';
  };
})();
