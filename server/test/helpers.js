import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';
import { startServer } from '../src/app.js';

// The dev server uses a self-signed certificate
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
process.removeAllListeners('warning');

export async function startTestServer(extra = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ciras-test-'));
  const srv = await startServer({
    port: 0,
    host: '127.0.0.1',
    dataDir,
    certDir: path.join(dataDir, 'certs'),
    embeddedPgPort: 55000 + Math.floor(Math.random() * 3000),
    jwtSecret: 'test-secret',
    databaseUrl: process.env.TEST_DATABASE_URL || '',
    ...extra,
  });
  const base = `https://127.0.0.1:${srv.port}`;
  const sockets = [];

  async function request(method, url, { token, body, form, headers = {} } = {}) {
    const h = { ...headers };
    if (token) h.authorization = `Bearer ${token}`;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + url, { method, headers: h, body: payload });
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, headers: res.headers, data };
  }

  let n = 0;
  async function register(name) {
    const username = `${name}${Date.now() % 100000}${n++}`.toLowerCase();
    const r = await request('POST', '/api/auth/register', { body: { username, password: 'password1', displayName: name } });
    if (r.status !== 201) throw new Error(`register failed: ${JSON.stringify(r.data)}`);
    return { ...r.data.user, token: r.data.token };
  }

  function connect(user) {
    return new Promise((resolve, reject) => {
      const s = ioClient(base, { auth: { token: user.token }, transports: ['websocket'], rejectUnauthorized: false, forceNew: true });
      sockets.push(s);
      s.once('connect', () => resolve(s));
      s.once('connect_error', reject);
    });
  }

  async function close() {
    for (const s of sockets) s.close();
    await srv.close();
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }

  return { srv, base, request, register, connect, close };
}

export const once = (socket, event, ms = 5000) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
  socket.once(event, (data) => { clearTimeout(t); resolve(data); });
});

/** Waits for the first `event` whose payload matches pred. */
export const onceWhere = (socket, event, pred, ms = 5000) => new Promise((resolve, reject) => {
  const h = (data) => { if (pred(data)) { clearTimeout(t); socket.off(event, h); resolve(data); } };
  const t = setTimeout(() => { socket.off(event, h); reject(new Error(`timeout waiting for ${event}`)); }, ms);
  socket.on(event, h);
});

export const emit = (socket, event, data) => new Promise((resolve) => socket.emit(event, data, resolve));

/** Resolves if `event` does NOT arrive within ms. */
export const never = (socket, event, ms = 400) => new Promise((resolve, reject) => {
  const h = () => reject(new Error(`unexpected ${event}`));
  socket.once(event, h);
  setTimeout(() => { socket.off(event, h); resolve(); }, ms);
});
