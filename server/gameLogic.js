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
// Roles are a curated, adapted set of real Town of Salem 2 roles (see
// https://townofsalem.wiki.gg — real names, real flavor, real headline
// mechanic). A few real-game details are deliberately simplified to fit
// this engine — noted inline wherever it happens — but every role here
// plays like its real counterpart, not just a reskinned label.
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
const VIGILANTE_BULLETS = 3;
const JAILOR_EXECUTES = 3;

// Starter role pool. VILLAGER is not listed here — it's the automatic
// filler for any player who isn't assigned one of these "special" roles.
const ROLE_DEFS = {
  VILLAGER: { name: 'Villager', faction: 'Town', color: '#4f9a6a', desc: 'No special ability. Find the threats and vote them out by day.' },
  SHERIFF: { name: 'Sheriff', faction: 'Town', color: '#4f9a6a', desc: 'Each night, investigate one player: you’ll learn whether they read as suspicious.' },
  INVESTIGATOR: { name: 'Investigator', faction: 'Town', color: '#4f9a6a', desc: 'Each night, search a player’s house: learn if they committed Murder, were Trespassing on an enemy, or show No Crime.' },
  LOOKOUT: { name: 'Lookout', faction: 'Town', color: '#4f9a6a', desc: 'Each night, watch a player and see everyone who visits them.' },
  BODYGUARD: { name: 'Bodyguard', faction: 'Town', color: '#4f9a6a', desc: 'Each night, guard one other player. A direct attack on them is cancelled and struck back at the attacker instead.' },
  CLERIC: { name: 'Cleric', faction: 'Town', color: '#4f9a6a', desc: 'Each night, cast a barrier on a player, granting them Powerful Defense against attacks that night.' },
  JAILOR: { name: 'Jailor', faction: 'Town', color: '#4f9a6a', desc: 'By day, choose someone to jail for the night — they can’t act, and no one can reach them. You may execute your prisoner with a Powerful attack (3 uses; not Night 1). Execute a Town member and you lose the cell for good.' },
  VIGILANTE: { name: 'Vigilante', faction: 'Town', color: '#4f9a6a', desc: 'Load your gun one night, then fire it another (3 bullets total; not Night 1). Shoot a Town member and your gun goes silent forever.' },
  MAYOR: { name: 'Mayor', faction: 'Town', color: '#4f9a6a', desc: 'From Day 2 on, you may reveal yourself publicly to gain extra vote weight for the rest of the game.' },
  ARCHMAGE: { name: 'Archmage', faction: 'Coven', color: '#9a4fc0', desc: 'Wields the Coven’s Necronomicon. Each night, deal a Basic attack to one player — and it makes you read Innocent to a Sheriff.' },
  WITCH: { name: 'Witch', faction: 'Coven', color: '#9a4fc0', desc: 'Each night, control a player and force their ability onto a second target of your choosing. You learn the role you controlled.' },
  EXECUTIONER: { name: 'Executioner', faction: 'Neutral', color: '#9a7fc4', desc: 'Bound at random to a Town player. Win the instant the town lynches them. If they die any other way, you become a Jester instead.' },
  JESTER: { name: 'Jester', faction: 'Neutral', color: '#9a7fc4', desc: 'Wins alone if the town lynches them during the day — and their Haunt claims one guilty voter from beyond.' },
  SERIAL_KILLER: { name: 'Serial Killer', faction: 'Neutral', color: '#9a7fc4', desc: 'A lone killer with a Basic attack every night. Reads Innocent to a Sheriff. Wins by being the last one standing.' },
  ARSONIST: { name: 'Arsonist', faction: 'Neutral', color: '#9a7fc4', desc: 'Douse players in gasoline each night, then Ignite them all at once for an Unstoppable attack that bypasses protection.' },
};
const ROLE_ORDER = ['SHERIFF', 'INVESTIGATOR', 'LOOKOUT', 'BODYGUARD', 'CLERIC', 'JAILOR', 'VIGILANTE', 'MAYOR', 'ARCHMAGE', 'WITCH', 'EXECUTIONER', 'JESTER', 'SERIAL_KILLER', 'ARSONIST'];
// Roles capped at one per game — mirrors the real game's "Unique" roles.
const UNIQUE_ROLES = ['JAILOR', 'MAYOR', 'ARCHMAGE', 'WITCH', 'EXECUTIONER'];
// Roles that submit a night-phase action of some kind (a plain target, a
// mode + target, or a mode with no target — validated per-role below).
const NIGHT_ACTION_ROLES = ['SHERIFF', 'INVESTIGATOR', 'LOOKOUT', 'BODYGUARD', 'CLERIC', 'JAILOR', 'VIGILANTE', 'ARCHMAGE', 'WITCH', 'SERIAL_KILLER', 'ARSONIST'];
// Coven shares one team chat, same architecture as the old Mafia chat.
const COVEN_ROLES = ['ARCHMAGE', 'WITCH'];
// Reads Suspicious to a Sheriff. Everyone else (including Archmage, who
// carries the Necronomicon, and every Neutral Killing role) reads
// Innocent — matches the real game's actual verdict table.
const SUSPICIOUS_TO_SHERIFF = ['WITCH', 'EXECUTIONER'];
const NEUTRAL_KILLING_ROLES = ['SERIAL_KILLER', 'ARSONIST'];
// Attack/defense tiers: an attack lands unless the target's defense this
// night is at or above its tier. UNSTOPPABLE always lands regardless.
const TIER = { NONE: 0, BASIC: 1, POWERFUL: 2, UNSTOPPABLE: 3 };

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
    let n = Math.max(0, (roleConfig && roleConfig[id]) || 0);
    if (UNIQUE_ROLES.indexOf(id) !== -1) n = Math.min(n, 1);
    for (let i = 0; i < n; i++) pool.push(id);
  });
  if (pool.length > playerCount) {
    return { error: 'You’ve selected ' + pool.length + ' roles for ' + playerCount + ' player' + (playerCount === 1 ? '' : 's') + ' — remove some before starting.' };
  }
  const hasCoven = pool.some((id) => ROLE_DEFS[id].faction === 'Coven');
  if (!hasCoven) {
    return { error: 'Add at least one Coven role (Archmage or Witch) before starting.' };
  }
  while (pool.length < playerCount) pool.push('VILLAGER');
  return { pool: shuffle(pool) };
}

