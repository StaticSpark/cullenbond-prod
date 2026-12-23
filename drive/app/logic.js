// Pure logic for the web Drive build (web-2026-12-23a, /drive/app/).
// Mirrors ideas from lib/fuel.js, lib/cities.js, lib/navigation.js,
// lib/mapsLinks.js and lib/colors.js — reimplemented small for web,
// no imports from the Expo app. 23a staged tree (not published
// by the finish lane): scenic consent default OFF + honest-empty
// OSM check, recorder edge parity with native.
export const MARKER = 'web-2026-12-23a';
export const FUEL_DEFAULTS = { gas: 6, diesel: 8 }; // $/gal, editable in UI
export const FREEWAY_COLORS = ['#d93025', '#e8710a', '#f9ab00']; // red, orange, yellow
export const SMARTEST_COLOR = '#3FA46A';
export const ALTERNATE_COLOR = '#2dd4bf';
export const SD_BIAS = { lat: 32.7157, lon: -117.1611, label: 'San Diego, CA' };

// Bundled places (subset of lib/cities.js, same coordinates).
export const PLACES = [
  ['San Diego', 32.7157, -117.1611], ['Clairemont Mesa, San Diego', 32.834, -117.19],
  ['Bonita Cove, San Diego', 32.772, -117.252], ['Mission Bay, San Diego', 32.7715, -117.233],
  ['Crown Point, San Diego', 32.792, -117.229], ['Vacation Isle, San Diego', 32.775, -117.237],
  ['Torrey Pines, San Diego', 32.92, -117.253], ['Miramar Landfill, San Diego', 32.8547, -117.1561],
  ['La Jolla', 32.8328, -117.2713],
  ['Chula Vista', 32.6401, -117.0842], ['Oceanside', 33.1959, -117.3795],
  ['Carlsbad', 33.1581, -117.3506], ['Escondido', 33.1192, -117.0864],
  ['San Marcos', 33.1434, -117.1661], ['Temecula', 33.4936, -117.1484],
  ['Los Angeles', 34.0522, -118.2437], ['Long Beach', 33.7701, -118.1937],
  ['Anaheim', 33.8366, -117.9143], ['Irvine', 33.6846, -117.8265],
  ['Palm Springs', 33.8303, -116.5453], ['Las Vegas', 36.1699, -115.1398],
  ['Phoenix', 33.4484, -112.074], ['San Francisco', 37.7749, -122.4194],
  ['Sacramento', 38.5816, -121.4944], ['San Jose', 37.3387, -121.8853],
].map(([name, lat, lon]) => ({ name, label: `${name}, CA`, lat, lon, source: 'bundled' }));

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
export function haversineMi(a, b) {
  const R = 3958.8, rad = (x) => x * Math.PI / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export function bearingDeg(a, b) {
  const rad = (x) => x * Math.PI / 180;
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat))
    - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

// "Bonita Park" near San Diego means Bonita Cove (lib/cities.js alias).
export function placeAlias(query, bias = SD_BIAS) {
  const words = norm(query).split(' ').filter(Boolean);
  const allowed = ['bonita', 'park', 'cove', 'san', 'diego', 'mission', 'bay', 'ca', 'california'];
  if (!words.some((w) => w.length >= 2 && 'bonita'.startsWith(w))) return null;
  if (!words.every((w) => allowed.some((a) => a.startsWith(w)))) return null;
  const cove = PLACES.find((p) => p.name.startsWith('Bonita Cove'));
  const explicit = words.includes('cove') || (words.includes('san') && words.includes('diego'))
    || (words.includes('mission') && words.includes('bay'));
  if (!explicit && bias && haversineMi(bias, cove) > 100) return null;
  return cove;
}

