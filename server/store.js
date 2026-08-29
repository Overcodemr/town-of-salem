// Server-side authoritative state + connection registry + broadcast.
// This is the piece that didn't exist at all in the Claude Artifact
// build: there, every client held (and could inspect) the entire shared
// state. Here, `state` lives only in this process's memory, and each
// connected socket only ever receives the redacted view redact.js builds
// for it — real secrecy, not an honor system.

'use strict';

const crypto = require('crypto');
const { reducer, findMyRoom } = require('./gameLogic');
const { buildPlayerView } = require('./redact');

let state = { rooms: {} };

// code -> Map<playerId, WebSocketConnection>. A player only ever appears
// in one room's map at a time (mirrors the reducer's one-room-per-player
// rule). This is intentionally kept OUTSIDE `state`, since sockets aren't
// serializable game data — it's connection bookkeeping, not game state.
const connectionsByRoom = new Map();

function getState() {
  return state;
}

function getRoom(code) {
  return state.rooms[String(code || '').toUpperCase()];
}

function send(conn, message) {
  if (!conn) return;
  try {
    conn.send(message);
  } catch (_) {
    // ignore — a dead socket will be cleaned up by its own close handler
  }
}

function registerConnection(code, playerId, conn) {
  if (!connectionsByRoom.has(code)) connectionsByRoom.set(code, new Map());
  connectionsByRoom.get(code).set(playerId, conn);
  conn.playerId = playerId;
  conn.roomCode = code;
}

function unregisterConnection(code, playerId, conn) {
  const map = connectionsByRoom.get(code);
  if (!map) return;
  // Only remove if this is still the connection on file — guards against
  // a stale close event firing after a reconnect already replaced it.
  if (!conn || map.get(playerId) === conn) map.delete(playerId);
  if (map.size === 0) connectionsByRoom.delete(code);
}

function broadcastRoom(code) {
  const room = state.rooms[code];
  const conns = connectionsByRoom.get(code);
  if (!room || !conns) return;
  conns.forEach((conn, playerId) => {
    send(conn, Object.assign({ type: 'room_state' }, buildPlayerView(room, playerId)));
  });
}

// Runs one action through the pure reducer, commits the result, registers
// the connection into its (possibly new) room, and broadcasts a fresh
// redacted view to everyone in whichever room(s) actually changed.
// Returns true on success, false if the reducer rejected the action (in
// which case an `error` message has already been sent back to `conn`).
function dispatch(action, conn) {
  const before = findMyRoom(state, action.playerId);
  const beforeCode = before ? before.code : null;

  const result = reducer(state, action);
  if (result.error) {
    send(conn, { type: 'error', message: result.error });
    return false;
  }

  state = result.state;

  const after = findMyRoom(state, action.playerId);
  const afterCode = after ? after.code : null;

  if ((action.type === 'create_room' || action.type === 'join_room') && afterCode && conn) {
    registerConnection(afterCode, action.playerId, conn);
  }
  if (action.type === 'leave_room' && beforeCode) {
    unregisterConnection(beforeCode, action.playerId, conn);
  }

  if (beforeCode && beforeCode !== afterCode) broadcastRoom(beforeCode);
  if (afterCode) broadcastRoom(afterCode);
  return true;
}

// Reconnects a socket into a room/seat it already belongs to (browser
// refresh, dropped wifi, etc.) without going through the reducer at all —
// this never mutates game state, it just re-attaches a live connection to
// an existing player and hands back a fresh view.
function rejoin(conn, playerId, code) {
  const room = getRoom(code);
  if (!room) {
    send(conn, { type: 'error', message: 'That room no longer exists.' });
    return false;
  }
  const player = room.players.find((p) => p.id === playerId);
  if (!player) {
    send(conn, { type: 'error', message: 'You’re not part of that room anymore.' });
    return false;
  }
  registerConnection(room.code, playerId, conn);
  send(conn, Object.assign({ type: 'room_state' }, buildPlayerView(room, playerId)));
  return true;
}

// Called on socket close. Pre-game, a disconnect really does mean "left" —
// run it through leave_room so the lobby list stays accurate. Mid-game,
// keep the player's seat and role intact (so a dropped connection doesn't
// wreck the vote math or hand someone an unearned win) and just drop the
// dead socket; `rejoin` picks them back up if they reconnect.
function handleDisconnect(conn) {
  if (!conn.playerId || !conn.roomCode) return;
  const room = getRoom(conn.roomCode);
  if (room && room.started) {
    unregisterConnection(conn.roomCode, conn.playerId, conn);
    return;
  }
  dispatch({ type: 'leave_room', playerId: conn.playerId, intentId: crypto.randomUUID() }, conn);
}

// Auto-advances any room whose phase clock has run out. Runs on a server
// interval so phase transitions are correct and instant even with zero
// players actively watching — no client-side racing required, unlike the
// artifact build where every client had to notice the timer independently.
function tickPhaseTimers() {
  const now = Date.now();
  Object.values(state.rooms).forEach((room) => {
    if (!room.started || room.phase === 'ended' || !room.phaseEndsAt) return;
    if (room.phaseEndsAt > now) return;
    dispatch({ type: 'advance_phase', playerId: room.hostId, intentId: crypto.randomUUID() }, null);
  });
}

module.exports = {
  getState,
  getRoom,
  dispatch,
  rejoin,
  handleDisconnect,
  tickPhaseTimers,
  registerConnection,
};
