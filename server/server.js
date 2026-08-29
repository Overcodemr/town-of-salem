const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { WebSocketServer } = require('./ws');
const { dispatch, rejoin, handleDisconnect, tickPhaseTimers } = require('./store');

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

const ACTION_TYPES = new Set([
  'create_room',
  'join_room',
  'leave_room',
  'start_game',
  'cast_vote',
  'retract_vote',
  'submit_night_action',
  'jail_select',
  'reveal_mayor',
  'send_chat',
  'send_coven_chat',
  'send_dead_chat',
  'send_jail_chat',
  'play_again',
  'update_note',
]);

function send(conn, message) {
  try {
    conn.send(message);
  } catch (_) {
    // ignore
  }
}

wss.on('connection', (conn) => {
  conn.playerId = null;
  conn.roomCode = null;

  conn.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (_) {
      send(conn, { type: 'error', message: 'Malformed message.' });
      return;
    }
    handleMessage(conn, msg);
  });

  conn.on('close', () => {
    handleDisconnect(conn);
  });
});

function handleMessage(conn, msg) {
  if (!msg || typeof msg.type !== 'string') {
    send(conn, { type: 'error', message: 'Malformed message.' });
    return;
  }

  const playerId = typeof msg.playerId === 'string' && msg.playerId ? msg.playerId : null;
  if (!playerId) {
    send(conn, { type: 'error', message: 'Missing player identity.' });
    return;
  }

  if (msg.type === 'rejoin') {
    rejoin(conn, playerId, msg.code);
    return;
  }

  if (!ACTION_TYPES.has(msg.type)) {
    send(conn, { type: 'error', message: `Unknown message type: ${msg.type}` });
    return;
  }

  const action = {
    type: msg.type,
    playerId,
    intentId: crypto.randomUUID(),
    name: msg.name,
    code: msg.code,
    roleConfig: msg.roleConfig,
    dayDurationSec: msg.dayDurationSec,
    nightDurationSec: msg.nightDurationSec,
    targetId: msg.targetId,
    secondTargetId: msg.secondTargetId,
    mode: msg.mode,
    text: msg.text,
  };

  dispatch(action, conn);
}

// Auto-advance day/night phases server-side — correct and instant even
// with nobody actively watching, unlike the artifact build's "whichever
// client notices the timer first" approach.
setInterval(tickPhaseTimers, 1000).unref();

httpServer.listen(PORT, () => {
  console.log(`Town of Salem server running at http://localhost:${PORT}`);
});
