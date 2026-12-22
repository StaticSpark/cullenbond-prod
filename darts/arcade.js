// Dart Arcade — map progression mode. Pure logic, no DOM/storage.
// A winding map of venues; each stop is a short arcade challenge
// (30-60 seconds, 3-9 darts). Earn 1-3 stars to unlock the next stop.
// Arcade points are score only — never money.
//
// Challenge kinds:
//   countup   score >= target in N darts
//   target    hit the named segment/multiplier at least `need` times
//   bulls     hit bull (25 or 50) at least `need` times
//   checkout  finish exactly `start` with a double, <= N darts (bust = fail dart wasted)
//   sequence  hit segments in order (any multiplier), N darts
//   beatbot   outscore a fixed bot total in N darts (bot total shown up front)
//
// Stars: 1 = pass, 2 = strong, 3 = ace. Thresholds per stop in `stars`
// (for countup/beatbot: score thresholds; target/bulls/sequence: hits;
// checkout: darts used <= [pass, strong, ace] inverted).

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DartsArcade = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // Map stops. x/y are map coords 0..100 (x right, y down) for the
  // winding path render; the path snakes bottom-to-top like a road trip.
  const STOPS = [
    { id: 'garage', name: 'The Garage', icon: '🏠', x: 50, y: 96, kind: 'countup', darts: 3, target: 60, stars: [60, 100, 140], blurb: 'Score 60 in 3 darts. Just warm up.' },
    { id: 'dive', name: 'Dive Bar', icon: '🍺', x: 22, y: 88, kind: 'target', darts: 6, segment: 20, need: 2, stars: [2, 3, 5], blurb: 'Hit 20 twice in 6 darts.' },
    { id: 'pub', name: 'Corner Pub', icon: '🎯', x: 74, y: 80, kind: 'bulls', darts: 6, need: 1, stars: [1, 2, 3], blurb: 'One bull in 6 darts. Any bull counts.' },
    { id: 'hall', name: 'Pool Hall', icon: '🎱', x: 30, y: 71, kind: 'countup', darts: 6, target: 150, stars: [150, 220, 300], blurb: 'Score 150 in 6 darts.' },
    { id: 'fair', name: 'County Fair', icon: '🎡', x: 70, y: 63, kind: 'sequence', darts: 9, seq: [1, 2, 3, 4, 5], stars: [5, 5, 5], blurb: 'Around the clock: hit 1, 2, 3, 4, 5 in order. 9 darts.' },
    { id: 'club', name: 'Working Men\u2019s Club', icon: '🏆', x: 26, y: 54, kind: 'checkout', darts: 6, start: 61, stars: [6, 4, 3], blurb: 'Finish 61 with a double. 6 darts.' },
    { id: 'brewery', name: 'Brewery Taproom', icon: '🍻', x: 72, y: 46, kind: 'target', darts: 6, segment: 19, need: 3, stars: [3, 4, 6], blurb: 'Hit 19 three times in 6 darts.' },
    { id: 'league', name: 'League Night', icon: '📋', x: 30, y: 38, kind: 'beatbot', darts: 9, botTotal: 240, stars: [241, 300, 380], blurb: 'Beat the bot\u2019s 240 in 9 darts.' },
    { id: 'casino', name: 'Casino Lounge', icon: '🎰', x: 68, y: 30, kind: 'bulls', darts: 9, need: 3, stars: [3, 4, 6], blurb: 'Three bulls in 9 darts.' },
    { id: 'arena', name: 'City Arena', icon: '🏟️', x: 32, y: 22, kind: 'checkout', darts: 6, start: 121, stars: [6, 5, 3], blurb: 'Finish 121 with a double. 6 darts.' },
    { id: 'tv', name: 'TV Studio', icon: '📺', x: 66, y: 14, kind: 'countup', darts: 9, target: 350, stars: [350, 450, 540], blurb: 'Score 350 in 9 darts. Cameras on.' },
    { id: 'champ', name: 'Championship', icon: '👑', x: 50, y: 5, kind: 'beatbot', darts: 9, botTotal: 400, stars: [401, 480, 540], blurb: 'Beat the champion\u2019s 400 in 9 darts.' },
  ];

  function stopById(id) { return STOPS.find((s) => s.id === id) || null; }

  // Progress: { stars: {stopId: 0..3}, points: n }
  function emptyProgress() { return { stars: {}, points: 0 }; }
  function starsOf(progress, id) { return (progress && progress.stars && progress.stars[id]) || 0; }
  function isUnlocked(progress, id) {
    const i = STOPS.findIndex((s) => s.id === id);
    if (i <= 0) return i === 0;
    return starsOf(progress, STOPS[i - 1].id) >= 1;
  }
  function totalStars(progress) { return STOPS.reduce((a, s) => a + starsOf(progress, s.id), 0); }
  function currentStopId(progress) {
    const s = STOPS.find((st) => isUnlocked(progress, st.id) && starsOf(progress, st.id) === 0);
    return s ? s.id : STOPS[STOPS.length - 1].id;
  }

  // One attempt at a stop.
  function createAttempt(stopId) {
    const stop = stopById(stopId);
    if (!stop) return null;
    return {
      stopId, darts: [], score: 0, hits: 0, seqIdx: 0,
      remaining: stop.kind === 'checkout' ? stop.start : null,
      done: false, passed: false, stars: 0, points: 0,
    };
  }

  function starCount(stop, attempt) {
    if (!attempt.passed) return 0;
    if (stop.kind === 'checkout') {
      const used = attempt.darts.length;
      if (used <= stop.stars[2]) return 3;
      if (used <= stop.stars[1]) return 2;
      return 1;
    }
    const metric = (stop.kind === 'countup' || stop.kind === 'beatbot') ? attempt.score : attempt.hits;
    if (metric >= stop.stars[2]) return 3;
    if (metric >= stop.stars[1]) return 2;
    return 1;
  }

  // Feed one thrown dart (a scoreAt result). Returns a new attempt.
  function applyDart(attempt, dart) {
    if (!attempt || attempt.done) return attempt;
    const stop = stopById(attempt.stopId);
    const next = JSON.parse(JSON.stringify(attempt));
    next.darts.push({ label: dart.label, score: dart.score, segment: dart.segment, multiplier: dart.multiplier, isDouble: !!dart.isDouble, x: dart.x, y: dart.y });
    next.score += dart.score;

    if (stop.kind === 'target' && dart.segment === stop.segment) next.hits += 1;
    if (stop.kind === 'bulls' && (dart.segment === 25 || dart.segment === 50)) next.hits += 1;
    if (stop.kind === 'sequence' && dart.segment === stop.seq[next.seqIdx]) { next.seqIdx += 1; next.hits = next.seqIdx; }
    if (stop.kind === 'checkout') {
      const left = next.remaining - dart.score;
      const bust = left < 0 || left === 1 || (left === 0 && !dart.isDouble);
      if (!bust) next.remaining = left; // bust dart is just wasted in arcade
      if (left === 0 && dart.isDouble) next.passed = true;
    }

    const out = next.darts.length >= stop.darts;
    if (stop.kind === 'countup') next.passed = next.score >= stop.target;
    if (stop.kind === 'beatbot') next.passed = next.score > stop.botTotal;
    if (stop.kind === 'target' || stop.kind === 'bulls') next.passed = next.hits >= stop.need;
    if (stop.kind === 'sequence') next.passed = next.seqIdx >= stop.seq.length;

    // Early finish: sequence/checkout can end the moment they're done;
    // countup/beatbot keep throwing for stars until darts run out.
    const earlyDone = (stop.kind === 'sequence' || stop.kind === 'checkout') && next.passed;
    next.done = out || earlyDone;
    if (next.done) {
      next.stars = starCount(stop, next);
      next.points = next.passed ? 100 * next.stars + next.score : Math.floor(next.score / 2);
    }
    return next;
  }

  // Fold a finished attempt into progress (best stars kept).
  function recordResult(progress, attempt) {
    const next = JSON.parse(JSON.stringify(progress || emptyProgress()));
    if (!attempt || !attempt.done) return next;
    const prev = starsOf(next, attempt.stopId);
    if (attempt.stars > prev) next.stars[attempt.stopId] = attempt.stars;
    next.points = (next.points || 0) + attempt.points;
    return next;
  }

  // Human status line during an attempt.
  function statusLine(attempt) {
    const stop = stopById(attempt.stopId);
    const left = stop.darts - attempt.darts.length;
    if (attempt.done) return attempt.passed ? 'Passed! ' + '★'.repeat(attempt.stars) : 'Not this time — try again.';
    switch (stop.kind) {
      case 'countup': return attempt.score + ' / ' + stop.target + ' · ' + left + ' darts left';
      case 'beatbot': return 'You ' + attempt.score + ' · Bot ' + stop.botTotal + ' · ' + left + ' left';
      case 'target': return 'Hit ' + stop.segment + ': ' + attempt.hits + ' / ' + stop.need + ' · ' + left + ' left';
      case 'bulls': return 'Bulls: ' + attempt.hits + ' / ' + stop.need + ' · ' + left + ' left';
      case 'sequence': return 'Next: ' + stop.seq[attempt.seqIdx] + ' · ' + left + ' left';
      case 'checkout': return attempt.remaining + ' left · ' + left + ' darts';
      default: return '';
    }
  }

  return { STOPS, stopById, emptyProgress, starsOf, isUnlocked, totalStars, currentStopId, createAttempt, applyDart, recordResult, statusLine };
});
