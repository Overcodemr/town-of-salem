// Builds a per-player, secrecy-respecting view of a room. This is the
// whole reason the real server exists: the Claude Artifact build held one
// shared JSON blob that every client could inspect via devtools, so
// nothing was ever truly hidden there. Here, the server holds the only
// copy of the full room, and each connected player only ever receives
// this redacted projection of it.
//
// Redacted per viewer:
//  - other living players' roles (revealed on death, at game end, or to
//    a living Mafia viewer looking at their own teammates)
//  - other players' night-action targets (nightActions dict is never sent
//    whole; each viewer gets only their own submitted target back)
//  - lastInvestigation / lastHealResult (private results, self only)
//  - personal notepad (revealed on death, at game end, or to its own owner)
//  - mafiaChat (alive Mafia only)
//  - deadChat (dead players only)

'use strict';

const { ROLE_DEFS } = require('./gameLogic');

function redactPlayer(p, room, viewerId, viewerIsAliveMafia) {
  const isSelf = p.id === viewerId;
  const isDead = p.alive === false;
  const gameEnded = room.phase === 'ended';
  const isTeammateRevealToMafia = viewerIsAliveMafia && p.role && ROLE_DEFS[p.role] && ROLE_DEFS[p.role].faction === 'Mafia';

  const out = { id: p.id, name: p.name };
  if (room.started) out.alive = p.alive !== false;

  const revealRole = isSelf || isDead || gameEnded || isTeammateRevealToMafia;
  if (revealRole && p.role) out.role = p.role;

  // The notepad is private while its owner is alive — revealed to everyone
  // once they die (or the game ends), same as their role.
  const revealNote = isSelf || isDead || gameEnded;
  if (revealNote && typeof p.note === 'string') out.note = p.note;

  if (isSelf) {
    if (p.lastInvestigation) out.lastInvestigation = p.lastInvestigation;
    if (p.lastHealResult) out.lastHealResult = p.lastHealResult;
  }

  return out;
}

function buildPlayerView(room, viewerId) {
  const viewer = room.players.find((p) => p.id === viewerId);
  const viewerRoleDef = viewer && viewer.role ? ROLE_DEFS[viewer.role] : null;
  const viewerIsAliveMafia = !!(viewer && viewer.alive !== false && viewerRoleDef && viewerRoleDef.faction === 'Mafia');
  const viewerIsDead = !!(viewer && viewer.alive === false);

  const view = {
    code: room.code,
    hostId: room.hostId,
    started: room.started,
    createdAt: room.createdAt,
    players: room.players.map((p) => redactPlayer(p, room, viewerId, viewerIsAliveMafia)),
  };

  if (room.started) {
    view.phase = room.phase;
    view.dayNumber = room.dayNumber;
    view.phaseEndsAt = room.phaseEndsAt;
    view.dayDurationSec = room.dayDurationSec;
    view.nightDurationSec = room.nightDurationSec;
    view.roleConfig = room.roleConfig;
    view.winner = room.winner || null;
    view.votes = room.votes || {};
    view.chat = room.chat || [];
    view.myNightAction = (room.nightActions || {})[viewerId] || null;

    if (viewerIsAliveMafia) {
      view.mafiaChat = room.mafiaChat || [];
    }
    if (viewerIsDead) {
      view.deadChat = room.deadChat || [];
    }
  }

  return { room: view, you: { id: viewerId } };
}

module.exports = { buildPlayerView };
