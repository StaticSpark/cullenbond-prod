// Pure weapons / shield / match logic for Octagon leg B (2026-12-18).
// No DOM, no THREE — index.html adapts vectors to/from plain {x,y,z}.
// Tested by weapons.test.mjs (node weapons.test.mjs).
//
// Design lane (leg A verdict): Halo-3 "guns, grenades, melee" verbs +
// Rivals 4-slot loadout HUD. Numbers are Octagon's own, not Halo's:
// shield 70 + body 45 = 115 total, BR 3-round burst, 4 bursts kill.
// Polish leg balance: shotgun 15/pellet (point-blank blast = KO if all
// 8 land, 2 blasts mid, tickle far), pump 850ms, per-weapon draw times.

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---------- Shield + HP ----------
export const SHIELD_MAX = 70;
export const HP_MAX = 45;
export const TOTAL_MAX = SHIELD_MAX + HP_MAX; // 115
export const SHIELD_REGEN_DELAY = 5;    // s without damage before shield recharges
export const SHIELD_REGEN_RATE = 40;    // shield/s once recharging
export const HP_REGEN_DELAY = 10;       // s without damage before body heals
export const HP_REGEN_RATE = 9;         // hp/s

export function makeVitals() {
  return { shield: SHIELD_MAX, hp: HP_MAX, sinceDamage: 99, dead: false };
}
export const vitalsTotal = v => Math.max(0, v.shield) + Math.max(0, v.hp);

// Damage eats shield first, overflow spills to body. Mutates + returns
// {shieldLost, hpLost, shieldBroke, died}. Headshot on an UNSHIELDED
// target with a headshot weapon is an instant kill (Halo BR/sniper rule).
export function applyVitalsDamage(v, dmg, { headshot = false, headshotKill = false } = {}) {
  const out = { shieldLost: 0, hpLost: 0, shieldBroke: false, died: false };
  if (v.dead || !(dmg > 0)) return out;
  v.sinceDamage = 0;
  if (headshot && headshotKill && v.shield <= 0) {
    out.hpLost = v.hp; v.hp = 0; v.dead = true; out.died = true; return out;
  }
  const hadShield = v.shield > 0;
  out.shieldLost = Math.min(v.shield, dmg);
  v.shield -= out.shieldLost;
  const rest = dmg - out.shieldLost;
  out.hpLost = Math.min(v.hp, rest);
  v.hp -= out.hpLost;
  out.shieldBroke = hadShield && v.shield <= 0;
  if (v.hp <= 0) { v.hp = 0; v.dead = true; out.died = true; }
  return out;
}

// Regen tick. Any damage resets sinceDamage (in applyVitalsDamage), so
// there is no regen under fire. Shield first, then body.
export function tickVitals(v, dt) {
  if (v.dead || !(dt > 0)) return v;
  v.sinceDamage += dt;
  if (v.sinceDamage >= SHIELD_REGEN_DELAY && v.shield < SHIELD_MAX)
    v.shield = Math.min(SHIELD_MAX, v.shield + SHIELD_REGEN_RATE * dt);
  if (v.sinceDamage >= HP_REGEN_DELAY && v.hp < HP_MAX)
    v.hp = Math.min(HP_MAX, v.hp + HP_REGEN_RATE * dt);
  return v;
}