// Assigns each Executioner a random living Town player as their target,
// preferring Town over any other faction so their win condition always
// has a real chance; falls back to any other player in a Town-less config.
function assignExecutionerTargets(players) {
  const townIds = players.filter((p) => ROLE_DEFS[p.role].faction === 'Town').map((p) => p.id);
  players.forEach((p) => {
    if (p.role !== 'EXECUTIONER') return;
    let pool = townIds.filter((id) => id !== p.id);
    if (pool.length === 0) pool = players.filter((pp) => pp.id !== p.id).map((pp) => pp.id);
    if (pool.length === 0) return;
    p.executionerTargetId = pool[Math.floor(Math.random() * pool.length)];
  });
}

// Resolves one night in place on room `r` (already a clone): applies
// protection vs. attacks, kills whoever ends up unprotected, reveals
// their role in the chat log, and records private-ish results (Sheriff's
// read, Cleric's save/no-save, Investigator's verdict, Lookout's watch,
// Executioner's role-flip) on those players. Uses r.dayNumber as the day
// this is being reported on, so call it AFTER incrementing dayNumber.
function resolveNight(r) {
  const living = r.players.filter((p) => p.alive !== false);
  const rawActions = r.nightActions || {}; // playerId -> { targetId?, mode?, secondTargetId? }
  const isNight1 = r.dayNumber === 1;

  // The jailed prisoner (if any) can't act at all, and no one else can
  // reach them tonight — their action is voided, and so is anyone else's
  // action that targets them (except the Jailor's own execute).
  const jailedId = r.jailedPlayerId || null;

  // --- Witch: apply Control before anything else resolves, so a
  // controlled player's redirected target feeds every downstream step.
  // (Simplified from the real Witch: a player who submitted no action of
  // their own can't be compelled into one — the control just fizzles.)
  const witchResults = [];
  living.forEach((p) => {
    if (p.role !== 'WITCH') return;
    const act = rawActions[p.id];
    if (!act || !act.targetId || !act.secondTargetId) return;
    const controlledId = act.targetId;
    const redirectId = act.secondTargetId;
    if (controlledId === jailedId) return; // can't reach a jailed player either
    const controlled = r.players.find((pp) => pp.id === controlledId);
    const controlledAction = rawActions[controlledId];
    if (controlled && controlledAction) {
      controlledAction.targetId = redirectId;
    }
    if (controlled) {
      witchResults.push({ witchId: p.id, controlledName: controlled.name, controlledRole: controlled.role });
    }
  });

  // Void the jailed prisoner's own action, and strip any action that
  // targets them (other than the Jailor executing them on purpose).
  if (jailedId) {
    delete rawActions[jailedId];
    Object.keys(rawActions).forEach((actorId) => {
      const actor = r.players.find((pp) => pp.id === actorId);
      if (actor && actor.role === 'JAILOR') return;
      const act = rawActions[actorId];
      if (act && act.targetId === jailedId) delete rawActions[actorId];
    });
  }

  // --- Collect attacks: { targetId, tier, sourceId } ---
  const attacks = [];
  const dousedThisResolution = {};

  living.forEach((p) => {
    const act = rawActions[p.id];
    if (!act) return;
    if (p.role === 'ARCHMAGE' && act.targetId) {
      attacks.push({ targetId: act.targetId, tier: TIER.BASIC, sourceId: p.id });
    } else if (p.role === 'SERIAL_KILLER' && act.targetId) {
      attacks.push({ targetId: act.targetId, tier: TIER.BASIC, sourceId: p.id });
    } else if (p.role === 'VIGILANTE') {
      if (act.mode === 'shoot' && act.targetId && (p.vigilanteBullets || 0) > 0 && p.vigilanteLoaded && !isNight1) {
        attacks.push({ targetId: act.targetId, tier: TIER.BASIC, sourceId: p.id });
        p.vigilanteBullets = Math.max(0, (p.vigilanteBullets || 0) - 1);
        p.vigilanteLoaded = false;
      } else if (act.mode === 'load') {
        p.vigilanteLoaded = true;
      }
    } else if (p.role === 'JAILOR') {
      if (act.mode === 'execute' && jailedId && (p.executeCharges || 0) > 0 && !p.executeLocked && !isNight1) {
        attacks.push({ targetId: jailedId, tier: TIER.POWERFUL, sourceId: p.id });
        p.executeCharges = Math.max(0, (p.executeCharges || 0) - 1);
        const executedPlayer = r.players.find((pp) => pp.id === jailedId);
        if (executedPlayer && ROLE_DEFS[executedPlayer.role].faction === 'Town') {
          p.executeLocked = true;
        }
      }
    } else if (p.role === 'ARSONIST') {
      if (act.mode === 'douse' && act.targetId) {
        dousedThisResolution[act.targetId] = true;
      } else if (act.mode === 'ignite') {
        living.forEach((victim) => {
          if (victim.doused) attacks.push({ targetId: victim.id, tier: TIER.UNSTOPPABLE, sourceId: p.id });
        });
      }
    }
  });

  // Apply this night's new dousings after Ignite has had a chance to burn
  // whoever was already doused coming in.
  Object.keys(dousedThisResolution).forEach((id) => {
    const target = r.players.find((pp) => pp.id === id);
    if (target) target.doused = true;
  });

  // --- Protection: Bodyguard (block + retaliate) and Cleric (Powerful
  // Defense) — neither stops an Unstoppable attack. ---
  const bodyguardByTarget = {};
  const barrierTargets = {};
  living.forEach((p) => {
    const act = rawActions[p.id];
    if (!act || !act.targetId) return;
    if (p.role === 'BODYGUARD' && act.targetId !== p.id) {
      bodyguardByTarget[act.targetId] = p.id;
    } else if (p.role === 'CLERIC') {
      barrierTargets[act.targetId] = p.id;
    }
  });

  const deadIds = [];
  const killedByAttackerId = {}; // for Investigator's Murder verdict
  attacks.forEach((atk) => {
    if (deadIds.indexOf(atk.targetId) !== -1) return; // already resolved dead this night
    const bgId = bodyguardByTarget[atk.targetId];
    if (bgId && atk.tier !== TIER.UNSTOPPABLE) {
      if (deadIds.indexOf(bgId) === -1) deadIds.push(bgId);
      return; // attack cancelled, bodyguard takes the hit instead
    }
    if (barrierTargets[atk.targetId] && atk.tier !== TIER.UNSTOPPABLE) {
      return; // Powerful Defense blocks Basic and Powerful attacks
    }
    deadIds.push(atk.targetId);
    killedByAttackerId[atk.sourceId] = true;
  });

  deadIds.forEach((id) => {
    const p = r.players.find((pp) => pp.id === id);
    if (p) p.alive = false;
  });

  // --- Executioner: win-on-lynch is handled at the vote; here we only
  // handle their target dying some *other* way — they become a Jester,
  // silently (their live role just changes; no public announcement). ---
  living.forEach((p) => {
    if (p.role !== 'EXECUTIONER' || p.alive === false) return;
    if (p.executionerTargetId && deadIds.indexOf(p.executionerTargetId) !== -1) {
      p.role = 'JESTER';
    }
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

  // --- Private per-role results, computed from tonight's actions before
  // nightActions gets cleared below. ---
  living.forEach((p) => {
    const act = rawActions[p.id];
    if (!act) return;

    if (p.role === 'SHERIFF' && act.targetId) {
      const investigated = r.players.find((pp) => pp.id === act.targetId);
      if (investigated) {
        p.lastInvestigation = {
          day: r.dayNumber,
          targetName: investigated.name,
          suspicious: SUSPICIOUS_TO_SHERIFF.indexOf(investigated.role) !== -1,
        };
      }
    }

    if (p.role === 'CLERIC' && act.targetId) {
      const healTarget = r.players.find((pp) => pp.id === act.targetId);
      if (healTarget) {
        const wasAttacked = attacks.some((a) => a.targetId === act.targetId);
        p.lastHealResult = {
          day: r.dayNumber,
          targetName: healTarget.name,
          wasAttacked,
          saved: wasAttacked && !!barrierTargets[act.targetId] && attacks.every((a) => a.targetId !== act.targetId || a.tier !== TIER.UNSTOPPABLE),
        };
      }
    }

    if (p.role === 'LOOKOUT' && act.targetId) {
      const watched = r.players.find((pp) => pp.id === act.targetId);
      if (watched) {
        const visitorNames = [];
        Object.keys(rawActions).forEach((actorId) => {
          if (actorId === p.id || actorId === act.targetId) return;
          const a = rawActions[actorId];
          if (a && a.targetId === act.targetId) {
            const actor = r.players.find((pp) => pp.id === actorId);
            if (actor) visitorNames.push(actor.name);
          }
        });
        p.lastLookout = { day: r.dayNumber, targetName: watched.name, visitorNames };
      }
    }

    if (p.role === 'INVESTIGATOR' && act.targetId) {
      const target = r.players.find((pp) => pp.id === act.targetId);
      if (target) {
        const targetAction = rawActions[act.targetId];
        let verdict = 'No Crime';
        if (killedByAttackerId[act.targetId]) {
          verdict = 'Murder';
        } else if (targetAction && targetAction.targetId) {
          const visited = r.players.find((pp) => pp.id === targetAction.targetId);
          if (visited && ROLE_DEFS[visited.role].faction !== ROLE_DEFS[target.role].faction) {
            verdict = 'Trespassing';
          }
        }
        p.lastInvestigatorResult = { day: r.dayNumber, targetName: target.name, verdict };
      }
    }

    if (p.role === 'WITCH') {
      const mine = witchResults.filter((w) => w.witchId === p.id);
      if (mine.length) {
        const last = mine[mine.length - 1];
        p.lastWitchResult = { day: r.dayNumber, targetName: last.controlledName, targetRole: last.controlledRole };
      }
    }
  });

  r.nightActions = {};
  r.jailedPlayerId = null;
}

// Checks whether the game has been decided. Returns null if it should
// continue, or a winner descriptor: { type: 'TOWN' | 'COVEN' |
// 'SERIAL_KILLER' | 'ARSONIST' | 'DRAW' }. The Jester's and Executioner's
// special lynch-wins are handled separately at the point of the lynch,
// not here — this only covers the ongoing Town vs. Coven vs. lone
// Neutral Killing struggle. A living Jester/Executioner doesn't count
// toward or against anyone; they're along for the ride until their own
// win condition (or role-flip) triggers.
function checkWinCondition(players) {
  const living = players.filter((p) => p.alive !== false);
  if (living.length === 0) return { type: 'DRAW' };
  const livingTown = living.filter((p) => ROLE_DEFS[p.role].faction === 'Town').length;
  const livingCoven = living.filter((p) => ROLE_DEFS[p.role].faction === 'Coven').length;
  const livingKillers = living.filter((p) => NEUTRAL_KILLING_ROLES.indexOf(p.role) !== -1);

  if (livingCoven === 0 && livingKillers.length === 0) return { type: 'TOWN' };
  if (livingCoven > 0 && livingCoven >= livingTown + livingKillers.length) return { type: 'COVEN' };
  if (livingKillers.length === 1 && livingTown === 0 && livingCoven === 0) {
    return { type: livingKillers[0].role, name: livingKillers[0].name };
  }
  return null;
}

function describeWinner(winner) {
  if (winner.type === 'TOWN') return '🏆 The Town wins! Every threat has been eliminated.';
  if (winner.type === 'COVEN') return '🔮 The Coven wins! Salem belongs to them now.';
  if (winner.type === 'SERIAL_KILLER') return '🩸 The Serial Killer wins, the last one standing.';
  if (winner.type === 'ARSONIST') return '🔥 The Arsonist wins — Salem burns to ash.';
  if (winner.type === 'JESTER') return '🃏 ' + winner.name + ' the Jester wins! Getting lynched was the plan all along.';
  if (winner.type === 'EXECUTIONER') return '⚖️ ' + winner.name + ' the Executioner wins! Their target hanged, just as planned.';
  return '💀 Everyone is dead. No one wins.';
}

// Vote weight: an unrevealed player is worth 1 vote; a revealed Mayor is
// worth 3 (a flat stand-in for the real game's escalating "+1 per day
// survived since reveal" — simpler to reason about in a short game).
function voteWeight(p) {
  return p.role === 'MAYOR' && p.mayorRevealed ? 3 : 1;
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
      delete p.lastLookout;
      delete p.lastInvestigatorResult;
      delete p.lastWitchResult;
      delete p.executionerTargetId;
      delete p.doused;
      delete p.mayorRevealed;
      p.vigilanteBullets = VIGILANTE_BULLETS;
      p.vigilanteLoaded = false;
      p.executeCharges = JAILOR_EXECUTES;
      p.executeLocked = false;
    });
    assignExecutionerTargets(r4.players);
    r4.roleConfig = action.roleConfig || {};
    r4.dayDurationSec = dayDur4;
    r4.nightDurationSec = nightDur4;
    r4.started = true;
    r4.phase = 'day';
    r4.dayNumber = 1;
    r4.phaseEndsAt = Date.now() + dayDur4 * 1000;
    r4.chat = [];
    r4.covenChat = [];
    r4.deadChat = [];
    r4.jailChat = [];
    r4.votes = {};
    r4.nightActions = {};
    r4.jailSelections = {};
    r4.jailedPlayerId = null;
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
      delete p.lastLookout;
      delete p.lastInvestigatorResult;
      delete p.lastWitchResult;
      delete p.executionerTargetId;
      delete p.doused;
      delete p.mayorRevealed;
      delete p.vigilanteBullets;
      delete p.vigilanteLoaded;
      delete p.executeCharges;
      delete p.executeLocked;
    });
    r10.started = false;
    r10.phase = null;
    r10.dayNumber = null;
    r10.phaseEndsAt = null;
    r10.chat = [];
    r10.covenChat = [];
    r10.deadChat = [];
    r10.jailChat = [];
    r10.votes = {};
    r10.nightActions = {};
    r10.jailSelections = {};
    r10.jailedPlayerId = null;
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
      // Lock in whichever prisoner the Jailor selected today.
      const jailorEntry = Object.keys(r5.jailSelections || {})[0];
      r5.jailedPlayerId = jailorEntry ? r5.jailSelections[jailorEntry] : null;
      r5.jailSelections = {};
      r5.jailChat = [];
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

    const livingPlayers7 = r7.players.filter((p) => p.alive !== false);
    const totalWeight7 = livingPlayers7.reduce((sum, p) => sum + voteWeight(p), 0);
    const majority7 = Math.floor(totalWeight7 / 2) + 1;
    const tally7 = {};
    Object.keys(r7.votes).forEach((voterId) => {
      const voter = r7.players.find((p) => p.id === voterId);
      const t = r7.votes[voterId];
      tally7[t] = (tally7[t] || 0) + (voter ? voteWeight(voter) : 1);
    });
    const lynchedId = Object.keys(tally7).find((id) => tally7[id] >= majority7);

    if (lynchedId) {
      const lynched = r7.players.find((p) => p.id === lynchedId);
      lynched.alive = false;
      if (!r7.chat) r7.chat = [];
      const lynchedRoleDef = ROLE_DEFS[lynched.role] || ROLE_DEFS.VILLAGER;
      const lynchedNoteSuffix = lynched.note ? ' Their notepad: “' + lynched.note + '”' : '';
      r7.chat.push({ id: uuid(), system: true, text: lynched.name + ' was lynched by a majority vote. They were the ' + lynchedRoleDef.name + '.' + lynchedNoteSuffix, ts: Date.now() });
      // Captured before votes are cleared below, for the Jester's Haunt.
      const guiltyVoterIds = Object.keys(r7.votes).filter((voterId) => r7.votes[voterId] === lynchedId && voterId !== lynchedId);
      r7.votes = {};

      const executionerWinner = r7.players.find((p) => p.role === 'EXECUTIONER' && p.alive !== false && p.executionerTargetId === lynchedId);

      if (lynched.role === 'JESTER') {
        const jesterWin = { type: 'JESTER', name: lynched.name };
        r7.phase = 'ended';
        r7.phaseEndsAt = null;
        r7.winner = jesterWin;
        r7.chat.push({ id: uuid(), system: true, text: describeWinner(jesterWin), ts: Date.now() });
        // Haunt: claim one random guilty voter from beyond the grave —
        // simplified from the real game's player-chosen Haunt target,
        // since the game (and any further choice) is already decided.
        if (guiltyVoterIds.length) {
          const hauntedId = guiltyVoterIds[Math.floor(Math.random() * guiltyVoterIds.length)];
          const haunted = r7.players.find((p) => p.id === hauntedId);
          if (haunted) {
            haunted.alive = false;
            r7.chat.push({ id: uuid(), system: true, text: 'The Jester’s Haunt claims ' + haunted.name + ' from beyond the grave.', ts: Date.now() });
          }
        }
      } else if (executionerWinner) {
        const executionerWin = { type: 'EXECUTIONER', name: executionerWinner.name };
        r7.phase = 'ended';
        r7.phaseEndsAt = null;
        r7.winner = executionerWin;
        r7.chat.push({ id: uuid(), system: true, text: describeWinner(executionerWin), ts: Date.now() });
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
          const jailorEntry7 = Object.keys(r7.jailSelections || {})[0];
          r7.jailedPlayerId = jailorEntry7 ? r7.jailSelections[jailorEntry7] : null;
          r7.jailSelections = {};
          r7.jailChat = [];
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
    if (actor9.id === room9.jailedPlayerId) return { error: 'You’re locked in a cell tonight — you can’t act.' };

    const mode = action.mode || null;
    const selfTargetableRoles = ['CLERIC'];
    if (action.targetId && action.targetId === action.playerId && selfTargetableRoles.indexOf(actor9.role) === -1) {
      return { error: 'You can’t target yourself.' };
    }
    if (action.targetId) {
      const target9 = room9.players.find((p) => p.id === action.targetId);
      if (!target9 || target9.alive === false) return { error: 'That player can’t be targeted.' };
    }
    if (action.secondTargetId) {
      const target9b = room9.players.find((p) => p.id === action.secondTargetId);
      if (!target9b || target9b.alive === false) return { error: 'That player can’t be targeted.' };
    }

    if (actor9.role === 'JAILOR') {
      if (mode !== 'execute') return { error: 'The Jailor can only choose to execute at night.' };
      if (!room9.jailedPlayerId) return { error: 'You have no prisoner to execute tonight.' };
      if (room9.dayNumber === 1) return { error: 'Can’t execute on the first night.' };
      if (actor9.executeLocked) return { error: 'You executed a Town member — your cell stands empty for the rest of the game.' };
      if (!actor9.executeCharges) return { error: 'You’re out of executions.' };
    }
    if (actor9.role === 'VIGILANTE') {
      if (mode !== 'load' && mode !== 'shoot') return { error: 'Choose to load or shoot.' };
      if (mode === 'shoot') {
        if (room9.dayNumber === 1) return { error: 'Can’t shoot on the first night.' };
        if (!actor9.vigilanteLoaded) return { error: 'Load your gun before you can shoot.' };
        if (!actor9.vigilanteBullets) return { error: 'You’re out of bullets.' };
        if (!action.targetId) return { error: 'Choose a target to shoot.' };
      }
    }
    if (actor9.role === 'ARSONIST') {
      if (mode !== 'douse' && mode !== 'ignite') return { error: 'Choose to douse or ignite.' };
      if (mode === 'douse' && !action.targetId) return { error: 'Choose someone to douse.' };
    }
    if (actor9.role === 'WITCH') {
      if (!action.targetId || !action.secondTargetId) return { error: 'Choose who to control and where to send them.' };
      if (action.targetId === action.secondTargetId) return { error: 'Choose two different players.' };
    }
    if (['SHERIFF', 'INVESTIGATOR', 'LOOKOUT', 'BODYGUARD', 'ARCHMAGE', 'SERIAL_KILLER'].indexOf(actor9.role) !== -1 && !action.targetId) {
      return { error: 'Choose a target.' };
    }
    if (actor9.role === 'CLERIC' && !action.targetId) {
      return { error: 'Choose a target.' };
    }

    const ns9 = cloneState(st);
    const r9 = ns9.rooms[room9.code];
    if (!r9.nightActions) r9.nightActions = {};
    r9.nightActions[action.playerId] = { targetId: action.targetId || null, mode, secondTargetId: action.secondTargetId || null };
    return { state: ns9 };
  }

  if (action.type === 'jail_select') {
    const room14 = findMyRoom(st, action.playerId);
    if (!room14 || !room14.started) return { error: 'You are not in an active game.' };
    if (room14.phase !== 'day') return { error: 'You can only choose a prisoner during the day.' };
    const jailor14 = room14.players.find((p) => p.id === action.playerId);
    if (!jailor14 || jailor14.alive === false) return { error: 'The dead can’t jail anyone.' };
    if (jailor14.role !== 'JAILOR') return { error: 'Only the Jailor can do that.' };
    if (jailor14.executeLocked) return { error: 'You executed a Town member — your cell stands empty for the rest of the game.' };
    const ns14 = cloneState(st);
    const r14 = ns14.rooms[room14.code];
    if (!r14.jailSelections) r14.jailSelections = {};
    if (action.targetId) {
      const target14 = room14.players.find((p) => p.id === action.targetId);
      if (!target14 || target14.alive === false) return { error: 'That player can’t be jailed.' };
      r14.jailSelections[action.playerId] = action.targetId;
    } else {
      delete r14.jailSelections[action.playerId];
    }
    return { state: ns14 };
  }

  if (action.type === 'reveal_mayor') {
    const room15 = findMyRoom(st, action.playerId);
    if (!room15 || !room15.started) return { error: 'You are not in an active game.' };
    if (room15.phase !== 'day') return { error: 'You can only reveal during the day.' };
    if ((room15.dayNumber || 1) < 2) return { error: 'You can’t reveal on Day 1.' };
    const mayor15 = room15.players.find((p) => p.id === action.playerId);
    if (!mayor15 || mayor15.alive === false) return { error: 'The dead can’t reveal anything.' };
    if (mayor15.role !== 'MAYOR') return { error: 'Only the Mayor can do that.' };
    if (mayor15.mayorRevealed) return { state: st };
    const ns15 = cloneState(st);
    const r15 = ns15.rooms[room15.code];
    const p15 = r15.players.find((p) => p.id === action.playerId);
    p15.mayorRevealed = true;
    if (!r15.chat) r15.chat = [];
    r15.chat.push({ id: uuid(), system: true, text: p15.name + ' has revealed themselves as the Mayor!', ts: Date.now() });
    if (r15.chat.length > MAX_CHAT_HISTORY) r15.chat = r15.chat.slice(r15.chat.length - MAX_CHAT_HISTORY);
    return { state: ns15 };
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

  if (action.type === 'send_coven_chat') {
    const room11 = findMyRoom(st, action.playerId);
    if (!room11 || !room11.started) return { error: 'You are not in an active game.' };
    if (room11.phase === 'ended') return { error: 'The game has ended.' };
    const actor11 = room11.players.find((p) => p.id === action.playerId);
    if (!actor11 || actor11.alive === false) return { error: 'The dead can’t speak in the Coven chat.' };
    const actorRole11 = ROLE_DEFS[actor11.role];
    if (!actorRole11 || actorRole11.faction !== 'Coven') return { error: 'Only the Coven can see this chat.' };
    const text11 = String(action.text || '').trim().slice(0, MAX_CHAT_LEN);
    if (!text11) return { error: 'Type something first.' };
    const ns11 = cloneState(st);
    const r11 = ns11.rooms[room11.code];
    if (!r11.covenChat) r11.covenChat = [];
    r11.covenChat.push({
      id: uuid(),
      playerId: action.playerId,
      name: actor11.name,
      text: text11,
      day: r11.dayNumber,
      ts: Date.now(),
    });
    if (r11.covenChat.length > MAX_CHAT_HISTORY) r11.covenChat = r11.covenChat.slice(r11.covenChat.length - MAX_CHAT_HISTORY);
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

  if (action.type === 'send_jail_chat') {
    const room16 = findMyRoom(st, action.playerId);
    if (!room16 || !room16.started) return { error: 'You are not in an active game.' };
    if (room16.phase !== 'night') return { error: 'The jail cell is only open at night.' };
    const actor16 = room16.players.find((p) => p.id === action.playerId);
    if (!actor16 || actor16.alive === false) return { error: 'The dead have nothing to say here.' };
    const isJailor = actor16.role === 'JAILOR';
    const isPrisoner = room16.jailedPlayerId === action.playerId;
    if (!isJailor && !isPrisoner) return { error: 'Only the Jailor and their prisoner can speak here.' };
    const text16 = String(action.text || '').trim().slice(0, MAX_CHAT_LEN);
    if (!text16) return { error: 'Type something first.' };
    const ns16 = cloneState(st);
    const r16 = ns16.rooms[room16.code];
    if (!r16.jailChat) r16.jailChat = [];
    r16.jailChat.push({
      id: uuid(),
      playerId: action.playerId,
      name: isJailor ? 'Jailor' : 'Prisoner',
      text: text16,
      day: r16.dayNumber,
      ts: Date.now(),
    });
    if (r16.jailChat.length > MAX_CHAT_HISTORY) r16.jailChat = r16.jailChat.slice(r16.jailChat.length - MAX_CHAT_HISTORY);
    return { state: ns16 };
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
  voteWeight,
  ROLE_DEFS,
  ROLE_ORDER,
  UNIQUE_ROLES,
  NIGHT_ACTION_ROLES,
  COVEN_ROLES,
  SUSPICIOUS_TO_SHERIFF,
  NEUTRAL_KILLING_ROLES,
  MAX_PLAYERS,
  MAX_NAME_LEN,
  MAX_CHAT_LEN,
  MAX_CHAT_HISTORY,
  MAX_NOTE_LEN,
  VIGILANTE_BULLETS,
  JAILOR_EXECUTES,
  DAY_DURATION_SEC,
  NIGHT_DURATION_SEC,
  MIN_DAY_SEC,
  MAX_DAY_SEC,
  MIN_NIGHT_SEC,
  MAX_NIGHT_SEC,
};
