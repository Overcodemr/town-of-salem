# Town of Salem (homebrew) — Step 1: The Lobby

A from-scratch, self-hosted Town of Salem-style social deduction game. This is
**step 1 of many**: create a room, share a 4-letter code, watch players join
in real time, and the host can (for now) just flip the room into a
"game started" placeholder state.

No roles, chat, day/night cycle, or voting yet — that's next.

## Why this is plain Node.js instead of React/Socket.io

The plan was Node + Socket.io + React, but the sandbox this was built in has
no access to the npm registry (network policy on this account), so nothing
could be `npm install`-ed here. Rather than hand you unrunnable code, this
step is built with **zero external dependencies**:

- **Server**: Node's built-in `http` module, plus a small hand-rolled
  WebSocket implementation (`server/ws.js`, ~200 lines, RFC 6455 handshake +
  framing). No Express, no Socket.io.
- **Client**: plain HTML/CSS/JS using the browser's native `WebSocket` API.
  No React, no build step, no bundler.

This was actually tested end-to-end in the sandbox (two simulated players:
room creation, joining, duplicate-name rejection, bad-code rejection,
host-only start, live player list sync, and disconnect handling all pass).

You are **not locked into this stack**. On your own machine, `npm install`
will work normally, so if you'd rather move to Express + Socket.io + React
for the richer game logic coming up (roles, timers, chat, animations), say
so and we'll migrate — the room/game logic in `server/rooms.js` is written
to be easy to lift into a Socket.io-based server later.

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
    server.js      # HTTP server + WebSocket message routing
    ws.js           # minimal dependency-free WebSocket server
    rooms.js        # in-memory room/lobby state (rooms, players, host)
    package.json
  client/
    index.html      # landing screen + lobby screen + game placeholder
    style.css        # dark Town-of-Salem-ish theme
    app.js          # WebSocket client, reconnect logic, UI wiring
  artifact/
    lobby.html      # standalone build published as a Claude Artifact — see below
  README.md
```

## Two parallel builds

There are now two versions of this project, built the same increments in
parallel, for different purposes:

- **`server/` + `client/`** — a real Node.js server with a WebSocket
  connection per player. Genuine server-side secrecy (a player's role is
  only ever sent to their own connection) and real disconnect detection.
  Requires `npm start` on a machine.
- **`artifact/lobby.html`** — a single self-contained page published as a
  Claude Artifact, with no backend at all. It uses Claude's shared-artifact-state
  feature: any action publishes a new version of the page, and every open
  tab live-reloads to it. Zero setup — anyone with the link can play — but
  because there's no server, nothing is *actually* secret: role data lives
  in the page's shared state, just not rendered to other players. Good
  enough for a casual game on the honor system; not for anything
  competitive. It's also missing real disconnect detection (closing a tab
  doesn't remove you from a room).

We're currently building out the **artifact** version, since it's always
hosted with zero setup — that's the one actively getting new features. The
server version is parked at the step-1 lobby for now; it'll pick back up if
we decide server-side secrecy is worth the deployment step.

## What works right now (artifact version)

- Create/join a room by code, with a live player list.
- Host picks a role list (Sheriff, Doctor, Bodyguard, Godfather, Mafioso,
  Jester, Serial Killer, with Villager auto-filling the rest) via +/-
  steppers, with validation (can't exceed the player count, must include
  at least one Mafia role).
- Starting the game randomly assigns roles and reveals each player their
  own role, faction, and description, plus the full list of roles in play.
- A synced Day/Night cycle: Day is 90 seconds, Night is 45 seconds, with a
  live countdown. Any client whose clock says time's up publishes the
  phase change, so it works without a central clock.
- Town chat, open during the day only. Dead players can watch but not type.
- Majority-vote lynching: click Vote next to a living player; once votes
  for one player reach a majority of the living, they're lynched, their
  role is revealed to everyone, and the game jumps straight to Night.
  Votes reset each new day. You can retract your vote before a majority
  hits.
- Night actions: Sheriff investigates a target (privately learns
  suspicious/not), Doctor heals (privately learns if it worked), Bodyguard
  guards a target and dies in their place if attacked, Godfather/Mafioso
  choose the Mafia's kill together (Mafioso's pick wins on disagreement),
  Serial Killer kills alone. Deaths are resolved at dawn, announced in
  chat with the dead player's role revealed. Mafia members are shown who
  their teammate is.
- **Win conditions — the game is now a complete, closed loop.** Checked
  after every lynch and every night: Town wins once all Mafia and the
  Serial Killer are dead; Mafia wins once they equal or outnumber
  everyone who could stop them; the Serial Killer wins by outlasting
  both Town and Mafia; the Jester wins immediately and alone if the town
  lynches them, regardless of anything else in progress. Whoever wins,
  the game locks into an end screen with a winner banner, everyone's
  role revealed, and chat left open for post-game banter.
- **Mafia-only chat.** Living Godfather/Mafioso get a private "Mafia
  Chat" panel (open any time the game is active, not just at night) to
  coordinate their kill target without the town seeing.
- **Dead-players' chat.** Once you're eliminated, a "Dead Chat" panel
  opens so you can talk with other dead players while you spectate —
  separate from the living town chat, which you can no longer post in.
- **Configurable timers.** The host sets day and night length with +/-
  steppers in the lobby (day: 30–300s, night: 15–180s, defaulting to the
  old 90s/45s) before starting. The choice is saved in the host's
  browser for next time.
- **"Play Again."** Once a game ends, the host gets a Play Again button
  that resets roles, chat, votes, and the winner back to a fresh lobby —
  keeping the same room code and the same players — instead of everyone
  having to leave and re-create the room.
- All the lobby robustness from step 1 (reconnect/rejoin, duplicate-name
  and bad-code rejection, host reassignment, 15-player cap) still applies.
- Every reducer path (room lifecycle, role assignment, phase transitions,
  chat, mafia chat, dead chat, voting/lynching, all 6 night-action
  interactions, configurable timer clamping, play-again's reset/host-only
  gating, and all 4 win conditions including the parity math and the
  Jester's special case) has an automated test run against it before each
  publish.

## What works right now (server/Node version, unchanged since step 1)

- Enter a name, create a room, get a 4-letter shareable code.
- Someone else enters that code + their name to join.
- Player list updates live for everyone in the room the moment someone
  joins or leaves.
- Host badge is shown; only the host sees the "Start Game" button.
- Duplicate names in the same room and bad room codes are rejected with a
  clear error.
- If your connection drops, the client auto-reconnects with backoff and
  silently rejoins the room you were in (stored in `sessionStorage`).
- Room capacity is capped at 15 (classic Town of Salem's max).

## What's next

The artifact version is now a complete, playable game end-to-end, with a
round of polish on top: lobby → roles (with configurable role list and
timers) → day/night → chat (town, Mafia-private, and dead) → voting →
night actions → win conditions → end screen → Play Again. Ideas for next
time:

1. **Role list presets** — quick-pick buttons for common setups (e.g.
   "Classic 7", "Coven mode") instead of always building the role list
   from scratch with the steppers.
2. **Real disconnect detection** — closing a tab still doesn't remove you
   from a room; there's no way to detect that without a real backend
   connection.
3. *(Parked)* **Deploy the server version** — if/when real secrecy (night
   targets and results currently live in the same shared, technically-
   inspectable state as everything else — honor system only) matters
   enough to leave the always-hosted artifact.

We'll keep tackling these one at a time.
