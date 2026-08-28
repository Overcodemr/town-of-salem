const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { WebSocketServer } = require('./ws');
const {
  createRoom,
  getRoom,
  deleteRoomIfEmpty,
  sanitizeName,
  MAX_PLAYERS_PER_ROOM,
  MAX_NAME_LENGTH,
} = require('./rooms');

const PORT = process.env.PORT || 3000;
const CLIENT_DIR = path.join(__dirname, '..', 'client');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

// --- Static file server for the vanilla JS client ---
const httpServer = http.createServer((req, res) => {
  let reqPath = decodeURIComponent(req.url.split('?')[0]);
  if (reqPath === '/') reqPath = '/index.html';

  const filePath = path.normalize(path.join(CLIENT_DIR, reqPath));
  if (!filePath.startsWith(CLIENT_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

// --- WebSocket layer ---
const wss = new WebSocketServer(httpServer, { path: '/ws' });

/**
 * Per-connection state lives on the connection object itself:
 *  conn.playerId, conn.roomCode
 */

function send(conn, message) {
  try {
    conn.send(message);
  } catch (_) {
    // ignore
  }
}

function sendError(conn, message) {
  send(conn, { type: 'error', message });
}

wss.on('connection', (conn) => {
  conn.playerId = crypto.randomUUID();
  conn.roomCode = null;

  conn.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (_) {
      sendError(conn, 'Malformed message.');
      return;
    }
    handleMessage(conn, msg);
  });

  conn.on('close', () => {
    handleLeave(conn);
  });
});

function handleMessage(conn, msg) {
  if (!msg || typeof msg.type !== 'string') {
    sendError(conn, 'Malformed message.');
    return;
  }

  switch (msg.type) {
    case 'create_room':
      return handleCreateRoom(conn, msg);
    case 'join_room':
      return handleJoinRoom(conn, msg);
    case 'leave_room':
      return handleLeave(conn, { notifySelf: false });
    case 'start_game':
      return handleStartGame(conn);
    default:
      sendError(conn, `Unknown message type: ${msg.type}`);
  }
}

function handleCreateRoom(conn, msg) {
  if (conn.roomCode) {
    sendError(conn, 'You are already in a room.');
    return;
  }

  const name = sanitizeName(msg.name);
  if (!name) {
    sendError(conn, `Please enter a name (1-${MAX_NAME_LENGTH} characters).`);
    return;
  }

  const room = createRoom();
  room.addPlayer(conn.playerId, name, conn);
  conn.roomCode = room.code;

  send(conn, {
    type: 'room_created',
    code: room.code,
    you: { id: conn.playerId, name },
    players: room.publicPlayerList(),
    hostId: room.hostId,
  });
}

function handleJoinRoom(conn, msg) {
  if (conn.roomCode) {
    sendError(conn, 'You are already in a room.');
    return;
  }

  const name = sanitizeName(msg.name);
  if (!name) {
    sendError(conn, `Please enter a name (1-${MAX_NAME_LENGTH} characters).`);
    return;
  }

  const room = getRoom(msg.code);
  if (!room) {
    sendError(conn, 'Room not found. Check the code and try again.');
    return;
  }
  if (room.started) {
    sendError(conn, 'That game has already started.');
    return;
  }
  if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
    sendError(conn, 'That room is full.');
    return;
  }
  if (room.nameTaken(name)) {
    sendError(conn, 'Someone in that room already has that name.');
    return;
  }

  room.addPlayer(conn.playerId, name, conn);
  conn.roomCode = room.code;

  send(conn, {
    type: 'room_joined',
    code: room.code,
    you: { id: conn.playerId, name },
    players: room.publicPlayerList(),
    hostId: room.hostId,
  });

  room.broadcastPlayerList();
}

function handleStartGame(conn) {
  const room = getRoom(conn.roomCode);
  if (!room) {
    sendError(conn, 'You are not in a room.');
    return;
  }
  if (room.hostId !== conn.playerId) {
    sendError(conn, 'Only the host can start the game.');
    return;
  }
  if (room.players.size < 1) {
    sendError(conn, 'Not enough players.');
    return;
  }

  // Placeholder: real role assignment / game loop comes in the next milestone.
  room.started = true;
  room.broadcast({ type: 'game_started' });
}

function handleLeave(conn) {
  const room = getRoom(conn.roomCode);
  if (!room) return;

  room.removePlayer(conn.playerId);
  conn.roomCode = null;

  if (room.isEmpty()) {
    deleteRoomIfEmpty(room);
  } else {
    room.broadcastPlayerList();
  }
}

httpServer.listen(PORT, () => {
  console.log(`Town of Salem lobby server running at http://localhost:${PORT}`);
});
