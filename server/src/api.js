import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import {
  publicUser, pickColor, isMember, memberIds, insertMessage, listMessages,
  getConversation, listConversations,
} from './repo.js';

export const COOKIE = 'ciras_token';

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function verifyToken(config, token) {
  try { return jwt.verify(token, config.jwtSecret); } catch { return null; }
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function fileKind(mime = '', voice = false) {
  if (voice) return 'voice';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'file';
}

export function createApi({ config, db, storage, hub }) {
  const api = express.Router();
  api.use(express.json({ limit: '1mb' }));

  const sign = (user) => jwt.sign({ uid: user.id }, config.jwtSecret, { expiresIn: '30d' });
  const issue = (res, user) => {
    const token = sign(user);
    res.cookie(COOKIE, token, {
      httpOnly: true, sameSite: 'strict', secure: config.https, maxAge: 30 * 864e5, path: '/',
    });
    return { token, user: publicUser(user) };
  };

  const auth = wrap(async (req, _res, next) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : parseCookies(req.headers.cookie)[COOKIE];
    const payload = token && verifyToken(config, token);
    if (!payload) throw new HttpError(401, 'Not signed in');
    const { rows: [user] } = await db.query('SELECT * FROM users WHERE id=$1', [payload.uid]);
    if (!user) throw new HttpError(401, 'Account not found');
    req.user = user;
    next();
  });

  const requireMember = wrap(async (req, _res, next) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || !(await isMember(db, id, req.user.id))) throw new HttpError(404, 'Chat not found');
    req.conversationId = id;
    next();
  });

  // ---------- auth ----------
  api.post('/auth/register', wrap(async (req, res) => {
    const username = String(req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const displayName = String(req.body.displayName || '').trim() || username;
    if (!/^[a-z0-9_.]{3,32}$/.test(username)) throw new HttpError(400, 'Username must be 3-32 letters, digits, _ or .');
    if (password.length < 6) throw new HttpError(400, 'Password must be at least 6 characters');
    if (displayName.length > 64) throw new HttpError(400, 'Name is too long');
    const hash = await bcrypt.hash(password, 10);
    try {
      const { rows: [user] } = await db.query(
        `INSERT INTO users (username, display_name, password_hash, avatar_color) VALUES ($1,$2,$3,$4) RETURNING *`,
        [username, displayName, hash, pickColor(username)]);
      res.status(201).json(issue(res, user));
    } catch (e) {
      if (e.code === '23505') throw new HttpError(409, 'That username is taken');
      throw e;
    }
  }));

  api.post('/auth/login', wrap(async (req, res) => {
    const username = String(req.body.username || '').trim().toLowerCase();
    const { rows: [user] } = await db.query('SELECT * FROM users WHERE username=$1', [username]);
    if (!user || !(await bcrypt.compare(String(req.body.password || ''), user.password_hash))) {
      throw new HttpError(401, 'Wrong username or password');
    }
    res.json(issue(res, user));
  }));

  api.post('/auth/logout', (_req, res) => {
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  api.get('/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

  api.patch('/me', auth, wrap(async (req, res) => {
    const displayName = req.body.displayName != null ? String(req.body.displayName).trim().slice(0, 64) : null;
    const about = req.body.about != null ? String(req.body.about).trim().slice(0, 140) : null;
    const { rows: [user] } = await db.query(
      `UPDATE users SET display_name=COALESCE(NULLIF($1,''), display_name), about=COALESCE($2, about)
        WHERE id=$3 RETURNING *`, [displayName, about, req.user.id]);
    res.json({ user: publicUser(user) });
  }));

  // ---------- users ----------
  api.get('/users', auth, wrap(async (req, res) => {
    const q = `%${String(req.query.q || '').trim().toLowerCase()}%`;
    const { rows } = await db.query(
      `SELECT * FROM users WHERE id <> $1 AND (username LIKE $2 OR lower(display_name) LIKE $2)
        ORDER BY display_name LIMIT 50`, [req.user.id, q]);
    res.json({ users: rows.map(publicUser).map((u) => ({ ...u, online: hub.isOnline(u.id) })) });
  }));

  // ---------- conversations ----------
  api.get('/conversations', auth, wrap(async (req, res) => {
    res.json({ conversations: await listConversations(db, req.user.id) });
  }));

  api.get('/conversations/:id', auth, requireMember, wrap(async (req, res) => {
    res.json({ conversation: await getConversation(db, req.conversationId, req.user.id) });
  }));

  api.post('/conversations/direct', auth, wrap(async (req, res) => {
    const otherId = Number(req.body.userId);
    if (!otherId || otherId === req.user.id) throw new HttpError(400, 'Pick someone else to chat with');
    const { rowCount } = await db.query('SELECT 1 FROM users WHERE id=$1', [otherId]);
    if (!rowCount) throw new HttpError(404, 'User not found');
    const key = [req.user.id, otherId].sort((a, b) => a - b).join(':');
    const client = await db.connect();
    let id;
    try {
      await client.query('BEGIN');
      const { rows: [c] } = await client.query(
        `INSERT INTO conversations (type, direct_key, created_by) VALUES ('direct',$1,$2)
         ON CONFLICT (direct_key) DO UPDATE SET direct_key=EXCLUDED.direct_key RETURNING id, (xmax = 0) AS created`,
        [key, req.user.id]);
      id = c.id;
      await client.query(
        `INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1,$2),($1,$3) ON CONFLICT DO NOTHING`,
        [id, req.user.id, otherId]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    hub.joinConversation([req.user.id, otherId], id);
    res.json({ conversation: await getConversation(db, id, req.user.id) });
  }));

  api.post('/conversations/group', auth, wrap(async (req, res) => {
    const name = String(req.body.name || '').trim().slice(0, 80);
    const ids = [...new Set((req.body.memberIds || []).map(Number).filter((n) => n && n !== req.user.id))];
    if (!name) throw new HttpError(400, 'Give the group a name');
    if (!ids.length) throw new HttpError(400, 'Add at least one member');
    const { rows: found } = await db.query('SELECT id FROM users WHERE id = ANY($1)', [ids]);
    if (found.length !== ids.length) throw new HttpError(400, 'Some members do not exist');
    const { rows: [c] } = await db.query(
      `INSERT INTO conversations (type, name, created_by) VALUES ('group',$1,$2) RETURNING id`, [name, req.user.id]);
    await db.query(`INSERT INTO conversation_members (conversation_id, user_id, role) VALUES ($1,$2,'admin')`, [c.id, req.user.id]);
    for (const uid of ids) await db.query(`INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1,$2)`, [c.id, uid]);
    const msg = await insertMessage(db, { conversationId: c.id, senderId: null, type: 'system', body: `${req.user.display_name} created group "${name}"` });
    hub.joinConversation([req.user.id, ...ids], c.id);
    await hub.broadcastConversation(c.id);
    hub.emitToConversation(c.id, 'message:new', msg);
    res.status(201).json({ conversation: await getConversation(db, c.id, req.user.id) });
  }));

  api.post('/conversations/:id/members', auth, requireMember, wrap(async (req, res) => {
    const conv = await getConversation(db, req.conversationId, req.user.id);
    if (conv.type !== 'group') throw new HttpError(400, 'Only groups have members to add');
    if (conv.myRole !== 'admin') throw new HttpError(403, 'Only group admins can add members');
    const ids = [...new Set((req.body.userIds || []).map(Number).filter(Boolean))];
    const { rows: users } = await db.query('SELECT * FROM users WHERE id = ANY($1)', [ids]);
    for (const u of users) {
      const { rowCount } = await db.query(
        `INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [conv.id, u.id]);
      if (rowCount) {
        const msg = await insertMessage(db, { conversationId: conv.id, senderId: null, type: 'system', body: `${req.user.display_name} added ${u.display_name}` });
        hub.joinConversation([u.id], conv.id);
        hub.emitToConversation(conv.id, 'message:new', msg);
      }
    }
    await hub.broadcastConversation(conv.id);
    res.json({ conversation: await getConversation(db, conv.id, req.user.id) });
  }));

  api.post('/conversations/:id/leave', auth, requireMember, wrap(async (req, res) => {
    const conv = await getConversation(db, req.conversationId, req.user.id);
    if (conv.type !== 'group') throw new HttpError(400, 'You can only leave groups');
    await db.query('DELETE FROM conversation_members WHERE conversation_id=$1 AND user_id=$2', [conv.id, req.user.id]);
    const remaining = conv.members.filter((m) => m.id !== req.user.id);
    if (conv.myRole === 'admin' && remaining.length && !remaining.some((m) => m.role === 'admin')) {
      await db.query(`UPDATE conversation_members SET role='admin' WHERE conversation_id=$1 AND user_id=$2`, [conv.id, remaining[0].id]);
    }
    const msg = await insertMessage(db, { conversationId: conv.id, senderId: null, type: 'system', body: `${req.user.display_name} left` });
    hub.leaveConversation(req.user.id, conv.id);
    hub.emitToConversation(conv.id, 'message:new', msg);
    await hub.broadcastConversation(conv.id);
    hub.emitToUsers([req.user.id], 'conversation:removed', { id: conv.id });
    res.json({ ok: true });
  }));

  api.get('/conversations/:id/messages', auth, requireMember, wrap(async (req, res) => {
    res.json({ messages: await listMessages(db, req.conversationId, req.query) });
  }));

  api.post('/conversations/:id/messages', auth, requireMember, wrap(async (req, res) => {
    const msg = await hub.sendText(req.user, req.conversationId, req.body.body, req.body.clientId);
    res.status(201).json({ message: msg });
  }));

  api.post('/conversations/:id/read', auth, requireMember, wrap(async (req, res) => {
    await hub.markRead(req.user.id, req.conversationId, req.body.messageId);
    res.json({ ok: true });
  }));

  // ---------- files ----------
  const tmpDir = path.join(os.tmpdir(), 'ciras-uploads');
  fs.mkdirSync(tmpDir, { recursive: true });
  const upload = multer({ dest: tmpDir, limits: { fileSize: config.maxUploadBytes, files: 1 } });

  api.post('/conversations/:id/files', auth, requireMember, upload.single('file'), wrap(async (req, res) => {
    if (!req.file) throw new HttpError(400, 'No file uploaded');
    const voice = req.body.voice === 'true';
    const mime = req.file.mimetype || 'application/octet-stream';
    const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8').slice(0, 200) || 'file';
    const key = `c${req.conversationId}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}${path.extname(name).slice(0, 12)}`;
    try {
      await storage.put(key, req.file.path, req.file.size, mime);
    } finally {
      fs.rm(req.file.path, { force: true }, () => {});
    }
    const { rows: [file] } = await db.query(
      `INSERT INTO files (uploader_id, conversation_id, object_key, original_name, mime, size)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [req.user.id, req.conversationId, key, name, mime, req.file.size]);
    const metadata = {};
    if (req.body.duration) metadata.duration = Math.round(Number(req.body.duration) * 10) / 10 || 0;
    if (req.body.clientId) metadata.clientId = String(req.body.clientId).slice(0, 64);
    const msg = await insertMessage(db, {
      conversationId: req.conversationId,
      senderId: req.user.id,
      type: fileKind(mime, voice),
      body: String(req.body.caption || '').slice(0, 4000),
      fileId: file.id,
      metadata,
    });
    hub.emitToConversation(req.conversationId, 'message:new', msg);
    res.status(201).json({ message: msg });
  }));

  api.get('/files/:fileId', auth, wrap(async (req, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.fileId)) throw new HttpError(404, 'File not found');
    const { rows: [file] } = await db.query('SELECT * FROM files WHERE id=$1', [req.params.fileId]);
    if (!file || !(await isMember(db, file.conversation_id, req.user.id))) throw new HttpError(404, 'File not found');
    const size = Number(file.size);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const inline = /^(image|audio|video)\//.test(file.mime) && req.query.download !== '1';
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.original_name)}`);

    let range = null;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m && size > 0) {
      let start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);
      let end = m[1] !== '' && m[2] !== '' ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start > end || start >= size) { res.status(416).setHeader('Content-Range', `bytes */${size}`); return res.end(); }
      range = { start, end };
      res.status(206).setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      res.setHeader('Content-Length', end - start + 1);
    } else {
      res.setHeader('Content-Length', size);
    }
    const { stream } = await storage.get(file.object_key, range);
    stream.on('error', (e) => res.destroy(e));
    stream.pipe(res);
  }));

  // ---------- calls ----------
  api.get('/calls', auth, wrap(async (req, res) => {
    const { rows } = await db.query(`
      SELECT k.*, c.type AS conv_type, c.name AS conv_name
        FROM calls k JOIN conversations c ON c.id=k.conversation_id
        JOIN conversation_members cm ON cm.conversation_id=k.conversation_id AND cm.user_id=$1
       ORDER BY k.started_at DESC LIMIT 100`, [req.user.id]);
    res.json({ calls: rows.map((r) => ({
      id: r.id, conversationId: r.conversation_id, initiatorId: r.initiator_id, media: r.media,
      status: r.status, startedAt: r.started_at, answeredAt: r.answered_at, endedAt: r.ended_at,
    })) });
  }));

  // ---------- errors ----------
  api.use((req, _res, next) => next(new HttpError(404, 'Not found')));
  // eslint-disable-next-line no-unused-vars
  api.use((err, _req, res, _next) => {
    if (err instanceof multer.MulterError) {
      return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File is too large' : err.message });
    }
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong' : err.message });
  });

  return { router: api, memberIds: (id) => memberIds(db, id) };
}