function matchTier(place, q) {
  const n = norm(place.label), name = norm(place.name);
  if (name === q || n === q) return 0;
  if (n.startsWith(q) || name.startsWith(q)) return 1;
  if (n.split(' ').some((w) => w.startsWith(q))) return 2;
  if (n.includes(q)) return 3;
  return 4;
}
// Rank any candidates (bundled or Nominatim): explicit/exact place wins,
// then token overlap, then distance to the San Diego bias point.
export function rankPlaces(candidates, query, bias = SD_BIAS) {
  const q = norm(query), qWords = q.split(' ').filter(Boolean);
  const alias = placeAlias(query, bias);
  return [...candidates].map((c) => {
    const words = norm(c.label).split(' ').filter(Boolean);
    return {
      c,
      tier: alias && c.lat === alias.lat && c.lon === alias.lon ? -1 : matchTier(c, q),
      tokens: qWords.filter((w) => words.some((x) => x.startsWith(w) || w.startsWith(x))).length,
      dist: bias && Number.isFinite(c.lat) ? haversineMi(bias, c) : Infinity,
    };
  }).sort((a, b) => a.tier - b.tier || b.tokens - a.tokens || a.dist - b.dist
    || a.c.label.localeCompare(b.c.label)).map((x) => x.c);
}
export function searchPlaces(query, limit = 6, bias = SD_BIAS) {
  const q = norm(query);
  if (q.length < 2) return [];
  const alias = placeAlias(query, bias);
  let hits = rankPlaces(PLACES.filter((p) => matchTier(p, q) < 4), q, bias);
  if (!hits.length) { // "landfill near San Diego" token fallback, native parity
    const qWords = q.split(' ').filter((w) => w.length >= 2 && w !== 'near');
    hits = rankPlaces(PLACES.filter((c) => {
      const words = norm(c.label).split(' ');
      const matched = qWords.filter((w) => words.some((x) => x.startsWith(w) || w.startsWith(x))).length;
      return matched >= 2 && matched >= Math.ceil(qWords.length / 2);
    }), q, bias);
  }
  return (alias ? [alias, ...hits.filter((p) => p !== alias)] : hits).slice(0, limit);
}

// Recent searches (Cullen 2026-12-23): localStorage only, deduped,
// capped 12, prefix pops yesterday's place first, delete/clear.
export const MAX_RECENT_PLACES = 12;
const cleanRecent = (p) => (p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && String(p.label || '').trim()
  ? { label: String(p.label).trim(), name: String(p.name || p.label).trim(), lat: p.lat, lon: p.lon, recent: true, source: 'recent' } : null);
export function parseRecentPlaces(raw) {
  const seen = new Set(); const out = [];
  for (const p of (Array.isArray(raw) ? raw : []).map(cleanRecent).filter(Boolean)) {
    const k = p.label.toLowerCase(); if (seen.has(k)) continue; seen.add(k); out.push(p);
    if (out.length >= MAX_RECENT_PLACES) break;
  }
  return out;
}
export function addRecentPlace(list, place, cap = MAX_RECENT_PLACES) {
  const clean = cleanRecent(place); if (!clean) return parseRecentPlaces(list);
  return [clean, ...parseRecentPlaces(list).filter((p) => p.label.toLowerCase() !== clean.label.toLowerCase())].slice(0, cap);
}
export function removeRecentPlace(list, label) {
  const k = String(label || '').trim().toLowerCase();
  return parseRecentPlaces(list).filter((p) => p.label.toLowerCase() !== k);
}
export function searchRecentPlaces(query, list, limit = 5) {
  const q = norm(query); if (!q) return [];
  const rank = (label) => { const n = norm(label);
    return n.startsWith(q) ? 0 : n.split(' ').some((w) => w.startsWith(q)) ? 1 : n.includes(q) ? 2 : 3; };
  return parseRecentPlaces(list).map((p, i) => ({ p, i, r: rank(p.label) }))
    .filter((x) => x.r < 3).sort((a, b) => a.r - b.r || a.i - b.i).slice(0, limit).map((x) => x.p);
}
// Recent first (max 2 up front) without masking live results.
export function mergeSuggestions({ local = [], recent = [], remote = [], limit = 6 } = {}) {
  const seen = new Set(); const out = [];
  for (const row of [...recent.slice(0, 2), ...local, ...remote, ...recent.slice(2)]) {
    if (!row || !Number.isFinite(row.lat) || !Number.isFinite(row.lon)) continue;
    const label = String(row.label || row.name || '').trim(); if (!label) continue;
    const key = label.toLowerCase(); if (seen.has(key)) continue;
    seen.add(key); out.push({ ...row, label });
    if (out.length >= limit) break;
  }
  return out;
}
export function findPlace(name) {
  const q = norm(name);
  if (!q) return null;
  return placeAlias(name)
    || PLACES.find((p) => norm(p.name) === q || norm(p.label) === q)
    || PLACES.find((p) => norm(p.name).startsWith(`${q} `)) || null;
}

