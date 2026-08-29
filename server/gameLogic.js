// Pure game-logic module: room/role/phase/chat/vote/night-action reducer,
// with zero I/O and zero server-framework dependencies. This is the same
// logic that was built and tested in the Claude Artifact build
// (artifact/lobby.html), ported here so the real server can run it
// authoritatively instead of every client replaying it on a shared
// document. Because the server is the only one who ever sees the full
// state, this is also where real secrecy becomes possible (see redact.js)
// — the artifact build could never truly hide anything from a curious
// player, since every client held the entire state.
//
// reducer(state, action) -> { state } | { error }
// Never mutates its input; always returns a fresh clone on success.

'use strict';

const crypto = require('crypto');

const MAX_PLAYERS = 15;
const MAX_NAME_LEN = 20;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DAY_DURATION_SEC = 90;
const NIGHT_DURATION_SEC = 45;
const MIN_DAY_SEC = 30;
const MAX_DAY_SEC = 300;
const MIN_NIGHT_SEC = 15;
const MAX_NIGHT_SEC = 180;
const MAX_CHAT_LEN = 300;
const MAX_CHAT_HISTORY = 200;
const MAX_NOTE_LEN = 200;

// Starter role pool. VILLAGER is not listed here — it's the automatic
// filler for any player who isn't assigned one of these "special" roles.
const ROLE_DEFS = {
  VILLAGER: { name: 'Villager', faction: 'Town', color: '#4f9a6a', desc: 'No special ability. Find the threats and vote them out by day.' },
  SHERIFF: { name: 'Sheriff', faction: 'Town', color: '#4f9a6a', desc: 'Each night, investigate one player: you’ll learn whether they read as suspicious.' },
  DOCTOR: { name: 'Doctor', faction: 'Town', color: '#4f9a6a', desc: 'Each night, heal one player (including yourself) to protect them from an attack.' },
  BODYGUARD: { name: 'Bodyguard', faction: 'Town', color: '#4f9a6a', desc: 'Each night, guard one other player. If they’re attacked, you fight off the attacker and die in their place.' },
  GODFATHER: { name: 'Godfather', faction: 'Mafia', color: '#b6483f', desc: 'Leads the Mafia. Each night, choose the Mafia’s kill target (the Mafioso’s choice wins if you disagree).' },
  MAFIOSO: { name: 'Mafioso', faction: 'Mafia', color: '#b6483f', desc: 'Carries out the Godfather’s kill order. Each night, choose who the Mafia kills.' },
  JESTER: { name: 'Jester', faction: 'Neutral', color: '#9a7fc4', desc: 'Wins alone if the town lynches them during the day.' },
  SERIAL_KILLER: { name: 'Serial Killer', faction: 'Neutral', color: '#9a7fc4', desc: 'A lone killer. Each night, choose someone to murder. Wins by being the last one standing.' },
};
const ROLE_ORDER = ['SHERIFF', 'DOCTOR', 'BODYGUARD', 'GODFATHER', 'MAFIOSO', 'JESTER', 'SERIAL_KILLER'];
const NIGHT_ACTION_ROLES = ['SHERIFF', 'DOCTOR', 'BODYGUARD', 'GODFATHER', 'MAFIOSO', 'SERIAL_KILLER'];

