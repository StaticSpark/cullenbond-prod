import {
  MARKER, FUEL_DEFAULTS, PLACES, searchPlaces, findPlace, rankPlaces,
  estimateFuel, orderRoutes, preselectedIndex, lanesForStep, maneuverText,
  maneuverArrow, zoomForSpeedMph, bearingDeg, haversineMi,
  googleMapsUrl, appleMapsUrl, routeWaypoints, osrmUrl, nominatimUrl, fmtMoney, fmtMinutes, stepIndexAtFraction,
  createRecorderSession, addRecorderFix, stopRecorderSession, sessionMiles,
  dailyMiles, todayMiles, formatElapsed, sanitizeRecorder,
  sanitizeGarage, selectedVehicle,
  addRecentPlace, parseRecentPlaces, removeRecentPlace, searchRecentPlaces, mergeSuggestions,
  scenicConsentFromStore, parseScenicFeatures, scenicQuery, scenicCenters,
  pickScenicCandidate, evaluateScenicWeb,
} from './logic.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const state = {
  from: findPlace('Clairemont Mesa'), to: findPlace('Bonita Cove'),
  routes: [], selected: 0, source: null, gps: null, // {lat,lon,heading,speedMph}
  nav: null, // {mode:'sim'|'gps', t, timer, watchId, spokenStep}
  voice: false,
};
// Leaflet state MUST be declared before setXl()->drawMap() runs at
// boot (?xl=1 TDZ crash, leg19): drawMap reads `leaflet` immediately.
let leaflet = null, leafletLines = [], leafletTried = false;
let scenicOn = false; // consent, default OFF; loaded from store in Garage section
$('fromInput').value = 'Clairemont Mesa, San Diego';
$('toInput').value = 'Bonita Cove, San Diego';
if (params.get('xl') === '1') setXl(true);
console.info('Slow Drive Web', MARKER);

// ---------- XL text ----------
function setXl(on) {
  document.documentElement.classList.toggle('xl', on);
  $('xlBtn').setAttribute('aria-pressed', String(on));
  drawMap();
}
$('xlBtn').addEventListener('click', () =>
  setXl(!document.documentElement.classList.contains('xl')));

