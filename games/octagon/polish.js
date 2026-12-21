// Pure feel/polish logic for Octagon polish leg (2026-12-18).
// No DOM, no THREE — index.html adapts. Tested by polish.test.mjs.
// Rivals/Halo bar: readable hit feedback, weapon draw discipline,
// viewmodel motion, dynamic crosshair, damage direction, killfeed.

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const lerp = (a, b, t) => a + (b - a) * clamp(t, 0, 1);

// ---------- Hit feedback ----------
// Priority: KO > headshot > shield-break > plain hit. Each reads at a
// glance (color + label in index.html), Halo shield-pop included.
export function hitmarkerKind({ ko = false, headshot = false, shieldBroke = false } = {}) {
  if (ko) return 'ko';
  if (headshot) return 'headshot';
  if (shieldBroke) return 'shieldbreak';
  return 'hit';
}
export const HITMARKER_STYLE = {
  hit:         { color: '#ffffff', label: '',            scale: 1.0, ms: 450 },
  shieldbreak: { color: '#38e1ff', label: 'SHIELD DOWN', scale: 1.25, ms: 750 },
  headshot:    { color: '#ffd21f', label: 'HEADSHOT',    scale: 1.35, ms: 800 },
  ko:          { color: '#ff4455', label: 'KO!',         scale: 1.6, ms: 1000 },
};

// Damage numbers stack: pellets/burst bullets inside the window add into
// one growing number instead of overwriting each other (shotgun read).
export const DMG_STACK_WINDOW_MS = 650;
export function makeDmgStack() { return { total: 0, hits: 0, until: 0, kind: 'hit' }; }
export function stackDamage(stack, dmg, now, kind = 'hit') {
  if (!(dmg > 0) && kind !== 'ko') return stack;
  if (now > stack.until) { stack.total = 0; stack.hits = 0; stack.kind = 'hit'; }
  stack.total += Math.max(0, Math.round(dmg));
  stack.hits++;
  stack.until = now + DMG_STACK_WINDOW_MS;
  // Kind only escalates inside a stack (hit -> shieldbreak -> headshot -> ko).
  const rank = { hit: 0, shieldbreak: 1, headshot: 2, ko: 3 };
  if ((rank[kind] ?? 0) >= (rank[stack.kind] ?? 0)) stack.kind = kind;
  return stack;
}
export const dmgStackLive = (stack, now) => now <= stack.until && stack.total > 0;

// Hit pitch rises with stacked damage so a burst *sounds* like it lands.
export function hitPitch(totalDmg) {
  return Math.round(1150 + clamp(totalDmg, 0, 120) * 6); // 1150..1870 Hz
}

// ---------- Crosshair ----------
// Gap in px: tight ADS, opens with bloom + movement + shotgun spread.
// Sniper hip-fire is deliberately wide (no-scope tax, Rivals/Halo lane).
export function crosshairGap({ spread = 0.006, bloom = 0, ads = false, speed = 0 } = {}) {
  const base = ads ? 3 : 7;
  return Math.round(clamp(base + spread * 900 + bloom * 26 + (speed > 4 ? 4 : 0), 3, 42));
}

// ---------- Damage direction ----------
// Angle (deg, 0 = ahead, + = to the right) of an attacker relative to
// where the player faces; index.html rotates the arc indicator by it.
export function damageDirectionDeg(playerPos, yaw, attackerPos) {
  if (!playerPos || !attackerPos) return 0;
  const dx = attackerPos.x - playerPos.x, dz = attackerPos.z - playerPos.z;
  if (dx === 0 && dz === 0) return 0;
  // Facing vector for yaw: (-sin yaw, -cos yaw). World angle of attacker
  // in the same convention, then relative + wrapped to (-180, 180].
  const world = Math.atan2(-dx, -dz);
  let rel = world - yaw;
  while (rel > Math.PI) rel -= 2 * Math.PI;
  while (rel <= -Math.PI) rel += 2 * Math.PI;
  return Math.round(-rel * 180 / Math.PI) + 0; // +0 kills -0
}

