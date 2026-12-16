// Darts credits — pure wallet logic, shared verbatim by the app
// (src/credits.js) and the website (credits.js). Keep the two copies
// identical; both test suites run against their own copy.
//
// Model (Cullen, 2026-12-16, launch Dec 17):
//   - Join (18+ age gate + terms) grants 200 free credits, once.
//   - A match costs 25 credits (= 25c at 1 credit = 1 cent).
//   - The match winner plays the next game free AND spins the wheel
//     for bonus credits.
//   - Credits are sold in packs. MOCK purchases only for now — no real
//     money moves anywhere in this code. Real sales are App Store
//     consumable IAP later (see CREDITS_IAP.md).
//   - NO cashout, ever: credits have no cash value, cannot be
//     withdrawn, transferred, or redeemed for anything outside the game.
//   - Under-18: play free, no credits charged/earned, no store/wheel.
//   - Unsynced games are never charged (a room that never connected
//     has no agreed result to charge against). Live-synced room games
//     — web or app, host-authoritative — charge like local games.
//
// This wallet is LOCAL to the device (AsyncStorage / localStorage).
// It is a structure/mock, not a bank: a determined user can edit local
// storage. Server-authoritative balances are required before real IAP
// money is meaningful (see CREDITS_IAP.md).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.DartsCredits = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var WELCOME_CREDITS = 200;
  var GAME_COST = 25; // credits per match = 25c
  var MIN_AGE = 18;
  var LEDGER_CAP = 200;

  // Store packs. Prices are the intended App Store price points;
  // productIds are the consumable IAP ids to create in App Store
  // Connect (see CREDITS_IAP.md). 1 credit = 1c at the base pack;
  // bigger packs carry a bonus so a game gets cheaper than 25c.
  var PACKS = [
    { id: 'credits_100', productId: 'com.cullenbond.darts.credits.100', credits: 100, priceUsd: 0.99, label: '100 credits', note: '4 games' },
    { id: 'credits_550', productId: 'com.cullenbond.darts.credits.550', credits: 550, priceUsd: 4.99, label: '550 credits', note: '22 games · 10% bonus' },
    { id: 'credits_1200', productId: 'com.cullenbond.darts.credits.1200', credits: 1200, priceUsd: 9.99, label: '1,200 credits', note: '48 games · 20% bonus' },
    { id: 'credits_3000', productId: 'com.cullenbond.darts.credits.3000', credits: 3000, priceUsd: 24.99, label: '3,000 credits', note: '120 games · 20% bonus' },
  ];

  // Winner wheel: 8 equal segments. Expected value 12.5 credits.
  // Economy check (2026-12-16): a 2-player match collects 50, winner
  // returns 25 (free game) + 12.5 EV = 37.5, so 12.5 credits/match
  // burn. The old 28.75 EV wheel minted 53.75 vs 50 collected —
  // average players would never need to buy. Odds disclosed in UI.
  var WHEEL_SEGMENTS = [0, 5, 10, 5, 25, 5, 10, 40];

  function intAtLeast0(n) {
    n = Math.floor(Number(n));
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function createWallet() {
    return {
      v: 1,
      age: 'unknown', // 'unknown' | 'adult' | 'minor'
      balance: 0,
      freeGames: 0,
      wheelSpins: 0,
      welcomed: false,
      seq: 0,
      ledger: [],
    };
  }

  // Validate anything loaded from storage; never trust it blindly.
  function normalizeWallet(raw) {
    var w = createWallet();
    if (!raw || typeof raw !== 'object') return w;
    if (raw.age === 'adult' || raw.age === 'minor') w.age = raw.age;
    w.balance = intAtLeast0(raw.balance);
    w.freeGames = intAtLeast0(raw.freeGames);
    w.wheelSpins = intAtLeast0(raw.wheelSpins);
    w.welcomed = raw.welcomed === true;
    w.seq = intAtLeast0(raw.seq);
    if (Array.isArray(raw.ledger)) {
      w.ledger = raw.ledger
        .filter(function (e) { return e && typeof e === 'object' && typeof e.type === 'string'; })
        .slice(-LEDGER_CAP)
        .map(function (e) {
          return {
            id: String(e.id || ''),
            ts: Number(e.ts) || 0,
            type: e.type,
            amount: Math.floor(Number(e.amount)) || 0,
            balanceAfter: intAtLeast0(e.balanceAfter),
            note: String(e.note || '').slice(0, 120),
          };
        });
    }
    // A welcomed adult whose ledger was trimmed keeps their balance;
    // balance is stored, not re-derived, precisely because of the cap.
    return w;
  }

  function clone(w) {
    return {
      v: 1, age: w.age, balance: w.balance, freeGames: w.freeGames,
      wheelSpins: w.wheelSpins, welcomed: w.welcomed, seq: w.seq,
      ledger: w.ledger.slice(),
    };
  }

  function addEntry(w, type, amount, note, now) {
    w.seq += 1;
    var entry = {
      id: 'c' + w.seq,
      ts: typeof now === 'number' ? now : Date.now(),
      type: type,
      amount: amount,
      balanceAfter: w.balance,
      note: note || '',
    };
    w.ledger = w.ledger.concat([entry]).slice(-LEDGER_CAP);
    return entry;
  }

  function canUseCredits(w) { return !!w && w.age === 'adult'; }

  // Age gate. Adult + first time => 200 free credits, exactly once,
  // even if they re-declare. Minor => free play, no credits at all.
  function declareAge(wallet, isAdult, now) {
    var w = clone(normalizeWallet(wallet));
    if (isAdult) {
      w.age = 'adult';
      if (!w.welcomed) {
        w.welcomed = true;
        w.balance += WELCOME_CREDITS;
        addEntry(w, 'welcome', WELCOME_CREDITS, 'Welcome — 200 free credits on join', now);
      }
    } else if (w.age !== 'adult') {
      w.age = 'minor';
    }
    return w;
  }

  // Charge for one match. opts: { synced, now, ref }
  // synced=false (room never connected) => never charged.
  // Returns { wallet, ok, charged, reason } — wallet unchanged when
  // ok is false (age_unknown / insufficient).
  function chargeForGame(wallet, opts) {
    var o = opts || {};
    var w = clone(normalizeWallet(wallet));
    if (w.age === 'unknown') return { wallet: w, ok: false, charged: 0, reason: 'age_unknown' };
    if (w.age === 'minor') return { wallet: w, ok: true, charged: 0, reason: 'minor_free' };
    if (o.synced === false) {
      addEntry(w, 'game_entry_waived', 0, 'Game not charged — no synced result', o.now);
      return { wallet: w, ok: true, charged: 0, reason: 'unsynced_free' };
    }
    if (w.freeGames > 0) {
      w.freeGames -= 1;
      addEntry(w, 'free_game', 0, 'Winner plays free — free game used', o.now);
      return { wallet: w, ok: true, charged: 0, reason: 'free_game' };
    }
    if (w.balance < GAME_COST) {
      return { wallet: w, ok: false, charged: 0, reason: 'insufficient' };
    }
    w.balance -= GAME_COST;
    addEntry(w, 'game_entry', -GAME_COST, 'Match entry — 25 credits', o.now);
    return { wallet: w, ok: true, charged: GAME_COST, reason: 'paid' };
  }

  // Match winner reward: next game free + one wheel spin.
  // Caller decides eligibility (human winner, and in a room: winner is
  // this device's player). Bots never earn. Minors never earn.
  function awardWin(wallet, opts) {
    var o = opts || {};
    var w = clone(normalizeWallet(wallet));
    if (!o.eligible || w.age !== 'adult') return { wallet: w, awarded: false };
    w.freeGames += 1;
    w.wheelSpins += 1;
    addEntry(w, 'winner_reward', 0, 'You won — next game free + 1 wheel spin', o.now);
    return { wallet: w, awarded: true };
  }

  function spinWheel(wallet, rng, now) {
    var w = clone(normalizeWallet(wallet));
    if (w.age !== 'adult') return { wallet: w, ok: false, prize: 0, segmentIndex: -1, reason: 'not_adult' };
    if (w.wheelSpins < 1) return { wallet: w, ok: false, prize: 0, segmentIndex: -1, reason: 'no_spins' };
    var r = typeof rng === 'function' ? rng() : Math.random();
    var idx = Math.min(WHEEL_SEGMENTS.length - 1, Math.max(0, Math.floor(r * WHEEL_SEGMENTS.length)));
    var prize = WHEEL_SEGMENTS[idx];
    w.wheelSpins -= 1;
    w.balance += prize;
    addEntry(w, 'wheel', prize, prize > 0 ? 'Winner wheel — +' + prize + ' credits' : 'Winner wheel — no prize this time', now);
    return { wallet: w, ok: true, prize: prize, segmentIndex: idx, reason: 'spun' };
  }

  function packById(id) {
    for (var i = 0; i < PACKS.length; i += 1) if (PACKS[i].id === id) return PACKS[i];
    return null;
  }

  // MOCK purchase: grants the pack, moves NO real money, and says so in
  // the ledger. Real purchases must go through App Store IAP (iOS) —
  // never a web checkout inside the app. See CREDITS_IAP.md.
  function mockPurchase(wallet, packId, now) {
    var w = clone(normalizeWallet(wallet));
    var pack = packById(packId);
    if (!pack) return { wallet: w, ok: false, reason: 'unknown_pack' };
    if (w.age !== 'adult') return { wallet: w, ok: false, reason: 'not_adult' };
    w.balance += pack.credits;
    addEntry(w, 'mock_purchase', pack.credits,
      'MOCK purchase — ' + pack.label + ' ($' + pack.priceUsd.toFixed(2) + ' pack, no real money charged)', now);
    return { wallet: w, ok: true, reason: 'mock_granted', pack: pack };
  }

  // Disclosed wheel odds, e.g. [{prize:0,pct:12.5},...] sorted by prize.
  function wheelOdds() {
    var counts = {};
    WHEEL_SEGMENTS.forEach(function (p) { counts[p] = (counts[p] || 0) + 1; });
    return Object.keys(counts).map(Number).sort(function (a, b) { return a - b; })
      .map(function (prize) {
        return { prize: prize, pct: (counts[prize] / WHEEL_SEGMENTS.length) * 100 };
      });
  }

  var TERMS_LINES = [
    'Darts is a game of skill. Credits are for playing matches in this game only.',
    'Credits have no cash value. There is no cashout — credits cannot be withdrawn, transferred, sold, or redeemed for money or prizes.',
    'You must be 18 or older to buy or earn credits. Under 18? You can still play free, with no credits and no store.',
    'Joining (18+) gives 200 free credits once. A match costs 25 credits. The match winner plays the next game free and spins the winner wheel for bonus credits.',
    'Winner wheel odds: 0 credits 12.5%, 5 credits 37.5%, 10 credits 25%, 25 credits 12.5%, 40 credits 12.5%. Spins are earned by winning — they are never sold.',
    'Room games joined by QR/link sync live through the host phone and cost 25 credits, same as local matches. If the host leaves, the room ends.',
    'Store purchases are MOCK right now — no real money is charged. When real purchases launch they will go through the App Store / Google Play.',
  ];

  return {
    WELCOME_CREDITS: WELCOME_CREDITS,
    GAME_COST: GAME_COST,
    MIN_AGE: MIN_AGE,
    PACKS: PACKS,
    WHEEL_SEGMENTS: WHEEL_SEGMENTS,
    TERMS_LINES: TERMS_LINES,
    createWallet: createWallet,
    normalizeWallet: normalizeWallet,
    canUseCredits: canUseCredits,
    declareAge: declareAge,
    chargeForGame: chargeForGame,
    awardWin: awardWin,
    spinWheel: spinWheel,
    packById: packById,
    mockPurchase: mockPurchase,
    wheelOdds: wheelOdds,
  };
});