// ---------- Weapons (4 slots: 3 guns + melee) ----------
// slot 0 Primary BR · slot 1 Secondary Shotgun · slot 2 Sniper · slot 3 Melee
// Grenade is the utility verb (separate count), Rivals-style.
export const WEAPONS = [
  { id: 'br', name: 'Battle Rifle', slot: 0, kind: 'burst', burst: 3,
    mag: 36, reserve: 108, intraBurstMs: 65, burstCooldownMs: 380,
    reloadMs: 1400, drawMs: 280, pellets: 1, dmgClose: 10, dmgFar: 6, falloffStart: 30,
    falloffEnd: 80, spread: 0.006, adsSpread: 0.0015, zoomFov: 50,
    headshotKill: true, recoil: 0.008 },
  { id: 'shotgun', name: 'Shotgun', slot: 1, kind: 'pump', burst: 1,
    mag: 6, reserve: 24, intraBurstMs: 0, burstCooldownMs: 850,
    reloadMs: 2000, drawMs: 380, pellets: 8, dmgClose: 15, dmgFar: 1, falloffStart: 8,
    falloffEnd: 26, spread: 0.055, adsSpread: 0.04, zoomFov: 68,
    headshotKill: false, recoil: 0.03 },
  { id: 'sniper', name: 'Sniper', slot: 2, kind: 'bolt', burst: 1,
    mag: 4, reserve: 16, intraBurstMs: 0, burstCooldownMs: 1400,
    reloadMs: 2200, drawMs: 450, pellets: 1, dmgClose: 80, dmgFar: 80, falloffStart: 999,
    falloffEnd: 1000, spread: 0.02, adsSpread: 0.0004, zoomFov: 26,
    headshotKill: true, recoil: 0.045 },
  { id: 'fists', name: 'Fists', slot: 3, kind: 'melee', burst: 1,
    mag: Infinity, reserve: Infinity, intraBurstMs: 0, burstCooldownMs: 600,
    reloadMs: 0, drawMs: 180, pellets: 1, dmgClose: 70, dmgFar: 70, // = MELEE_DAMAGE below
    falloffStart: 999, falloffEnd: 1000, spread: 0, adsSpread: 0, zoomFov: 75,
    headshotKill: false, recoil: 0 },
];
export const weaponById = id => WEAPONS.find(w => w.id === id) || WEAPONS[0];

export function weaponDamage(w, dist) {
  if (!Number.isFinite(dist) || dist <= w.falloffStart) return w.dmgClose;
  if (dist >= w.falloffEnd) return w.dmgFar;
  const t = (dist - w.falloffStart) / (w.falloffEnd - w.falloffStart);
  return Math.round(w.dmgClose + (w.dmgFar - w.dmgClose) * t);
}

// Bursts-to-kill a full 115 vitals pool, all bullets landing (body shots).
export function burstsToKill(w, dist = 10) {
  const perBurst = weaponDamage(w, dist) * w.pellets * w.burst;
  return Math.ceil(TOTAL_MAX / perBurst);
}

// Loadout state: per-weapon ammo so swapping keeps each mag (Rivals/Halo
// swap is a decision, not a free reload).
export function makeLoadout() {
  return {
    active: 0,
    ammo: WEAPONS.map(w => w.mag),
    reserve: WEAPONS.map(w => w.reserve),
    grenades: GRENADE_MAX,
    burstLeft: 0,        // bullets still owed by the current burst
    nextShotAt: 0,       // ms timestamp gate (intra-burst + cooldown)
    reloadingUntil: 0,
    drawUntil: 0,        // swap draw gate (polish leg): no instant-swap fire
    meleeReadyAt: 0,
    grenadeReadyAt: 0,
  };
}
export const activeWeapon = lo => WEAPONS[lo.active];

// Swap cancels an in-flight burst/reload (no burst leaking across guns)
// and starts the new gun's draw: it cannot fire until drawMs elapses
// (Rivals/Halo swap is a decision, not an instant combo). `now` is
// optional for legacy callers/tests that swap outside a clock.
export function swapTo(lo, slot, now = null) {
  if (slot < 0 || slot >= WEAPONS.length || slot === lo.active) return false;
  lo.active = slot; lo.burstLeft = 0; lo.reloadingUntil = 0;
  lo.drawUntil = now === null ? 0 : now + WEAPONS[slot].drawMs;
  return true;
}
export function swapCycle(lo, dir = 1, now = null) {
  return swapTo(lo, (lo.active + dir + WEAPONS.length) % WEAPONS.length, now);
}

