import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import express from 'express';
import { ExpressPeerServer } from 'peer';
import { WebSocketServer } from 'ws';
import { loadConfig } from './config.js';
import { connectDb, stopEmbedded } from './db.js';
import { createStorage } from './storage.js';
import { loadOrCreateCert } from './certs.js';
import { createRealtime } from './realtime.js';
import { createApi } from './api.js';

function iceServers() {
  if (process.env.ICE_SERVERS) {
    try { return JSON.parse(process.env.ICE_SERVERS); } catch { console.warn('ICE_SERVERS is not valid JSON, ignoring'); }
  }
  return [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
}

/** Builds and starts the whole server. Returns handles used by index.js and the tests. */
export async function startServer(overrides = {}) {
  const config = loadConfig(overrides);
  const db = overrides.db || await connectDb(config);
  const storage = await createStorage(config);

  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (config.https) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
    // camera + microphone are needed for calls and voice notes
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    next();
  });

  const server = config.https
    ? https.createServer(await loadOrCreateCert(config.certDir), app)
    : http.createServer(app);

  const hub = createRealtime({ server, db, config });
  const { router } = createApi({ config, db, storage, hub });

  app.get('/api/health', (_req, res) => res.json({ ok: true, storage: storage.kind }));
  app.get('/api/config', (_req, res) => res.json({ iceServers: iceServers(), storage: storage.kind, maxUploadBytes: config.maxUploadBytes }));
  app.use('/api', router);

  // PeerJS signaling server for WebRTC media (audio/video calls)
  // Its websocket runs in noServer mode and we route /peerjs upgrades to it ourselves, so it
  // never rejects the Socket.io upgrades that share the same HTTPS server.
  const peerWss = new WebSocketServer({ noServer: true });
  const peerServer = ExpressPeerServer(server, {
    path: '/', allow_discovery: false, proxied: false, createWebSocketServer: () => peerWss,
  });
  app.use('/peerjs', peerServer);
  server.on('upgrade', (req, socket, head) => {
    if (req.url.startsWith('/peerjs')) peerWss.handleUpgrade(req, socket, head, (ws) => peerWss.emit('connection', ws, req));
  });

  // React client
  if (fs.existsSync(config.clientDist)) {
    app.use(express.static(config.clientDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api|peerjs|socket\.io).*/, (_req, res) => res.sendFile(path.join(config.clientDist, 'index.html')));
  } else {
    app.get('/', (_req, res) => res.type('text').send('Client not built yet. Run "npm run build" in the project root.'));
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, resolve);
  });
  const port = server.address().port;

  async function close() {
    await hub.close().catch(() => {});
    for (const c of peerWss.clients) c.terminate();
    peerWss.close();
    server.closeAllConnections?.();
    await new Promise((r) => server.close(() => r()));
    if (!overrides.db) {
      await db.end().catch(() => {});
      await stopEmbedded();
    }
  }

  return { app, server, port, config, db, storage, hub, close };
}