// ---------- recent searches: this browser only, never uploaded ----------
const RECENT_KEY = 'drive.webRecent.v1';
const loadRecent = () => { try { return parseRecentPlaces(JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')); } catch { return []; } };
const saveRecent = (list) => { try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* private mode */ } };
const rememberRecent = (place) => saveRecent(addRecentPlace(loadRecent(), place));

// ---------- place fields: recent + local suggestions + Nominatim fallback ----------
function wireField(inputId, listId, key) {
  const input = $(inputId), list = $(listId);
  let timer = null, seq = 0;
  const render = (places, status = '') => {
    list.innerHTML = '';
    if (status) {
      const d = document.createElement('div'); d.className = 'note'; d.textContent = status; list.append(d);
    }
    for (const p of places) {
      const row = document.createElement('div'); row.style.display = 'flex'; row.style.gap = '6px';
      const b = document.createElement('button');
      b.type = 'button'; b.setAttribute('role', 'option'); b.style.flex = '1'; b.style.minHeight = '52px';
      b.append(document.createTextNode(`${p.recent ? '🕐 ' : ''}${p.label}`));
      const s = document.createElement('small');
      s.textContent = p.recent ? 'recent · on this device' : p.source === 'bundled' ? 'saved place' : 'OpenStreetMap';
      b.append(s);
      b.addEventListener('click', () => {
        state[key] = p; input.value = p.label; list.innerHTML = ''; rememberRecent(p);
      });
      row.append(b);
      if (p.recent) {
        const del = document.createElement('button');
        del.type = 'button'; del.textContent = '✕'; del.style.minWidth = '52px'; del.style.minHeight = '52px';
        del.setAttribute('aria-label', `Delete recent search ${p.label}`);
        del.addEventListener('click', () => { saveRecent(removeRecentPlace(loadRecent(), p.label)); render(places.filter((x) => x.label !== p.label)); });
        row.append(del);
      }
      list.append(row);
    }
    if (places.some((p) => p.recent)) {
      const clear = document.createElement('button');
      clear.type = 'button'; clear.textContent = 'Clear recent searches'; clear.style.minHeight = '52px';
      clear.addEventListener('click', () => { saveRecent([]); render(places.filter((p) => !p.recent)); });
      list.append(clear);
    }
  };
  input.addEventListener('input', () => {
    state[key] = findPlace(input.value); // exact typed place resolves locally
    const recent = searchRecentPlaces(input.value, loadRecent());
    const local = mergeSuggestions({ recent, local: searchPlaces(input.value) });
    render(local, input.value.trim().length >= 3 ? 'Searching places…' : '');
    clearTimeout(timer);
    const q = input.value.trim(), mySeq = ++seq;
    if (q.length < 3) return;
    timer = setTimeout(async () => { // debounced remote fallback
      try {
        const res = await fetch(nominatimUrl(q), { headers: { Accept: 'application/json' } });
        if (mySeq !== seq) return;
        if (!res.ok) throw new Error(`place search ${res.status}`);
        const hits = (await res.json()).map((h) => ({
          label: h.display_name, name: h.display_name,
          lat: Number(h.lat), lon: Number(h.lon), source: 'nominatim',
        })).filter((h) => Number.isFinite(h.lat));
        // Recent (max 2) first, live results unmasked; exact typed
        // place ranks first among bundled+remote.
        const ranked = rankPlaces([...searchPlaces(q), ...hits], q);
        const merged = mergeSuggestions({ recent: searchRecentPlaces(q, loadRecent()), local: ranked });
        render(merged, merged.length ? '' : `No places found for “${q}” — check spelling.`);
      } catch {
        if (mySeq === seq) render(local, 'Live place search failed (offline?) — recent + saved places still work.');
      }
    }, 450);
  });
}
wireField('fromInput', 'fromList', 'from');
wireField('toInput', 'toList', 'to');

async function resolveTyped(key, inputId) {
  if (state[key]) return state[key];
  const q = $(inputId).value.trim();
  const local = findPlace(q) || searchPlaces(q, 1)[0];
  if (local && (findPlace(q) || q.length >= 3)) { state[key] = local; return local; }
  const res = await fetch(nominatimUrl(q), { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error('Place search failed');
  const hits = (await res.json()).map((h) => ({
    label: h.display_name, name: h.display_name,
    lat: Number(h.lat), lon: Number(h.lon), source: 'nominatim',
  }));
  if (!hits.length) throw new Error(`No place found for “${q}”`);
  state[key] = rankPlaces(hits, q)[0];
  return state[key];
}

// ---------- GPS (honest no-fix state, never a silent default) ----------
$('gpsBtn').addEventListener('click', () => {
  if (!navigator.geolocation) {
    $('gpsStatus').textContent = 'GPS is not available in this browser. Type your start instead.';
    return;
  }
  $('gpsStatus').textContent = 'Asking for GPS…';
  navigator.geolocation.getCurrentPosition((pos) => {
    state.gps = { lat: pos.coords.latitude, lon: pos.coords.longitude,
      heading: pos.coords.heading, speedMph: pos.coords.speed != null ? pos.coords.speed * 2.237 : null };
    state.from = { ...state.gps, label: 'My GPS location', source: 'gps' };
    $('fromInput').value = 'My GPS location';
    $('gpsStatus').textContent = `GPS fix: ${state.gps.lat.toFixed(4)}, ${state.gps.lon.toFixed(4)}`
      + (pos.coords.accuracy ? ` (±${Math.round(pos.coords.accuracy)} m)` : '');
    drawMap();
  }, (err) => {
    $('gpsStatus').textContent = `No GPS fix (${err.message}). Start stays as typed — no location was assumed.`;
  }, { enableHighAccuracy: true, timeout: 12000 });
});

// ---------- Garage: fuel type lives on the vehicle, Garage only ----------
const store = {
  get(k, fallback) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: session-only */ } },
};
let garage = sanitizeGarage(store.get('drive.webGarage.v1', null));
const veh = () => selectedVehicle(garage);
function saveGarage() { store.set('drive.webGarage.v1', garage); }
function renderGarage() {
  const v = veh();
  $('vehicleLine').textContent = `🚐 ${v.name} · ${v.fuelType} · ${v.mpg} MPG · $${Number(v.price).toFixed(2)}/gal (edit in Garage)`;
  $('mpgInput').value = v.mpg; $('fuelType').value = v.fuelType;
  $('priceInput').value = Number(v.price).toFixed(2);
  const box = $('garageList'); box.innerHTML = '';
  for (const item of garage.vehicles) {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('aria-pressed', String(item.id === garage.selectedId));
    b.textContent = `${item.name} · ${item.fuelType} · ${item.mpg} MPG`;
    b.addEventListener('click', () => { garage.selectedId = item.id; saveGarage(); renderGarage(); reprice(); });
    box.append(b);
  }
}
$('fuelType').addEventListener('change', () => {
  veh().fuelType = $('fuelType').value;
  veh().price = FUEL_DEFAULTS[veh().fuelType];
  saveGarage(); renderGarage(); reprice();
});
for (const id of ['mpgInput', 'priceInput']) $(id).addEventListener('change', () => {
  if (Number($('mpgInput').value) > 0) veh().mpg = Number($('mpgInput').value);
  if (Number($('priceInput').value) > 0) veh().price = Number($('priceInput').value);
  saveGarage(); renderGarage(); reprice();
});
$('addVehBtn').addEventListener('click', () => {
  const name = $('newVehName').value.trim();
  if (!name) { $('garageMsg').textContent = 'Name the vehicle first.'; return; }
  if (garage.vehicles.length >= 12) { $('garageMsg').textContent = 'Garage is full (12 vehicles).'; return; }
  const item = { id: `veh-${Date.now()}`, name, fuelType: 'gas', mpg: 30, price: FUEL_DEFAULTS.gas };
  garage.vehicles.push(item); garage.selectedId = item.id;
  $('newVehName').value = ''; $('garageMsg').textContent = `Added ${name} — set its fuel, MPG and price above.`;
  saveGarage(); renderGarage(); reprice();
});
renderGarage();
scenicOn = scenicConsentFromStore(store.get('drive.webScenic.v1', null));
renderScenicBtn();
$('scenicBtn').addEventListener('click', () => {
  scenicOn = !scenicOn;
  store.set('drive.webScenic.v1', scenicOn);
  scenicKey = '';
  renderScenicBtn(); renderScenic();
});
function reprice() {
  if (!state.routes.length) return;
  for (const r of state.routes) Object.assign(r, estimateFuel({
    miles: r.miles, minutes: r.minutes,
    mpg: veh().mpg, fuelPrice: veh().price,
  }));
  state.routes = orderRoutes(state.routes);
  state.selected = preselectedIndex(state.routes);
  renderRoutes(); drawMap();
}

// ---------- routing: OSRM live, labeled fixture only on ?fixture=1 ----------
function osrmToRoute(r) {
  const steps = r.legs.flatMap((l) => l.steps || []);
  const miles = r.distance / 1609.344, minutes = r.duration / 60;
  return { miles, minutes, steps,
    coords: (r.geometry?.coordinates || []).map(([lon, lat]) => ({ lat, lon })),
    ...estimateFuel({ miles, minutes, mpg: veh().mpg, fuelPrice: veh().price }) };
}
async function compare() {
  if (!navigator.onLine) {
    $('status').textContent = 'Offline — reroute queued, not faked. Your last compared route stays below; tap Compare again when reconnected.';
    return;
  }
  $('status').textContent = 'Routing…';
  try {
    const from = await resolveTyped('from', 'fromInput');
    const to = await resolveTyped('to', 'toInput');
    const res = await fetch(osrmUrl(from, to));
    if (!res.ok) throw new Error(`Routing service returned ${res.status}`);
    const data = await res.json();
    if (data.code !== 'Ok' || !data.routes?.length) throw new Error('No route found between those places');
    state.routes = orderRoutes(data.routes.map(osrmToRoute));
    state.source = 'live OSRM';
    store.set('drive.webLastRoute.v1', { at: Date.now(), from: from.label, to: to.label,
      routes: state.routes.map((r) => ({ role: r.role, miles: r.miles, minutes: r.minutes })) });
    renderOffline();
    $('status').textContent = `${state.routes.length} route(s) from OSRM. Estimate — no live traffic.`;
  } catch (err) {
    state.routes = []; state.source = null;
    $('status').textContent = `Could not route: ${err.message}. Check the places and connection, then try again.`;
  }
  state.selected = preselectedIndex(state.routes);
  renderRoutes(); drawMap();
}
$('goBtn').addEventListener('click', compare);

// Fixture routes for staged screenshots/tests — always labeled, never
// presented as live routing. Clairemont Mesa → Bonita Cove shapes.
function fixtureRoutes() {
  const mk = (pts, miles, minutes, road, lanes) => {
    const steps = pts.slice(0, -1).map((p, i) => ({
      name: road, ref: road.startsWith('I-') ? road : '',
      distance: miles * 1609.344 / (pts.length - 1), duration: minutes * 60 / (pts.length - 1),
      maneuver: { type: i === 0 ? 'depart' : 'turn',
        modifier: i % 2 ? 'slight right' : 'slight left', location: [p.lon, p.lat] },
      intersections: lanes && i === 1 ? [{ lanes }] : [],
    }));
    steps.push({ name: '', distance: 0, duration: 0,
      maneuver: { type: 'arrive', location: [pts.at(-1).lon, pts.at(-1).lat] }, intersections: [] });
    // Densify the labeled fixture polyline (same shape) so the
    // handoff via-points are exercised like real OSRM geometry.
    const coords = pts.flatMap((p, i) => i === pts.length - 1 ? [p]
      : Array.from({ length: 8 }, (_, k) => ({
        lat: p.lat + (pts[i + 1].lat - p.lat) * (k / 8),
        lon: p.lon + (pts[i + 1].lon - p.lon) * (k / 8) })));
    return { miles, minutes, steps, coords,
      ...estimateFuel({ miles, minutes, mpg: veh().mpg, fuelPrice: veh().price }) };
  };
  const P = (lat, lon) => ({ lat, lon });
  return orderRoutes([
    mk([P(32.834, -117.19), P(32.815, -117.205), P(32.79, -117.235), P(32.772, -117.252)],
      6.4, 17, 'Balboa Ave'),
    mk([P(32.834, -117.19), P(32.83, -117.16), P(32.79, -117.17), P(32.772, -117.24), P(32.772, -117.252)],
      11.8, 15, 'I-805', [{ indications: ['straight'], valid: true },
        { indications: ['straight', 'slight right'], valid: true },
        { indications: ['right'], valid: false }]),
    mk([P(32.834, -117.19), P(32.80, -117.21), P(32.78, -117.22), P(32.772, -117.252)],
      7.9, 21, 'Ingraham St'),
  ]);
}

// ---------- route cards + handoff ----------
// ---------- scenic suggestions: consent DEFAULT OFF ----------
// Off = no fetch, no card. On = one Overpass check of public OSM
// features near the longer route; honest-empty shows a plain
// no-suggestion note, never a fake scenic claim.
let scenicKey = '', scenicSeq = 0;
const scenicFeedback = () => {
  const raw = store.get('drive.webScenicFeedback.v1', []);
  return Array.isArray(raw) ? raw.filter((f) => f && ['liked', 'skipped'].includes(f.kind)) : [];
};
function renderScenicBtn() {
  $('scenicBtn').textContent = `🌅 Scenic suggestions: ${scenicOn ? 'ON' : 'off'}`;
  $('scenicBtn').setAttribute('aria-pressed', String(scenicOn));
}
async function renderScenic() {
  const card = $('scenicCard'), note = $('scenicNote');
  if (!scenicOn || state.routes.length < 2) {
    scenicSeq += 1; card.hidden = true; card.innerHTML = ''; note.textContent = '';
    return;
  }
  const pick = pickScenicCandidate(state.routes);
  if (!pick) { card.hidden = true; note.textContent = ''; return; }
  const key = `${state.routes.map((r) => r.miles.toFixed(2)).join('/')}|${veh().mpg}|${veh().price}`;
  if (key === scenicKey) return;
  scenicKey = key;
  const seq = ++scenicSeq;
  note.textContent = '🌅 Checking public map data for a scenic way…';
  let features = [], fetchNote = null;
  try {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(scenicQuery(scenicCenters(pick.candidate.coords || [])))}`,
    });
    if (!res.ok) throw new Error(`Overpass ${res.status}`);
    features = parseScenicFeatures(await res.json());
    if (!features.length) fetchNote = 'no coast, water, park or viewpoint mapped near this route';
  } catch (e) { fetchNote = `scenic map check failed (${e.message})`; }
  if (seq !== scenicSeq) return;
  const skippedRecent = scenicFeedback()
    .filter((f) => f.kind === 'skipped' && Date.now() - f.at <= 30 * 86400000).length;
  const result = evaluateScenicWeb({
    routes: state.routes, features,
    vehicle: { mpg: veh().mpg, price: veh().price },
    enabled: scenicOn, skippedRecent,
  });
  if (!result.suggest) {
    card.hidden = true; card.innerHTML = '';
    note.textContent = `🌅 Scenic check: ${fetchNote || result.reason} — no suggestion.`;
    return;
  }
  note.textContent = '';
  card.hidden = false; card.innerHTML = '';
  const title = document.createElement('h3'); title.textContent = `🌅 ${result.card.title}`;
  const cost = document.createElement('p'); cost.className = 'eta'; cost.textContent = result.card.costLine;
  card.append(title, cost);
  for (const line of result.card.why) {
    const w = document.createElement('p'); w.className = 'note'; w.textContent = `• ${line}`; card.append(w);
  }
  const row = document.createElement('div'); row.className = 'driveBtns';
  const answer = (kind) => {
    store.set('drive.webScenicFeedback.v1',
      [...scenicFeedback(), { kind, at: Date.now() }].slice(-50));
    state.selected = kind === 'liked' ? result.candidateIndex : result.shortestIndex;
    card.hidden = true; note.textContent = '';
    renderRoutes(); drawMap();
  };
  const accept = document.createElement('button');
  accept.type = 'button'; accept.className = 'primary'; accept.textContent = 'Take the scenic way';
  accept.addEventListener('click', () => answer('liked'));
  const keep = document.createElement('button');
  keep.type = 'button'; keep.textContent = 'Keep shortest';
  keep.addEventListener('click', () => answer('skipped'));
  row.append(accept, keep); card.append(row);
  const foot = document.createElement('p'); foot.className = 'note';
  foot.textContent = result.card.footer; card.append(foot);
}
function renderRoutes() {
  renderScenic();
  const box = $('routeCards'); box.innerHTML = '';
  state.routes.forEach((r, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'routeCard';
    b.style.borderLeftColor = r.color;
    b.setAttribute('aria-pressed', String(i === state.selected));
    b.innerHTML = `<span><span class="role"></span><br><span class="nums"></span></span>`
      + `<span class="price"></span>`;
    b.querySelector('.role').textContent = `${r.smartest ? '🌱 ' : r.fastest ? '⚡ ' : ''}${r.role}`;
    b.querySelector('.nums').textContent =
      `${r.miles.toFixed(1)} mi · ${fmtMinutes(r.minutes)} · ${r.gallons.toFixed(2)} gal`;
    b.querySelector('.price').textContent = fmtMoney(r.cost);
    b.addEventListener('click', () => { state.selected = i; renderRoutes(); drawMap(); updateEta(); });
    box.append(b);
  });
  const r = state.routes[state.selected];
  const show = !!r && state.from && state.to;
  // Handoff carries the selected route's via-points (up to 9,
  // destination last — native 2026-12-22c parity); origin->dest
  // alone let Google/Apple re-route onto the freeway.
  const wps = show ? routeWaypoints(r.coords, r.miles, r.steps) : [];
  for (const [id, url] of [['googleLink', show && googleMapsUrl(state.from, state.to, wps)],
                           ['appleLink', show && appleMapsUrl(state.from, state.to, wps)]]) {
    $(id).hidden = !url; if (url) $(id).href = url;
  }
  updateEta();
}
function updateEta() {
  const r = state.routes[state.selected];
  if (!r) { $('etaLine').textContent = 'Pick a route, then simulate or follow GPS.'; return; }
  const eta = new Date(Date.now() + r.minutes * 60000);
  $('etaLine').textContent = `${r.role}: ${fmtMinutes(r.minutes)} · ETA `
    + `${eta.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · Estimate — no live traffic`;
}

// ---------- map: canvas is primary; Leaflet tiles are an async extra ----------
// Boot never waits on the CDN (leg19: ~4.4s gate). Leaflet loads after
// first paint; if it never arrives the canvas route/POV/ring still work.
// During nav the canvas stays up: Leaflet cannot rotate heading-up and
// would hide the transparent outline ring + POV.
function loadLeafletAsync() {
  if (leafletTried || window.L) { tryLeaflet(); return; }
  leafletTried = true;
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
  document.head.append(css);
  const js = document.createElement('script');
  js.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
  js.async = true;
  const bail = setTimeout(() => { js.remove(); }, 6000); // canvas stays
  js.onload = () => { clearTimeout(bail); drawMap(); };
  js.onerror = () => clearTimeout(bail);
  document.head.append(js);
}
function tryLeaflet() {
  if (state.nav) { // POV + ring live on canvas only
    $('leafletMap').hidden = true; $('mapCanvas').hidden = false; return;
  }
  if (leaflet) { $('leafletMap').hidden = false; $('mapCanvas').hidden = true; return; }
  if (!window.L || !state.routes.length) return;
  try {
    $('leafletMap').hidden = false; $('mapCanvas').hidden = true;
    leaflet = window.L.map('leafletMap');
    window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      { attribution: '© OpenStreetMap contributors' }).addTo(leaflet);
    $('mapNote').textContent = 'Street map: OpenStreetMap tiles via Leaflet CDN (needs network; canvas fallback draws offline).';
  } catch { leaflet = null; $('leafletMap').hidden = true; $('mapCanvas').hidden = false; }
}
function drawLeaflet() {
  if (!leaflet) return;
  leafletLines.forEach((l) => l.remove()); leafletLines = [];
  const bounds = [];
  state.routes.forEach((r, i) => {
    const latlngs = r.coords.map((p) => [p.lat, p.lon]);
    bounds.push(...latlngs);
    leafletLines.push(window.L.polyline(latlngs, {
      color: r.color, weight: i === state.selected ? 7 : 4,
      opacity: i === state.selected ? 1 : 0.55,
    }).addTo(leaflet));
  });
  const loc = state.gps;
  if (loc) leafletLines.push(window.L.circleMarker([loc.lat, loc.lon], {
    radius: 15, color: '#F5C26B', weight: 4, fill: false, // outline ring, road visible
  }).addTo(leaflet));
  if (bounds.length && !state.nav) leaflet.fitBounds(bounds, { padding: [24, 24] });
}
function project(points, w, h, center, scale, headingDeg) {
  const cosLat = Math.cos(center.lat * Math.PI / 180);
  const rot = headingDeg ? -headingDeg * Math.PI / 180 : 0;
  return points.map((p) => {
    let x = (p.lon - center.lon) * cosLat * scale;
    let y = -(p.lat - center.lat) * scale;
    if (rot) { const c = Math.cos(rot), s = Math.sin(rot);
      [x, y] = [x * c - y * s, x * s + y * c]; }
    return [w / 2 + x, h * (state.nav ? 0.68 : 0.5) + y];
  });
}
function drawMap() {
  tryLeaflet(); drawLeaflet();
  const canvas = $('mapCanvas'), ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 800, h = canvas.clientHeight || 420;
  canvas.width = w * dpr; canvas.height = h * dpr; ctx.scale(dpr, dpr);
  ctx.fillStyle = '#191512'; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#2A251F'; ctx.lineWidth = 1; // schematic street grid
  for (let x = 0; x < w; x += 44) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  for (let y = 0; y < h; y += 44) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
  const all = state.routes.flatMap((r) => r.coords);
  const navPos = state.nav?.pos;
  const center = navPos || (all.length
    ? { lat: all.reduce((a, p) => a + p.lat, 0) / all.length,
        lon: all.reduce((a, p) => a + p.lon, 0) / all.length }
    : state.from);
  const span = all.length ? Math.max(0.02,
    Math.max(...all.map((p) => p.lat)) - Math.min(...all.map((p) => p.lat)),
    Math.max(...all.map((p) => p.lon)) - Math.min(...all.map((p) => p.lon))) : 0.08;
  const zoom = state.nav ? zoomForSpeedMph(state.nav.speedMph ?? 25) : null;
  const scale = state.nav ? (zoom ? Math.pow(2, zoom - 14) * 900 : 2400)
    : Math.min(w, h) * 0.82 / span;
  const heading = state.nav?.heading ?? 0;
  state.routes.forEach((r, i) => {
    const pts = project(r.coords, w, h, center, scale, heading);
    ctx.beginPath();
    pts.forEach(([x, y], j) => j ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.strokeStyle = '#FAF6EF'; ctx.lineWidth = i === state.selected ? 10 : 6;
    ctx.lineJoin = 'round'; ctx.stroke(); // casing
    ctx.strokeStyle = r.color; ctx.lineWidth = i === state.selected ? 6 : 3.5;
    ctx.globalAlpha = i === state.selected ? 1 : 0.6; ctx.stroke(); ctx.globalAlpha = 1;
  });
  const pin = (p, label, color) => {
    if (!p) return;
    const [[x, y]] = project([p], w, h, center, scale, heading);
    ctx.beginPath(); ctx.arc(x, y, 9, 0, 7); ctx.fillStyle = color; ctx.fill();
    ctx.fillStyle = '#FAF6EF'; ctx.font = 'bold 13px system-ui';
    ctx.fillText(label, x + 13, y + 4);
  };
  pin(state.from, 'From', '#F2B33D'); pin(state.to, 'To', '#C7431F');
  // Location icon: transparent outline ring — road stays visible through it.
  const loc = navPos || state.gps;
  if (loc) {
    const [[x, y]] = project([loc], w, h, center, scale, heading);
    ctx.beginPath(); ctx.arc(x, y, 15, 0, 7);
    ctx.strokeStyle = '#F5C26B'; ctx.lineWidth = 4; ctx.stroke(); // no fill
    ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7);
    ctx.strokeStyle = '#FAF6EF'; ctx.lineWidth = 2; ctx.stroke(); // outline dot
    ctx.beginPath(); ctx.moveTo(x, y - 24); ctx.lineTo(x - 7, y - 12); ctx.lineTo(x + 7, y - 12);
    ctx.closePath(); ctx.strokeStyle = '#F5C26B'; ctx.lineWidth = 3; ctx.stroke();
  }
  ctx.fillStyle = '#C9BBA6'; ctx.font = '12px system-ui';
  ctx.fillText(state.source === 'fixture'
    ? 'Demo fixture routes — not live routing' : 'Schematic map — not to scale', 10, h - 10);
}
window.addEventListener('resize', drawMap);

// ---------- navigation: simulated playback + real GPS follow ----------
function routePointAt(r, t) { // t 0..1 along geometry by segment count
  const pts = r.coords;
  if (pts.length < 2) return pts[0];
  const segLens = pts.slice(1).map((p, i) => haversineMi(pts[i], p));
  const total = segLens.reduce((a, b) => a + b, 0) || 1;
  let target = t * total;
  for (let i = 0; i < segLens.length; i++) {
    if (target <= segLens[i]) {
      const f = segLens[i] ? target / segLens[i] : 0;
      return { lat: pts[i].lat + (pts[i + 1].lat - pts[i].lat) * f,
        lon: pts[i].lon + (pts[i + 1].lon - pts[i].lon) * f,
        heading: bearingDeg(pts[i], pts[i + 1]) };
    }
    target -= segLens[i];
  }
  return { ...pts.at(-1), heading: bearingDeg(pts.at(-2), pts.at(-1)) };
}
function showNav(pos, speedMph, t) {
  const r = state.routes[state.selected];
  if (!r) return;
  const stepIdx = stepIndexAtFraction(r.steps, t);
  const step = r.steps[stepIdx];
  $('navBanner').hidden = false;
  $('navArrow').textContent = maneuverArrow(step);
  $('navText').textContent = maneuverText(step);
  const lanes = lanesForStep(r.steps, stepIdx);
  $('navLanes').textContent = lanes
    ? `Lanes: ${lanes.lanes.map((l) => l.arrows.join('') + (l.valid ? ' ✓' : '')).join('  ')}`
    : 'No lane data from OSRM for this turn';
  const remainMin = r.minutes * (1 - t);
  $('etaLine').textContent = `${Math.round(speedMph)} mph · ${fmtMinutes(remainMin)} left · `
    + `ETA ${new Date(Date.now() + remainMin * 60000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    + ' · Estimate — no live traffic';
  if (state.voice && state.nav && state.nav.spokenStep !== stepIdx
      && 'speechSynthesis' in window) {
    state.nav.spokenStep = stepIdx;
    speechSynthesis.speak(new SpeechSynthesisUtterance(maneuverText(step)));
  }
}
function startSim(startT = 0) {
  const r = state.routes[state.selected];
  if (!r) { $('status').textContent = 'Compare routes first, then simulate.'; return; }
  stopNav();
  state.nav = { mode: 'sim', t: startT, spokenStep: -1, pos: routePointAt(r, startT),
    heading: 0, speedMph: 30 };
  $('stopNavBtn').hidden = false;
  const tick = () => {
    if (!state.nav) return;
    state.nav.t = Math.min(1, state.nav.t + 0.004);
    const p = routePointAt(r, state.nav.t);
    state.nav.pos = p; state.nav.heading = p.heading;
    state.nav.speedMph = 18 + 32 * Math.sin(state.nav.t * Math.PI); // city→fast→city
    showNav(p, state.nav.speedMph, state.nav.t); drawMap();
    if (state.nav.t >= 1) { $('navText').textContent = 'Arrived (simulation)'; stopNav(true); }
  };
  tick();
  state.nav.timer = setInterval(tick, 240);
}
function startFollow() {
  const r = state.routes[state.selected];
  if (!r) { $('status').textContent = 'Compare routes first, then follow GPS.'; return; }
  if (!navigator.geolocation) { $('status').textContent = 'GPS is not available in this browser.'; return; }
  stopNav();
  state.nav = { mode: 'gps', t: 0, spokenStep: -1, pos: null, heading: 0, speedMph: null };
  $('stopNavBtn').hidden = false;
  $('navBanner').hidden = false; $('navText').textContent = 'Waiting for GPS fix…';
  state.nav.watchId = navigator.geolocation.watchPosition((pos) => {
    const p = { lat: pos.coords.latitude, lon: pos.coords.longitude };
    state.gps = { ...p, heading: pos.coords.heading,
      speedMph: pos.coords.speed != null ? pos.coords.speed * 2.237 : null };
    // progress = nearest geometry point fraction (simple, honest)
    let best = 0, bestD = Infinity;
    r.coords.forEach((c, i) => { const d = haversineMi(p, c);
      if (d < bestD) { bestD = d; best = i; } });
    state.nav.t = r.coords.length > 1 ? best / (r.coords.length - 1) : 0;
    state.nav.pos = p;
    state.nav.heading = pos.coords.heading ?? state.nav.heading;
    state.nav.speedMph = state.gps.speedMph;
    showNav(p, state.gps.speedMph ?? 0, state.nav.t); drawMap();
  }, (err) => { $('navText').textContent = `No GPS fix (${err.message})`; },
  { enableHighAccuracy: true });
}
function stopNav(keepBanner = false) {
  if (state.nav?.timer) clearInterval(state.nav.timer);
  if (state.nav?.watchId != null) navigator.geolocation?.clearWatch(state.nav.watchId);
  state.nav = null;
  $('stopNavBtn').hidden = true;
  if (!keepBanner) $('navBanner').hidden = true;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  drawMap(); updateEta();
}
$('simBtn').addEventListener('click', () => startSim());
$('followBtn').addEventListener('click', startFollow);
$('stopNavBtn').addEventListener('click', () => stopNav());
$('voiceBtn').addEventListener('click', () => {
  state.voice = !state.voice;
  $('voiceBtn').textContent = state.voice ? '🔊 Voice on' : '🔇 Voice off';
  $('voiceBtn').setAttribute('aria-pressed', String(state.voice));
  if (!state.voice && 'speechSynthesis' in window) speechSynthesis.cancel();
});

// ---------- waitlist (real backend, honest states) ----------
// Posts to the Cloudflare Worker + D1 waitlist (waitlist-countable/).
// Joined ONLY when the backend stored it and said so; no
// confirmation email is promised (none is sent).
$('wlForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('wlEmail').value.trim();
  const btn = e.target.querySelector('button[type=submit]');
  if (btn.disabled) return; // no double-submit
  if (!$('wlConsent').checked) {
    $('wlMsg').textContent = 'Tick the box so we can email you at launch.';
    return;
  }
  btn.disabled = true;
  $('wlMsg').textContent = 'Joining…';
  try {
    const res = await fetch('/api/waitlist', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ email, consent: true, website: e.target.website.value, source: 'web-app' }),
    });
    const data = await res.json().catch(() => ({}));
    if (data.ok && data.already) $('wlMsg').textContent = 'That email is already on the list.';
    else if (data.ok) $('wlMsg').textContent = data.position
      ? `✅ You're on the list — #${data.position}. One launch email, no spam.`
      : "✅ You're on the list. One launch email, no spam.";
    else if (res.status === 429) $('wlMsg').textContent = 'Too many tries — wait an hour. Not added yet.';
    else if (res.status === 404 || res.status === 405) $('wlMsg').textContent = 'Waitlist backend is not live yet — your email was not stored.';
    else $('wlMsg').textContent = 'Not confirmed — your email was not added. Please try again.';
  } catch {
    $('wlMsg').textContent = 'Could not join — not confirmed. Your email was not added.';
  } finally { btn.disabled = false; }
});

// ---------- miles recorder (native 22b/c parity, local-only) ----------
let recSessions = [], recActive = null, recMode = 'drive', recWatch = null, recTimer = null;
{
  const clean = sanitizeRecorder(store.get('drive.webMilesRecorder.v1', null));
  recSessions = clean.sessions;
  if (clean.active) { // killed page: close it at last crumb, never silently resume
    recSessions = [stopRecorderSession(clean.active,
      clean.active.crumbs.at(-1)?.at ?? clean.active.startedAt), ...recSessions];
    store.set('drive.webMilesRecorder.v1', { sessions: recSessions, active: null });
  }
}
function persistRec() { store.set('drive.webMilesRecorder.v1', { sessions: recSessions, active: recActive }); }
function renderRec() {
  const all = recActive ? [recActive, ...recSessions] : recSessions;
  const today = todayMiles(all);
  $('recBig').textContent = recActive ? `${sessionMiles(recActive).toFixed(2)} mi`
    : `${today.miles.toFixed(2)} mi today`;
  $('recSplit').textContent = `🚗 ${today.driveMiles.toFixed(2)} mi driven · 🚶 ${today.walkMiles.toFixed(2)} mi walked today`;
  $('recStatus').textContent = recActive
    ? `⏺ Recording ${recActive.mode} · ${formatElapsed(Date.now() - recActive.startedAt)} · ${recActive.crumbs.length} GPS points`
    : today.sessions ? `${today.sessions} recording${today.sessions === 1 ? '' : 's'} · ${today.minutes} min today`
      : 'Pick Drive or Walk, tap ⏺ Record. GPS breadcrumbs count the miles.';
  $('recDriveBtn').setAttribute('aria-pressed', String(recMode === 'drive'));
  $('recWalkBtn').setAttribute('aria-pressed', String(recMode === 'walk'));
  $('recBtn').textContent = recActive ? '■ Stop recording' : `⏺ Record ${recMode}`;
  const hist = $('recHistory'); hist.innerHTML = '';
  for (const d of dailyMiles(all).slice(0, 3)) { // Cullen: last ~3 days
    const row = document.createElement('div'); row.className = 'recDay';
    const a = document.createElement('span'); a.textContent = d.day;
    const b = document.createElement('span');
    b.textContent = `🚗 ${d.driveMiles.toFixed(2)} · 🚶 ${d.walkMiles.toFixed(2)} mi · ${d.minutes} min`;
    row.append(a, b); hist.append(row);
  }
}
$('recDriveBtn').addEventListener('click', () => { if (!recActive) { recMode = 'drive'; renderRec(); } });
$('recWalkBtn').addEventListener('click', () => { if (!recActive) { recMode = 'walk'; renderRec(); } });
$('recBtn').addEventListener('click', () => {
  if (recActive) {
    if (recWatch != null) navigator.geolocation?.clearWatch(recWatch);
    recWatch = null; clearInterval(recTimer); recTimer = null;
    recSessions = [stopRecorderSession(recActive, Date.now()), ...recSessions];
    recActive = null; persistRec(); renderRec();
    return;
  }
  if (!navigator.geolocation) {
    $('recStatus').textContent = 'GPS is not available in this browser — recording not started.';
    return;
  }
  recActive = createRecorderSession(Date.now(), recMode);
  persistRec(); renderRec();
  recTimer = setInterval(renderRec, 1000);
  recWatch = navigator.geolocation.watchPosition((pos) => {
    if (!recActive) return;
    const next = addRecorderFix(recActive, { lat: pos.coords.latitude, lon: pos.coords.longitude,
      accuracy: pos.coords.accuracy, timestamp: pos.timestamp });
    if (next !== recActive) { recActive = next; persistRec(); }
    renderRec();
  }, (err) => { $('recStatus').textContent = `No GPS fix (${err.message}) — still recording, 0 miles added.`; },
  { enableHighAccuracy: true });
});
renderRec();

// Forget driving history (two-tap): recorded miles + recent
// searches + scenic feedback on this device. Garage stays.
let forgetArmed = false;
$('forgetBtn').addEventListener('click', () => {
  if (!forgetArmed) {
    forgetArmed = true;
    $('forgetBtn').textContent = 'Tap again to forget driving history';
    return;
  }
  forgetArmed = false;
  $('forgetBtn').textContent = 'Forget my driving history';
  recSessions = []; recActive = null; persistRec(); renderRec();
  saveRecent([]);
  store.set('drive.webScenicFeedback.v1', []);
  scenicKey = '';
  $('forgetMsg').textContent = 'Driving history forgotten on this device: recorded miles, recent searches and scenic feedback cleared.';
});

// ---------- offline status (honest: shell saved, routing needs network) ----------
function renderOffline() {
  const last = store.get('drive.webLastRoute.v1', null);
  const lastText = last ? ` Last compared route saved ${new Date(last.at).toLocaleString()}: ${last.from} → ${last.to}.` : ' No saved route yet — compare once while online.';
  $('offlineStatus').textContent = (navigator.onLine
    ? 'Online. App shell is cached for offline opening.'
    : 'Offline. App shell, Garage and recorded miles still open; new routes wait for a connection.') + lastText;
}
window.addEventListener('online', renderOffline);
window.addEventListener('offline', renderOffline);
renderOffline();

// ---------- boot ----------
requestAnimationFrame(() => setTimeout(loadLeafletAsync, 0)); // after first paint
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
if (params.get('fixture') === '1') {
  state.routes = fixtureRoutes(); state.source = 'fixture';
  state.selected = preselectedIndex(state.routes);
  $('status').textContent = 'Demo fixture routes (staged screenshots/tests) — not live routing. Tap Compare routes for live OSRM.';
  renderRoutes(); drawMap();
  if (params.get('nav') === 'sim') {
    startSim(Math.min(0.95, Math.max(0, Number(params.get('t') || 0.35))));
    if (params.get('freeze') === '1' && state.nav) clearInterval(state.nav.timer);
  }
} else {
  drawMap();
  if (params.get('live') === '1') compare();
}
