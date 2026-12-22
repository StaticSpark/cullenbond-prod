// Bottom bar (2026-12-21i): just Start. In a lobby it starts the
// game (host); on home it creates a party. No tab wall.
(function () {
  var footer = document.getElementById('dom-footer');
  if (!footer) return;
  footer.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-nav="start"]');
    if (!btn) return;
    var start = document.getElementById('cx-start');
    if (start && !start.disabled) { start.click(); return; }
    var create = document.getElementById('cx-create') ||
      document.getElementById('create-party');
    if (create) { create.click(); return; }
    var panel = document.getElementById('colyseus-panel');
    if (panel) panel.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
})();
