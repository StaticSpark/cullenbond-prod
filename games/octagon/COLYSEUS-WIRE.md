# Octagon ↔ Colyseus — LEG D rebase onto backlog15 (2026-12-20, STAGED ONLY)

Base: canonical `v2026.12.20-backlog15` (lobbytrim + sound OFF default +
touch mute) from `~/workspace/octagon-orchestrator-2026-12-19/`, copied
here; canonical tree untouched. Nothing published/deployed/merged;
Roblox untouched; no charge. Live web/APK/RN still older builds.

## Config (no ephemeral permanent default)

- `colyseus-transport.js`: `GAME_SERVER_URL = ''` — config-ready only.
  Empty = MQTT fallback default, labelled in lobby
  "MQTT fallback · unsafe ranked" (friendly-only, host-run,
  victim-authoritative; never ranked/money).
- Turn server on per-link: `?server=wss://<stable-host>` or
  `?transport=colyseus&server=ws://<Mac-LAN-IP>:2567` (http page, same
  Wi-Fi). `?transport=mqtt` forces fallback. Mixed-content guard:
  https page + non-loopback `ws://` stays on labelled MQTT fallback.
- The current Mac quick-tunnel URL is ephemeral (changes on restart) and
  is deliberately NOT baked in. Bake `wss://<host>` only after Cullen's
  stable-host decision (Railway vs named tunnel vs Mac tunnel).

## Wired

- Public queue: Online queue → Join server queue →
  `joinOrCreate('octagon',{queue:'public'})`, auto-starts at 2 real
  people, no bots, room locks.
- Private typed: code + Join room → server private room, host taps
  "Start match (host)" (2+ real people, up to 6).
- Invite auto-join: invite/QR link carries `?room=CODE&transport=
  colyseus&server=…`; opening it auto-joins that server room (no Join
  tap; `?join=CODE` alias also parsed). Copy invite in-match carries
  the same params.
- Chat: server-relayed (`chat`/`chat-history`/`chat-rejected`), sender
  name from server seat, length/rate caps server-side. Works in
  private waiting room and in match.
- Reconnect: abnormal socket drop → transport reconnects with the
  Colyseus reconnection token (server `allowReconnection` holds seat),
  same session/room/score; consented Leave does not reconnect.
- Match: sequenced intents `{seq,mx,mz,fire,aim}` at 20 Hz, fire is a
  single intent (server consumes fire on tick — verified by server
  `test:fire` 1/1: one intent + stalled client = exactly one shot).
  Server hitscan dmg 34, KO/respawn, first to 10, host rematch.
  Client never sends position/hp/hit claims. Bots = 0 in server
  matches. Grenade/melee blocked + labelled (not server-simmed).
- Sound: backlog15 sound-OFF default preserved in both transports.

## Honest gaps

- Server sim thin: flat ±30 bound, no walls/height/jump/slide/sprint,
  Splash not server-simmed, all guns = dmg 34 hitscan, pitch ignored,
  no spread/reload/ammo authority, peer facing from movement.
- No auth → server queue is casual only, no ranked/money. Rank tab
  still local-rating MQTT only.
- Local prediction is smoothing only; tunnel RTT will lag.
- RN shell not wired/run here (web staged copy only); simulator/
  Safari/real-device/two-human proof still owed. Headless ≠ done.

## Proof (see REPORT-LEG-D.md for run dirs/exit codes)

- Unit: all `*.test.mjs` in this dir exit 0 (incl. transport 12,
  config 4, walltext 97).
- Playwright `colyseus-proof.mjs`: typed 3 clients, invite auto-join,
  queue 2 clients, chat, KO, reconnect, full match + rematch,
  video/trace/console/network per client.
