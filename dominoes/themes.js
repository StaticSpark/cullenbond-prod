'use strict';
/**
 * Supporter themes — staged midnight build B (2026-12-18).
 * Pure data + selection rules. CommonJS/UMD: node --test, React Native
 * (require interop, like src/qr.js), and the staged web preview.
 *
 * Honesty rules baked in, not just copy:
 *  - Classic tile + Classic table are FREE and always keepable.
 *  - Every supporter tile theme / table color can be PREVIEWED free:
 *    preview applies to the real board + hand for this session.
 *  - Supporter is NOT on sale until real IAP exists
 *    (SUPPORTER_ON_SALE=false). There is no buy/unlock path here, and
 *    an unowned supporter preview is never persisted as owned — on
 *    restart it falls back to Classic (persistedSelection).
 *  - The free core game is never gated by a theme.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DominoThemes = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const SUPPORTER_PRICE_USD = 4.99; // approved 2026-12-16; not on sale yet
  const SUPPORTER_ON_SALE = false; // flip ONLY when real IAP ships

  const TILE_THEMES = [
    { id: 'classic', name: 'Classic Ivory', free: true,
      face: '#f5f0e6', pip: '#111111', divider: '#333333',
      border: '#999999', back: '#7a2e2e' },
    { id: 'midnight', name: 'Midnight Gold', free: false,
      face: '#1b2436', pip: '#ffd34d', divider: '#ffd34d',
      border: '#5a6d94', back: '#0d1220' },
    { id: 'ocean', name: 'Ocean', free: false,
      face: '#0e4d5c', pip: '#ffffff', divider: '#a8e6e0',
      border: '#2a8a9a', back: '#07303a' },
    { id: 'sunset', name: 'Sunset', free: false,
      face: '#ffd9c2', pip: '#7a1f1f', divider: '#a83a2a',
      border: '#c96a4a', back: '#8a3324' },
    { id: 'royal', name: 'Royal', free: false,
      face: '#3b2358', pip: '#f2c14e', divider: '#f2c14e',
      border: '#7a5aa8', back: '#241239' },
  ];

  const TABLES = [
    { id: 'classic-felt', name: 'Classic Felt', free: true,
      felt: '#0b2418', border: '#2a5f42', text: '#ffffff' },
    { id: 'midnight-navy', name: 'Midnight Navy', free: false,
      felt: '#101a33', border: '#35508a', text: '#ffffff' },
    { id: 'burgundy', name: 'Burgundy', free: false,
      felt: '#33101c', border: '#7a2e4a', text: '#ffffff' },
    { id: 'desert-bronze', name: 'Desert Bronze', free: false,
      felt: '#2e2410', border: '#8a6d2f', text: '#ffffff' },
  ];

  const COPY = {
    freeCore:
      'The full game is free — Party, Practice vs bots, Double-6/9/12, ' +
      'All Fives + spinner. Supporter only changes how the tiles and ' +
      'table look.',
    classicFree: 'Classic Ivory tiles + Classic Felt table are free, forever.',
    previewFree: 'Preview every supporter look free — it plays on the real board.',
    comingSoon: 'Supporter $4.99 once — coming soon',
    notOnSale:
      'Not on sale yet, so no charge today. When it launches it is one ' +
      'payment, yours forever — not a subscription, not credits, ' +
      'nothing to cash out.',
    previewReverts:
      'Previewing a supporter look: free to try this session, back to ' +
      'Classic next launch until Supporter is on sale.',
  };

  const byId = (list, id) => list.find((x) => x.id === id) || list[0];
  const getTileTheme = (id) => byId(TILE_THEMES, id);
  const getTable = (id) => byId(TABLES, id);

  /**
   * What actually renders. A live preview wins (free for everyone);
   * otherwise a saved supporter look only sticks if owned, else Classic.
   */
  function effectiveSelection(saved, opts) {
    const o = opts || {};
    const owned = !!o.supporterOwned;
    const pick = (list, previewId, savedId) => {
      if (previewId && list.some((x) => x.id === previewId)) return byId(list, previewId);
      const s = byId(list, savedId);
      return s.free || owned ? s : list[0];
    };
    const tile = pick(TILE_THEMES, o.preview && o.preview.tileThemeId, saved && saved.tileThemeId);
    const table = pick(TABLES, o.preview && o.preview.tableId, saved && saved.tableId);
    return {
      tileTheme: tile, table,
      tileThemeId: tile.id, tableId: table.id,
      previewing: !owned && (!tile.free || !table.free),
    };
  }

  /** What may be written to storage. Unowned supporter -> Classic. */
  function persistedSelection(selection, supporterOwned) {
    const eff = effectiveSelection(selection, { supporterOwned: !!supporterOwned });
    return { tileThemeId: eff.tileThemeId, tableId: eff.tableId };
  }

  function parseSaved(raw) {
    try {
      const p = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!p || typeof p !== 'object') return { tileThemeId: 'classic', tableId: 'classic-felt' };
      return persistedSelection(p, false);
    } catch (e) {
      return { tileThemeId: 'classic', tableId: 'classic-felt' };
    }
  }

  // WCAG contrast, so a pretty theme can never make pips unreadable.
  function luminance(hex) {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrastRatio(a, b) {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }

  return {
    SUPPORTER_PRICE_USD, SUPPORTER_ON_SALE, TILE_THEMES, TABLES, COPY,
    getTileTheme, getTable, effectiveSelection, persistedSelection,
    parseSaved, contrastRatio,
  };
});
