(() => {
  'use strict';

  // ---- DOM refs ----
  const screens = {
    landing: document.getElementById('screen-landing'),
    lobby: document.getElementById('screen-lobby'),
    game: document.getElementById('screen-game'),
  };

  const inputName = document.getElementById('input-name');
  const inputCode = document.getElementById('input-code');
  const btnCreate = document.getElementById('btn-create');
  const btnJoin = document.getElementById('btn-join');
  const landingError = document.getElementById('landing-error');

  const roomCodeText = document.getElementById('room-code-text');
  const btnCopyCode = document.getElementById('btn-copy-code');
  const connectionStatus = document.getElementById('connection-status');
  const playerList = document.getElementById('player-list');
  const playerCount = document.getElementById('player-count');
  const btnStart = document.getElementById('btn-start');
  const hostHint = document.getElementById('host-hint');
  const btnLeave = document.getElementById('btn-leave');
  const lobbyError = document.getElementById('lobby-error');
  const footerReconnecting = document.getElementById('footer-reconnecting');

  // ---- State ----
  let ws = null;
  let reconnectAttempts = 0;
  let reconnectTimer = null;
  let intentionalClose = false;

  let me = null; // { id, name }
  let currentRoom = null; // { code, players, hostId, started }
  let pendingAction = null; // { type: 'create'|'join', name, code }

  const STORAGE_KEY = 'tos_lobby_session_v1';

  function saveSession() {
    if (me && currentRoom) {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ name: me.name, code: currentRoom.code }));
    }
  }

  function clearSession() {
    sessionStorage.removeItem(STORAGE_KEY);
  }

  function loadSession() {
    try {
      return JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null');
    } catch (_) {
      return null;
    }
  }

  // ---- Screen management ----
  function showScreen(name) {
    for (const key of Object.keys(screens)) {
      screens[key].hidden = key !== name;
    }
  }

  function setLandingError(message) {
    landingError.textContent = message || '';
    landingError.hidden = !message;
  }

  function setLobbyError(message) {
    lobbyError.textContent = message || '';
    lobbyError.hidden = !message;
  }

  // ---- WebSocket plumbing ----
  function wsUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  function connect() {
    ws = new WebSocket(wsUrl());

    ws.addEventListener('open', () => {
      reconnectAttempts = 0;
      footerReconnecting.hidden = true;
      setConnectionStatus(true);

      if (pendingAction) {
        sendPendingAction();
      } else {
        const saved = loadSession();
        if (saved && saved.code && saved.name) {
          // Attempt to silently rejoin the room we were in before a disconnect/reload.
          pendingAction = { type: 'join', name: saved.name, code: saved.code, silent: true };
          sendPendingAction();
        }
      }
    });

    ws.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch (_) {
        return;
      }
      handleServerMessage(msg);
    });

    ws.addEventListener('close', () => {
      if (intentionalClose) return;
      setConnectionStatus(false);
      scheduleReconnect();
    });

    ws.addEventListener('error', () => {
      ws.close();
    });
  }

  function scheduleReconnect() {
    footerReconnecting.hidden = false;
    reconnectAttempts += 1;
    const delay = Math.min(1000 * 2 ** (reconnectAttempts - 1), 8000);
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, delay);
  }

  function setConnectionStatus(connected) {
    if (screens.lobby.hidden && screens.game.hidden) return;
    connectionStatus.textContent = connected ? 'Connected' : 'Disconnected';
    connectionStatus.className = 'status ' + (connected ? 'status-connected' : 'status-disconnected');
  }

  function send(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }

  function sendPendingAction() {
    if (!pendingAction) return;
    if (pendingAction.type === 'create') {
      send({ type: 'create_room', name: pendingAction.name });
    } else if (pendingAction.type === 'join') {
      send({ type: 'join_room', name: pendingAction.name, code: pendingAction.code });
    }
  }

  // ---- Server message handling ----
  function handleServerMessage(msg) {
    switch (msg.type) {
      case 'room_created':
        onEnteredRoom(msg);
        break;
      case 'room_joined':
        onEnteredRoom(msg);
        break;
      case 'player_list':
        onPlayerList(msg);
        break;
      case 'game_started':
        showScreen('game');
        break;
      case 'error':
        onError(msg.message);
        break;
      default:
        break;
    }
  }

  function onEnteredRoom(msg) {
    me = msg.you;
    currentRoom = { code: msg.code, hostId: msg.hostId, players: msg.players, started: false };
    pendingAction = null;
    saveSession();

    roomCodeText.textContent = msg.code;
    renderPlayers(msg.players, msg.hostId);
    setLobbyError('');
    setConnectionStatus(true);
    showScreen('lobby');
  }

  function onPlayerList(msg) {
    if (!currentRoom) return;
    currentRoom.hostId = msg.hostId;
    currentRoom.players = msg.players;
    renderPlayers(msg.players, msg.hostId);
  }

  function onError(message) {
    if (pendingAction && pendingAction.silent) {
      // Silent rejoin failed (room gone, etc.) — just fall back to the landing screen.
      pendingAction = null;
      clearSession();
      showScreen('landing');
      return;
    }
    pendingAction = null;
    if (!screens.landing.hidden) {
      setLandingError(message);
    } else {
      setLobbyError(message);
    }
  }

  // ---- Rendering ----
  function renderPlayers(players, hostId) {
    playerList.innerHTML = '';
    playerCount.textContent = String(players.length);

    if (players.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty-note';
      li.textContent = 'No one here yet.';
      playerList.appendChild(li);
    }

    for (const p of players) {
      const li = document.createElement('li');
      if (me && p.id === me.id) li.classList.add('self');

      const nameSpan = document.createElement('span');
      nameSpan.textContent = p.name + (me && p.id === me.id ? ' (you)' : '');
      li.appendChild(nameSpan);

      if (p.id === hostId) {
        const badge = document.createElement('span');
        badge.className = 'host-badge';
        badge.textContent = 'Host';
        li.appendChild(badge);
      }

      playerList.appendChild(li);
    }

    const isHost = me && hostId === me.id;
    btnStart.hidden = !isHost;
    hostHint.hidden = isHost;
  }

  // ---- UI event wiring ----
  btnCreate.addEventListener('click', () => {
    const name = inputName.value.trim();
    if (!name) {
      setLandingError('Enter a name first.');
      return;
    }
    setLandingError('');
    pendingAction = { type: 'create', name };
    if (!send({ type: 'create_room', name })) {
      // socket not open yet (e.g. still connecting); connect() will flush pendingAction on open
    }
  });

  btnJoin.addEventListener('click', () => {
    const name = inputName.value.trim();
    const code = inputCode.value.trim().toUpperCase();
    if (!name) {
      setLandingError('Enter a name first.');
      return;
    }
    if (code.length !== 4) {
      setLandingError('Room codes are 4 characters.');
      return;
    }
    setLandingError('');
    pendingAction = { type: 'join', name, code };
    send({ type: 'join_room', name, code });
  });

  inputCode.addEventListener('input', () => {
    inputCode.value = inputCode.value.toUpperCase();
  });

  [inputName, inputCode].forEach((el) => {
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (inputCode.value.trim()) btnJoin.click();
        else btnCreate.click();
      }
    });
  });

  btnStart.addEventListener('click', () => {
    send({ type: 'start_game' });
  });

  btnLeave.addEventListener('click', () => {
    send({ type: 'leave_room' });
    me = null;
    currentRoom = null;
    clearSession();
    inputCode.value = '';
    setLobbyError('');
    showScreen('landing');
  });

  btnCopyCode.addEventListener('click', () => {
    const code = roomCodeText.textContent;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(code).then(() => {
        const original = btnCopyCode.title;
        btnCopyCode.title = 'Copied!';
        setTimeout(() => { btnCopyCode.title = original; }, 1200);
      }).catch(() => {});
    }
  });

  // ---- Boot ----
  connect();
})();
