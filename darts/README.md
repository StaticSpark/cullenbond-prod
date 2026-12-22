# Darts — free website, local stats

Virtual 501/301 darts for the phone browser: canvas board, big buttons,
few words, dark table look. Static, zero-dependency, same pattern as
`~/workspace/dominoes-web/`. The app worker uses the identical geometry
spec (segment order, radii, double-out) so web and app rules match.

- `index.html` — page + inline CSS
- `logic.js` — pure rules (geometry/`scoreAt`, match, bust, checkout
  hints, bots, room codes); loads in browser and Node
- `local-stats.js` — pure local score history (wins/losses, 3-dart
  average, 180s, best checkout, recent matches), device-only
- `app.js` — canvas board, aim/hold-to-steady throw, DOM wiring,
  `localStorage` persistence
- `test/` — `node:test` suites for logic + a DOM smoke check

## How to play

Matchmaking first: pick Play vs Bot / Create room / Join, then the
board appears. Touch (or hover / arrow keys) to aim, pull DOWN like a
slingshot (grab the pouch to keep your aim; hold Space on desktop),
release to throw. Board geometry is WDF-proportioned (451mm board,
340mm scoring, 12.7/31.8mm bulls, 8mm rings; radii in logic.js).
Free everywhere: no store, no account, no money path.
3 darts a turn, count down from 501 (or 301), finish on a double —
bust and the turn is void. First to 2 legs wins the match; the leg
starter alternates. 2–4 players, each Human or Bot.

`?demo=1` seeds a mid-game (You 170 on a checkout vs Bot 121)
for screenshots — it never touches saved state; a plain load
resumes a saved live match, otherwise shows matchmaking first.

## Local stats (Dec 20, 2026)

Finished matches record to `localStorage` on this device only
(`darts-local-stats-v1`): wins/losses, 3-dart average, 180 count,
best checkout, and recent matches, shown compactly on the home
screen under Your stats, with a clear-stats option. No account,
nothing sent anywhere. Practice and demo games are not recorded.
Room matches record on each player's own device for their own seat.

## Room codes — live sync (Dec 16, 2026)

Create room makes a 4-letter code + QR/share link (`?join=CODE`);
Join (or scanning the QR) really joins. Host-authoritative MQTT
(`net.js`, namespace `cullen-darts-v1` — the phone app's exact wire
protocol via pure `room.js`, so web↔app rooms interoperate): guests
send throw coordinates, the host validates token/turn, recomputes
every score, and broadcasts the board to every phone. Lobby shows
who's in; host can add bots and starts the match; guests wait for the
host. Honest edges: public broker, room code is the only secret (not
cryptographically secure; Supabase is the hardened next step), host
phone must stay in the room, late joiners watch but don't play.
Verified two-client from the VM: `node scripts/verify-room.js`
(EMQX: join, lobby, out-of-turn rejected, guest T20 → 441 both
boards). Local state persists on-device via `localStorage`; room
state lives on the host and never survives a reload.

## Get the app / QR

The page's "Get the app" section tells people to install Expo Go
(App Store / Google Play) and scan the QR. **The QR is pending the app
publish** — the page shows a "QR coming with the app publish"
placeholder. Never invent a QR or an Expo link.

**QR swap-in:** drop the publish's QR in as `expo-qr.png` next to
`index.html`. That's it — `app.js` shows the image automatically when
the file loads and keeps the placeholder when it doesn't.

## Run locally

```sh
cd ~/workspace/darts-web
python3 -m http.server 8000
# open http://localhost:8000/  (add ?demo=1 for the sample game)
node --test   # logic + smoke tests, no install needed
```

Screenshot (headless Chromium, 390px phone width, demo game):

```sh
~/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell \
  --disable-gpu --no-sandbox --hide-scrollbars --force-device-scale-factor=1 \
  --window-size=390,2650 --virtual-time-budget=4000 \
  --screenshot=$HOME/workspace/darts-shots/website.png \
  "file://$HOME/workspace/darts-web/index.html?demo=1"
```

## Deploy (staged, not live — Mac leg)

Target: **https://cullenbond.com/darts/**, additive only — root,
`/drive/`, and `/dominoes/` stay untouched. This VM leg does not
deploy; the Mac leg commits via Mac `gh` (logged in as StaticSpark),
same pattern as `/drive/` and `/dominoes/`.

1. In a `StaticSpark/cullenbond-prod` checkout on branch `gh-pages`,
   add only these files, copied from `~/workspace/darts-web/`:
   `darts/index.html`, `darts/logic.js`, `darts/local-stats.js`,
   `darts/app.js`, `darts/net.js`,
   `darts/room.js`, `darts/qr.js` (index.html loads it — omitting it
   breaks the room QR), `darts/privacy.html`, and
   `darts/expo-qr.png` **once the QR exists** (relative paths, no code
   changes). Do not touch root `index.html`, `CNAME`, `drive/`, or
   `dominoes/`.
2. Commit + push `gh-pages` (PR first if preferred — Cullen merges).
3. Verify after Pages cache clears (max-age=600, allow a few minutes):
   `curl -sI https://cullenbond.com/` , `.../drive/` , `.../dominoes/` ,
   and `.../darts/` all return 200.