// Fuel model (lib/fuel.js): gallons = miles/MPG × speed factor.
export function speedFactor(avgMph) {
  if (!Number.isFinite(avgMph) || avgMph <= 0) return 1;
  if (avgMph < 15) return 1.25;
  if (avgMph < 25) return 1.12;
  if (avgMph <= 45) return 1;
  if (avgMph <= 60) return 1.05;
  return 1.15;
}
export function estimateFuel({ miles, minutes, mpg, fuelPrice }) {
  const safeMpg = Number(mpg) > 0 ? Number(mpg) : 22;
  const avgMph = minutes > 0 ? miles / (minutes / 60) : 0;
  const gallons = (miles / safeMpg) * speedFactor(avgMph);
  return { miles, minutes, avgMph, gallons, cost: gallons * (Number(fuelPrice) || 0) };
}
export function roadClass(step = {}) {
  const ref = (step.ref || '').trim(), name = step.name || '';
  if (/^(I|CA|US|SR)[ -]?\d+/.test(ref) && !/Hist/.test(ref)) return 'freeway';
  if (/Interstate|Freeway/.test(name)) return 'freeway';
  return 'surface';
}
export function freewayShare(steps = []) {
  let total = 0, fwy = 0;
  for (const st of steps) {
    const d = st.distance || 0; total += d;
    if (roadClass(st) === 'freeway') fwy += d;
  }
  return total > 0 ? fwy / total : 0;
}

const byMinutes = (a, b) => a.minutes - b.minutes || a.gallons - b.gallons;
const byGallons = (a, b) => a.gallons - b.gallons || a.minutes - b.minutes;
// Row 1 Fastest, row 2 Smartest (cheapest sensible), Smartest preselected.
// Freeway rows take red/orange/yellow in order; Smartest is green.
export function orderRoutes(routes = []) {
  if (!routes.length) return [];
  const fastest = [...routes].sort(byMinutes)[0];
  const sensible = routes.filter((r) => r === fastest
    || (r.minutes <= Math.max(fastest.minutes * 1.6, fastest.minutes + 15)
      && r.miles <= Math.min(...routes.map((x) => x.miles)) * 1.35 + 2));
  const smartest = [...sensible].sort(byGallons)[0] || fastest;
  const rest = routes.filter((r) => r !== fastest && r !== smartest)
    .filter((r) => r.gallons >= smartest.gallons - 1e-9)
    .sort((a, b) => (freewayShare(a.steps) >= 0.3) - (freewayShare(b.steps) >= 0.3) || byMinutes(a, b));
  const ordered = [fastest, ...(smartest !== fastest ? [smartest] : []), ...rest].slice(0, 5);
  let fwyIdx = 0;
  for (const r of ordered) {
    r.fastest = r === fastest; r.smartest = r === smartest;
    r.freeway = freewayShare(r.steps) >= 0.3 || !!r.freeway;
    r.role = r.fastest && r.smartest ? 'Fastest + Smartest'
      : r.fastest ? 'Fastest' : r.smartest ? 'Smartest'
        : r.freeway ? 'Highway' : 'Alternate';
    r.color = r.smartest ? SMARTEST_COLOR
      : r.freeway ? FREEWAY_COLORS[Math.min(fwyIdx++, 2)] : ALTERNATE_COLOR;
  }
  return ordered;
}
export const preselectedIndex = (routes = []) => {
  const i = routes.findIndex((r) => r.smartest);
  return i >= 0 ? i : 0;
};

