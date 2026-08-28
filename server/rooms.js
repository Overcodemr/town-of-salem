// In-memory room/lobby state. No database yet — fine for a step-1 lobby demo.
// Swap this for a real store later if the game needs to survive server restarts.

const crypto = require('crypto');

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid confusion
const CODE_LENGTH = 4;
const MAX_PLAYERS_PER_ROOM = 15; // Town of Salem classic supports up to 15
const MAX_NAME_LENGTH = 20;

/** @type {Map<string, Room>} */
const rooms = new Map();

function randomCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
  }
  return code;
}

function generateUniqueCode() {
  let code;
  do {
    code = randomCode();
  } while (rooms.has(code));
  return code;
}

function sanitizeName(rawName) {
  const name = String(rawName || '').trim().slice(0, MAX_NAME_LENGTH);
  return name;
}

class Room {
  constructor(code) {
    this.code = code;
    /** @type {Map<string, {id: string, name: string, conn: import('./ws').WebSocketConnection}>} */
    this.players = new Map();
    this.hostId = null;
    this.started = false;
    this.createdAt = Date.now();
  }

  addPlayer(id, name, conn) {
    this.players.set(id, { id, name, conn });
    if (!this.hostId) this.hostId = id;
  }

  removePlayer(id) {
    this.players.delete(id);
    if (this.hostId === id) {
      const next = this.players.keys().next();
      this.hostId = next.done ? null : next.value;
    }
  }

  isEmpty() {
    return this.players.size === 0;
  }

  nameTaken(name) {
    const lower = name.toLowerCase();
    for (const p of this.players.values()) {
      if (p.name.toLowerCase() === lower) return true;
    }
    return false;
  }

  publicPlayerList() {
    return Array.from(this.players.values()).map((p) => ({
      id: p.id,
      name: p.name,
      isHost: p.id === this.hostId,
    }));
  }

  broadcast(message, exceptId = null) {
    for (const p of this.players.values()) {
      if (p.id === exceptId) continue;
      try {
        p.conn.send(message);
      } catch (_) {
        // ignore send errors from dead sockets; disconnect handler will clean up
      }
    }
  }

  broadcastPlayerList() {
    this.broadcast({
      type: 'player_list',
      players: this.publicPlayerList(),
      hostId: this.hostId,
    });
  }
}

function createRoom() {
  const code = generateUniqueCode();
  const room = new Room(code);
  rooms.set(code, room);
  return room;
}

function getRoom(code) {
  return rooms.get(String(code || '').toUpperCase());
}

function deleteRoomIfEmpty(room) {
  if (room && room.isEmpty()) {
    rooms.delete(room.code);
  }
}

module.exports = {
  rooms,
  createRoom,
  getRoom,
  deleteRoomIfEmpty,
  sanitizeName,
  MAX_PLAYERS_PER_ROOM,
  MAX_NAME_LENGTH,
};
