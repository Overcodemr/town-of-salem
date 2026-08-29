// Builds a per-player, secrecy-respecting view of a room. This is the
// whole reason the real server exists: the Claude Artifact build held one
// shared JSON blob that every client could inspect via devtools, so
// nothing was ever truly hidden there. Here, the server holds the only
// copy of the full room, and each connected player only ever receives
// this redacted projection of it.
//
// Redacted per viewer:
//  - other living players' roles (revealed on death, at game end, or to
//    a living Coven viewer looking at their own teammates)
//  - other players' night-action targets (nightActions dict is never sent
//    whole; each viewer gets only their own submitted target back)
//  - private night-action results (Sheriff/Investigator/Lookout/Cleric/
//    Witch), self only
//  - a living Executioner's assigned target, self only
//  - personal notepad (revealed on death, at game end, or to its own owner)
//  - covenChat (alive Coven only)
//  - deadChat (dead players only)
//  - jailChat (only the Jailor and their current prisoner, at night)

'use strict';

const { ROLE_DEFS } = require('./gameLogic');

function redactPlayer(p, room, viewerId, viewerIsAliveCoven) {
  const isSelf = p.id === viewerId;
  const isDead = p.alive === false;
  const gameEnded = room.phase === 'ended';
  const isTeammateRevealToCoven = viewerIsAliveCoven && p.role && ROLE_DEFS[p.role] && ROLE_DEFS[p.role].faction === 'Coven';

  const out = { id: p.id, name: p.name };
  if (room.started) out.alive = p.alive !== false;

  const revealRole = isSelf || isDead || gameEnded || isTeammateRevealToCoven;
  if (revealRole && p.role) out.role = p.role;

  // The notepad is private while its owner is alive — revealed to everyone
  // once they die (or the game ends), same as their role.
  const revealNote = isSelf || isDead || gameEnded;
  if (revealNote && typeof p.note === 'string') out.note = p.note;

  // A revealed Mayor's status is public knowledge by definition.
  if (p.mayorRevealed) out.mayorRevealed = true;

  if (isSelf) {
    if (p.lastInvestigation) out.lastInvestigation = p.lastInvestigation;
    if (p.lastHealResult) out.lastHealResult = p.lastHealResult;
    if (p.lastLookout) out.lastLookout = p.lastLookout;
    if (p.lastInvestigatorResult) out.lastInvestigatorResult = p.lastInvestigatorResult;
    if (p.lastWitchResult) out.lastWitchResult = p.lastWitchResult;
    if (p.role === 'EXECUTIONER' && p.executionerTargetId) {
      const target = room.players.find((pp) => pp.id === p.executionerTargetId);
      out.executionerTargetName = target ? target.name : null;
    }
    if (p.role === 'VIGILANTE') {
      out.vigilanteBullets = p.vigilanteBullets != null ? p.vigilanteBullets : null;
      out.vigilanteLoaded = !!p.vigilanteLoaded;
    }
    if (p.role === 'JAILOR') {
      out.executeCharges = p.executeCharges != null ? p.executeCharges : null;
      out.executeLocked = !!p.executeLocked;
    }
    if (p.role === 'ARSONIST') {
      out.doused = !!p.doused;
    }
  }

  return out;
}

function buildPlayerView(room, viewerId) {
  const viewer = room.players.find((p) => p.id === viewerId);
  const viewerRoleDef = viewer && viewer.role ? ROLE_DEFS[viewer.role] : null;
  const viewerIsAliveCoven = !!(viewer && viewer.alive !== false && viewerRoleDef && viewerRoleDef.faction === 'Coven');
  const viewerIsDead = !!(viewer && viewer.alive === false);
  const viewerIsJailor = !!(viewer && viewer.alive !== false && viewer.role === 'JAILOR');
  const viewerIsPrisoner = room.started && room.phase === 'night' && room.jailedPlayerId === viewerId;

  const view = {
    code: room.code,
    hostId: room.hostId,
    started: room.started,
    createdAt: room.createdAt,
    players: room.players.map((p) => redactPlayer(p, room, viewerId, viewerIsAliveCoven)),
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
    const myAction = (room.nightActions || {})[viewerId] || null;
    view.myNightAction = myAction ? myAction.targetId : null;
    view.myNightActionMode = myAction ? myAction.mode : null;
    view.myNightActionSecondTarget = myAction ? myAction.secondTargetId : null;

    if (viewerIsAliveCoven) {
      view.covenChat = room.covenChat || [];
    }
    if (viewerIsDead) {
      view.deadChat = room.deadChat || [];
    }

    // Jailor: who they've picked for tonight/today (day selection, or the
    // locked-in prisoner once night starts).
    if (viewerIsJailor) {
      const daySelection = (room.jailSelections || {})[viewerId] || null;
      const jailedId = room.phase === 'night' ? room.jailedPlayerId : daySelection;
      if (jailedId) {
        const prisoner = room.players.find((p) => p.id === jailedId);
        view.myPrisonerId = jailedId;
        view.myPrisonerName = prisoner ? prisoner.name : null;
      } else {
        view.myPrisonerId = null;
      }
    }
    // The prisoner themselves learns they're locked up tonight.
    view.iAmJailed = viewerIsPrisoner;

    if (viewerIsJailor || viewerIsPrisoner) {
      view.jailChat = room.jailChat || [];
    }
  }

  return { room: view, you: { id: viewerId } };
}

module.exports = { buildPlayerView };
