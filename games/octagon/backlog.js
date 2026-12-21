// OCTAGON backlog leg (2026-12-18): pure lobby/HUD/chat decisions.
// No DOM/THREE/transport — index.html owns rendering, this file decides
// what PLAY means, when chat auto-collapses, and when the HUD goes quiet.
export const CHAT_COLLAPSE_MS = 6000; // idle in-match chat folds to its header
export const HUD_QUIET_MS = 8000;     // help/map/pad hints fade after start

// One PLAY button: map+mode are a remembered selection, not 3 rival buttons.
export function cleanPlaySel(o) {
  const s = o && typeof o === 'object' ? o : {};
  return {
    map: s.map === 'splash' ? 'splash' : 'octagon',
    mode: s.mode === 'duel' ? 'duel' : 'ffa',
  };
}
// Join plan (backlog14): a room code means real people only. PLAY used to
// force bots:5 even with a typed/invite code, so family matches got 5 bots.
export function joinPlan({ roomCode = '', bots } = {}) {
  const inRoom = typeof roomCode === 'string' && roomCode.trim().length > 0;
  const wanted = Number.isFinite(bots) ? Math.max(0, Math.min(5, bots | 0)) : (inRoom ? 0 : 5);
  return { inRoom, bots: inRoom ? 0 : wanted };
}
export function playLabel(sel) {
  const s = cleanPlaySel(sel);
  const map = s.map === 'splash' ? 'Splash' : 'Octagon';
  return s.mode === 'duel' ? `▶ PLAY · ${map} Duel`
                           : `▶ PLAY · ${map} FFA`;
}

// Auto-collapse only ever folds an idle, unfocused, in-match family chat.
// Manual Hide is the player's pin: auto logic never re-opens or re-folds it.
const cleanMs = (v, dflt) => (Number.isFinite(v) && v >= 0 ? v : dflt);
export function chatShouldCollapse({ started, roomCode, focused, manualHidden,
                                     lastActivity, now, collapseMs = CHAT_COLLAPSE_MS } = {}) {
  if (!started || focused || manualHidden) return false;
  if (!roomCode) return true; // solo: nobody to chat with; never cover the HUD
  if (!Number.isFinite(lastActivity) || !Number.isFinite(now)) return false;
  return now - lastActivity >= cleanMs(collapseMs, CHAT_COLLAPSE_MS);
}
// Unread badge counts only while folded/hidden; opening chat clears it.
export function nextUnread(current, folded) {
  const n = Number.isFinite(current) ? Math.max(0, Math.floor(current)) : 0;
  return folded ? Math.min(99, n + 1) : 0;
}
export function hudShouldQuiet({ started, matchOver, startedAt, now,
                                 quietMs = HUD_QUIET_MS } = {}) {
  if (!started || matchOver) return false;
  if (!Number.isFinite(startedAt) || !Number.isFinite(now)) return false;
  return now - startedAt >= cleanMs(quietMs, HUD_QUIET_MS);
}