// Lanes only when OSRM supplies them (lib/navigation.js parseLanes).
const LANE_ARROWS = {
  left: '⬅', 'slight left': '↖', 'sharp left': '↙', straight: '⬆',
  right: '➡', 'slight right': '↗', 'sharp right': '↘', uturn: '↩', none: '•',
};
export function parseLanes(intersection) {
  const lanes = intersection?.lanes;
  if (!Array.isArray(lanes) || !lanes.length) return null;
  const parsed = [];
  for (const lane of lanes) {
    const indications = (Array.isArray(lane?.indications) ? lane.indications : [])
      .map((i) => String(i).toLowerCase().trim()).filter((i) => i in LANE_ARROWS);
    if (indications.length) parsed.push({
      indications, arrows: indications.map((i) => LANE_ARROWS[i]),
      valid: typeof lane.valid === 'boolean' ? lane.valid : null,
    });
  }
  return parsed.length ? { lanes: parsed, total: parsed.length, source: 'osrm' } : null;
}
export function lanesForStep(steps, idx) {
  const prev = steps?.[idx - 1], cur = steps?.[idx];
  for (const [step, reverse] of [[prev, true], [cur, false]]) {
    const inters = step?.intersections;
    if (!Array.isArray(inters)) continue;
    for (const inter of reverse ? [...inters].reverse() : inters) {
      const parsed = parseLanes(inter);
      if (parsed) return parsed;
    }
  }
  return null;
}
export function maneuverText(step) {
  if (!step) return '';
  const { type, modifier } = step.maneuver || {};
  const road = step.name || step.ref || '';
  if (type === 'arrive') return 'Arrive at destination';
  if (type === 'depart') return road ? `Head out on ${road}` : 'Head out';
  const turn = modifier ? modifier.replace(/^./, (c) => c.toUpperCase()) : 'Continue';
  return road ? `${turn} onto ${road}` : turn;
}
export function maneuverArrow(step) {
  const { type, modifier } = step?.maneuver || {};
  if (type === 'arrive') return '🏁';
  if (modifier === 'uturn') return '↩';
  if (modifier?.includes('slight left')) return '↖';
  if (modifier?.includes('slight right')) return '↗';
  if (modifier?.includes('left')) return '⬅';
  if (modifier?.includes('right')) return '➡';
  return '⬆';
}
// POV zoom by speed: ~17.5 city → ~14.5 highway (lib/navigation.js).
// Nav banner step by cumulative step distance, not step count:
// uneven OSRM steps made count-fraction name the wrong turn (leg19).
export function stepIndexAtFraction(steps, t) {
  if (!steps?.length) return 0;
  const total = steps.reduce((a, s) => a + (Number(s.distance) || 0), 0);
  if (!(total > 0)) return Math.min(steps.length - 1, Math.max(0, Math.floor(t * steps.length)));
  let target = Math.min(1, Math.max(0, t)) * total, acc = 0;
  for (let i = 0; i < steps.length; i++) {
    acc += Number(steps[i].distance) || 0;
    if (target < acc) return Math.min(steps.length - 1, Math.max(1, i + 1));
  }
  return steps.length - 1;
}
export function zoomForSpeedMph(mph) {
  if (!Number.isFinite(mph) || mph < 0) return null;
  if (mph <= 15) return 17.5;
  if (mph >= 65) return 14.5;
  return 17.5 - ((mph - 15) / 50) * 3;
}
const fmtPt = (p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
// Handoff parity with native 2026-12-22c (lib/mapsLinks.js): up to
// 9 waypoints (Google api=1 app limit), destination ALWAYS last —
// Cullen 2026-12-22 landfill trip "only took me to Balboa" when a
// 3-pin cap let a via-point become the effective end. Waypoints
// equal to origin/destination are dropped so no pin can shadow
// the destination; invalid/duplicate pins are dropped too.
export const MAX_HANDOFF_WAYPOINTS = 9;
const toPt = (p) => {
  if (!p) return null;
  if (Array.isArray(p)) {
    const [lon, lat] = p;
    return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
  }
  const lat = p.lat ?? p.latitude, lon = p.lon ?? p.lng ?? p.longitude;
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
};
const samePt = (a, b) => Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6;
export function cleanWaypoints(origin, destination, waypoints = []) {
  const o = toPt(origin), d = toPt(destination), out = [];
  for (const raw of waypoints || []) {
    const p = toPt(raw);
    if (!p || (o && samePt(p, o)) || (d && samePt(p, d))) continue;
    if (out.length && samePt(out[out.length - 1], p)) continue;
    out.push(p);
  }
  return out.slice(0, MAX_HANDOFF_WAYPOINTS);
}
// Via-points along the SELECTED route (native routeWaypoints):
// key-turn maneuver locations + geometry samples, ordered by
// progress along the route, quarter-mile spacing, capped at 9.
// Without these the handoff was origin->destination only and
// Google/Apple re-routed (freeway) instead of following the pick.
export function routeWaypoints(coords, miles, steps = []) {
  const pts = (coords || []).map(toPt).filter(Boolean);
  if (pts.length < 8 || !(miles > 1.5)) return [];
  const candidates = [];
  for (const st of steps || []) {
    const m = st?.maneuver;
    if (!m?.location || ['depart', 'arrive'].includes(m.type)) continue;
    if ((st.distance || 0) < 150) continue;
    candidates.push(m.location);
  }
  const samples = miles > 60 ? 8 : miles > 15 ? 6 : 4;
  for (let i = 1; i <= samples; i += 1) {
    candidates.push(pts[Math.min(pts.length - 2,
      Math.max(1, Math.floor((i / (samples + 1)) * pts.length)))]);
  }
  const progress = (pt) => {
    let best = 0, bestD = Infinity;
    pts.forEach((c, i) => {
      const dist = (c.lon - pt.lon) ** 2 + (c.lat - pt.lat) ** 2;
      if (dist < bestD) { bestD = dist; best = i; }
    });
    return best;
  };
  const ordered = candidates.map(toPt).filter(Boolean)
    .map((pt) => ({ pt, at: progress(pt) }))
    .filter(({ at }) => at > 0 && at < pts.length - 1)
    .sort((a, b) => a.at - b.at);
  const spaced = [];
  for (const item of ordered) {
    if (spaced.some((x) => haversineMi(x.pt, item.pt) < 0.25)) continue;
    spaced.push(item);
  }
  let out = spaced.map((x) => x.pt);
  while (out.length > MAX_HANDOFF_WAYPOINTS) { // thin evenly, keep first + last
    out = out.filter((_, i) => i === 0 || i === out.length - 1 || i % 2 === 1);
    if (out.length > MAX_HANDOFF_WAYPOINTS) out = out.slice(0, MAX_HANDOFF_WAYPOINTS);
  }
  return out;
}
export function googleMapsUrl(origin, destination, waypoints = []) {
  const o = toPt(origin), d = toPt(destination);
  if (!o || !d) return null;
  const wps = cleanWaypoints(o, d, waypoints);
  return 'https://www.google.com/maps/dir/?api=1'
    + `&origin=${encodeURIComponent(fmtPt(o))}`
    + `&destination=${encodeURIComponent(fmtPt(d))}`
    + (wps.length ? `&waypoints=${encodeURIComponent(wps.map(fmtPt).join('|'))}` : '')
    + '&travelmode=driving';
}
export function appleMapsUrl(origin, destination, waypoints = []) {
  const o = toPt(origin), d = toPt(destination);
  if (!o || !d) return null;
  const chain = [...cleanWaypoints(o, d, waypoints), d].map(fmtPt).join('+to:');
  return `https://maps.apple.com/?saddr=${encodeURIComponent(fmtPt(o))}&daddr=${chain}&dirflg=d`;
}
export function osrmUrl(origin, destination) {
  return 'https://router.project-osrm.org/route/v1/driving/'
    + `${origin.lon},${origin.lat};${destination.lon},${destination.lat}`
    + '?alternatives=true&steps=true&geometries=geojson&overview=full';
}
export function nominatimUrl(query) {
  // Viewbox biases to San Diego; bounded=0 so an explicit far place still wins.
  return 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=us'
    + '&viewbox=-117.6,33.4,-116.7,32.5&bounded=0&q=' + encodeURIComponent(query);
}
export const fmtMoney = (n) => `$${n.toFixed(2)}`;
export const fmtMinutes = (m) => m >= 60
  ? `${Math.floor(m / 60)}h ${Math.round(m % 60)}m` : `${Math.round(m)} min`;

// ---- Miles recorder (native 2026-12-22b/c parity, lib/milesRecorder.js):
// tap Record, GPS breadcrumbs accumulate honest distance; Drive/Walk
// kept separate; local-only. Same caps as native: 10 m jitter floor,
// 65 m accuracy cap, ~168 mph teleport reject.
export const RECORDER_CAPS = { sessions: 200, crumbsPerSession: 5000,
  minMoveMeters: 10, maxAccuracyMeters: 65, maxSpeedMps: 75,
  maxWalkSpeedMps: 15, maxGapMs: 15 * 60 * 1000, maxFutureMs: 5 * 60 * 1000 };
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const recorderMode = (s) => (s?.mode === 'walk' ? 'walk' : 'drive');
export function createRecorderSession(startedAt = Date.now(), mode = 'drive') {
  return { id: `rec-${startedAt}`, startedAt, endedAt: null,
    mode: mode === 'walk' ? 'walk' : 'drive', status: 'recording', crumbs: [], meters: 0 };
}
export function addRecorderFix(session, fix) {
  if (!session || session.status !== 'recording') return session;
  const lat = Number(fix?.lat), lon = Number(fix?.lon);
  const at = Number(fix?.timestamp) || Date.now();
  const accuracy = fix?.accuracy != null && Number.isFinite(Number(fix.accuracy))
    && Number(fix.accuracy) >= 0 ? Number(fix.accuracy) : null;
  if (at > Date.now() + RECORDER_CAPS.maxFutureMs) return session; // clock jump
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90
    || lon < -180 || lon > 180 || (lat === 0 && lon === 0)) return session;
  if (accuracy != null && accuracy > RECORDER_CAPS.maxAccuracyMeters) return session;
  const crumbs = session.crumbs || [], last = crumbs[crumbs.length - 1];
  let meters = session.meters || 0;
  if (last) {
    if (at <= last.at) return session;
    const step = haversineMi(last, { lat, lon }) * 1609.344;
    if (step < RECORDER_CAPS.minMoveMeters) return session; // jitter adds no miles
    const cap = recorderMode(session) === 'walk' ? RECORDER_CAPS.maxWalkSpeedMps : RECORDER_CAPS.maxSpeedMps;
    if (step / ((at - last.at) / 1000) > cap) return session;
    if (at - last.at <= RECORDER_CAPS.maxGapMs) meters += step; // long gap: anchor only
  }
  return { ...session, meters, crumbs: [...crumbs,
    { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6, at, accuracy }]
    .slice(-RECORDER_CAPS.crumbsPerSession) };
}
export function stopRecorderSession(session, endedAt = Date.now()) {
  if (!session) return session;
  if (session.status === 'done' && Number.isFinite(session.endedAt)) return session;
  return { ...session, status: 'done', endedAt: Math.max(endedAt, session.startedAt) };
}
export const sessionMiles = (s) => r2((s?.meters || 0) / 1609.344);
export const sessionMinutes = (s, now = Date.now()) =>
  Math.max(0, Math.round(((s?.endedAt ?? now) - (s?.startedAt ?? now)) / 60000));