// Trigger pull. Returns how many bullets this pull starts (burst size,
// capped by mag). Caller fires bullet 1 now, then calls burstTick() as
// time passes for the rest. Semi discipline: holding the trigger does
// NOT auto-start the next burst — trigger must be re-pulled (Halo BR).
export function pullTrigger(lo, now) {
  const w = activeWeapon(lo);
  if (w.kind === 'melee') return 0;               // melee verb handles slot 3
  if (now < lo.nextShotAt || now < lo.reloadingUntil || now < (lo.drawUntil || 0) || lo.burstLeft > 0) return 0;
  if (lo.ammo[lo.active] <= 0) return 0;
  const n = Math.min(w.burst, lo.ammo[lo.active]);
  lo.burstLeft = n;
  lo.nextShotAt = now; // bullet 1 due now; schedule anchors here
  return n;
}
// Fire one owed bullet if its time has come. Returns true if a bullet
// left the barrel this call; schedules the next intra-burst bullet or
// the post-burst cooldown.
export function burstTick(lo, now) {
  const w = activeWeapon(lo);
  if (lo.burstLeft <= 0 || now < lo.nextShotAt) return false;
  lo.burstLeft--; lo.ammo[lo.active]--;
  // Anchor to the schedule, not `now`: a slow frame fires owed bullets
  // in a catch-up instead of stretching the burst (swiftshader-proven).
  lo.nextShotAt += (lo.burstLeft > 0 ? w.intraBurstMs : w.burstCooldownMs);
  return true;
}
export function startReload(lo, now) {
  const w = activeWeapon(lo);
  if (w.kind === 'melee' || lo.ammo[lo.active] >= w.mag) return false;
  if (lo.reserve[lo.active] <= 0 || now < lo.reloadingUntil) return false;
  lo.burstLeft = 0;
  lo.reloadingUntil = now + w.reloadMs;
  return true;
}
export function finishReloadIfDue(lo, now) {
  if (!lo.reloadingUntil || now < lo.reloadingUntil) return false;
  const w = activeWeapon(lo);
  const take = Math.min(w.mag - lo.ammo[lo.active], lo.reserve[lo.active]);
  lo.ammo[lo.active] += take; lo.reserve[lo.active] -= take;
  lo.reloadingUntil = 0;
  return true;
}
export function refillLoadout(lo) { // respawn / round reset
  const fresh = makeLoadout();
  lo.ammo = fresh.ammo; lo.reserve = fresh.reserve; lo.grenades = fresh.grenades;
  lo.burstLeft = 0; lo.reloadingUntil = 0; lo.nextShotAt = 0; lo.drawUntil = 0;
  return lo;
}

// ---------- Grenade (frag: bounce, fuse after first bounce) ----------
export const GRENADE_MAX = 2;
export const GRENADE_COOLDOWN_MS = 700;
export const GRENADE_FUSE_AFTER_BOUNCE = 0.9; // s
export const GRENADE_FUSE_MAX = 2.6;          // s, airburst cap
export const GRENADE_RADIUS = 9;
export const GRENADE_DMG_CENTER = 90;         // strips shield + bites body
export const GRENADE_DMG_EDGE = 10;
export const GRENADE_GRAVITY = 55;            // studs/s^2, floatier than player
export const GRENADE_THROW_SPEED = 34;
export const GRENADE_BOUNCE = 0.45;           // velocity kept per bounce

export function grenadeDamage(dist) {
  if (!Number.isFinite(dist) || dist >= GRENADE_RADIUS) return 0;
  const t = clamp(dist / GRENADE_RADIUS, 0, 1);
  return Math.round(GRENADE_DMG_CENTER + (GRENADE_DMG_EDGE - GRENADE_DMG_CENTER) * t);
}
export function makeGrenade(origin, dir, owner = 'player') {
  const dl = Math.hypot(dir.x, dir.y, dir.z) || 1;
  return {
    pos: { ...origin },
    vel: { x: dir.x / dl * GRENADE_THROW_SPEED,
           y: dir.y / dl * GRENADE_THROW_SPEED + 6,   // slight lob
           z: dir.z / dl * GRENADE_THROW_SPEED },
    age: 0, bouncedAt: null, owner, exploded: false,
  };
}
// Step physics; floorY is the deck height under the grenade (caller
// supplies from collision support height). Returns 'explode' when due.
export function stepGrenade(g, dt, floorY = -5.5) {
  if (g.exploded) return 'explode';
  g.age += dt;
  g.vel.y -= GRENADE_GRAVITY * dt;
  g.pos.x += g.vel.x * dt; g.pos.y += g.vel.y * dt; g.pos.z += g.vel.z * dt;
  const r = 0.35;
  if (g.pos.y < floorY + r && g.vel.y < 0) {
    g.pos.y = floorY + r;
    g.vel.y = -g.vel.y * GRENADE_BOUNCE;
    g.vel.x *= 0.72; g.vel.z *= 0.72;         // ground friction
    if (Math.abs(g.vel.y) < 2.5) g.vel.y = 0; // settle, don't jitter
    if (g.bouncedAt === null) g.bouncedAt = g.age;
  }
  const fuseDue = g.bouncedAt !== null && g.age - g.bouncedAt >= GRENADE_FUSE_AFTER_BOUNCE;
  if (fuseDue || g.age >= GRENADE_FUSE_MAX) { g.exploded = true; return 'explode'; }
  return 'flying';
}
export function throwGrenade(lo, now) {
  if (lo.grenades <= 0 || now < lo.grenadeReadyAt) return false;
  lo.grenades--; lo.grenadeReadyAt = now + GRENADE_COOLDOWN_MS;
  return true;
}

