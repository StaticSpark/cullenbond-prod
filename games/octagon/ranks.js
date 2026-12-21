// Octagon ranks — LOCAL-FIRST practice rating (staged 2026-12-18, leg B).
// Pure, dependency-free ES module: no DOM, no transport, no storage.
// index.html owns localStorage + UI; this file owns the math and rules.
//
// HONESTY CONTRACT (ideas/matchmaking-ranks.md §5/§7, Phase 0):
// There are no accounts and no server yet, and transport is a public MQTT
// relay anyone can spoof. So this rating is a LOCAL sticker on this device
// only: it is NOT a server ladder, NOT verified, NOT comparable between
// players, and must NEVER seed a future server rating (bot/practice results
// especially). Champion (top-10) can only come from a server ladder rank
// passed in by a future backend — tierFor() will not invent it locally.
// When accounts + a server land, the server recomputes Elo from agreed
// match results; this module's math carries over, the stored number doesn't.

export const START_ELO = 1000;          // = Silver III, room to fall to Bronze
export const PLACEMENT_MATCHES = 5;     // plan §5 (Rivals uses 10; population)
export const PLACEMENT_CAP = 1799;      // placements cap at Gold III (<1800)
export const MIN_ELO = 0;
export const MAX_ELO = 4000;
export const PARTY_MAX_GAP = 400;       // Rivals Season 4 party rule (plan §6)
export const LOCAL_SEASON = 'Local Season 0';

// 200-point divisions I->II->III, top tier no divisions (plan §5 table).
export const TIERS = [
  { name: 'Bronze',   icon: '🥉', color: '#cd7f32', floor: 0 },
  { name: 'Silver',   icon: '🥈', color: '#c0c8d4', floor: 600 },
  { name: 'Gold',     icon: '🥇', color: '#ffd21f', floor: 1200 },
  { name: 'Platinum', icon: '💠', color: '#5edecd', floor: 1800 },
  { name: 'Diamond',  icon: '💎', color: '#38bdf8', floor: 2400 },
  { name: 'Octagon',  icon: '⬢',  color: '#ff8fd8', floor: 3000 },
];
const ROMAN = ['I', 'II', 'III'];

export const clampElo = (e) =>
  Number.isFinite(e) ? Math.max(MIN_ELO, Math.min(MAX_ELO, Math.round(e))) : START_ELO;

// Textbook Elo expectation: 200 points up = ~76% favourite.
export function expectedScore(myElo, oppElo) {
  return 1 / (1 + Math.pow(10, (clampElo(oppElo) - clampElo(myElo)) / 400));
}

// K schedule (plan §5): placements settle fast, veterans move slowly,
// Diamond+ barely moves so the top of a small ladder is stable.
export function kFor(profile) {
  const p = profile || {};
  if ((p.placements || 0) < PLACEMENT_MATCHES) return 48;
  if (clampElo(p.elo) >= 2400) return 8;
  if (((p.wins || 0) + (p.losses || 0)) < 30) return 32;
  return 16;
}

// Signed Elo change for score 1 (win) / 0.5 (draw) / 0 (loss).
// Gap scales the payout: beating someone 200 up pays more than beating
// someone 200 down; losing to someone 200 down costs the same extra.
export function eloDelta(myElo, oppElo, score, k) {
  const s = score === 1 ? 1 : score === 0.5 ? 0.5 : 0;
  const kk = Number.isFinite(k) ? k : 32;
  return Math.round(kk * (s - expectedScore(myElo, oppElo)));
}

// Tier for a rating. During placements the player is Unranked (no tier
// shown, pips instead) no matter what the hidden number is. `ladderRank`
// is server-only input: pass a real top-10 ladder position to get
// Champion; omit it (all local play) and Champion is unreachable.
export function tierFor(elo, opts = {}) {
  const e = clampElo(elo);
  if (opts.placementsDone === false) {
    return { name: 'Unranked', division: '', label: 'Unranked', icon: '❔',
             color: '#9fb3c8', floor: null, nextFloor: null, progress: 0 };
  }
  if (Number.isFinite(opts.ladderRank) && opts.ladderRank >= 1 && opts.ladderRank <= 10 && e >= 3000) {
    return { name: 'Champion', division: '', label: 'Champion', icon: '👑',
             color: '#ffe14d', floor: 3000, nextFloor: null, progress: 1 };
  }
  let t = TIERS[0];
  for (const tier of TIERS) if (e >= tier.floor) t = tier;
  if (t.name === 'Octagon') {
    return { ...t, division: '', label: 'Octagon', nextFloor: null, progress: 1 };
  }
  const div = Math.min(2, Math.floor((e - t.floor) / 200));
  const floor = t.floor + div * 200;
  return { ...t, division: ROMAN[div], label: t.name + ' ' + ROMAN[div],
           floor, nextFloor: floor + 200, progress: (e - floor) / 200 };
}

