// Minimal, dependency-free WebSocket server implementation (RFC 6455 subset).
// Supports text frames only, up to a reasonable size, with basic ping/pong/close handling.
// This exists because this environment has no access to npm registry, so we can't `npm install ws`.
// On a normal machine you'd swap this out for the `ws` package or Socket.io without changing
// the rest of the app much (see ../README.md).

const crypto = require('crypto');
const { EventEmitter } = require('events');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD = 1024 * 1024; // 1MB safety cap per message

function acceptKeyFor(clientKey) {
  return crypto.createHash('sha1').update(clientKey + WS_GUID).digest('base64');
}

class WebSocketConnection extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.alive = true;
    this._fragments = [];
    this._fragmentOpcode = null;

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._onClose());
    socket.on('error', () => this._onClose());
  }

  _onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    // Parse as many complete frames as are available.
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const parsed = this._tryParseFrame(this.buffer);
      if (!parsed) return;
      this.buffer = this.buffer.subarray(parsed.bytesConsumed);
      this._handleFrame(parsed);
    }
  }

  _tryParseFrame(buf) {
    if (buf.length < 2) return null;
    const byte0 = buf[0];
    const byte1 = buf[1];
    const fin = (byte0 & 0x80) !== 0;
    const opcode = byte0 & 0x0f;
    const masked = (byte1 & 0x80) !== 0;
    let payloadLen = byte1 & 0x7f;
    let offset = 2;

    if (payloadLen === 126) {
      if (buf.length < offset + 2) return null;
      payloadLen = buf.readUInt16BE(offset);
      offset += 2;
    } else if (payloadLen === 127) {
      if (buf.length < offset + 8) return null;
      const big = buf.readBigUInt64BE(offset);
      payloadLen = Number(big);
      offset += 8;
    }

    if (payloadLen > MAX_PAYLOAD) {
      this._fail(1009, 'message too large');
      return null;
    }

    let maskKey = null;
    if (masked) {
      if (buf.length < offset + 4) return null;
      maskKey = buf.subarray(offset, offset + 4);
      offset += 4;
    }

    if (buf.length < offset + payloadLen) return null;

    let payload = buf.subarray(offset, offset + payloadLen);
    if (masked) {
      const unmasked = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        unmasked[i] = payload[i] ^ maskKey[i % 4];
      }
      payload = unmasked;
    }

    return { fin, opcode, payload, bytesConsumed: offset + payloadLen };
  }

  _handleFrame({ fin, opcode, payload }) {
    switch (opcode) {
      case 0x0: // continuation
        this._fragments.push(payload);
        if (fin) this._completeFragments();
        break;
      case 0x1: // text
      case 0x2: // binary
        if (!fin) {
          this._fragmentOpcode = opcode;
          this._fragments = [payload];
        } else {
          this._emitMessage(opcode, payload);
        }
        break;
      case 0x8: // close
        this.close();
        break;
      case 0x9: // ping
        this._sendRaw(this._encodeFrame(payload, 0xa));
        break;
      case 0xa: // pong
        this.alive = true;
        break;
      default:
        break;
    }
  }

  _completeFragments() {
    const full = Buffer.concat(this._fragments);
    this._emitMessage(this._fragmentOpcode, full);
    this._fragments = [];
    this._fragmentOpcode = null;
  }

  _emitMessage(opcode, payload) {
    if (opcode === 0x1) {
      this.emit('message', payload.toString('utf8'));
    } else {
      this.emit('message', payload);
    }
  }

  _encodeFrame(payload, opcode = 0x1) {
    const payloadBuf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
    const len = payloadBuf.length;
    let header;

    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | opcode;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }

    return Buffer.concat([header, payloadBuf]);
  }

  _sendRaw(buf) {
    if (this.socket.writable) {
      this.socket.write(buf);
    }
  }

  send(data) {
    const json = typeof data === 'string' ? data : JSON.stringify(data);
    this._sendRaw(this._encodeFrame(json, 0x1));
  }

  ping() {
    this.alive = false;
    this._sendRaw(this._encodeFrame(Buffer.alloc(0), 0x9));
  }

  close() {
    if (!this.socket.destroyed) {
      try {
        this._sendRaw(this._encodeFrame(Buffer.alloc(0), 0x8));
      } catch (_) {
        // ignore
      }
      this.socket.end();
    }
  }

  _fail(code, reason) {
    this.close();
  }

  _onClose() {
    if (this._closed) return;
    this._closed = true;
    this.emit('close');
  }
}

class WebSocketServer extends EventEmitter {
  constructor(httpServer, { path = '/ws' } = {}) {
    super();
    this.path = path;
    httpServer.on('upgrade', (req, socket, head) => this._onUpgrade(req, socket, head));

    // Heartbeat: ping all connections periodically, drop dead ones.
    this._connections = new Set();
    this._heartbeat = setInterval(() => {
      for (const conn of this._connections) {
        if (conn.alive === false) {
          conn.socket.destroy();
          this._connections.delete(conn);
          continue;
        }
        conn.alive = false;
        conn.ping();
      }
    }, 30000);
    this._heartbeat.unref();
  }

  _onUpgrade(req, socket, head) {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== this.path) {
      socket.destroy();
      return;
    }
    const key = req.headers['sec-websocket-key'];
    if (!key || (req.headers['upgrade'] || '').toLowerCase() !== 'websocket') {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const acceptKey = acceptKeyFor(key);
    const responseHeaders = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${acceptKey}`,
      '\r\n',
    ];
    socket.write(responseHeaders.join('\r\n'));

    const conn = new WebSocketConnection(socket);
    if (head && head.length) conn._onData(head);
    this._connections.add(conn);
    conn.once('close', () => this._connections.delete(conn));

    this.emit('connection', conn, req);
  }
}

module.exports = { WebSocketServer };