export function dayKey(at) {
  const d = new Date(at), p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function dailyMiles(sessions = []) {
  const byDay = new Map();
  for (const s of sessions || []) {
    if (!s || !Number.isFinite(s.startedAt)) continue;
    const day = dayKey(s.startedAt);
    const row = byDay.get(day) || { day, miles: 0, minutes: 0, sessions: 0,
      driveMiles: 0, walkMiles: 0, driveMinutes: 0, walkMinutes: 0, driveSessions: 0, walkSessions: 0 };
    const mi = sessionMiles(s), min = sessionMinutes(s, s.endedAt ?? s.startedAt), mode = recorderMode(s);
    row.miles = r2(row.miles + mi); row.minutes += min; row.sessions += 1;
    row[`${mode}Miles`] = r2(row[`${mode}Miles`] + mi);
    row[`${mode}Minutes`] += min; row[`${mode}Sessions`] += 1;
    byDay.set(day, row);
  }
  return [...byDay.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
}
export const todayMiles = (sessions = [], now = Date.now()) =>
  dailyMiles(sessions).find((r) => r.day === dayKey(now))
  || { day: dayKey(now), miles: 0, minutes: 0, sessions: 0, driveMiles: 0, walkMiles: 0,
       driveMinutes: 0, walkMinutes: 0, driveSessions: 0, walkSessions: 0 };
export function formatElapsed(ms) {
  const t = Math.max(0, Math.floor(ms / 1000)), p = (n) => String(n).padStart(2, '0');
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  return h > 0 ? `${h}:${p(m)}:${p(sec)}` : `${m}:${p(sec)}`;
}
export function sanitizeRecorder(raw) {
  const stored = [...(Array.isArray(raw?.sessions) ? raw.sessions : [])];
  if (raw?.active && !stored.some((s) => s?.id === raw.active.id)) stored.unshift(raw.active);
  const seen = new Set();
  const sessions = stored
    .filter((s) => s && Number.isFinite(s.startedAt))
    .map((s) => {
      const crumbs = (Array.isArray(s.crumbs) ? s.crumbs : [])
        .filter((c) => Number.isFinite(c?.lat) && Number.isFinite(c?.lon)
          && c.lat >= -90 && c.lat <= 90 && c.lon >= -180 && c.lon <= 180
          && !(c.lat === 0 && c.lon === 0) && Number.isFinite(c?.at))
        .sort((a, b) => a.at - b.at)
        .filter((c, i, arr) => i === 0 || c.at > arr[i - 1].at)
        .slice(-RECORDER_CAPS.crumbsPerSession);
      let crumbMeters = 0;
      for (let i = 1; i < crumbs.length; i += 1) {
        if (crumbs[i].at - crumbs[i - 1].at <= RECORDER_CAPS.maxGapMs) {
          crumbMeters += haversineMi(crumbs[i - 1], crumbs[i]) * 1609.344;
        }
      }
      const baseId = String(s.id || `rec-${s.startedAt}`);
      const id = seen.has(baseId) ? `${baseId}-${s.startedAt}` : baseId;
      seen.add(id);
      const trimmed = (Array.isArray(s.crumbs) ? s.crumbs.length : 0) >= RECORDER_CAPS.crumbsPerSession;
      const endAt = Number.isFinite(s.endedAt) ? s.endedAt : (crumbs.at(-1)?.at ?? s.startedAt);
      const speedCap = s.mode === 'walk' ? RECORDER_CAPS.maxWalkSpeedMps : RECORDER_CAPS.maxSpeedMps;
      const physicalCap = Math.max(100, ((endAt - s.startedAt) / 1000) * speedCap);
      return { id, startedAt: s.startedAt,
        endedAt: Number.isFinite(s.endedAt) ? Math.max(s.endedAt, s.startedAt) : null,
        mode: s.mode === 'walk' ? 'walk' : 'drive',
        status: s.status === 'recording' ? 'recording' : 'done',
        meters: Math.min(Math.max(0, Number(s.meters) || 0),
          trimmed ? physicalCap : crumbMeters * 1.5 + 100),
        crumbs };
    })
    .slice(0, RECORDER_CAPS.sessions);
  const active = sessions.find((s) => s.status === 'recording') || null;
  return { sessions: sessions.filter((s) => s !== active).map((s) => (
             s.status === 'recording'
               ? stopRecorderSession(s, s.crumbs.at(-1)?.at ?? s.startedAt) : s)),
           active };
}

// ---- Garage (native parity): fuel type lives on the vehicle, only in
// the Garage — switching vehicles switches fuel/MPG/price together.
// Default mirrors native DEFAULT_GARAGE: Sprinter 2500 Diesel, 22 MPG.
export const DEFAULT_GARAGE = [
  { id: 'veh-default', name: 'Sprinter 2500 Diesel', fuelType: 'diesel', mpg: 22, price: FUEL_DEFAULTS.diesel },
];
export function sanitizeGarage(raw) {
  const vehicles = (Array.isArray(raw?.vehicles) ? raw.vehicles : [])
    .filter((v) => v && String(v.name || '').trim())
    .map((v, i) => ({ id: String(v.id || `veh-${i}`), name: String(v.name).slice(0, 60),
      fuelType: v.fuelType === 'diesel' ? 'diesel' : 'gas',
      mpg: Number(v.mpg) > 0 ? Math.min(150, Number(v.mpg)) : 22,
      price: Number(v.price) > 0 ? Number(v.price) : FUEL_DEFAULTS[v.fuelType === 'diesel' ? 'diesel' : 'gas'] }))
    .slice(0, 12);
  const list = vehicles.length ? vehicles : structuredClone(DEFAULT_GARAGE);
  const selectedId = list.some((v) => v.id === raw?.selectedId) ? raw.selectedId : list[0].id;
  return { vehicles: list, selectedId };
}
export const selectedVehicle = (garage) =>
  garage.vehicles.find((v) => v.id === garage.selectedId) || garage.vehicles[0];

// ---- Scenic suggestions (23a, native parity): consent DEFAULT
// OFF; on = public OSM coast/water/park/viewpoint check near the
// smallest longer route; honest-empty = no suggestion, ever.
export const scenicConsentFromStore = (raw) => raw === true;
export const SCENIC_TAGS = {
  coast: ['natural=coastline', 'natural=beach'],
  water: ['natural=water', 'waterway=river'],
  park: ['leisure=park', 'leisure=nature_reserve'],
  viewpoint: ['tourism=viewpoint'],
};
export function parseScenicFeatures(json, cap = 200) {
  const seen = new Set(); const out = [];
  for (const el of json?.elements || []) {
    const lat = el?.lat ?? el?.center?.lat, lon = el?.lon ?? el?.center?.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const kind = Object.keys(SCENIC_TAGS).find((k) => SCENIC_TAGS[k].some((tag) => {
      const [kk, v] = tag.split('='); return el.tags?.[kk] === v;
    }));
    if (!kind || seen.has(`${el.type}/${el.id}`)) continue;
    seen.add(`${el.type}/${el.id}`);
    out.push({ kind, lat, lon });
    if (out.length >= cap) break;
  }
  return out;
}
export function scenicQuery(centers = [], radiusM = 800) {
  const clauses = centers.filter((c) => Number.isFinite(c?.lat))
    .flatMap((c) => Object.values(SCENIC_TAGS).flat().map((tag) => {
      const [k, v] = tag.split('=');
      return `nwr["${k}"="${v}"](around:${radiusM},${c.lat},${c.lon});`;
    })).join('');
  return `[out:json][timeout:20];(${clauses});out center 200;`;
}
export function scenicCenters(coords = [], maxCenters = 6) {
  const pts = (coords || []).filter((c) => Number.isFinite(c?.lat) && Number.isFinite(c?.lon));
  if (pts.length <= 2) return pts;
  const centers = [pts[0]]; let since = 0;
  for (let i = 1; i < pts.length - 1; i += 1) {
    since += haversineMi(pts[i - 1], pts[i]);
    if (since >= 1 && centers.length < maxCenters - 1) { centers.push(pts[i]); since = 0; }
  }
  centers.push(pts.at(-1));
  return centers.slice(0, maxCenters);
}
export function scenicSummary(coords = [], features = [], nearMi = 0.25) {
  const pts = (coords || []).filter((c) => Number.isFinite(c?.lat));
  const by = { coast: 0, water: 0, park: 0 };
  let total = 0, scenic = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const seg = haversineMi(pts[i - 1], pts[i]); total += seg;
    const mid = { lat: (pts[i - 1].lat + pts[i].lat) / 2, lon: (pts[i - 1].lon + pts[i].lon) / 2 };
    let any = false;
    for (const kind of Object.keys(by)) {
      if ((features || []).some((f) => f.kind === kind && haversineMi(mid, f) <= nearMi)) {
        by[kind] += seg; any = true;
      }
    }
    if (any) scenic += seg;
  }
  const viewpoints = (features || []).filter((f) => f.kind === 'viewpoint'
    && pts.some((pt) => haversineMi(pt, f) <= nearMi)).length;
  const r2 = (n) => Math.round(n * 100) / 100;
  return { totalMiles: r2(total), scenicMiles: r2(scenic),
    coastMi: r2(by.coast), waterMi: r2(by.water), parkMi: r2(by.park),
    viewpointCount: viewpoints };
}
export function pickScenicCandidate(routes = []) {
  const usable = (routes || []).map((r, i) => ({ r, i }))
    .filter(({ r }) => Number.isFinite(r?.miles) && r.miles > 0);
  if (usable.length < 2) return null;
  const shortest = [...usable].sort((a, b) => a.r.miles - b.r.miles)[0];
  const longer = usable.filter(({ r }) => r.miles > shortest.r.miles + 0.05)
    .sort((a, b) => a.r.miles - b.r.miles);
  return longer.length
    ? { shortestIndex: shortest.i, candidateIndex: longer[0].i,
        shortest: shortest.r, candidate: longer[0].r }
    : null;
}
export function evaluateScenicWeb({ routes = [], features = [], vehicle = {},
  enabled = false, skippedRecent = 0 } = {}) {
  const silent = (reason) => ({ suggest: false, reason, card: null });
  if (!enabled) return silent('off: scenic suggestions are off');
  const pick = pickScenicCandidate(routes);
  if (!pick) return silent('no longer alternative route to compare');
  const extraMiles = Math.round((pick.candidate.miles - pick.shortest.miles) * 100) / 100;
  const extraMinutes = Math.round(pick.candidate.minutes - pick.shortest.minutes);
  const cap = Math.min(3, Math.max(1.5, pick.shortest.miles * 0.15));
  if (extraMiles > cap) return silent(`too far: +${extraMiles} mi over the ${cap.toFixed(2)} mi cap`);
  if (extraMinutes > 12) return silent(`too slow: +${extraMinutes} min`);
  const summary = scenicSummary(pick.candidate.coords || [], features);
  if (summary.scenicMiles <= 0 && summary.viewpointCount <= 0) {
    return silent('no real scenic data for this route — no claim, no suggestion');
  }
  const share = Math.min(1, summary.scenicMiles / Math.max(summary.totalMiles, 0.01));
  const score = Math.min(100, Math.round(share * 70)
    + (summary.coastMi > 0 ? 15 : 0)
    + (summary.waterMi > 0 || summary.parkMi > 0 ? 10 : 0)
    + Math.min(5, summary.viewpointCount * 2));
  if (score < 55) return silent(`not scenic enough: score ${score} under 55`);
  if (summary.scenicMiles < 0.5) return silent(`scenic stretch too short: ${summary.scenicMiles} mi`);
  if (!(vehicle.mpg > 0) || !(vehicle.price > 0)) return silent('Garage mpg / fuel price missing');
  const fuel = estimateFuel({ miles: extraMiles, minutes: Math.max(extraMinutes, 1),
    mpg: vehicle.mpg, fuelPrice: vehicle.price });
  const extraCost = Math.round(fuel.gallons * vehicle.price * 100) / 100;
  if (extraCost > 1.5) return silent(`too pricey: +$${extraCost.toFixed(2)} fuel`);
  if (skippedRecent >= 2) return silent('you skipped scenic detours recently');
  const why = [];
  if (summary.coastMi > 0) why.push(`${summary.coastMi.toFixed(1)} mi along the coast`);
  if (summary.waterMi > 0) why.push(`${summary.waterMi.toFixed(1)} mi by the water`);
  if (summary.parkMi > 0) why.push(`${summary.parkMi.toFixed(1)} mi by parks / open space`);
  if (summary.viewpointCount > 0) why.push(`${summary.viewpointCount} viewpoint(s) on the way (map data)`);
  return { suggest: true, reason: null, extraMiles, extraMinutes, extraCost,
    score, summary, candidateIndex: pick.candidateIndex,
    shortestIndex: pick.shortestIndex,
    card: { title: 'Worth the extra mile?',
      costLine: `+${extraMiles.toFixed(1)} mi · +${extraMinutes} min · +$${extraCost.toFixed(2)} fuel`,
      why, footer: 'Based on public map data. Your history stays on this device.' } };
}