export function makeProfile() {
  return { v: 1, season: LOCAL_SEASON, elo: START_ELO, peak: START_ELO,
           placements: 0, wins: 0, losses: 0, casual: 0, history: [] };
}

const cleanCount = (n) => (Number.isFinite(n) ? Math.max(0, Math.min(100000, Math.floor(n))) : 0);

// Validate an untrusted stored profile (localStorage is user-editable —
// another reason this number can never be a server ladder). Garbage in,
// fresh profile out; out-of-range values are clamped, never trusted raw.
export function cleanProfile(raw) {
  if (!raw || typeof raw !== 'object') return makeProfile();
  const p = makeProfile();
  p.elo = clampElo(raw.elo);
  p.peak = Math.max(p.elo, clampElo(raw.peak));
  p.placements = Math.min(PLACEMENT_MATCHES, cleanCount(raw.placements));
  p.wins = cleanCount(raw.wins); p.losses = cleanCount(raw.losses);
  p.casual = cleanCount(raw.casual);
  if (typeof raw.season === 'string' && raw.season) p.season = raw.season.slice(0, 32);
  if (Array.isArray(raw.history)) {
    p.history = raw.history.slice(-10).filter(h => h && typeof h === 'object').map(h => ({
      delta: Number.isFinite(h.delta) ? Math.max(-200, Math.min(200, Math.round(h.delta))) : 0,
      opp: clampElo(h.opp), win: h.win === true,
      kind: h.kind === 'human' ? 'human' : 'practice',
    }));
  }
  return p;
}

export const placementsDone = (p) => (p.placements || 0) >= PLACEMENT_MATCHES;

// Apply one LOCAL ranked result. Returns {profile, delta, placedNow, tier}
// with a NEW profile object (input untouched). Placement cap: the match
// that completes placements cannot land above Gold III (1799).
// kind: 'practice' (bot opponent, local only) | 'human' (queued peer,
// self-reported Elo over public MQTT — unverified, still local only).
export function applyResult(profile, { oppElo, score } = {}, kind = 'practice') {
  const p = cleanProfile(profile);
  const opp = clampElo(oppElo);
  const s = score === 1 ? 1 : score === 0.5 ? 0.5 : 0;
  const wasPlacing = !placementsDone(p);
  const delta = eloDelta(p.elo, opp, s, kFor(p));
  p.elo = clampElo(p.elo + delta);
  if (wasPlacing) {
    p.placements += 1;
    if (placementsDone(p)) p.elo = Math.min(p.elo, PLACEMENT_CAP);
  }
  if (s === 1) p.wins += 1; else if (s === 0) p.losses += 1;
  p.peak = Math.max(p.peak, p.elo);
  p.history = [...p.history, { delta, opp, win: s === 1, kind: kind === 'human' ? 'human' : 'practice' }].slice(-10);
  return { profile: p, delta, placedNow: wasPlacing && placementsDone(p),
           tier: tierFor(p.elo, { placementsDone: placementsDone(p) }) };
}

// Casual/family matches never move rating — they only count for the
// "5 casual matches before ranked opens" gate (plan §5 unlock gate).
export function applyCasual(profile) {
  const p = cleanProfile(profile);
  p.casual += 1;
  return p;
}
export const RANKED_UNLOCK_CASUAL = 5;
export const rankedUnlocked = (p) =>
  cleanCount(p && p.casual) >= RANKED_UNLOCK_CASUAL || cleanCount(p && p.placements) > 0;

// Party rule (plan §6, for ranked FFA later): members within 400 Elo.
export const partyGapOk = (a, b) => Math.abs(clampElo(a) - clampElo(b)) <= PARTY_MAX_GAP;

// Widening search band (plan §8): fair first, then anyone — a hard match
// now beats a fair match that never starts. null = anyone.
export function searchBand(waitSeconds) {
  const w = Number.isFinite(waitSeconds) ? Math.max(0, waitSeconds) : 0;
  if (w < 30) return 100;
  if (w < 60) return 200;
  if (w < 90) return 400;
  return null;
}
export const bandLabel = (waitSeconds) => {
  const b = searchBand(waitSeconds);
  return b === null ? 'searching anyone' : 'searching ±' + b + ' Elo';
};

// Season soft reset (plan §9): halfway back to 1000, never a hard wipe.
export const softResetElo = (elo) => clampElo(START_ELO + (clampElo(elo) - START_ELO) * 0.5);

// Practice-bot opponent rating: scaled to the player (nearest 100) so a
// solo local duel is always an even-ish match. Explicitly a practice
// dummy rating — it is shown in the HUD and never seeds anything.
export const practiceBotElo = (myElo) =>
  Math.max(600, Math.min(2800, Math.round(clampElo(myElo) / 100) * 100));
