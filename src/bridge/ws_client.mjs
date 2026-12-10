/**
 * Minimal zero-dependency RFC 6455 WebSocket client for local CDP (`ws://`).
 * Used as a fallback on Node.js 18–21 where `globalThis.WebSocket` is not built in.
 */
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeClientFrame(opcode, payload) {
  const len = payload.length;
  let headerLen = 2 + 4; // base header + 4-byte mask
  if (len >= 65536) headerLen += 8;
  else if (len >= 126) headerLen += 2;

  const frame = Buffer.allocUnsafe(headerLen + len);
  frame[0] = 0x80 | (opcode & 0x0f);
  let offset = 2;
  if (len < 126) {
    frame[1] = 0x80 | len;
  } else if (len < 65536) {
    frame[1] = 0x80 | 126;
    frame.writeUInt16BE(len, 2);
    offset = 4;
  } else {
    frame[1] = 0x80 | 127;
    frame.writeBigUInt64BE(BigInt(len), 2);
    offset = 10;
  }

  const mask = randomBytes(4);
  mask.copy(frame, offset);
  offset += 4;
  for (let i = 0; i < len; i++) {
    frame[offset + i] = payload[i] ^ mask[i & 3];
  }
  return frame;
}

export class LocalWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;

  constructor(rawUrl) {
    this.CONNECTING = 0;
    this.OPEN = 1;
    this.CLOSING = 2;
    this.CLOSED = 3;
    this.readyState = LocalWebSocket.CONNECTING;
    this._listeners = { open: new Set(), message: new Set(), close: new Set(), error: new Set() };
    this._socket = null;
    this._req = null;
    this._buf = Buffer.alloc(0);
    this._fragments = null;
    this._closedEmitted = false;

    const url = new URL(rawUrl);
    if (url.protocol !== 'ws:') {
      throw new Error(`LocalWebSocket only supports ws:// URLs, got ${url.protocol}`);
    }

    const key = randomBytes(16).toString('base64');
    const expectedAccept = createHash('sha1').update(key + WS_GUID).digest('base64');

    const req = http.request({
      hostname: url.hostname,
      port: url.port || 80,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
      },
    });
    this._req = req;

    req.on('upgrade', (res, socket, head) => {
      if (this.readyState === LocalWebSocket.CLOSED || this.readyState === LocalWebSocket.CLOSING) {
        socket.destroy();
        return;
      }
      const accept = String(res.headers['sec-websocket-accept'] || '').trim();
      if (accept !== expectedAccept) {
        socket.destroy();
        this._fail(new Error('Invalid Sec-WebSocket-Accept header'));
        return;
      }
      this._socket = socket;
      socket.setNoDelay(true);
      this.readyState = LocalWebSocket.OPEN;

      socket.on('data', (chunk) => this._onData(chunk));
      socket.on('error', (err) => this._fail(err));
      socket.on('close', () => this._finishClose());

      this._emit('open', { type: 'open' });
      if (head && head.length > 0) this._onData(head);
    });

    req.on('response', (res) => {
      res.resume();
      this._fail(new Error(`Unexpected HTTP status ${res.statusCode} during WebSocket upgrade`));
    });

    req.on('error', (err) => this._fail(err));
    req.end();
  }

  addEventListener(type, fn) {
    this._listeners[type]?.add(fn);
  }

  removeEventListener(type, fn) {
    this._listeners[type]?.delete(fn);
  }

  send(data) {
    if (this.readyState !== LocalWebSocket.OPEN || !this._socket) return;
    const isText = typeof data === 'string';
    const buf = isText ? Buffer.from(data, 'utf8') : Buffer.from(data);
    this._socket.write(encodeClientFrame(isText ? 0x1 : 0x2, buf));
  }

  close() {
    if (this.readyState === LocalWebSocket.CLOSED || this.readyState === LocalWebSocket.CLOSING) return;
    const wasOpen = this.readyState === LocalWebSocket.OPEN;
    this.readyState = LocalWebSocket.CLOSING;
    if (wasOpen && this._socket && !this._socket.destroyed) {
      try {
        this._socket.write(encodeClientFrame(0x8, Buffer.alloc(0)));
        this._socket.end();
      } catch {
        this._socket.destroy();
      }
    } else if (this._req) {
      try {
        this._req.destroy();
      } catch {}
      this._finishClose();
    } else {
      this._finishClose();
    }
  }

  _emit(type, ev) {
    const set = this._listeners[type];
    if (!set) return;
    for (const fn of [...set]) {
      try {
        fn(ev);
      } catch {}
    }
  }

  _fail(err) {
    this._emit('error', { type: 'error', message: err?.message || String(err), error: err });
    this._finishClose();
  }

  _finishClose() {
    if (this._closedEmitted) return;
    this._closedEmitted = true;
    this.readyState = LocalWebSocket.CLOSED;
    this._buf = Buffer.alloc(0);
    this._fragments = null;
    this._emit('close', { type: 'close' });
  }

  _onData(chunk) {
    if (this.readyState === LocalWebSocket.CLOSED) return;
    this._buf = this._buf.length === 0 ? chunk : Buffer.concat([this._buf, chunk]);

    while (this._buf.length >= 2) {
      const b0 = this._buf[0];
      const b1 = this._buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;

      if (len === 126) {
        if (this._buf.length < 4) break;
        len = this._buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this._buf.length < 10) break;
        len = Number(this._buf.readBigUInt64BE(2));
        offset = 10;
      }

      let mask = null;
      if (masked) {
        if (this._buf.length < offset + 4) break;
        mask = this._buf.subarray(offset, offset + 4);
        offset += 4;
      }

      if (this._buf.length < offset + len) break;

      const payload = Buffer.from(this._buf.subarray(offset, offset + len));
      this._buf = offset + len === this._buf.length ? Buffer.alloc(0) : this._buf.subarray(offset + len);

      if (mask) {
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      }

      if (opcode === 0x8) {
        // CLOSE
        if (this.readyState === LocalWebSocket.OPEN && this._socket && !this._socket.destroyed) {
          this.readyState = LocalWebSocket.CLOSING;
          try {
            this._socket.write(encodeClientFrame(0x8, Buffer.alloc(0)));
            this._socket.end();
          } catch {}
        }
        this._finishClose();
        return;
      }
      if (opcode === 0x9) {
        // PING -> PONG
        if (this.readyState === LocalWebSocket.OPEN && this._socket && !this._socket.destroyed) {
          this._socket.write(encodeClientFrame(0xA, payload));
        }
        continue;
      }
      if (opcode === 0xA) {
        // PONG
        continue;
      }

      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          this._emit('message', { type: 'message', data: opcode === 0x1 ? payload.toString('utf8') : payload });
        } else {
          this._fragments = { opcode, chunks: [payload] };
        }
      } else if (opcode === 0x0 && this._fragments) {
        this._fragments.chunks.push(payload);
        if (fin) {
          const full = Buffer.concat(this._fragments.chunks);
          const kind = this._fragments.opcode;
          this._fragments = null;
          this._emit('message', { type: 'message', data: kind === 0x1 ? full.toString('utf8') : full });
        }
      }
    }
  }
}

export function createWebSocket(url) {
  return typeof globalThis.WebSocket === 'function' ? new globalThis.WebSocket(url) : new LocalWebSocket(url);
}
