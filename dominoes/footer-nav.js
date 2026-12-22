// Sticky footer menu (2026-12-21): Play/Join/Friends/Options.
// Options lives here — no floating settings gear.
(function () {
  var footer = document.getElementById('dom-footer');
  if (!footer) return;
  var play = document.getElementById('play');
  function mark(name) {
    footer.querySelectorAll('button').forEach(function (b) {
      if (b.dataset.nav === name) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
  }
  function show(el) {
    if (el && play) play.scrollTo({ top: Math.max(0, el.offsetTop - 8), behavior: 'smooth' });
  }
  footer.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-nav]');
    if (!btn) return;
    var nav = btn.dataset.nav;
    mark(nav);
    if (nav === 'play') {
      ['home-more', 'friends-wrap', 'home-options'].forEach(function (id) {
        var d = document.getElementById(id); if (d) d.open = false;
      });
      var jp = document.getElementById('join-panel'); if (jp) jp.hidden = true;
      if (play) play.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (nav === 'join') {
      // 21h: server-play join box first (obvious Join someone's game).
      var cxCode = document.getElementById('cx-code');
      if (cxCode) {
        show(document.getElementById('colyseus-panel'));
        setTimeout(function () { cxCode.focus({ preventScroll: true }); }, 350);
        return;
      }
      var more = document.getElementById('home-more');
      if (more) more.open = true;
      var panel = document.getElementById('join-panel');
      var toggle = document.getElementById('join-toggle');
      if (panel && panel.hidden && toggle) toggle.click();
      show(panel || more);
      var code = document.getElementById('join-code');
      if (code) setTimeout(function () { code.focus({ preventScroll: true }); }, 350);
    } else if (nav === 'friends') {
      var f = document.getElementById('friends-wrap');
      if (f) { f.open = true; show(f); }
    } else if (nav === 'options') {
      var o = document.getElementById('home-options');
      if (o) { o.open = true; show(o); }
    }
  });
})();