function clampInt(val, min, max, fallback) {
  const n = parseInt(val, 10);
  if (isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function uuid() {
  return crypto.randomUUID();
}

function sanitizeName(raw) {
  return String(raw || '').trim().slice(0, MAX_NAME_LEN);
}

function cloneState(st) {
  return JSON.parse(JSON.stringify(st));
}

function findMyRoom(st, playerId) {
  const codes = Object.keys(st.rooms);
  for (let i = 0; i < codes.length; i++) {
    const room = st.rooms[codes[i]];
    for (let j = 0; j < room.players.length; j++) {
      if (room.players[j].id === playerId) return room;
    }
  }
  return null;
}

function generateCode(st) {
  let code;
  do {
    code = '';
    for (let i = 0; i < 4; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  } while (st.rooms[code]);
  return code;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = a[i]; a[i] = a[j]; a[j] = tmp;
  }
  return a;
}

// Builds the full role pool (one entry per player) from a roleConfig
// ({roleId: count}) plus Villager filler, or returns an error string.
function buildRolePool(roleConfig, playerCount) {
  const pool = [];
  ROLE_ORDER.forEach((id) => {
    const n = Math.max(0, (roleConfig && roleConfig[id]) || 0);
    for (let i = 0; i < n; i++) pool.push(id);
  });
  if (pool.length > playerCount) {
    return { error: 'You’ve selected ' + pool.length + ' roles for ' + playerCount + ' player' + (playerCount === 1 ? '' : 's') + ' — remove some before starting.' };
  }
  const hasMafia = pool.some((id) => ROLE_DEFS[id].faction === 'Mafia');
  if (!hasMafia) {
    return { error: 'Add at least one Mafia role before starting.' };
  }
  while (pool.length < playerCount) pool.push('VILLAGER');
  return { pool: shuffle(pool) };
}

// Resolves one night in place on room `r` (already a clone): applies
// protection vs. attacks, kills whoever ends up unprotected, reveals
// their role in the chat log, and records private-ish results (Sheriff's
// read, Doctor's save/no-save) on those players. Uses r.dayNumber as the
// day this is being reported on, so call it AFTER incrementing dayNumber.
function resolveNight(r) {
  const living = r.players.filter((p) => p.alive !== false);
  const actions = r.nightActions || {};

  const protectedBy = {}; // targetId -> 'doctor' | 'bodyguard'
  const bodyguardByTarget = {}; // targetId -> bodyguard's playerId
  living.forEach((p) => {
    const t = actions[p.id];
    if (!t) return;
    if (p.role === 'DOCTOR' && !protectedBy[t]) {
      protectedBy[t] = 'doctor';
    } else if (p.role === 'BODYGUARD') {
      protectedBy[t] = 'bodyguard';
      bodyguardByTarget[t] = p.id;
    }
  });

  const mafioso = living.find((p) => p.role === 'MAFIOSO');
  const godfather = living.find((p) => p.role === 'GODFATHER');
  const mafiaTarget = (mafioso && actions[mafioso.id]) || (godfather && actions[godfather.id]) || null;

  const serialKiller = living.find((p) => p.role === 'SERIAL_KILLER');
  const skTarget = (serialKiller && actions[serialKiller.id]) || null;

  const attackTargets = [];
  if (mafiaTarget) attackTargets.push(mafiaTarget);
  if (skTarget && attackTargets.indexOf(skTarget) === -1) attackTargets.push(skTarget);

  const deadIds = [];
  attackTargets.forEach((targetId) => {
    const protection = protectedBy[targetId];
    if (protection === 'bodyguard') {
      const bgId = bodyguardByTarget[targetId];
      if (bgId && deadIds.indexOf(bgId) === -1) deadIds.push(bgId);
    } else if (protection === 'doctor') {
      // healed — attack fully blocked, no death
    } else if (deadIds.indexOf(targetId) === -1) {
      deadIds.push(targetId);
    }
  });

  deadIds.forEach((id) => {
    const p = r.players.find((pp) => pp.id === id);
    if (p) p.alive = false;
  });

  if (!r.chat) r.chat = [];
  if (deadIds.length === 0) {
    r.chat.push({ id: uuid(), system: true, text: 'No one died last night.', ts: Date.now() });
  } else {
    deadIds.forEach((id) => {
      const p = r.players.find((pp) => pp.id === id);
      if (!p) return;
      const def = ROLE_DEFS[p.role] || ROLE_DEFS.VILLAGER;
      const noteSuffix = p.note ? ' Their notepad: “' + p.note + '”' : '';
      r.chat.push({ id: uuid(), system: true, text: p.name + ' was found dead this morning. They were the ' + def.name + '.' + noteSuffix, ts: Date.now() });
    });
  }

  const sheriff = living.find((p) => p.role === 'SHERIFF');
  if (sheriff && actions[sheriff.id]) {
    const investigated = r.players.find((p) => p.id === actions[sheriff.id]);
    const sheriffInState = r.players.find((p) => p.id === sheriff.id);
    if (investigated && sheriffInState) {
      sheriffInState.lastInvestigation = {
        day: r.dayNumber,
        targetName: investigated.name,
        suspicious: ROLE_DEFS[investigated.role].faction === 'Mafia',
      };
    }
  }

  const doctor = living.find((p) => p.role === 'DOCTOR');
  if (doctor && actions[doctor.id]) {
    const healTargetId = actions[doctor.id];
    const healTarget = r.players.find((p) => p.id === healTargetId);
    const doctorInState = r.players.find((p) => p.id === doctor.id);
    if (healTarget && doctorInState) {
      const wasAttacked = attackTargets.indexOf(healTargetId) !== -1;
      doctorInState.lastHealResult = {
        day: r.dayNumber,
        targetName: healTarget.name,
        wasAttacked,
        saved: wasAttacked && protectedBy[healTargetId] === 'doctor',
      };
    }
  }

  r.nightActions = {};
}

// Checks whether the game has been decided. Returns null if it should
// continue, or a winner descriptor: { type: 'TOWN' | 'MAFIA' |
// 'SERIAL_KILLER' | 'DRAW' }. The Jester's special lynch-win is handled
// separately at the point of the lynch, not here — this only covers the
// ongoing Town vs. Mafia vs. Serial Killer struggle. A living Jester
// doesn't count toward or against anyone; they're along for the ride.
function checkWinCondition(players) {
  const living = players.filter((p) => p.alive !== false);
  if (living.length === 0) return { type: 'DRAW' };
  const livingTown = living.filter((p) => ROLE_DEFS[p.role].faction === 'Town').length;
  const livingMafia = living.filter((p) => ROLE_DEFS[p.role].faction === 'Mafia').length;
  const livingSK = living.filter((p) => p.role === 'SERIAL_KILLER').length;

  if (livingMafia === 0 && livingSK === 0) return { type: 'TOWN' };
  if (livingMafia > 0 && livingMafia >= livingTown + livingSK) return { type: 'MAFIA' };
  if (livingSK > 0 && livingTown === 0 && livingMafia === 0) return { type: 'SERIAL_KILLER' };
  return null;
}

function describeWinner(winner) {
  if (winner.type === 'TOWN') return '🏆 The Town wins! Every threat has been eliminated.';
  if (winner.type === 'MAFIA') return '🔪 The Mafia wins! They’ve taken over the town.';
  if (winner.type === 'SERIAL_KILLER') return '🩸 The Serial Killer wins, the last one standing.';
  if (winner.type === 'JESTER') return '🃏 ' + winner.name + ' the Jester wins! Getting lynched was the plan all along.';
  return '💀 Everyone is dead. No one wins.';
}

function reducer(st, action) {
  if (action.type === 'create_room') {
    if (findMyRoom(st, action.playerId)) return { error: 'You are already in a room.' };
    const name1 = sanitizeName(action.name);
    if (!name1) return { error: 'Enter a name first.' };
    const ns1 = cloneState(st);
    const code1 = generateCode(ns1);
    ns1.rooms[code1] = {
      code: code1,
      hostId: action.playerId,
      players: [{ id: action.playerId, name: name1 }],
      started: false,
      createdAt: Date.now(),
    };
    return { state: ns1 };
  }

  if (action.type === 'join_room') {
    if (findMyRoom(st, action.playerId)) return { error: 'You are already in a room.' };
    const name2 = sanitizeName(action.name);
    if (!name2) return { error: 'Enter a name first.' };
    const code2 = String(action.code || '').toUpperCase();
    const room2 = st.rooms[code2];
    if (!room2) return { error: 'Room not found. Check the code and try again.' };
    if (room2.started) return { error: 'That game has already started.' };
    if (room2.players.length >= MAX_PLAYERS) return { error: 'That room is full.' };
    const taken = room2.players.some((p) => p.name.toLowerCase() === name2.toLowerCase());
    if (taken) return { error: 'Someone in that room already has that name.' };
    const ns2 = cloneState(st);
    ns2.rooms[code2].players.push({ id: action.playerId, name: name2 });
    return { state: ns2 };
  }

  if (action.type === 'leave_room') {
    const room3 = findMyRoom(st, action.playerId);
    if (!room3) return { state: st };
    const ns3 = cloneState(st);
    const r3 = ns3.rooms[room3.code];
    r3.players = r3.players.filter((p) => p.id !== action.playerId);
    if (r3.hostId === action.playerId) {
      r3.hostId = r3.players.length ? r3.players[0].id : null;
    }
    if (r3.players.length === 0) delete ns3.rooms[room3.code];
    return { state: ns3 };
  }

  if (action.type === 'start_game') {
    const room4 = findMyRoom(st, action.playerId);
    if (!room4) return { error: 'You are not in a room.' };
    if (room4.hostId !== action.playerId) return { error: 'Only the host can start the game.' };
    const poolResult = buildRolePool(action.roleConfig, room4.players.length);
    if (poolResult.error) return { error: poolResult.error };
    const dayDur4 = clampInt(action.dayDurationSec, MIN_DAY_SEC, MAX_DAY_SEC, DAY_DURATION_SEC);
    const nightDur4 = clampInt(action.nightDurationSec, MIN_NIGHT_SEC, MAX_NIGHT_SEC, NIGHT_DURATION_SEC);
    const ns4 = cloneState(st);
    const r4 = ns4.rooms[room4.code];
    r4.players.forEach((p, idx) => {
      p.role = poolResult.pool[idx];
      p.alive = true;
      p.note = '';
      delete p.lastInvestigation;
      delete p.lastHealResult;
    });
    r4.roleConfig = action.roleConfig || {};
    r4.dayDurationSec = dayDur4;
    r4.nightDurationSec = nightDur4;
    r4.started = true;
    r4.phase = 'day';
    r4.dayNumber = 1;
    r4.phaseEndsAt = Date.now() + dayDur4 * 1000;
    r4.chat = [];
    r4.mafiaChat = [];
    r4.deadChat = [];
    r4.votes = {};
    r4.nightActions = {};
    r4.winner = null;
    return { state: ns4 };
  }

  if (action.type === 'play_again') {
    const room10 = findMyRoom(st, action.playerId);
    if (!room10 || !room10.started) return { error: 'You are not in an active game.' };
    if (room10.phase !== 'ended') return { error: 'The game hasn’t ended yet.' };
    if (room10.hostId !== action.playerId) return { error: 'Only the host can start a new round.' };
    const ns10 = cloneState(st);
    const r10 = ns10.rooms[room10.code];
    r10.players.forEach((p) => {
      delete p.role;
      delete p.alive;
      delete p.note;
      delete p.lastInvestigation;
      delete p.lastHealResult;
    });
    r10.started = false;
    r10.phase = null;
    r10.dayNumber = null;
    r10.phaseEndsAt = null;
    r10.chat = [];
    r10.mafiaChat = [];
    r10.deadChat = [];
    r10.votes = {};
    r10.nightActions = {};
    r10.winner = null;
    return { state: ns10 };
  }

  if (action.type === 'advance_phase') {
    const room5 = findMyRoom(st, action.playerId);
    if (!room5 || !room5.started) return { error: 'You are not in an active game.' };
    if (room5.phase === 'ended') return { state: st };
    const ns5 = cloneState(st);
    const r5 = ns5.rooms[room5.code];
    if (!r5.chat) r5.chat = [];
    r5.votes = {};
    const dayDurR5 = r5.dayDurationSec || DAY_DURATION_SEC;
    const nightDurR5 = r5.nightDurationSec || NIGHT_DURATION_SEC;
    if (r5.phase === 'day') {
      r5.phase = 'night';
      r5.phaseEndsAt = Date.now() + nightDurR5 * 1000;
      r5.nightActions = {};
      r5.chat.push({ id: uuid(), system: true, text: 'Night falls on Day ' + r5.dayNumber + '…', ts: Date.now() });
    } else {
      r5.dayNumber = (r5.dayNumber || 1) + 1;
      resolveNight(r5);
      const winner5 = checkWinCondition(r5.players);
      if (winner5) {
        r5.phase = 'ended';
        r5.phaseEndsAt = null;
        r5.winner = winner5;
        r5.chat.push({ id: uuid(), system: true, text: describeWinner(winner5), ts: Date.now() });
      } else {
        r5.phase = 'day';
        r5.phaseEndsAt = Date.now() + dayDurR5 * 1000;
        r5.chat.push({ id: uuid(), system: true, text: 'Day ' + r5.dayNumber + ' begins.', ts: Date.now() });
      }
    }
    if (r5.chat.length > MAX_CHAT_HISTORY) r5.chat = r5.chat.slice(r5.chat.length - MAX_CHAT_HISTORY);
    return { state: ns5 };
  }

  if (action.type === 'cast_vote') {
    const room7 = findMyRoom(st, action.playerId);
    if (!room7 || !room7.started) return { error: 'You are not in an active game.' };
    if (room7.phase !== 'day') return { error: 'Voting only happens during the day.' };
    const voter7 = room7.players.find((p) => p.id === action.playerId);
    if (!voter7 || voter7.alive === false) return { error: 'The dead don’t get a vote.' };
    if (action.targetId === action.playerId) return { error: 'You can’t vote for yourself.' };
    const target7 = room7.players.find((p) => p.id === action.targetId);
    if (!target7 || target7.alive === false) return { error: 'That player can’t be voted for.' };

    const ns7 = cloneState(st);
    const r7 = ns7.rooms[room7.code];
    if (!r7.votes) r7.votes = {};
    r7.votes[action.playerId] = action.targetId;

    const livingCount7 = r7.players.filter((p) => p.alive !== false).length;
    const majority7 = Math.floor(livingCount7 / 2) + 1;
    const tally7 = {};
    Object.keys(r7.votes).forEach((voterId) => {
      const t = r7.votes[voterId];
      tally7[t] = (tally7[t] || 0) + 1;
    });
    const lynchedId = Object.keys(tally7).find((id) => tally7[id] >= majority7);

    if (lynchedId) {
      const lynched = r7.players.find((p) => p.id === lynchedId);
      lynched.alive = false;
      if (!r7.chat) r7.chat = [];
      const lynchedRoleDef = ROLE_DEFS[lynched.role] || ROLE_DEFS.VILLAGER;
      const lynchedNoteSuffix = lynched.note ? ' Their notepad: “' + lynched.note + '”' : '';
      r7.chat.push({ id: uuid(), system: true, text: lynched.name + ' was lynched by a majority vote. They were the ' + lynchedRoleDef.name + '.' + lynchedNoteSuffix, ts: Date.now() });
      r7.votes = {};

      if (lynched.role === 'JESTER') {
        const jesterWin = { type: 'JESTER', name: lynched.name };
        r7.phase = 'ended';
        r7.phaseEndsAt = null;
        r7.winner = jesterWin;
        r7.chat.push({ id: uuid(), system: true, text: describeWinner(jesterWin), ts: Date.now() });
      } else {
        const winner7 = checkWinCondition(r7.players);
        if (winner7) {
          r7.phase = 'ended';
          r7.phaseEndsAt = null;
          r7.winner = winner7;
          r7.chat.push({ id: uuid(), system: true, text: describeWinner(winner7), ts: Date.now() });
        } else {
          r7.phase = 'night';
          r7.phaseEndsAt = Date.now() + (r7.nightDurationSec || NIGHT_DURATION_SEC) * 1000;
          r7.nightActions = {};
          r7.chat.push({ id: uuid(), system: true, text: 'Night falls on Day ' + r7.dayNumber + '…', ts: Date.now() });
        }
      }
      if (r7.chat.length > MAX_CHAT_HISTORY) r7.chat = r7.chat.slice(r7.chat.length - MAX_CHAT_HISTORY);
    }

    return { state: ns7 };
  }

  if (action.type === 'retract_vote') {
    const room8 = findMyRoom(st, action.playerId);
    if (!room8 || !room8.started) return { error: 'You are not in an active game.' };
    if (room8.phase !== 'day') return { error: 'Voting only happens during the day.' };
    const ns8 = cloneState(st);
    const r8 = ns8.rooms[room8.code];
    if (!r8.votes) r8.votes = {};
    delete r8.votes[action.playerId];
    return { state: ns8 };
  }

  if (action.type === 'submit_night_action') {
    const room9 = findMyRoom(st, action.playerId);
    if (!room9 || !room9.started) return { error: 'You are not in an active game.' };
    if (room9.phase !== 'night') return { error: 'Night actions only happen at night.' };
    const actor9 = room9.players.find((p) => p.id === action.playerId);
    if (!actor9 || actor9.alive === false) return { error: 'The dead have no night action.' };
    if (NIGHT_ACTION_ROLES.indexOf(actor9.role) === -1) return { error: 'Your role has no night action.' };
    if (actor9.role !== 'DOCTOR' && action.targetId === action.playerId) return { error: 'You can’t target yourself.' };
    const target9 = room9.players.find((p) => p.id === action.targetId);
    if (!target9 || target9.alive === false) return { error: 'That player can’t be targeted.' };

    const ns9 = cloneState(st);
    const r9 = ns9.rooms[room9.code];
    if (!r9.nightActions) r9.nightActions = {};
    r9.nightActions[action.playerId] = action.targetId;
    return { state: ns9 };
  }

  if (action.type === 'update_note') {
    const room13 = findMyRoom(st, action.playerId);
    if (!room13 || !room13.started) return { error: 'You are not in an active game.' };
    if (room13.phase === 'ended') return { error: 'The game has ended — your notepad is locked in.' };
    const author13 = room13.players.find((p) => p.id === action.playerId);
    if (!author13 || author13.alive === false) return { error: 'The dead can’t edit their notepad — it’s already been revealed.' };
    const note13 = String(action.text || '').slice(0, MAX_NOTE_LEN);
    const ns13 = cloneState(st);
    const r13 = ns13.rooms[room13.code];
    const p13 = r13.players.find((p) => p.id === action.playerId);
    p13.note = note13;
    return { state: ns13 };
  }

  if (action.type === 'send_chat') {
    const room6 = findMyRoom(st, action.playerId);
    if (!room6 || !room6.started) return { error: 'You are not in an active game.' };
    if (room6.phase !== 'day' && room6.phase !== 'ended') return { error: 'Chat is only open during the day, for now.' };
    const sender = room6.players.find((p) => p.id === action.playerId);
    if (!sender || sender.alive === false) return { error: 'The dead can’t speak in the living chat.' };
    const text6 = String(action.text || '').trim().slice(0, MAX_CHAT_LEN);
    if (!text6) return { error: 'Type something first.' };
    const ns6 = cloneState(st);
    const r6 = ns6.rooms[room6.code];
    if (!r6.chat) r6.chat = [];
    r6.chat.push({
      id: uuid(),
      playerId: action.playerId,
      name: sender.name,
      text: text6,
      day: r6.dayNumber,
      ts: Date.now(),
    });
    if (r6.chat.length > MAX_CHAT_HISTORY) r6.chat = r6.chat.slice(r6.chat.length - MAX_CHAT_HISTORY);
    return { state: ns6 };
  }

  if (action.type === 'send_mafia_chat') {
    const room11 = findMyRoom(st, action.playerId);
    if (!room11 || !room11.started) return { error: 'You are not in an active game.' };
    if (room11.phase === 'ended') return { error: 'The game has ended.' };
    const actor11 = room11.players.find((p) => p.id === action.playerId);
    if (!actor11 || actor11.alive === false) return { error: 'The dead can’t speak in the Mafia chat.' };
    const actorRole11 = ROLE_DEFS[actor11.role];
    if (!actorRole11 || actorRole11.faction !== 'Mafia') return { error: 'Only the Mafia can see this chat.' };
    const text11 = String(action.text || '').trim().slice(0, MAX_CHAT_LEN);
    if (!text11) return { error: 'Type something first.' };
    const ns11 = cloneState(st);
    const r11 = ns11.rooms[room11.code];
    if (!r11.mafiaChat) r11.mafiaChat = [];
    r11.mafiaChat.push({
      id: uuid(),
      playerId: action.playerId,
      name: actor11.name,
      text: text11,
      day: r11.dayNumber,
      ts: Date.now(),
    });
    if (r11.mafiaChat.length > MAX_CHAT_HISTORY) r11.mafiaChat = r11.mafiaChat.slice(r11.mafiaChat.length - MAX_CHAT_HISTORY);
    return { state: ns11 };
  }

  if (action.type === 'send_dead_chat') {
    const room12 = findMyRoom(st, action.playerId);
    if (!room12 || !room12.started) return { error: 'You are not in an active game.' };
    if (room12.phase === 'ended') return { error: 'The game has ended.' };
    const actor12 = room12.players.find((p) => p.id === action.playerId);
    if (!actor12 || actor12.alive !== false) return { error: 'Only dead players can use the dead chat.' };
    const text12 = String(action.text || '').trim().slice(0, MAX_CHAT_LEN);
    if (!text12) return { error: 'Type something first.' };
    const ns12 = cloneState(st);
    const r12 = ns12.rooms[room12.code];
    if (!r12.deadChat) r12.deadChat = [];
    r12.deadChat.push({
      id: uuid(),
      playerId: action.playerId,
      name: actor12.name,
      text: text12,
      day: r12.dayNumber,
      ts: Date.now(),
    });
    if (r12.deadChat.length > MAX_CHAT_HISTORY) r12.deadChat = r12.deadChat.slice(r12.deadChat.length - MAX_CHAT_HISTORY);
    return { state: ns12 };
  }

  return { error: 'Unknown action.' };
}

module.exports = {
  reducer,
  findMyRoom,
  buildRolePool,
  checkWinCondition,
  describeWinner,
  clampInt,
  sanitizeName,
  ROLE_DEFS,
  ROLE_ORDER,
  NIGHT_ACTION_ROLES,
  MAX_PLAYERS,
  MAX_NAME_LEN,
  MAX_CHAT_LEN,
  MAX_CHAT_HISTORY,
  MAX_NOTE_LEN,
  DAY_DURATION_SEC,
  NIGHT_DURATION_SEC,
  MIN_DAY_SEC,
  MAX_DAY_SEC,
  MIN_NIGHT_SEC,
  MAX_NIGHT_SEC,
};