// ---------- Melee ----------
export const MELEE_DAMAGE = 70;        // strips a full shield, 2 hits kill
export const MELEE_RANGE = 3.4;        // studs, center to center
export const MELEE_LUNGE_RANGE = 5.6;  // lunge closes to MELEE_RANGE
export const MELEE_COOLDOWN_MS = 600;
export const BOT_MELEE_DAMAGE = 40;    // bots hit softer (family fairness)

// attacker {pos, facing:{x,z}}, target {pos, facing:{x,z}}
// Returns {hit, lunge (studs to dash), backHit, damage}.
export function meleeCheck(attacker, target) {
  const dx = target.pos.x - attacker.pos.x, dz = target.pos.z - attacker.pos.z;
  const dist = Math.hypot(dx, dz);
  const miss = { hit: false, lunge: 0, backHit: false, damage: 0, dist };
  if (dist > MELEE_LUNGE_RANGE || dist === 0) return miss;
  const dotAim = (dx / dist) * attacker.facing.x + (dz / dist) * attacker.facing.z;
  if (dotAim < 0.45) return miss;                       // must roughly face them
  // Back hit: attacker behind target (target facing away from attacker).
  const dotBack = (dx / dist) * target.facing.x + (dz / dist) * target.facing.z;
  const backHit = dotBack > 0.55;
  return {
    hit: true,
    lunge: Math.max(0, dist - MELEE_RANGE * 0.8),
    backHit,
    damage: backHit ? TOTAL_MAX : MELEE_DAMAGE,        // assassination
    dist,
  };
}
export function meleeSwing(lo, now) {
  if (now < lo.meleeReadyAt) return false;
  lo.meleeReadyAt = now + MELEE_COOLDOWN_MS;
  return true;
}

// ---------- Match: duel first-to-5 rounds vs FFA first-to-10 KOs ----------
export const DUEL_ROUND_TARGET = 5;    // Rivals duel format
export const FFA_KO_TARGET = 10;       // existing Octagon FFA (combat.js KO_TARGET)

export function makeMatch(mode = 'ffa') {
  return { mode, roundWins: {}, kos: {}, round: 1, over: false, winner: null };
}
// Record a KO of `victim` by `killer` (killer may be null = ring-out).
// Duel: a KO ends the round — caller resets positions/vitals/loadouts.
// FFA: KOs accumulate, no round reset, first to 10 wins.
// Returns {roundWinner, matchWinner} (either may be null).
export function recordKO(match, killer, victim) {
  const out = { roundWinner: null, matchWinner: null };
  if (match.over || !killer || killer === victim) return out;
  match.kos[killer] = (match.kos[killer] || 0) + 1;
  if (match.mode === 'duel') {
    match.roundWins[killer] = (match.roundWins[killer] || 0) + 1;
    out.roundWinner = killer;
    if (match.roundWins[killer] >= DUEL_ROUND_TARGET) {
      match.over = true; match.winner = killer; out.matchWinner = killer;
    } else match.round++;
  } else if (match.kos[killer] >= FFA_KO_TARGET) {
    match.over = true; match.winner = killer; out.matchWinner = killer;
  }
  return out;
}

// ---------- Controls (single source for HUD help + README table) ----------
export const CONTROLS = [
  ['Shoot', 'Left click (hold = re-pull per burst)', 'RT', 'FIRE button'],
  ['Aim / scope', 'Right click (hold)', 'LT (hold)', 'ADS toggle'],
  ['Swap weapon', '1–4 · Q · mouse wheel', 'Y · D-pad ◀ ▶', 'SWAP button'],
  ['Grenade', 'G', 'LB', 'NADE button'],
  ['Melee', 'F (or V)', 'RB', 'MELEE button'],
  ['Reload', 'R', 'X', 'auto on empty'],
  ['Jump', 'Space', 'A', 'JUMP button'],
  ['Slide', 'C (while moving)', 'B', '—'],
  ['Sprint', 'Shift', 'L3 (left-stick click)', 'stick pushed to edge'],
  ['Move / look', 'WASD / mouse', 'Left / right stick', 'Left drag / right drag'],
  ['Switch map', '— (menu)', 'Back/View', '— (menu)'],
  ['Chat / mute', 'Enter / M', '—', 'chat box'],
];
