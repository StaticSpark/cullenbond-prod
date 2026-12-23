// collision.js — player-vs-boxes collision for the Octagon browser FPS.
// Pure, dependency-free ES module. No THREE import: plain numbers in/out.
//
// Model: the player is an axis-aligned square prism in XZ (half-extent
// `radius`, default 0.9) spanning feet..head in Y, where
//   feet = pos.y - eyeHeight   (default eyeHeight 4.5, pos is the eye)
//   head = pos.y + headClearance (default 0.5)
// 1 world unit = 1 Roblox stud (octagon.json is exported in studs), so the
// player is 5 studs tall like a classic Roblox avatar. See DIMS below.
// Colliders are boxes rotated about Y only (OBB in XZ via SAT, AABB in Y),
// matching box([x,y,z],[sx,sy,sz],color,ry) in index.html. Include the
// arena floor box as a collider: landing/standing on it then just works,
// and box tops become standable platforms.
//
// Movement is axis-separated (X, then Z, then Y) with each axis clamped to
// exact contact by bisection, so walls block one axis and the other keeps
// sliding — no sticking. The delta is substepped internally so no axis
// moves more than `maxStep` (default 0.1) per substep: at speed 16 and
// dt=0.05 (delta 0.8) that is 8 substeps, and tunneling through even a
// zero-thickness wall is impossible for a 1.2-wide player.
//
// Usage (integrator):
//   import { makeCollider, moveAndCollide, supportHeightAt } from './collision.js';
//   // in box():  colliders.push(makeCollider(p, s, ry));
//   // per frame, replacing the pos.x/pos.z/pos.y updates:
//   if (grounded && jumpBuffer > 0) { velY = DIMS.JUMP_VELOCITY; grounded = false; }
//   velY -= DIMS.GRAVITY * dt;
//   const wasGrounded = grounded;
//   const r = moveAndCollide(pos,
//     { x: (mx*cos + mz*sin) * sp, y: velY * dt, z: (-mx*sin + mz*cos) * sp },
//     colliders, { bounds: 35, stepHeight: 0.65, grounded });
//   pos.set(r.pos.x, r.pos.y, r.pos.z);
//   grounded = r.grounded;
//   if (r.hitUp && velY > 0) velY = 0;                 // head bump
//   if (r.hitDown && tramp && !wasGrounded) velY = DIMS.TRAMPOLINE_VELOCITY;
//   else if (grounded) velY = 0;
//   // r.supportY = Y of the surface under the feet (box top / floor), or null.
//   // supportHeightAt(pos.x, pos.z, pos.y - 3, colliders, -5.5) gives the
//   // same for ground/trampoline checks outside a move.
//
// Notes:
// - `pos`/`delta` may be {x,y,z} (a THREE.Vector3 works as input) or
//   [x,y,z]; r.pos comes back in the same shape as the input pos.
// - stepHeight (default 0 = off) lets a grounded player walk up ledges up
//   to that height (0.65 clears the 0.6-high trampoline pad) if there is
//   headroom. Pass the previous frame's `grounded` in opts.
// - If the player starts a move already overlapping a box (spawn inside
//   geometry), they are first pushed out along the smallest penetration.
// - Raw {center,size,ry} / {p,s,ry} objects are accepted in the colliders
//   array too, but makeCollider() once at build time is cheaper.

// Reference dimensions (1 unit = 1 stud). Roblox defaults: classic avatar
// ~5 studs tall, WalkSpeed 16 studs/s, JumpPower 50, Gravity 196.2
// studs/s^2 (jump apex 50^2/(2*196.2) = 6.37 studs, airtime 0.51s),
// camera FieldOfView 70 vertical (Rivals players commonly run 95-120).
// Sprint 24 = 1.5x walk (Rivals slide/slide-jump is ~1.3-1.6x base).
// Trampoline 85 -> apex 18.4 studs over the pad (full-map vantage, per
// Rivals Splash); water 40 -> apex 4.1 studs (the "very weak trampoline").
export const DIMS = {
  PLAYER_HEIGHT: 5,
  EYE_HEIGHT: 4.5,
  HEAD_CLEARANCE: 0.5,
  RADIUS: 0.9,
  WALK_SPEED: 16,
  SPRINT_SPEED: 24,
  GRAVITY: 140,          // backlog18 Halo hang time (was 196.2)
  JUMP_VELOCITY: 42,     // apex 42^2/280 = 6.3 studs, same height, airtime .51s -> .60s
  TRAMPOLINE_VELOCITY: 72, // scaled sqrt(140/196) so bounce apex unchanged
  WATER_BOUNCE_VELOCITY: 34,
  STEP_HEIGHT: 1.0,
  FOV: 90,
  BOT_HEIGHT: 5,
  BOT_SPEED: 11,
};

