# Slow Drive Web — staged web-2026-12-23a (live still web-2026-12-22c)

23a staged Dec 23 2026 finish lane, NOT published by that lane: scenic
suggestions consent toggle default OFF + honest-empty OSM check,
forget-driving-history, recorder edge parity, recent/Miramar (already
in tree). Coordinator batches publish to cullenbond.com/drive/app/;
until then live remains web-2026-12-22c. Publish-prep tree + sha
manifest: qa-review-swarm-2026-12-23/drive-finish/web-2026-12-23a/.

Bigger web Drive usable on other devices. Published 2026-12-22 as additive `drive/app/` on cullenbond-prod gh-pages
(commit f0994a3); landing `drive/index.html` + `drive/privacy.html` hashes
unchanged. 22b adds: ⏺ miles recorder (Drive/Walk separate, history,
local-only, foreground-only honest), Garage (fuel type on the vehicle,
Garage only; default Sprinter 2500 Diesel 22 MPG $8), offline shell +
saved last route + queued-reroute label. Waitlist posts to /api/waitlist;
on gh-pages that 404s and the form honestly says not stored.

## Run locally
`cd web-app && python3 -m http.server 18791` → http://127.0.0.1:18791/
- `?fixture=1` labeled demo routes (screenshots/tests, not live routing)
- `?fixture=1&nav=sim&t=0.35&freeze=1` frozen simulated-drive POV frame
- `?xl=1` XL text · `?live=1` auto-run live OSRM compare

## What it does
From/To with bundled local places (Clairemont Mesa, Bonita Cove, Torrey
Pines…) + debounced Nominatim fallback (San Diego viewbox bias,
bounded=0 so an explicit far place wins; "Bonita Park" near SD =
Bonita Cove). OSRM `alternatives=true&steps=true`. Route cards:
Fastest row 1 (freeway red/orange/yellow), Smartest row 2 preselected
(green), price/miles/minutes/gallons. Fuel: gallons = miles/MPG ×
speed factor; gas $6 / diesel $8 defaults, editable; MPG editable.
Google/Apple Maps handoff carries up to 9 via-points along the
selected route, destination always last (native 2026-12-22c parity;
2026-12-22a — before this the web handoff sent origin→destination
only, capped at 3 in logic, so Maps re-routed freely). GPS button with honest no-fix state —
default start is labeled, never silently assumed. Drive mode:
simulated playback + real GPS follow, heading-up POV, zoom by speed,
next-turn banner, lanes only when OSRM supplies them, voice
(speechSynthesis, maneuvers only, off by default), ETA labeled
"Estimate — no live traffic". Transparent outline location ring.
XL text toggle, ≥44px targets, 8px buttons, pizza tokens.
Waitlist is secondary and honest: posts to `/api/waitlist`
(Cloudflare Worker + D1, staged 2026-12-20); until that Worker
is deployed the form says the backend is not live and stores
nothing. No confirmation email is promised or sent.

## Map / offline limits
Leaflet + OSM tiles load from CDN when network allows. The bundled
canvas schematic map always renders (proven headless) and is the
offline fallback; it is not street detail. Service worker caches the
app shell only — routes/geocoding/tiles always hit the network.

## Tests
`node --test tests/web-app.test.mjs` (from repo root) — 14 tests:
cost math, Fastest/Smartest order + preselect + colors, absurd-detour
guard, lane parse, geocode ranking/alias, zoom, URLs, honesty checks.
No jsdom in workspace; DOM proof is headless-Chromium screenshots in
`shots/` + `shots/navsim.mp4` (frame sequence of simulated drive).

## Not proven
Live OSRM/Nominatim fetch inside a real browser (VM headless fetch
failed; both APIs answer via curl and OSRM sends CORS `*`), real GPS
follow, speechSynthesis voice, Leaflet tile rendering (CDN did not
load in VM), PWA install prompt, live waitlist signup (needs the Worker deployed first).
