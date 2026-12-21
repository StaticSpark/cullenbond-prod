const CACHE='dominoes-pwa-swarm-2026-12-21a';
const ASSETS=["./", "index.html", "app.js", "logic.js", "game.js", "net.js", "qr.js", "fx.js", "install.js", "colyseus.js", "colyseus-transport.js", "colyseus-ui.js", "balance-presence.js", "themes.js", "themes-init.js", "stats.js", "terms.html", "privacy.html", "support.html", "manifest.webmanifest", "icon-192.png", "icon-512.png"];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;
  e.respondWith(fetch(e.request).then(r=>{const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c));return r}).catch(()=>caches.match(e.request,{ignoreSearch:true})));
});