// ---------- Viewmodel pose ----------
// Offsets added to the hip/ADS anchor. bobPhase advances with distance
// walked; sway lags look velocity; landDip/spring from landing;
// swapT 0..1 raise-in; reloadT 0..1 dip+tilt; sprint lowers the gun.
export function viewmodelPose({
  bobPhase = 0, moveAmt = 0, ads = false, swayX = 0, swayY = 0,
  landDip = 0, swapT = 1, reloadT = 0, sprinting = false, kick = 0,
} = {}) {
  const bobAmp = (ads ? 0.15 : 1) * clamp(moveAmt, 0, 1);
  const swapDip = (1 - clamp(swapT, 0, 1)) ** 2;       // ease-out raise
  const reloadDip = Math.sin(clamp(reloadT, 0, 1) * Math.PI);
  return {
    x: Math.sin(bobPhase) * 0.018 * bobAmp + clamp(swayX, -0.09, 0.09) * (ads ? 0.3 : 1),
    y: -Math.abs(Math.cos(bobPhase)) * 0.016 * bobAmp
       + clamp(swayY, -0.07, 0.07) * (ads ? 0.3 : 1)
       - clamp(landDip, 0, 1) * 0.09
       - swapDip * 0.34
       - reloadDip * 0.13
       - (sprinting && !ads ? 0.07 : 0),
    z: clamp(kick, 0, 1) * 0.11 + swapDip * 0.12,
    rotX: clamp(kick, 0, 1) * 0.09 + swapDip * 0.85 + reloadDip * 0.55
          - clamp(landDip, 0, 1) * 0.22 + (sprinting && !ads ? 0.28 : 0),
    rotZ: Math.sin(bobPhase) * 0.012 * bobAmp + reloadDip * 0.38
          + clamp(swayX, -0.09, 0.09) * 0.5,
  };
}
// Landing spring: dip amount decays; fall speed sets the depth.
export const landDipFor = fallSpeed => clamp((fallSpeed - 6) / 26, 0, 1);
export const decayDip = (dip, dt) => Math.max(0, dip - dt * 3.2);

// ---------- HUD state helpers ----------
export function ammoState(ammo, mag) {
  if (!Number.isFinite(mag)) return 'ok';        // fists
  if (ammo <= 0) return 'empty';
  if (ammo <= Math.max(1, Math.ceil(mag * 0.25))) return 'low';
  return 'ok';
}
export function reloadProgress(startedAt, until, now) {
  if (!until || until <= startedAt) return 0;
  return clamp((now - startedAt) / (until - startedAt), 0, 1);
}
// Shield bar state for pulse/flash: recharging only after the delay.
export function shieldState(shield, max, sinceDamage, delay = 5) {
  if (shield >= max) return 'full';
  if (shield <= 0) return sinceDamage >= delay ? 'recharging' : 'down';
  return sinceDamage >= delay ? 'recharging' : 'damaged';
}

// ---------- Killfeed ----------
export const KILLFEED_MAX = 4, KILLFEED_MS = 4200;
export function pushKillfeed(feed, text, now) {
  feed.push({ text: String(text).slice(0, 80), until: now + KILLFEED_MS });
  while (feed.length > KILLFEED_MAX) feed.shift();
  return feed;
}
export function pruneKillfeed(feed, now) {
  for (let i = feed.length - 1; i >= 0; i--) if (now > feed[i].until) feed.splice(i, 1);
  return feed;
}

// ---------- Settings (menu sliders, persisted by index.html) ----------
export const SETTINGS_DEFAULTS = { sensitivity: 1, fov: 75 };
export function cleanSettings(raw = {}) {
  return {
    sensitivity: clamp(Number(raw.sensitivity) || 1, 0.3, 2.5),
    fov: Math.round(clamp(Number(raw.fov) || 75, 65, 105)),
  };
}
