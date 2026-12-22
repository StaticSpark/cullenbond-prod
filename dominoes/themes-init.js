(function(){
  var T=window.DominoThemes; if(!T) return;
  var saved=T.parseSaved(localStorage.getItem('dominoes-theme-v1'));
  var sel={tileThemeId:saved.tileThemeId,tableId:saved.tableId};
  function apply(){
    var tile=T.getTileTheme(sel.tileThemeId), table=T.getTable(sel.tableId), r=document.documentElement.style;
    r.setProperty('--tile-face',tile.face); r.setProperty('--tile-pip',tile.pip);
    r.setProperty('--tile-divider',tile.divider); r.setProperty('--tile-border',tile.border);
    r.setProperty('--table-felt',table.felt); r.setProperty('--table-border',table.border);
    // unowned preview never persisted as owned
    localStorage.setItem('dominoes-theme-v1',JSON.stringify(T.persistedSelection(sel,false)));
    var previewing=!tile.free||!table.free;
    var _tn=document.getElementById('theme-preview-note'); if(_tn)_tn.textContent=previewing?T.COPY.previewReverts:'';
    document.querySelectorAll('#tile-theme-row button').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.id===sel.tileThemeId));});
    document.querySelectorAll('#table-theme-row button').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.id===sel.tableId));});
  }
  function row(id,items,key){
    var host=document.getElementById(id); if(!host)return;
    items.forEach(function(it){
      var b=document.createElement('button'); b.type='button'; b.dataset.id=it.id;
      b.textContent=it.name+(it.free?' · FREE':' · PREVIEW');
      b.setAttribute('aria-label',it.name+(it.free?', free':', free preview'));
      b.addEventListener('click',function(){sel[key]=it.id;apply();});
      host.appendChild(b);
    });
  }
  row('tile-theme-row',T.TILE_THEMES,'tileThemeId');
  row('table-theme-row',T.TABLES,'tableId');
  apply();
})();
