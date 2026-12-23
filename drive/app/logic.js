// Pure logic for the web Drive build (web-2026-12-22c, /drive/app/).
// Mirrors ideas from lib/fuel.js, lib/cities.js, lib/navigation.js,
// lib/mapsLinks.js and lib/colors.js — reimplemented small for web,
// no imports from the Expo app (staged only, nothing published).
export const MARKER = 'web-2026-12-22c';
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
  ['Torrey Pines, San Diego', 32.92, -117.253], ['La Jolla', 32.8328, -117.2713],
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
  const hits = rankPlaces(PLACES.filter((p) => matchTier(p, q) < 4), q, bias);
  return (alias ? [alias, ...hits.filter((p) => p !== alias)] : hits).slice(0, limit);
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
  minMoveMeters: 10, maxAccuracyMeters: 65, maxSpeedMps: 75 };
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
  const accuracy = fix?.accuracy != null && Number.isFinite(Number(fix.accuracy)) ? Number(fix.accuracy) : null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90
    || lon < -180 || lon > 180 || (lat === 0 && lon === 0)) return session;
  if (accuracy != null && accuracy > RECORDER_CAPS.maxAccuracyMeters) return session;
  const crumbs = session.crumbs || [], last = crumbs[crumbs.length - 1];
  let meters = session.meters || 0;
  if (last) {
    if (at <= last.at) return session;
    const step = haversineMi(last, { lat, lon }) * 1609.344;
    if (step < RECORDER_CAPS.minMoveMeters) return session; // jitter adds no miles
    if (step / ((at - last.at) / 1000) > RECORDER_CAPS.maxSpeedMps) return session;
    meters += step;
  }
  return { ...session, meters, crumbs: [...crumbs,
    { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6, at, accuracy }]
    .slice(-RECORDER_CAPS.crumbsPerSession) };
}
export function stopRecorderSession(session, endedAt = Date.now()) {
  return session ? { ...session, status: 'done', endedAt: Math.max(endedAt, session.startedAt) } : session;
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
  const sessions = (Array.isArray(raw?.sessions) ? raw.sessions : [])
    .filter((s) => s && Number.isFinite(s.startedAt))
    .map((s) => ({ id: String(s.id || `rec-${s.startedAt}`), startedAt: s.startedAt,
      endedAt: Number.isFinite(s.endedAt) ? s.endedAt : null,
      mode: s.mode === 'walk' ? 'walk' : 'drive',
      status: s.status === 'recording' ? 'recording' : 'done',
      meters: Math.max(0, Number(s.meters) || 0),
      crumbs: (Array.isArray(s.crumbs) ? s.crumbs : [])
        .filter((c) => Number.isFinite(c?.lat) && Number.isFinite(c?.lon) && Number.isFinite(c?.at))
        .slice(-RECORDER_CAPS.crumbsPerSession) }))
    .slice(0, RECORDER_CAPS.sessions);
  return { sessions: sessions.filter((s) => s.status === 'done'),
           active: sessions.find((s) => s.status === 'recording') || null };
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