export const DEFAULTS = {
  radius: DIMS.RADIUS,             // player half-extent in XZ
  eyeHeight: DIMS.EYE_HEIGHT,      // feet = pos.y - eyeHeight
  headClearance: DIMS.HEAD_CLEARANCE, // head = pos.y + headClearance
  maxStep: 0.1,       // max per-substep axis movement (anti-tunneling)
  stepHeight: 0,      // walk-up ledge height when grounded (0 = off)
  snapDown: 0.05,     // stick to ground over drops <= this while grounded
  bounds: null,       // null | number (±n in X/Z) | {minX,maxX,minZ,maxZ}
  grounded: false,    // previous frame's grounded (enables step-up)
};

const EPS = 1e-4;
const v3 = v => Array.isArray(v) ? { x: v[0], y: v[1], z: v[2] } : v;

// center/size: [x,y,z] or {x,y,z}. ry: rotation about Y, THREE convention.
export function makeCollider(center, size, ry = 0) {
  const c = v3(center), s = v3(size);
  const hx = Math.abs(s.x) / 2, hy = Math.abs(s.y) / 2, hz = Math.abs(s.z) / 2;
  const cos = Math.cos(ry), sin = Math.sin(ry);
  return {
    isCollider: true,
    cx: c.x, cy: c.y, cz: c.z, hx, hy, hz, ry, cos, sin,
    minY: c.y - hy, maxY: c.y + hy,
    // world-AABB half-extents in XZ, for broadphase rejection
    ex: Math.abs(cos) * hx + Math.abs(sin) * hz,
    ez: Math.abs(sin) * hx + Math.abs(cos) * hz,
  };
}

const ensure = c => c.isCollider ? c
  : makeCollider(c.center ?? c.p, c.size ?? c.s, c.ry ?? c.rotationY ?? 0);

// Smallest SAT penetration of the player square (center x,z, half-extent r)
// against collider c in XZ, plus the axis it occurs on (pointing from the
// collider center toward the player). minPen > 0 means the footprints
// overlap; <= 0 means separated (magnitude = gap along the best axis).
function satMinPen(c, x, z, r) {
  const dx = x - c.cx, dz = z - c.cz;
  if (Math.abs(dx) > c.ex + r || Math.abs(dz) > c.ez + r)
    return { pen: -Infinity, ax: 1, az: 0 };
  // Axes: world X, world Z, box local X (cos,-sin), box local Z (sin,cos).
  let best = { pen: Infinity, ax: 1, az: 0 };
  for (const [ax, az] of [[1, 0], [0, 1], [c.cos, -c.sin], [c.sin, c.cos]]) {
    const dist = dx * ax + dz * az;
    const rad = r * (Math.abs(ax) + Math.abs(az))
      + c.hx * Math.abs(ax * c.cos - az * c.sin)
      + c.hz * Math.abs(ax * c.sin + az * c.cos);
    const pen = rad - Math.abs(dist);
    if (pen < best.pen) {
      const s = dist < 0 ? -1 : 1;
      best = { pen, ax: ax * s, az: az * s };
    }
    if (pen <= EPS) break; // separated on this axis; no need to check more
  }
  return best;
}

const yOverlaps = (c, feet, head) => feet < c.maxY - EPS && head > c.minY + EPS;

// Does the player at eye position (x,y,z) overlap any collider?
export function collidesAt(pos, colliders, opts = {}) {
  const o = { ...DEFAULTS, ...opts }, p = v3(pos);
  const feet = p.y - o.eyeHeight, head = p.y + o.headClearance;
  return colliders.some(raw => {
    const c = ensure(raw);
    return yOverlaps(c, feet, head) && satMinPen(c, p.x, p.z, o.radius).pen > EPS;
  });
}

// Highest collider top at or below feetY (+0.02 tolerance) under the player
// footprint at (x,z), or `fallback` (default null) if there is none.
// opts.radius overrides the footprint half-extent (0 = center point only).
export function supportHeightAt(x, z, feetY, colliders, fallback = null, opts = {}) {
  if (fallback && typeof fallback === 'object') { opts = fallback; fallback = null; }
  const r = opts.radius ?? DEFAULTS.radius;
  let best = null;
  for (const raw of colliders) {
    const c = ensure(raw);
    if (c.maxY > feetY + 0.02 || (best !== null && c.maxY <= best)) continue;
    if (satMinPen(c, x, z, r).pen > -EPS) best = c.maxY;
  }
  return best === null ? fallback : best;
}

// Push an overlapping player out along the smallest penetration (up onto a
// top, down under a ceiling, or sideways out of a wall). Mutates p.
function depenetrate(p, cols, o) {
  for (let iter = 0; iter < 8; iter++) {
    const feet = p.y - o.eyeHeight, head = p.y + o.headClearance;
    let moved = false;
    for (const c of cols) {
      if (!yOverlaps(c, feet, head)) continue;
      const sat = satMinPen(c, p.x, p.z, o.radius);
      if (sat.pen <= EPS) continue;
      const up = c.maxY - feet, down = head - c.minY;
      if (up <= down && up <= sat.pen) p.y += up + EPS;
      else if (down <= sat.pen) p.y -= down + EPS;
      else { p.x += sat.ax * (sat.pen + EPS); p.z += sat.az * (sat.pen + EPS); }
      moved = true;
      break; // recompute feet/head against the next collider
    }
    if (!moved) return;
  }
}

