(() => {
  'use strict';

  // ---------- constants (display-side copies of server/gameLogic.js's
  // values — the server is the actual source of truth and validates/clamps
  // everything itself; these just drive the UI) ----------
  const MAX_NAME_LEN = 20;
  const MAX_CHAT_LEN = 300;
  const MAX_NOTE_LEN = 200;
  const DAY_DURATION_SEC = 90;
  const NIGHT_DURATION_SEC = 45;
  const MIN_DAY_SEC = 30;
  const MAX_DAY_SEC = 300;
  const MIN_NIGHT_SEC = 15;
  const MAX_NIGHT_SEC = 180;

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

  const IDENTITY_KEY = 'tos_identity_v1';
  const SESSION_KEY = 'tos_lobby_session_v1';
  const DRAFT_KEY = 'tos_name_draft_v1';
  const ROLE_CONFIG_KEY = 'tos_role_config_v1';
  const TIMER_CONFIG_KEY = 'tos_timer_config_v1';

  // ---------- storage helpers ----------
  function storageGet(store, key) { try { return store.getItem(key); } catch (e) { return null; } }
  function storageSet(store, key, val) { try { store.setItem(key, val); } catch (e) { /* ignore */ } }
  function storageRemove(store, key) { try { store.removeItem(key); } catch (e) { /* ignore */ } }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'p-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function loadPlayerId() {
    let id = storageGet(localStorage, IDENTITY_KEY);
    if (!id) {
      id = uuid();
      storageSet(localStorage, IDENTITY_KEY, id);
    }
    return id;
  }

  function loadRoleConfig() {
    const raw = storageGet(sessionStorage, ROLE_CONFIG_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      } catch (e) { /* fall through */ }
    }
    const cfg = {};
    ROLE_ORDER.forEach((id) => { cfg[id] = 0; });
    return cfg;
  }
  function saveRoleConfig(cfg) { storageSet(sessionStorage, ROLE_CONFIG_KEY, JSON.stringify(cfg)); }

  function clampInt(val, min, max, fallback) {
    const n = parseInt(val, 10);
    if (isNaN(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function loadTimerConfig() {
    const raw = storageGet(sessionStorage, TIMER_CONFIG_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            daySec: clampInt(parsed.daySec, MIN_DAY_SEC, MAX_DAY_SEC, DAY_DURATION_SEC),
            nightSec: clampInt(parsed.nightSec, MIN_NIGHT_SEC, MAX_NIGHT_SEC, NIGHT_DURATION_SEC),
          };
        }
      } catch (e) { /* fall through */ }
    }
    return { daySec: DAY_DURATION_SEC, nightSec: NIGHT_DURATION_SEC };
  }
  function saveTimerConfig(cfg) { storageSet(sessionStorage, TIMER_CONFIG_KEY, JSON.stringify(cfg)); }

  function escapeHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ---------- state ----------
  const myPlayerId = loadPlayerId();
  let ws = null;
  let reconnectAttempts = 0;
  let reconnectTimer = null;
  let wsConnected = false;

  let room = null; // last redacted room view from the server, or null
  let lastError = '';
  let busy = false;
  let localRoleConfig = null;
  let localTimerConfig = null;
  let myNoteDraft = null; // null = not yet initialized for this round from the server
  let lastSentNote = null; // guards against re-sending/re-broadcasting an unchanged note
  let noteDebounceTimer = null;
  let noteSaveState = 'idle'; // 'idle' | 'pending' | 'saved'

  // ---------- WebSocket plumbing ----------
  function wsUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  function connect() {
    ws = new WebSocket(wsUrl());

    ws.addEventListener('open', () => {
      reconnectAttempts = 0;
      wsConnected = true;
      const savedCode = storageGet(sessionStorage, SESSION_KEY);
      if (savedCode) {
        send({ type: 'rejoin', code: savedCode });
      }
      renderApp();
    });

    ws.addEventListener('message', (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch (e) { return; }
      handleServerMessage(msg);
    });

    ws.addEventListener('close', () => {
      wsConnected = false;
      busy = false;
      renderApp();
      scheduleReconnect();
    });

    ws.addEventListener('error', () => {
      try { ws.close(); } catch (e) { /* ignore */ }
    });
  }

  function scheduleReconnect() {
    reconnectAttempts += 1;
    const delay = Math.min(1000 * 2 ** (reconnectAttempts - 1), 8000);
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, delay);
  }

  function send(payload) {
    busy = false;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      lastError = 'Not connected — reconnecting…';
      renderApp();
      return;
    }
    lastError = '';
    ws.send(JSON.stringify(Object.assign({ playerId: myPlayerId }, payload)));
  }

  function handleServerMessage(msg) {
    if (msg.type === 'room_state') {
      room = msg.room;
      lastError = '';
      busy = false;
      if (room && room.code) {
        storageSet(sessionStorage, SESSION_KEY, room.code);
      } else {
        storageRemove(sessionStorage, SESSION_KEY);
      }
      renderApp();
      return;
    }
    if (msg.type === 'error') {
      lastError = msg.message || 'Something went wrong.';
      busy = false;
      // A rejoin failing just means the room's gone — clear the stale session
      // and fall back to the landing screen instead of getting stuck.
      if (!room) storageRemove(sessionStorage, SESSION_KEY);
      renderApp();
      return;
    }
  }

  // ---------- rendering ----------
  function formatCountdown(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  function describeWinnerHeadline(winner) {
    if (winner.type === 'TOWN') return 'TOWN WINS';
    if (winner.type === 'MAFIA') return 'MAFIA WINS';
    if (winner.type === 'SERIAL_KILLER') return 'THE SERIAL KILLER WINS';
    if (winner.type === 'JESTER') return escapeHtml(winner.name).toUpperCase() + ' THE JESTER WINS';
    return 'NO ONE WINS';
  }

  function winnerIconHtml(winner) {
    if (winner.type === 'TOWN') return GameIcons.crown();
    if (winner.type === 'MAFIA') return GameIcons.mask();
    if (winner.type === 'SERIAL_KILLER') return GameIcons.role('SERIAL_KILLER');
    if (winner.type === 'JESTER') return GameIcons.role('JESTER');
    return GameIcons.skull();
  }

  function brandHeaderHtml(tagline) {
    return (
      '<header class="brand">' +
      '<span class="brand-flame">' + GameIcons.flame() + '</span>' +
      '<h1>TOWN <span>of</span> SALEM</h1>' +
      '<span class="brand-flame flame-right">' + GameIcons.flame() + '</span>' +
      '</header>' +
      (tagline ? '<p class="tagline">' + tagline + '</p>' : '')
    );
  }

  // A player's avatar medallion: a plain silhouette while their role is
  // unknown to us, their actual role icon once it's been revealed (self,
  // dead, game-ended, or a mafia teammate — server/redact.js decides what
  // we're even sent), and a skull once they're dead.
  function avatarHtml(p) {
    const isDead = p.alive === false;
    const isSelf = p.id === myPlayerId;
    const roleDef = p.role ? ROLE_DEFS[p.role] : null;
    const cls = 'player-avatar' + (isSelf ? ' avatar-self' : '') + (isDead ? ' avatar-dead' : '');
    const icon = isDead ? GameIcons.skull() : (roleDef ? GameIcons.role(p.role) : GameIcons.role('VILLAGER'));
    const style = roleDef ? ' style="color:' + roleDef.color + '"' : '';
    return '<span class="' + cls + '"' + style + '>' + icon + '</span>';
  }

  function roleMedallionHtml(roleId, size) {
    const def = ROLE_DEFS[roleId] || ROLE_DEFS.VILLAGER;
    const sizeClass = size === 'lg' ? ' role-medallion-lg' : (size === 'sm' ? ' role-medallion-sm' : '');
    return '<span class="role-medallion' + sizeClass + '" style="color:' + def.color + '">' + GameIcons.role(roleId) + '</span>';
  }

  function footnote() {
    const status = wsConnected
      ? '<span style="color:var(--green)">Connected</span> — updates arrive live, no refresh needed.'
      : '<span style="color:var(--red)">Reconnecting…</span>';
    return '<p class="footnote connection-banner">' + status + '</p>';
  }

  function renderApp() {
    const app = document.getElementById('app');

    // renderApp() fully rebuilds the DOM on every server push (including
    // ones triggered by other players' actions), which would otherwise
    // yank focus and reset the caret out of the notepad textarea mid-type.
    // Remember it here and restore it below once the new DOM exists.
    const activeEl = document.activeElement;
    const wasNoteFocused = !!activeEl && activeEl.id === 'input-note';
    const noteCaretPos = wasNoteFocused ? activeEl.selectionStart : null;

    // A fresh round (back in the lobby, or not in a room at all) means any
    // locally-held notepad draft is stale — the server clears everyone's
    // note on start_game, so re-initialize from the server next time the
    // notepad renders instead of leaking last round's text into this one.
    if (!room || !room.started) {
      myNoteDraft = null;
      lastSentNote = null;
      noteSaveState = 'idle';
    }

    if (!room) {
      app.innerHTML =
        brandHeaderHtml('a homebrew build — real server, real secrecy') +
        '<section class="card card-narrow">' +
        '<label class="field"><span>Your name</span>' +
        '<input id="input-name" type="text" maxlength="' + MAX_NAME_LEN + '" placeholder="e.g. Sheriff Sam" autocomplete="off" /></label>' +
        '<div>' +
        '<button id="btn-create" class="btn btn-primary"' + (busy ? ' disabled' : '') + '>Create Room</button>' +
        '<p class="hint">Starts a new room and gives you a code to share.</p>' +
        '</div>' +
        '<div class="divider"><span>or</span></div>' +
        '<div>' +
        '<label class="field"><span>Room code</span>' +
        '<input id="input-code" type="text" maxlength="4" placeholder="ABCD" autocomplete="off" style="text-transform:uppercase" /></label>' +
        '<button id="btn-join" class="btn btn-secondary"' + (busy ? ' disabled' : '') + '>Join Room</button>' +
        '</div>' +
        (lastError ? '<p class="error-text">' + escapeHtml(lastError) + '</p>' : '') +
        '<p class="hint" style="margin-top:16px">Share this page\'s link with friends first — they need to open it before they can join with a code.</p>' +
        '<div class="link-row"><button id="btn-copy-link" class="btn btn-ghost">Copy page link</button></div>' +
        '</section>' +
        footnote();
    } else if (!room.started) {
      renderLobby(app);
    } else if (room.phase === 'ended') {
      renderEndScreen(app);
    } else {
      renderActiveGame(app);
    }

    ['chat-log', 'mafia-chat-log', 'dead-chat-log'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.scrollTop = el.scrollHeight;
    });

    // The background scene sits outside #app (so it survives the innerHTML
    // rebuild above), so it needs its own explicit sync: swap it to a day
    // look whenever we're actually in an active day phase, night otherwise.
    const sceneEl = document.querySelector('.scene-layer');
    if (sceneEl) {
      const isDay = !!(room && room.started && room.phase === 'day');
      sceneEl.classList.toggle('phase-day', isDay);
    }

    wireEvents();

    if (wasNoteFocused) {
      const freshNoteEl = document.getElementById('input-note');
      if (freshNoteEl) {
        freshNoteEl.focus({ preventScroll: true });
        const pos = noteCaretPos != null ? Math.min(noteCaretPos, freshNoteEl.value.length) : freshNoteEl.value.length;
        freshNoteEl.setSelectionRange(pos, pos);
      }
    }
  }

  function renderLobby(app) {
    const isHost = room.hostId === myPlayerId;
    const playersHtml = room.players.map((p) => {
      const self = p.id === myPlayerId;
      return (
        '<li class="' + (self ? 'self' : '') + '"><span>' + avatarHtml(p) + escapeHtml(p.name) + (self ? ' (you)' : '') + '</span>' +
        (p.id === room.hostId ? '<span class="host-badge">Host</span>' : '') + '</li>'
      );
    }).join('');

    let roleSectionHtml = '';
    if (isHost) {
      if (!localRoleConfig) localRoleConfig = loadRoleConfig();
      const totalSpecials = ROLE_ORDER.reduce((sum, id) => sum + (localRoleConfig[id] || 0), 0);
      const villagerCount = Math.max(0, room.players.length - totalSpecials);
      const roleRows = ROLE_ORDER.map((id) => {
        const def = ROLE_DEFS[id];
        const count = localRoleConfig[id] || 0;
        return (
          '<div class="role-row"><div class="role-row-info">' +
          roleMedallionHtml(id, 'sm') +
          '<span class="role-name">' + def.name + '</span>' +
          '<span class="role-faction">' + def.faction + '</span></div>' +
          '<div class="role-stepper">' +
          '<button type="button" class="stepper-btn" data-role="' + id + '" data-delta="-1">−</button>' +
          '<span class="role-count">' + count + '</span>' +
          '<button type="button" class="stepper-btn" data-role="' + id + '" data-delta="1">+</button>' +
          '</div></div>'
        );
      }).join('');
      roleSectionHtml =
        '<div class="role-config" id="role-config-panel"><p class="label">Role List (you choose — Villager fills the rest)</p>' +
        roleRows +
        '<div class="role-row role-row-villager"><span>Villager (auto-fill)</span><span>' + villagerCount + '</span></div>' +
        '</div>' +
        '<p class="role-total-hint">Special roles: ' + totalSpecials + ' / ' + room.players.length + ' players</p>';
    } else {
      roleSectionHtml = '<p class="hint">The host is choosing the role list. You’ll see your role once the game starts.</p>';
    }

    let timerSectionHtml = '';
    if (isHost) {
      if (!localTimerConfig) localTimerConfig = loadTimerConfig();
      timerSectionHtml =
        '<div class="role-config" id="timer-config-panel"><p class="label">Timers</p>' +
        '<div class="role-row"><div class="role-row-info"><span class="role-name">Day length</span></div>' +
        '<div class="role-stepper"><button type="button" class="stepper-btn" data-timer="day" data-delta="-15">−</button>' +
        '<span class="role-count">' + localTimerConfig.daySec + 's</span>' +
        '<button type="button" class="stepper-btn" data-timer="day" data-delta="15">+</button></div></div>' +
        '<div class="role-row"><div class="role-row-info"><span class="role-name">Night length</span></div>' +
        '<div class="role-stepper"><button type="button" class="stepper-btn" data-timer="night" data-delta="-15">−</button>' +
        '<span class="role-count">' + localTimerConfig.nightSec + 's</span>' +
        '<button type="button" class="stepper-btn" data-timer="night" data-delta="15">+</button></div></div>' +
        '</div>';
    } else {
      timerSectionHtml = '<p class="hint">The host also sets how long each day and night phase lasts.</p>';
    }

    app.innerHTML =
      brandHeaderHtml() +
      '<section class="card">' +
      '<div class="lobby-header">' +
      '<div><p class="label">Room Code</p>' +
      '<button id="btn-copy-code" class="code-display" title="Click to copy">' + escapeHtml(room.code) + '</button></div>' +
      '<div class="status ' + (wsConnected ? 'status-connected' : 'status-disconnected') + '">' + (wsConnected ? 'Live' : 'Reconnecting') + '</div>' +
      '</div>' +
      '<div class="lobby-grid">' +
      '<div class="lobby-col lobby-col-left">' +
      '<div class="players-panel"><p class="label">Players (' + room.players.length + '/15)</p>' +
      '<ul class="player-list">' + playersHtml + '</ul></div>' +
      '</div>' +
      '<div class="lobby-col lobby-col-right">' +
      roleSectionHtml +
      timerSectionHtml +
      '</div>' +
      '</div>' +
      '<div class="lobby-actions" style="margin-top:16px">' +
      (isHost
        ? '<button id="btn-start" class="btn btn-primary"' + (busy ? ' disabled' : '') + '>Start Game</button>'
        : '<p class="hint">Waiting for the host to start the game…</p>') +
      '<button id="btn-leave" class="btn btn-ghost"' + (busy ? ' disabled' : '') + '>Leave Room</button>' +
      '</div>' +
      (lastError ? '<p class="error-text">' + escapeHtml(lastError) + '</p>' : '') +
      '</section>' +
      footnote();
  }

  function chatEntriesHtml(entries) {
    if (!entries || !entries.length) return '<div class="chat-empty">No messages yet.</div>';
    return entries.map((m) => {
      if (m.system) return '<div class="chat-system">— ' + escapeHtml(m.text) + ' —</div>';
      const self = m.playerId === myPlayerId;
      return '<div class="chat-msg' + (self ? ' self' : '') + '"><span class="chat-name">' + escapeHtml(m.name) + ':</span><span class="chat-text">' + escapeHtml(m.text) + '</span></div>';
    }).join('');
  }

  function deadNoteHtml(p) {
    if (!p || !p.note) return '';
    return '<div class="dead-note">🗒 “' + escapeHtml(p.note) + '”</div>';
  }

  function notepadCardHtml(me, amIAlive) {
    if (!me) return '';
    if (!amIAlive) {
      // Once you're dead your notepad is locked in and already visible to
      // everyone else too — show it read-only instead of an editor.
      const note = me.note || '';
      return (
        '<div class="notepad-card"><p class="label"><span class="panel-label-icon">' + GameIcons.quill() + '</span>Your Notepad (revealed)</p>' +
        '<p class="notepad-locked' + (note ? '' : ' notepad-empty') + '">' +
        (note ? escapeHtml(note) : 'You didn’t write anything.') + '</p></div>'
      );
    }
    if (myNoteDraft === null) {
      myNoteDraft = typeof me.note === 'string' ? me.note : '';
      lastSentNote = myNoteDraft;
    }
    const len = myNoteDraft.length;
    const savedLabel = noteSaveState === 'pending' ? 'Saving…' : (noteSaveState === 'saved' ? 'Saved' : '');
    return (
      '<div class="notepad-card"><p class="label"><span class="panel-label-icon">' + GameIcons.quill() + '</span>Your Notepad (private — revealed to everyone if you die)</p>' +
      '<textarea id="input-note" class="notepad-textarea" maxlength="' + MAX_NOTE_LEN + '" placeholder="Suspicions, reads, a plan for tomorrow…">' + escapeHtml(myNoteDraft) + '</textarea>' +
      '<div class="notepad-meta"><span class="notepad-saved-hint">' + savedLabel + '</span>' +
      '<span class="notepad-counter' + (len >= MAX_NOTE_LEN ? ' notepad-counter-near' : '') + '">' + len + ' / ' + MAX_NOTE_LEN + '</span></div>' +
      '</div>'
    );
  }

  function updateNoteMeta() {
    const counterEl = document.querySelector('.notepad-counter');
    if (counterEl) {
      const len = myNoteDraft ? myNoteDraft.length : 0;
      counterEl.textContent = len + ' / ' + MAX_NOTE_LEN;
      counterEl.classList.toggle('notepad-counter-near', len >= MAX_NOTE_LEN);
    }
    const savedHintEl = document.querySelector('.notepad-saved-hint');
    if (savedHintEl) savedHintEl.textContent = 'Editing…';
  }

  function scheduleNoteSend() {
    noteSaveState = 'pending';
    clearTimeout(noteDebounceTimer);
    noteDebounceTimer = setTimeout(flushNoteSend, 700);
  }

  function flushNoteSend() {
    clearTimeout(noteDebounceTimer);
    if (myNoteDraft === null || !room || !room.started) return;
    // Renders can re-trigger a blur (this textarea's DOM node gets replaced
    // on every server push, including the room_state this very save
    // causes), so without this guard an unchanged note would re-send
    // itself forever. Only actually talk to the server when the draft has
    // changed since the last thing we sent.
    if (myNoteDraft === lastSentNote) {
      noteSaveState = 'saved';
      return;
    }
    lastSentNote = myNoteDraft;
    send({ type: 'update_note', text: myNoteDraft });
    noteSaveState = 'saved';
    const savedHintEl = document.querySelector('.notepad-saved-hint');
    if (savedHintEl) savedHintEl.textContent = 'Saved';
  }

  function renderEndScreen(app) {
    const winner = room.winner || { type: 'DRAW' };
    const winnerClass = 'winner-' + winner.type.toLowerCase();
    const isHostEnd = room.hostId === myPlayerId;

    const revealHtml = room.players.map((p) => {
      const def = ROLE_DEFS[p.role] || ROLE_DEFS.VILLAGER;
      const self = p.id === myPlayerId;
      const isDead = p.alive === false;
      return (
        '<li class="' + (self ? 'self' : '') + (isDead ? ' dead' : '') + '"><span>' +
        avatarHtml(p) + (isDead ? '<s>' : '') + escapeHtml(p.name) + (self ? ' (you)' : '') + (isDead ? '</s>' : '') +
        ' <span class="hint" style="margin:0">— ' + def.name + ' (' + def.faction + ')</span></span>' +
        deadNoteHtml(p) +
        '</li>'
      );
    }).join('');

    app.innerHTML =
      brandHeaderHtml() +
      '<section class="card card-medium">' +
      '<div class="winner-banner ' + winnerClass + '">' +
      '<span class="winner-banner-icon">' + winnerIconHtml(winner) + '</span>' +
      '<span>' + describeWinnerHeadline(winner) + '</span>' +
      '</div>' +
      '<p class="label">Final Reveal</p>' +
      '<div class="players-panel"><ul class="player-list">' + revealHtml + '</ul></div>' +
      '<div class="chat-panel"><div class="chat-log" id="chat-log">' + chatEntriesHtml(room.chat) + '</div>' +
      '<div class="chat-form"><input id="input-chat" type="text" maxlength="' + MAX_CHAT_LEN + '" placeholder="Say something…" autocomplete="off" />' +
      '<button id="btn-send-chat" class="btn btn-primary"' + (busy ? ' disabled' : '') + '>Send</button></div></div>' +
      (isHostEnd
        ? '<button id="btn-play-again" class="btn btn-primary"' + (busy ? ' disabled' : '') + '>Play Again</button>'
        : '<p class="hint">Waiting for the host to start a new round with the same players…</p>') +
      '<button id="btn-leave" class="btn btn-ghost"' + (busy ? ' disabled' : '') + '>Leave Game</button>' +
      (lastError ? '<p class="error-text">' + escapeHtml(lastError) + '</p>' : '') +
      '</section>' +
      footnote();
  }

  function renderActiveGame(app) {
    const me = room.players.find((p) => p.id === myPlayerId);
    const myRoleId = (me && me.role) || 'VILLAGER';
    const myRoleDef = ROLE_DEFS[myRoleId];
    const amIAlive = !!me && me.alive !== false;

    const roleCounts = {};
    if (room.roleConfig) {
      ROLE_ORDER.forEach((id) => { if (room.roleConfig[id]) roleCounts[id] = room.roleConfig[id]; });
      const totalSpecials = Object.keys(roleCounts).reduce((sum, id) => sum + roleCounts[id], 0);
      roleCounts.VILLAGER = Math.max(0, room.players.length - totalSpecials);
    }
    const roleListHtml = Object.keys(roleCounts).sort().map((id) => {
      const def = ROLE_DEFS[id];
      return '<span class="role-chip">' + roleMedallionHtml(id, 'sm') + def.name + ' × ' + roleCounts[id] + '</span>';
    }).join('');

    const phase = room.phase || 'day';
    const phaseLabel = phase === 'day' ? 'Day ' + (room.dayNumber || 1) : 'Night ' + (room.dayNumber || 1);
    const remainingMs = Math.max(0, (room.phaseEndsAt || Date.now()) - Date.now());
    const votes = room.votes || {};
    const myVoteTarget = votes[myPlayerId];
    const livingCount = room.players.filter((p) => p.alive !== false).length;
    const majorityNeeded = Math.floor(livingCount / 2) + 1;
    const voteTally = {};
    Object.keys(votes).forEach((voterId) => { voteTally[votes[voterId]] = (voteTally[votes[voterId]] || 0) + 1; });

    const hasNightAction = !!me && NIGHT_ACTION_ROLES.indexOf(myRoleId) !== -1;
    const myNightTarget = room.myNightAction;
    // A mafia teammate's role is only ever included in this player's own
    // view when they themselves are alive Mafia — see server/redact.js.
    const mafiaTeammate = (myRoleId === 'GODFATHER' || myRoleId === 'MAFIOSO')
      ? room.players.find((p) => p.id !== myPlayerId && p.alive !== false && (p.role === 'GODFATHER' || p.role === 'MAFIOSO'))
      : null;

    let nightActionHtml = '';
    if (phase === 'night' && amIAlive) {
      if (mafiaTeammate) {
        nightActionHtml += '<div class="banner">Your fellow Mafia: <strong>' + escapeHtml(mafiaTeammate.name) + '</strong> (' + ROLE_DEFS[mafiaTeammate.role].name + ')</div>';
      }
      if (hasNightAction) {
        const targetOptions = room.players.filter((p) => p.alive !== false && (myRoleId === 'DOCTOR' || p.id !== myPlayerId));
        const targetButtons = targetOptions.map((p) => {
          const selected = myNightTarget === p.id;
          return '<button type="button" class="vote-btn' + (selected ? ' vote-btn-active' : '') + '" data-night-target="' + p.id + '">' +
            escapeHtml(p.name) + (p.id === myPlayerId ? ' (yourself)' : '') + (selected ? ' ✓' : '') + '</button>';
        }).join('');
        const lockedName = myNightTarget ? (room.players.find((p) => p.id === myNightTarget) || {}).name : null;
        nightActionHtml +=
          '<div class="role-config"><p class="label">Night Action — ' + myRoleDef.name + '</p>' +
          '<p class="hint" style="margin-top:0">' + escapeHtml(myRoleDef.desc) + '</p>' +
          '<div class="night-target-list">' + targetButtons + '</div>' +
          (lockedName ? '<p class="hint">Locked in on <strong>' + escapeHtml(lockedName) + '</strong> — pick someone else to change your mind.</p>' : '<p class="hint">Pick a target before the timer runs out, or you\'ll do nothing tonight.</p>') +
          '</div>';
      } else {
        nightActionHtml += '<p class="hint">Your role has no night action. Get some sleep.</p>';
      }
    }

    let nightReportHtml = '';
    if (phase === 'day' && me) {
      if (me.lastInvestigation && me.lastInvestigation.day === room.dayNumber) {
        nightReportHtml += '<div class="banner">🔍 Last night you investigated <strong>' + escapeHtml(me.lastInvestigation.targetName) + '</strong>: ' +
          (me.lastInvestigation.suspicious ? '<strong style="color:var(--red)">suspicious</strong>.' : 'not suspicious.') + '</div>';
      }
      if (me.lastHealResult && me.lastHealResult.day === room.dayNumber) {
        const hr = me.lastHealResult;
        const hrText = hr.wasAttacked
          ? (hr.saved ? 'they were attacked and you saved them!' : 'they were attacked and you couldn’t save them.')
          : 'they weren’t attacked last night.';
        nightReportHtml += '<div class="banner">💉 Last night you healed <strong>' + escapeHtml(hr.targetName) + '</strong> — ' + hrText + '</div>';
      }
    }

    let chatFormHtml;
    if (!amIAlive) {
      chatFormHtml = '<p class="chat-disabled-note">You’re dead — you can still watch, but you can’t chat here. Use Dead Chat below.</p>';
    } else if (phase === 'day') {
      chatFormHtml = '<div class="chat-form"><input id="input-chat" type="text" maxlength="' + MAX_CHAT_LEN + '" placeholder="Say something…" autocomplete="off" />' +
        '<button id="btn-send-chat" class="btn btn-primary"' + (busy ? ' disabled' : '') + '>Send</button></div>';
    } else {
      chatFormHtml = '<p class="chat-disabled-note">Chat opens again when the sun comes up.</p>';
    }

    let mafiaPanelHtml = '';
    if (room.mafiaChat) {
      mafiaPanelHtml =
        '<div class="chat-panel chat-panel-mafia"><p class="label"><span class="panel-label-icon">' + GameIcons.mask() + '</span>Mafia Chat (private to the Mafia)</p>' +
        '<div class="chat-log" id="mafia-chat-log">' + chatEntriesHtml(room.mafiaChat) + '</div>' +
        '<div class="chat-form"><input id="input-mafia-chat" type="text" maxlength="' + MAX_CHAT_LEN + '" placeholder="Talk to your fellow Mafia…" autocomplete="off" />' +
        '<button id="btn-send-mafia-chat" class="btn btn-primary"' + (busy ? ' disabled' : '') + '>Send</button></div></div>';
    }

    let deadPanelHtml = '';
    if (room.deadChat) {
      deadPanelHtml =
        '<div class="chat-panel chat-panel-dead"><p class="label"><span class="panel-label-icon">' + GameIcons.skull() + '</span>Dead Chat (only dead players see this)</p>' +
        '<div class="chat-log" id="dead-chat-log">' + chatEntriesHtml(room.deadChat) + '</div>' +
        '<div class="chat-form"><input id="input-dead-chat" type="text" maxlength="' + MAX_CHAT_LEN + '" placeholder="Talk to fellow dead players…" autocomplete="off" />' +
        '<button id="btn-send-dead-chat" class="btn btn-primary"' + (busy ? ' disabled' : '') + '>Send</button></div></div>';
    }

    const playersVoteHtml = room.players.map((p) => {
      const self = p.id === myPlayerId;
      const isDead = p.alive === false;
      const count = voteTally[p.id] || 0;
      const nameHtml = escapeHtml(p.name) + (self ? ' (you)' : '');
      if (isDead) {
        const deadRoleDef = ROLE_DEFS[p.role] || ROLE_DEFS.VILLAGER;
        return '<li class="dead"><span>' + avatarHtml(p) + '<s>' + nameHtml + '</s> <span class="hint" style="margin:0">— was the ' + deadRoleDef.name + '</span></span>' + deadNoteHtml(p) + '</li>';
      }
      let voteControls = '';
      if (phase === 'day' && amIAlive && !self) {
        voteControls = myVoteTarget === p.id
          ? '<button type="button" class="vote-btn vote-btn-active" data-action="retract">Voted ✓</button>'
          : '<button type="button" class="vote-btn" data-action="vote" data-target="' + p.id + '">Vote</button>';
      }
      return (
        '<li class="' + (self ? 'self' : '') + '"><span>' + avatarHtml(p) + nameHtml +
        (count > 0 ? ' <span class="vote-count">(' + count + ' vote' + (count === 1 ? '' : 's') + ')</span>' : '') +
        '</span>' +
        (p.id === room.hostId ? '<span class="host-badge">Host</span>' : '') +
        voteControls +
        '</li>'
      );
    }).join('');

    app.innerHTML =
      brandHeaderHtml() +
      '<section class="card">' +
      '<div class="phase-header phase-' + phase + '">' +
      '<div class="phase-header-inner">' +
      '<span class="phase-icon">' + (phase === 'day' ? GameIcons.sun() : GameIcons.moon()) + '</span>' +
      '<span class="phase-title">' + phaseLabel + '</span>' +
      '</div>' +
      '<span class="phase-timer" id="phase-timer">' + formatCountdown(remainingMs) + '</span>' +
      '</div>' +
      '<div class="game-grid">' +
      '<div class="game-col game-col-left">' +
      '<div class="your-role-card">' +
      roleMedallionHtml(myRoleId, 'lg') +
      '<div>' +
      '<p class="label">Your Role</p>' +
      '<span class="role-name-big">' + myRoleDef.name + '</span>' +
      '<span class="role-faction-big" style="color:' + myRoleDef.color + '">' + myRoleDef.faction + '</span>' +
      '<p class="role-desc">' + escapeHtml(myRoleDef.desc) + '</p>' +
      '</div>' +
      '</div>' +
      notepadCardHtml(me, amIAlive) +
      '<p class="label">Roles in this game</p>' +
      '<div class="role-list-summary">' + roleListHtml + '</div>' +
      (!amIAlive ? '<div class="banner warn">You’ve been eliminated. You can keep watching, but you can’t vote, chat, or act anymore.</div>' : '') +
      nightReportHtml +
      nightActionHtml +
      '</div>' +
      '<div class="game-col game-col-right">' +
      '<div class="chat-panel"><div class="chat-log" id="chat-log">' + chatEntriesHtml(room.chat) + '</div>' + chatFormHtml + '</div>' +
      mafiaPanelHtml +
      deadPanelHtml +
      '</div>' +
      '</div>' +
      (phase === 'day' ? '<p class="hint">Majority to lynch right now: ' + majorityNeeded + ' of ' + livingCount + ' living players.</p>' : '') +
      '<div class="players-panel"><p class="label">Players</p><ul class="player-list">' + playersVoteHtml + '</ul></div>' +
      '<button id="btn-leave" class="btn btn-ghost"' + (busy ? ' disabled' : '') + '>Leave Game</button>' +
      (lastError ? '<p class="error-text">' + escapeHtml(lastError) + '</p>' : '') +
      '</section>' +
      footnote();
  }

  // ---------- countdown ticker (display only — the SERVER decides when a
  // phase actually ends and pushes a fresh room_state; this just keeps the
  // visible clock moving between updates) ----------
  function tickCountdown() {
    if (!room || !room.started || !room.phaseEndsAt) return;
    const timerEl = document.getElementById('phase-timer');
    if (timerEl) timerEl.textContent = formatCountdown(room.phaseEndsAt - Date.now());
  }

  // ---------- event wiring ----------
  function wireEvents() {
    const byId = (id) => document.getElementById(id);

    if (!room) {
      const nameInput = byId('input-name');
      const codeInput = byId('input-code');
      const draft = storageGet(sessionStorage, DRAFT_KEY);
      if (draft && nameInput) nameInput.value = draft;
      if (nameInput) {
        nameInput.addEventListener('input', () => storageSet(sessionStorage, DRAFT_KEY, nameInput.value));
        nameInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { if (codeInput.value.trim()) byId('btn-join').click(); else byId('btn-create').click(); }
        });
      }
      if (codeInput) {
        codeInput.addEventListener('input', () => { codeInput.value = codeInput.value.toUpperCase(); });
        codeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') byId('btn-join').click(); });
      }
      const createBtn = byId('btn-create');
      if (createBtn) createBtn.addEventListener('click', () => {
        const name = (nameInput.value || '').trim();
        if (!name) { lastError = 'Enter a name first.'; renderApp(); return; }
        send({ type: 'create_room', name });
      });
      const joinBtn = byId('btn-join');
      if (joinBtn) joinBtn.addEventListener('click', () => {
        const name = (nameInput.value || '').trim();
        const code = (codeInput.value || '').trim().toUpperCase();
        if (!name) { lastError = 'Enter a name first.'; renderApp(); return; }
        if (code.length !== 4) { lastError = 'Room codes are 4 characters.'; renderApp(); return; }
        send({ type: 'join_room', name, code });
      });
      const copyLinkBtn = byId('btn-copy-link');
      if (copyLinkBtn) copyLinkBtn.addEventListener('click', () => copyText(location.href, copyLinkBtn));
      return;
    }

    const copyCodeBtn = byId('btn-copy-code');
    if (copyCodeBtn) copyCodeBtn.addEventListener('click', () => copyText(room.code, copyCodeBtn));

    const isHostNow = room.hostId === myPlayerId;

    if (!room.started && isHostNow) {
      const roleConfigEl = byId('role-config-panel');
      if (roleConfigEl) {
        roleConfigEl.addEventListener('click', (e) => {
          const btn = e.target.closest ? e.target.closest('.stepper-btn') : null;
          if (!btn) return;
          const roleId = btn.getAttribute('data-role');
          const delta = parseInt(btn.getAttribute('data-delta'), 10);
          if (!localRoleConfig) localRoleConfig = loadRoleConfig();
          localRoleConfig[roleId] = Math.max(0, (localRoleConfig[roleId] || 0) + delta);
          saveRoleConfig(localRoleConfig);
          renderApp();
        });
      }
      const timerConfigEl = byId('timer-config-panel');
      if (timerConfigEl) {
        timerConfigEl.addEventListener('click', (e) => {
          const btn = e.target.closest ? e.target.closest('.stepper-btn') : null;
          if (!btn) return;
          const timerType = btn.getAttribute('data-timer');
          const delta = parseInt(btn.getAttribute('data-delta'), 10);
          if (!localTimerConfig) localTimerConfig = loadTimerConfig();
          if (timerType === 'day') {
            localTimerConfig.daySec = clampInt(localTimerConfig.daySec + delta, MIN_DAY_SEC, MAX_DAY_SEC, DAY_DURATION_SEC);
          } else {
            localTimerConfig.nightSec = clampInt(localTimerConfig.nightSec + delta, MIN_NIGHT_SEC, MAX_NIGHT_SEC, NIGHT_DURATION_SEC);
          }
          saveTimerConfig(localTimerConfig);
          renderApp();
        });
      }
    }

    const startBtn = byId('btn-start');
    if (startBtn) startBtn.addEventListener('click', () => {
      if (!localRoleConfig) localRoleConfig = loadRoleConfig();
      if (!localTimerConfig) localTimerConfig = loadTimerConfig();
      busy = true;
      send({
        type: 'start_game',
        roleConfig: localRoleConfig,
        dayDurationSec: localTimerConfig.daySec,
        nightDurationSec: localTimerConfig.nightSec,
      });
    });

    const playAgainBtn = byId('btn-play-again');
    if (playAgainBtn) playAgainBtn.addEventListener('click', () => { busy = true; send({ type: 'play_again' }); });

    const leaveBtn = byId('btn-leave');
    if (leaveBtn) leaveBtn.addEventListener('click', () => {
      storageRemove(sessionStorage, DRAFT_KEY);
      send({ type: 'leave_room' });
    });

    wireChatForm(byId, 'input-chat', 'btn-send-chat', 'send_chat');
    wireChatForm(byId, 'input-mafia-chat', 'btn-send-mafia-chat', 'send_mafia_chat');
    wireChatForm(byId, 'input-dead-chat', 'btn-send-dead-chat', 'send_dead_chat');

    const noteEl = byId('input-note');
    if (noteEl) {
      noteEl.addEventListener('input', () => {
        myNoteDraft = noteEl.value.slice(0, MAX_NOTE_LEN);
        if (noteEl.value !== myNoteDraft) noteEl.value = myNoteDraft;
        updateNoteMeta();
        scheduleNoteSend();
      });
      noteEl.addEventListener('blur', flushNoteSend);
    }

    if (room.started) {
      const playerListEl = document.querySelector('.players-panel .player-list');
      if (playerListEl) {
        playerListEl.addEventListener('click', (e) => {
          const btn = e.target.closest ? e.target.closest('.vote-btn') : null;
          if (!btn) return;
          const actionType = btn.getAttribute('data-action');
          if (actionType === 'vote') send({ type: 'cast_vote', targetId: btn.getAttribute('data-target') });
          else if (actionType === 'retract') send({ type: 'retract_vote' });
        });
      }
      const nightTargetListEl = document.querySelector('.night-target-list');
      if (nightTargetListEl) {
        nightTargetListEl.addEventListener('click', (e) => {
          const btn = e.target.closest ? e.target.closest('[data-night-target]') : null;
          if (!btn) return;
          send({ type: 'submit_night_action', targetId: btn.getAttribute('data-night-target') });
        });
      }
    }
  }

  function wireChatForm(byId, inputId, buttonId, actionType) {
    const input = byId(inputId);
    const button = byId(buttonId);
    if (!input || !button) return;
    const doSend = () => {
      const text = input.value.trim();
      if (!text) return;
      send({ type: actionType, text });
    };
    button.addEventListener('click', doSend);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSend(); });
  }

  function copyText(text, btn) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        const original = btn.textContent;
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = original; }, 1200);
      }).catch(() => {});
    }
  }

  // ---------- boot ----------
  renderApp();
  setInterval(tickCountdown, 1000);
  connect();
})();
