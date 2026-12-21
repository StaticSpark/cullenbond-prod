// Splash layout data (pure, no THREE/DOM) — leg A art upgrade, 2026-12-18.
// Mirrored inflatable arena: deck islands separated by real water channels
// (fall in = weak bounce, per Rivals Splash), center trampoline between
// blue cone towers, red slide route from each spawn, palms/arches/canopy.
// Units = studs. Deck top y=-5.5, water top y=-7.5 (same datum as live).

export const PALETTE = {
  green: 0x2fd35f, yellow: 0xffd21f, red: 0xf43f4e, blue: 0x2f7df6,
  deepBlue: 0x1d5fd1, water: 0x25b6e8, purple: 0x7c3aed, teal: 0x14c8b8,
  black: 0x14181f, trunk: 0x9a5a33, leaf: 0x1fa84f, white: 0xffffff,
};

// Deck islands [cx, cz, w, d]; gaps between them are water channels.
export const DECK_ISLANDS = [
  { name: 'center', x: 0, z: 0, w: 34, d: 34, color: PALETTE.green },
  { name: 'spawn-south', x: 0, z: 26, w: 34, d: 12, color: PALETTE.yellow },
  { name: 'spawn-north', x: 0, z: -26, w: 34, d: 12, color: PALETTE.purple },
  { name: 'side-east', x: 24, z: 0, w: 8, d: 34, color: PALETTE.blue },
  { name: 'side-west', x: -24, z: 0, w: 8, d: 34, color: PALETTE.blue },
];

// Water channel rects (where splash particles live; bounce itself is the
// water plane collider + WATER_BOUNCE_VELOCITY in index.html).
export const WATER_CHANNELS = [
  { x: 0, z: 18.5, w: 56, d: 3 },   // south channel, spawn <-> center
  { x: 0, z: -18.5, w: 56, d: 3 },  // north channel
  { x: 18.5, z: 0, w: 3, d: 34 },   // east channel, center <-> side
  { x: -18.5, z: 0, w: 3, d: 34 },  // west channel
];

export function inRect(x, z, r) {
  return Math.abs(x - r.x) <= r.w / 2 && Math.abs(z - r.z) <= r.d / 2;
}
export function isOnDeck(x, z) { return DECK_ISLANDS.some(r => inRect(x, z, r)); }
export function isInChannel(x, z) {
  return WATER_CHANNELS.some(r => inRect(x, z, r)) && !isOnDeck(x, z);
}

export const TRAMPOLINE = { x: 0, z: 0, mat: 13, frame: 17.5, matTopY: -4.9 };
export const TOWERS = [{ x: -14, z: 0 }, { x: 14, z: 0 }]; // blue, red cone+flag
export const PALMS = [
  { x: -24, z: -13, lean: 0.16 }, { x: 24, z: -13, lean: -0.16 },
  { x: -24, z: 13, lean: -0.16 }, { x: 24, z: 13, lean: 0.16 },
  { x: -13, z: 27, lean: 0.12 }, { x: 13, z: -27, lean: -0.12 },
];
export const ARCHES = [ // yellow puffy walk-through arches
  { x: -24, z: 0, ry: Math.PI / 2 }, { x: 24, z: 0, ry: Math.PI / 2 },
  { x: 0, z: 28, ry: 0 }, { x: 0, z: -28, ry: 0 },
];
export const COVER = [ // green blocks on yellow bases, mirrored quadrants
  { x: -11, z: -12 }, { x: 11, z: -12 }, { x: -11, z: 12 }, { x: 11, z: 12 },
];

// HUD: 4 slots like Rivals. Only slot 1 is a real verb today; 2-4 are
// honestly greyed/locked until handgun/melee/grenade land (do not fake).
export const WEAPON_SLOTS = [
  { key: '1', name: 'Battle Rifle', icon: '🔫', live: true },
  { key: '2', name: 'Handgun', icon: '🔒', live: false },
  { key: '3', name: 'Melee', icon: '🔒', live: false },
  { key: '4', name: 'Grenade', icon: '🔒', live: false },
];

export const ROUND_SECONDS = 90; // Rivals round ~1:30 (HUD 1:25/1:22 in frames)
export function formatTimer(sec) {
  const s = Math.max(0, Math.ceil(sec));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
// Timer state for the HUD pill: counts down, flags expiry exactly once
// per cycle so index.html can banner + restart it.
export function tickTimer(state, dt) {
  let left = state.left - Math.max(0, dt), expired = false;
  if (left <= 0) { left = ROUND_SECONDS; expired = true; }
  return { left, expired };
}
