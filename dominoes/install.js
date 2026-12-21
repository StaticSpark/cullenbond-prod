(function(){
  if('serviceWorker' in navigator){window.addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));}
  const standalone=window.matchMedia('(display-mode: standalone)').matches||navigator.standalone;
  if(standalone)return;
  let deferred=null;
  const bar=document.createElement('div');
  bar.id='install-bar';
  bar.innerHTML='<button id="install-btn" type="button">\u2B07 Install Dominoes as an app</button><button id="install-x" type="button" aria-label="Dismiss">\u2715</button><div id="install-help" hidden></div>';
  bar.style.cssText='position:fixed;left:12px;right:12px;bottom:12px;z-index:9999;display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:#1a4630;border:2px solid #f2c14e;border-radius:16px;padding:10px;box-shadow:0 8px 24px rgba(0,0,0,.5);box-sizing:border-box;max-width:calc(100vw - 24px);max-height:45dvh;overflow:auto';
  document.body.appendChild(bar);
  const btn=bar.querySelector('#install-btn'),help=bar.querySelector('#install-help');
  btn.style.cssText='flex:1 1 0;min-width:0;min-height:52px;font-size:min(1.0625rem,20px);overflow-wrap:break-word;background:#f2c14e;color:#3a2a05';
  bar.querySelector('#install-x').style.cssText='min-height:52px;min-width:52px;background:transparent;color:#f4f1e6;border:2px solid #2a5f42';
  help.style.cssText='flex-basis:100%;min-width:0;overflow-wrap:break-word;color:#f4f1e6;font-size:min(1rem,18px);line-height:1.5;padding:4px 6px';
  // Designer fix 1: never on first home — only after a finished game.
  const mayShow=()=>!!localStorage.getItem('dominoes-finished-game')&&!localStorage.getItem('install-dismissed');
  if(!mayShow())bar.style.display='none';
  bar.querySelector('#install-x').onclick=()=>{bar.style.display='none';localStorage.setItem('install-dismissed','1');};
  window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferred=e;if(mayShow())bar.style.display='flex';});
  window.addEventListener('appinstalled',()=>{bar.style.display='none';});
  btn.onclick=async()=>{
    if(deferred){deferred.prompt();await deferred.userChoice;deferred=null;bar.style.display='none';return;}
    const ios=/iphone|ipad|ipod/i.test(navigator.userAgent);
    help.hidden=false;
    help.innerHTML=ios?'On iPhone/iPad: tap <b>Share</b> (square with arrow) \u2192 <b>Add to Home Screen</b> \u2192 <b>Add</b>. Dominoes then opens like an app — no App Store needed.'
      :'On Android: tap the browser menu (\u22EE) \u2192 <b>Install app</b> or <b>Add to Home screen</b>. No Play Store needed. You can also just keep playing in the browser.';
  };
})();
