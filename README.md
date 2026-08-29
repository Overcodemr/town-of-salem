# Town of Salem (homebrew)

A from-scratch Town of Salem-style social deduction game, playable online
with friends. There are two builds — a real Node/WebSocket server with
genuine secrecy, and a zero-backend Claude Artifact build — see
[Two parallel builds](#two-parallel-builds) below for when to use which.
The server build is now the complete game and the one we recommend hosting.

## Why this is plain Node.js instead of React/Socket.io

The sandbox this was built in has no access to the npm registry (network
policy on the account it was built under), so nothing could be `npm
install`-ed there. Rather than hand over unrunnable code, the whole thing is
built with **zero external dependencies**:

- **Server**: Node's built-in `http` module, plus a small hand-rolled
  WebSocket implementation (`server/ws.js`, ~200 lines, RFC 6455 handshake +
  framing). No Express, no Socket.io.
- **Client**: plain HTML/CSS/JS using the browser's native `WebSocket` API.
  No React, no build step, no bundler.

You are **not locked into this stack** — on a machine with npm access,
swapping in Express/Socket.io is a straightforward migration if you ever
want it; the server logic (`server/gameLogic.js`) is a pure, dependency-free
function that doesn't care what's wired around it.

## Running it locally

Requires Node.js 18+.

```bash
cd server
npm start
```

Then open `http://localhost:3000` in a couple of browser tabs (or send that
URL to a friend on the same network / after you deploy it — see below).

For auto-restart on file changes during development:

```bash
npm run dev
```

## Deploying it for real (Render)

The server is zero-dependency and already reads `process.env.PORT`, so it
deploys as-is — no code changes needed. A `render.yaml` at the repo root
describes the service for [Render](https://render.com)'s free tier:

1. Push this repo to GitHub (already done if you're reading this from there).
2. On Render, click **New +** → **Blueprint**, connect this GitHub repo, and
   Render will read `render.yaml` and set everything up automatically
   (free plan, `server/` as the root, `npm install` then `npm start`).
   No credit card required.
3. Once it deploys, Render gives you a public URL like
   `https://town-of-salem.onrender.com` — that's the link to share with
   friends. The one WebSocket server serves both the game logic and the
   `client/` static files, so there's nothing else to deploy separately.

The free tier spins the service down after ~15 minutes of no traffic, so
the first person to open the link after a quiet spell will wait 30–60
seconds for it to wake back up — everyone after that connects instantly
until it goes quiet again. Fine for a casual game with friends; if that
cold-start delay is annoying, a paid Render plan (or moving to Fly.io)
removes it.

## Project layout

```
town-of-salem/
  server/
    server.js       # HTTP static file server + WebSocket message routing
    ws.js            # minimal dependency-free WebSocket server
    gameLogic.js     # pure reducer: rooms, roles, phases, votes, chat, win conditions
    redact.js        # builds each player's secrecy-safe view of a room
    store.js         # authoritative in-memory state + connection registry + broadcast
    package.json
  client/
    index.html       # page shell
    style.css        # dark Town-of-Salem-ish theme
    app.js           # WebSocket client: renders every screen, sends actions, reconnects
  artifact/
    lobby.html       # standalone build published as a Claude Artifact — see below
  render.yaml         # one-click Render Blueprint config
  README.md
```

## Two parallel builds

There are two versions of this project, built in parallel for different
purposes:

- **`server/` + `client/`** (recommended, and the complete game) — a real
  Node.js server holding one WebSocket connection per player. Genuine
  server-side secrecy: a player's role, night-action target, investigation
  result, and Mafia/Dead chat are only ever sent to sockets that should see
  them — `server/redact.js` builds a different, filtered view of the room
  for every single player, and nothing else ever reaches their browser.
  Also has real disconnect/reconnect handling: dropping mid-game keeps your
  seat and role, and reconnecting with the same browser resumes exactly
  where you left off. Requires deploying it somewhere (see above) or
  running `npm start` yourself.
- **`artifact/lobby.html`** — a single self-contained page, published as a
  Claude Artifact, with no backend at all. It uses Claude's shared-artifact
  live-reload feature: any action publishes a new version of the page, and
  every open view reloads to it. The trade-off that led us to build the
  real server: this only truly syncs between viewers who have write access
  to the published artifact, and even then, nothing is *actually* secret —
  role data lives in the one shared JSON blob every client holds, so a
  technically curious player could read it via devtools. Good enough for a
  fully-trusted friend group testing it inside a single Claude conversation;
  not for a link you send to people at large, and not for anything
  competitive.

## What works right now (server version — the complete game)

- Create/join a room by code, with a live player list, reconnect-with-backoff,
  duplicate-name and bad-code rejection, host reassignment, and a 15-player cap.
- Host picks a role list (Sheriff, Doctor, Bodyguard, Godfather, Mafioso,
  Jester, Serial Killer, with Villager auto-filling the rest) and configures
  day/night length (30–300s / 15–180s, defaulting to 90s/45s) before starting.
- Starting the game randomly assigns roles; each player is sent **only their
  own** role, faction, and description over the wire — nobody else's.
- A synced Day/Night cycle with a live countdown. The **server**, not any
  client, auto-advances the phase the instant time runs out — correct even
  with zero people actively watching, and impossible for a client to fake
  or race.
- Town chat, open during the day (and after the game ends) to living
  players only.
- **Mafia-only chat**, sent only to living Godfather/Mafioso sockets.
- **Dead-players' chat**, sent only to eliminated players' sockets.
- **Personal notepad**, up to 200 characters, private to you while you're
  alive — nobody else's socket ever receives it. The moment you die (night
  kill or lynch) or the game ends, it's revealed to everyone: it shows up
  next to your name for the rest of the round and gets quoted in the death
  announcement in Town chat.
- Majority-vote lynching: once votes for one player reach a majority of the
  living, they're lynched, their role is revealed to everyone, and the game
  moves to Night. Votes reset each new day; you can retract before a
  majority hits.
- Night actions: Sheriff investigates (privately learns suspicious/not),
  Doctor heals (privately learns if it worked), Bodyguard guards and dies
  in their target's place if attacked, Godfather/Mafioso choose the Mafia's
  kill together (Mafioso's pick wins on disagreement), Serial Killer kills
  alone. Every other player's night-action target is invisible to you —
  you only ever see your own.
- Deaths are resolved at dawn, announced in chat with the dead player's
  role revealed (roles are otherwise hidden while alive).
- **Win conditions**, checked after every lynch and every night: Town wins
  once all Mafia and the Serial Killer are dead; Mafia wins once they equal
  or outnumber everyone who could stop them; the Serial Killer wins by
  outlasting both Town and Mafia; the Jester wins immediately and alone if
  lynched. The game then locks into an end screen with a winner banner and
  everyone's role revealed.
- **"Play Again"** — once a game ends, the host can start a new round with
  the same room code and the same players, no re-creating the room.
- **Reconnect mid-game** — closing a tab or dropping wifi doesn't remove you
  from a started game; the server keeps your seat and role, and reopening
  the page picks the same identity back up (via a `playerId` stored in your
  browser) and resumes exactly where you left off.
- Covered by an automated test suite before every deploy: a pure-logic
  suite (room lifecycle, roles, phases, votes, all 6 night-action
  interactions including the bodyguard/doctor interaction, timer clamping,
  play-again, and all 4 win conditions), a redaction suite (proving no
  socket ever receives another player's secret data), and a real end-to-end
  suite that spins up the actual server and drives it with real WebSocket
  clients and a real headless browser.

## What's next

The server version is now feature-complete and matches everything the
artifact build had, plus real secrecy and reconnect. Ideas for later:

1. **Role list presets** — quick-pick buttons for common setups (e.g.
   "Classic 7", "Coven mode") instead of always building the role list
   from scratch with the steppers.
2. **Persistent storage** — rooms currently live in server memory only, so
   a server restart (or a free-tier cold start after the process was fully
   recycled, not just slept) loses any in-progress games.
3. A "disconnected" indicator next to a player's name mid-game, so the
   table knows someone's dropped rather than just gone quiet.

We'll keep tackling these one at a time.
