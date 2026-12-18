// Pure combat math for browser Octagon: gunfeel, bot fire, aim assist.
// No DOM, no THREE — index.html adapts vectors to/from plain {x,y,z}.
// Tested by combat.test.mjs (node combat.test.mjs).

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Battle-rifle damage: 25 up close (2 hits KO a 50hp bot), falling off
// to 12 at long range so cross-map spam tickles instead of deleting.
export function damageForDistance(d) {
  if (!Number.isFinite(d) || d <= 18) return 25;
  if (d >= 60) return 12;
  return Math.round(25 - (d - 18) * (13 / 42));
}

// Recoil: each shot adds kick (radians of pitch-up); recovery is
// exponential so the gun settles fast but never snaps.
export const RECOIL_PER_SHOT = 0.011;
export function recoverRecoil(recoil, dt) {
  return recoil * Math.exp(-9 * Math.max(0, dt));
}

// Hip-fire bloom: spread (radians) grows while holding the trigger,
// ADS (aiming down sights) is near-pinpoint.
export function spreadFor({ ads = false, bloom = 0, moving = false } = {}) {
  if (ads) return 0.0015;
  return 0.004 + clamp(bloom, 0, 1) * 0.02 + (moving ? 0.004 : 0);
}
export function bloomAfterShot(bloom) { return clamp(bloom + 0.22, 0, 1); }
export function recoverBloom(bloom, dt) { return clamp(bloom - dt * 2.4, 0, 1); }

// Bot accuracy: angular spread (radians, 1-sigma-ish). Standing still in
// the open gets punished; sprinting/sliding makes you hard to track.
export function botSpread(dist, playerSpeed = 0) {
  const base = 0.028 + clamp(dist, 0, 70) * 0.0006;
  return base + clamp(playerSpeed, 0, 36) * 0.0016;
}
export const BOT_DAMAGE = 7;
export const BOT_FIRE_MIN = 1.5;   // seconds between shots, per bot
export const BOT_FIRE_MAX = 2.7;
export function botFireInterval(rand = Math.random) {
  return BOT_FIRE_MIN + rand() * (BOT_FIRE_MAX - BOT_FIRE_MIN);
}

// Ray vs sphere: returns distance t along the ray, or null.
// origin/dir/center are {x,y,z}; dir need not be normalized.
export function raySphereHit(origin, dir, center, radius) {
  const ox = origin.x - center.x, oy = origin.y - center.y, oz = origin.z - center.z;
  const a = dir.x * dir.x + dir.y * dir.y + dir.z * dir.z;
  if (a === 0) return null;
  const b = 2 * (ox * dir.x + oy * dir.y + oz * dir.z);
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 ? t : null;
}

// Controller aim assist: pick the target center closest to the crosshair
// ray within maxAngle radians; returns its index or -1. Mouse gets none.
export function pickAimAssist(origin, dir, centers, maxAngle = 0.045) {
  const dl = Math.hypot(dir.x, dir.y, dir.z) || 1;
  let best = -1, bestAngle = maxAngle;
  centers.forEach((c, i) => {
    const vx = c.x - origin.x, vy = c.y - origin.y, vz = c.z - origin.z;
    const vl = Math.hypot(vx, vy, vz);
    if (!vl || vl > 90) return;
    const cos = clamp((vx * dir.x + vy * dir.y + vz * dir.z) / (vl * dl), -1, 1);
    const angle = Math.acos(cos);
    if (angle < bestAngle) { bestAngle = angle; best = i; }
  });
  return best;
}

// Slide: burst speed that decays over the slide; camera dips with it.
export const SLIDE_TIME = 0.55;
export function slideSpeed(t01) { // t01: 0 at slide start, 1 at end
  return 34 - clamp(t01, 0, 1) * 14; // 34 -> 20 studs/s
}
export function slideDip(t01) {
  return Math.sin(clamp(t01, 0, 1) * Math.PI) * 1.15; // eye-height dip
}

// Match: first to KO_TARGET wins the round.
export const KO_TARGET = 10;
export function matchWon(ko) { return ko >= KO_TARGET; }
