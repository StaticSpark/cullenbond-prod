# Darts × Colyseus — staged wiring v20261219k (NOT published)

Server-authoritative multiplayer for real people. No bots in queue or
private rooms, no bot fill, practice-vs-bot stays local and labelled.
Nothing here was published, submitted, merged, or charged.

## What changed
- `web/colyseus.js` — vendored browser SDK (colyseus.js 0.16.22, byte-
  identical to `colyseus-server/public/colyseus.js` at wire time).
- `web/colyseus-transport.js` — config, queue/private join, throw
  intent, server-state snapshot → web state, room wiring.
- `web/app.js` / `index.html` / `sw.js` — queue + private flow,
  server `lastThrow`/turn/darts-left/score rendering, rematch, QR link
  carrying `?join=XXXX-XXXX&server=…`.
- `rn/src/colyseusTransport.js` + `rn/App.js` wiring point (queue,
  private create/join, start, throw intent, rematch, leave) and
  `colyseus.js@0.16.22` added to `rn/package.json` (install pending).
- Marker bumped v20261219j → v20261219k in the staged copies only.

## Authority (the forgery hole this closes)
Clients send throw INTENT only: `{aimX, aimY, power, cmdId}` (aim
includes crosshair wobble + pull steer). No score, segment, remaining,
or landing coordinates are computed or sent in the server game — the
transport drops any extra fields by construction. The server rolls
dispersion and owns X01 score/turn/bust/checkout; the UI renders
server state (`players[].remaining`, `turn`, `dartsLeft`, `lastThrow`)
and animates the dart to the server-returned landing.

## Config / fallback (honest labels)
- Web: `?server=ws://<host>:2567` turns the server game on;
  `?transport=colyseus` = dev default `ws://localhost:2567`;
  `?transport=mqtt` forces fallback. `?name=Alice` sets display name.
- RN: `EXPO_PUBLIC_GAME_SERVER_URL=ws://<host>:2567` turns it on.
- No server configured = **MQTT fallback**, labelled on screen
  ("MQTT fallback (casual, host-run room)"). No public game server is
  deployed yet, so the fallback is still the default for strangers.
- Server game is 301/501 X01, one leg then rematch. Cricket and
  multi-leg stay local/MQTT until the server grows them; picking
  Cricket with a server configured plays 301 and says so.
- Public queue `{queue:'public', code:''}` auto-starts at 2 real
  people. Private `{queue:'private', code:'XXXX-XXXX'}`: host creates,
  friend joins by code/QR/link, host taps Start. Wrong private code
  errors instead of silently creating an empty room.

## Free Mac hosting (Cullen's steps, needs his go to run on the Mac)
```sh
cd ~/colyseus-server        # wherever the server folder lands
npm install --legacy-peer-deps
npm start                   # ws://0.0.0.0:2567, GET /health
```
1. Mac + phones/browsers on the same Wi-Fi. macOS may ask to allow
   incoming connections — Allow. Free while the Mac is awake.
2. Find the Mac LAN IP: System Settings → Wi-Fi → Details.
3. Web: open the staged darts page with
   `?server=ws://<Mac-LAN-IP>:2567` (QR join links carry this for you).
4. RN: `EXPO_PUBLIC_GAME_SERVER_URL=ws://<Mac-LAN-IP>:2567 npx expo start`
   after `npm install` in the darts app (adds colyseus.js). A phone
   cannot use `localhost` — that only works in a simulator on the Mac.
5. Away from home later: Cloudflare quick tunnel (temporary wss URL,
   not production) or Tailscale (own devices only). No paid server,
   signup, or charge was started.

## Proof (VM, 2026-12-19) and its limits
`proof-colyseus.mjs` + `proof-result.json` + `shots/`: local server,
two independent headless-Chromium contexts using the wired web code —
public queue paired and auto-started, full visit + opponent dart,
identical score/`lastThrow` on both screens; private XXXX-XXXX
create/join/start/throw likewise. The two "people" are two browser
contexts driven by the script with real keyboard input — this is NOT
simulator, Safari, physical phones, two humans, or the Mac. RN wiring
is unit-tested only; no simulator/device run yet. Reconnect/resync,
checkout/rematch end-to-end, and 3–4 player rooms are not yet proven
in the client (server handles rematch; client sends it).
