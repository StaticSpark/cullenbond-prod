# Dominoes — mock-money website

Play dominoes with virtual hands in the phone browser: each player sees
only their own tiles. Solo vs bots or party room, big tiles, few words.
Companion to the Expo app in `~/workspace/dominoes/` — `game.js`/`net.js`
here are vendored copies of the app's `src/game.js`/`src/net.js` (edit
there, re-vendor), `logic.js` is the score/mock-money rules.

Static, zero-dependency (Drive mock precedent). Cullen's Next.js + MUI rule
is for real sites; this mock stays static on purpose — three files, no build.

- `index.html` — page + inline CSS
- `logic.js` — room-code helpers (scorekeeper/mock-pot deleted Dec 16)
- `game.js` — vendored domino game logic (deal, legal moves, bots, scoring)
- `net.js` — vendored MQTT-over-WebSocket room client (public broker)
- `app.js` — DOM wiring + `localStorage` persistence
- `test/` — `node:test` suites for logic + a DOM smoke check

## Play

**Solo vs bots** for an instant game, or **Create party** / **Join** with
a 4-letter code — each phone/browser sees only its own hand, opponents
show tile counts. Draw: 2 players 9 chips each, 3 draw 7, 4 draw 5.
Round 1 the highest-double holder picks the opening double; later
rounds the winner of the last round plays first. The opening double
is the center spinner: all four outs open from the first double
(Cullen's rule 2026-12-18) — ← Left, Right →, ↑ Up, ↓ Down. Glowing caps show what
to match; gold + lifted = playable, dimmed = can't play. Tap a gold
tile, then a direction cap if it fits more than one out; Draw when
stuck, Pass when the boneyard is empty. **Auto-score (All Fives):**
after every play the open ends add up — 5, 10, 15… scores that many
points immediately. A double on an open end counts both halves
(5-5 = 10); played on, it stops counting. The center counts both
halves until two arms are covered; then all four ends count,
empty arms counting the spinner value. The count line
under the hint shows the addition. Play-out winner also scores
opponents' leftover pips; blocked board, lowest pips wins the
difference. The game counts its own score — **no scorekeeper, no
mock pot** (deleted Dec 16 per Cullen's rule). `?demo=1` seeds a
mid-game solo view (arms open) for screenshots.

## Balance — settle in person

A separate mock-$ balance ledger ($5/round default, locked pre-match,
running net + history, tap when settled) — settle in person, no real
money in the app. Points (first to 150) win; no credits. No card
fields, no accounts, no real payments, ever.

## Room codes — honest status

Rooms sync live tonight: host-authoritative over a free public MQTT
broker (`wss://broker.emqx.io:8084/mqtt`, verified with two clients).
Host broadcasts public state (board, counts, scores) and sends each
guest their hand on a random-token topic. Hands are private from other
screens, but a public broker is **not cryptographically secure** —
Supabase is the hardened next step.

## Get the app / QR

The page's "Get the app" section tells people to install Expo Go
(App Store / Google Play) and scan the QR. The real `expo-qr.png`
(from the app publish, copied from `~/workspace/dominoes-shots/`) sits in
this folder and is embedded in the page.

**QR swap-in:** replace `expo-qr.png` next to `index.html` with the new
publish's QR. That's it — `app.js` shows the image automatically when the
file loads and falls back to a "QR coming with the app publish"
placeholder when it doesn't. Never invent a QR or an Expo link.

## Run locally

```sh
cd ~/workspace/dominoes-web
python3 -m http.server 8000
# open http://localhost:8000/  (add ?demo=1 for the sample game)
node --test   # logic + smoke tests, no install needed
```

## Deploy

Live at **https://cullenbond.com/dominoes/**, additive only — the root
site and `/drive/` stay untouched.

cullenbond.com is GitHub Pages served from **StaticSpark/cullenbond-prod,
branch `gh-pages`** (same additive pattern as the Dec 15 `/drive/` mock).
There is no VM-only deploy path right now: the VM GitHub credential is
dead (401), and the old `deploy_site.py` helper hardcodes branch `main`,
which would commit to the wrong branch. The one remaining step is a
Mac-side commit (Mac `gh` is logged in as StaticSpark):

1. In a `cullenbond-prod` checkout on branch `gh-pages`, add only:
   `dominoes/index.html`, `dominoes/logic.js`, `dominoes/game.js`,
   `dominoes/net.js`, `dominoes/app.js`, `dominoes/expo-qr.png`
   (copied from this folder; relative paths,
   no code changes). Do not touch root `index.html`, `CNAME`, or
   `drive/`.
2. Commit + push `gh-pages` (PR first if preferred — Cullen merges).
3. Verify after Pages cache clears (max-age=600, allow a few minutes):
   `curl -sI https://cullenbond.com/` , `.../drive/` , and
   `.../dominoes/` all return 200.