// Move the player by delta, resolving collisions axis by axis.
// Returns { pos, applied:{x,y,z}, hitX, hitZ, hitUp, hitDown, grounded,
//           supportY, steppedUp }.
export function moveAndCollide(pos, delta, colliders, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const cols = colliders.map(ensure);
  const start = v3(pos), d = v3(delta);
  const p = { x: start.x, y: start.y, z: start.z };
  const res = {
    hitX: false, hitZ: false, hitUp: false, hitDown: false,
    grounded: false, supportY: null, steppedUp: false,
  };

  depenetrate(p, cols, o);
  const startSupport = supportHeightAt(p.x, p.z, p.y - o.eyeHeight, cols, null, o);
  let groundedNow = o.grounded || (d.y <= 0 && startSupport !== null
    && (p.y - o.eyeHeight) - startSupport <= 0.05);

  const hits = (x, y, z) => {
    const feet = y - o.eyeHeight, head = y + o.headClearance;
    return cols.some(c => yOverlaps(c, feet, head)
      && satMinPen(c, x, z, o.radius).pen > EPS);
  };

  // Try to step up onto a low ledge blocking an XZ move. Returns true if
  // the player was placed at (nx, liftedY, nz).
  const tryStepUp = (nx, nz) => {
    if (o.stepHeight <= 0 || !groundedNow || d.y > 0) return false;
    const feet = p.y - o.eyeHeight, head = p.y + o.headClearance;
    const lifts = [];
    for (const c of cols) {
      const lift = c.maxY - feet;
      if (lift > EPS && lift <= o.stepHeight && yOverlaps(c, feet, head)
          && satMinPen(c, nx, nz, o.radius).pen > EPS) lifts.push(lift);
    }
    lifts.sort((a, b) => a - b);
    for (const lift of lifts) {
      if (!hits(nx, p.y + lift, nz)) {
        p.x = nx; p.z = nz; p.y += lift;
        res.steppedUp = true; groundedNow = true;
        return true;
      }
    }
    return false;
  };

  // Move one axis by `amt`, clamped to exact contact on collision.
  const moveAxis = (axis, amt) => {
    if (amt === 0) return;
    const from = p[axis];
    const at = t => axis === 'x' ? hits(from + amt * t, p.y, p.z)
      : axis === 'z' ? hits(p.x, p.y, from + amt * t)
      : hits(p.x, from + amt * t, p.z);
    if (!at(1)) { p[axis] = from + amt; return; }
    if (axis !== 'y' && tryStepUp(axis === 'x' ? from + amt : p.x,
                                  axis === 'z' ? from + amt : p.z)) return;
    // Bisect for the largest non-colliding fraction (start is clear:
    // depenetrated, and every accepted position is collision-free).
    let lo = 0, hi = 1;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      if (at(mid)) hi = mid; else lo = mid;
    }
    p[axis] = from + amt * lo;
    if (axis === 'x') res.hitX = true;
    else if (axis === 'z') res.hitZ = true;
    else if (amt > 0) res.hitUp = true;
    else { res.hitDown = true; groundedNow = true; }
  };

  const clampBounds = () => {
    if (o.bounds == null) return;
    const b = typeof o.bounds === 'number'
      ? { minX: -o.bounds, maxX: o.bounds, minZ: -o.bounds, maxZ: o.bounds }
      : o.bounds;
    const cx = Math.max(b.minX ?? -Infinity, Math.min(b.maxX ?? Infinity, p.x));
    const cz = Math.max(b.minZ ?? -Infinity, Math.min(b.maxZ ?? Infinity, p.z));
    if (cx !== p.x) { p.x = cx; res.hitX = true; }
    if (cz !== p.z) { p.z = cz; res.hitZ = true; }
  };

  const n = Math.max(1, Math.min(256,
    Math.ceil(Math.max(Math.abs(d.x), Math.abs(d.y), Math.abs(d.z)) / o.maxStep)));
  for (let i = 0; i < n; i++) {
    moveAxis('x', d.x / n);
    moveAxis('z', d.z / n);
    clampBounds();
    moveAxis('y', d.y / n);
  }

  // Ground state: landed this move, or resting on a support while not
  // moving up. Snap down over tiny drops so walking stays glued.
  let feet = p.y - o.eyeHeight;
  res.supportY = supportHeightAt(p.x, p.z, feet, cols, null, o);
  if (d.y <= 0 && res.supportY !== null && feet - res.supportY <= o.snapDown) {
    p.y += res.supportY - feet; feet = res.supportY; // snap onto the surface
    res.grounded = true;
  }
  if (res.hitDown) res.grounded = true;
  if (res.grounded && res.supportY === null)
    res.supportY = supportHeightAt(p.x, p.z, feet, cols, null, o);

  res.applied = { x: p.x - start.x, y: p.y - start.y, z: p.z - start.z };
  res.pos = Array.isArray(pos) ? [p.x, p.y, p.z] : p;
  return res;
}
