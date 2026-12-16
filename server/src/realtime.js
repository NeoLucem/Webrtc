import { Server } from 'socket.io';
import { parseCookies, verifyToken, COOKIE } from './api.js';
import { insertMessage, memberIds, getConversation, isMember } from './repo.js';

const ringTimeout = () => Number(process.env.RING_TIMEOUT_MS || 45000);

/**
 * Socket.io layer: chat events, presence, typing, read receipts and call signaling.
 * Media itself flows peer-to-peer through PeerJS (WebRTC); this layer only rings,
 * tells each participant which PeerJS ids to connect to, and logs the call.
 */
export function createRealtime({ server, db, config }) {
  const io = new Server(server, {
    path: '/socket.io',
    maxHttpBufferSize: 1e6,
    cors: { origin: false },
    destroyUpgrade: false, // leave /peerjs websocket upgrades alone
  });

  const online = new Map();          // userId -> number of connected sockets
  const calls = new Map();           // callId -> call state
  const userCall = new Map();        // userId -> callId they are currently in

  const room = (cid) => `conv:${cid}`;
  const userRoom = (uid) => `user:${uid}`;

  const hub = {
    io,
    isOnline: (uid) => (online.get(uid) || 0) > 0,
    emitToUsers(ids, event, payload) { for (const id of ids) io.to(userRoom(id)).emit(event, payload); },
    emitToConversation(cid, event, payload) { io.to(room(cid)).emit(event, payload); },
    joinConversation(ids, cid) { for (const id of ids) io.in(userRoom(id)).socketsJoin(room(cid)); },
    leaveConversation(uid, cid) { io.in(userRoom(uid)).socketsLeave(room(cid)); },
    async broadcastConversation(cid) {
      for (const uid of await memberIds(db, cid)) {
        const conv = await getConversation(db, cid, uid);
        if (conv) io.to(userRoom(uid)).emit('conversation:update', conv);
      }
    },
    async sendText(user, cid, body, clientId) {
      const text = String(body || '').trim();
      if (!text) throw Object.assign(new Error('Message is empty'), { status: 400 });
      if (text.length > 4000) throw Object.assign(new Error('Message is too long'), { status: 400 });
      const msg = await insertMessage(db, {
        conversationId: cid, senderId: user.id, type: 'text', body: text,
        metadata: clientId ? { clientId: String(clientId).slice(0, 64) } : {},
      });
      hub.emitToConversation(cid, 'message:new', msg);
      return msg;
    },
    async markRead(uid, cid, messageId) {
      const id = Number(messageId) || 0;
      const { rowCount } = await db.query(
        `UPDATE conversation_members SET last_read_id=$1
          WHERE conversation_id=$2 AND user_id=$3 AND last_read_id < $1
            AND $1 <= COALESCE((SELECT max(id) FROM messages WHERE conversation_id=$2), 0)`,
        [id, cid, uid]);
      if (rowCount) hub.emitToConversation(cid, 'message:read', { conversationId: cid, userId: uid, messageId: id });
    },
    activeCalls: calls,
    close: () => new Promise((r) => {
      for (const c of calls.values()) clearTimeout(c.timer);
      io.close(() => r());
    }),
  };

  async function contactsOf(uid) {
    const { rows } = await db.query(`
      SELECT DISTINCT b.user_id FROM conversation_members a
        JOIN conversation_members b ON b.conversation_id=a.conversation_id
       WHERE a.user_id=$1 AND b.user_id<>$1`, [uid]);
    return rows.map((r) => r.user_id);
  }

  // ---------------- calls ----------------
  const callView = (c) => ({
    callId: c.id,
    conversationId: c.conversationId,
    media: c.media,
    initiatorId: c.initiatorId,
    participants: [...c.participants.entries()].map(([userId, p]) => ({ userId, peerId: p.peerId })),
  });

  async function endCall(call, reason) {
    if (call.ended) return;
    call.ended = true;
    clearTimeout(call.timer);
    calls.delete(call.id);
    for (const uid of call.participants.keys()) if (userCall.get(uid) === call.id) userCall.delete(uid);
    // stop ringing anyone still being rung, and tell participants it is over
    hub.emitToUsers([...call.invited], 'call:cancelled', { callId: call.id });
    hub.emitToUsers([...call.everJoined], 'call:ended', { callId: call.id, reason });

    const answered = !!call.answeredAt;
    const status = answered ? 'completed' : (reason === 'declined' ? 'declined' : reason === 'busy' ? 'busy' : 'missed');
    const duration = answered ? Math.round((Date.now() - call.answeredAt) / 1000) : 0;
    try {
      await db.query(`UPDATE calls SET status=$1, ended_at=now(), answered_at=$2 WHERE id=$3`,
        [status, answered ? new Date(call.answeredAt) : null, call.id]);
      const msg = await insertMessage(db, {
        conversationId: call.conversationId, senderId: call.initiatorId, type: 'call', body: '',
        metadata: { callId: call.id, media: call.media, status, duration },
      });
      hub.emitToConversation(call.conversationId, 'message:new', msg);
    } catch (e) { console.error('call log failed', e); }
  }

  function maybeEnd(call) {
    if (call.ended) return;
    const n = call.participants.size;
    if (n === 0) return endCall(call, 'hangup');
    if (n === 1 && (call.answeredAt || call.invited.size === 0)) {
      return endCall(call, call.answeredAt ? 'hangup' : (call.declinedBy.size ? 'declined' : 'missed'));
    }
  }

  function leaveCall(uid, callId) {
    const call = calls.get(callId);
    if (!call || !call.participants.has(uid)) return;
    call.participants.delete(uid);
    if (userCall.get(uid) === callId) userCall.delete(uid);
    for (const other of call.participants.keys()) io.to(userRoom(other)).emit('call:left', { callId, userId: uid });
    // the caller hanging up before anyone answered cancels the ringing
    if (!call.answeredAt && uid === call.initiatorId) return endCall(call, 'cancelled');
    maybeEnd(call);
  }

  // ---------------- sockets ----------------
  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token || parseCookies(socket.handshake.headers.cookie)[COOKIE];
    const payload = token && verifyToken(config, token);
    if (!payload) return next(new Error('unauthorized'));
    const { rows: [user] } = await db.query('SELECT id, display_name FROM users WHERE id=$1', [payload.uid]);
    if (!user) return next(new Error('unauthorized'));
    socket.data.user = user;
    const { rows } = await db.query('SELECT conversation_id FROM conversation_members WHERE user_id=$1', [user.id]);
    socket.data.conversationIds = rows.map((r) => r.conversation_id);
    next();
  });

  // Everything in here up to the final init() runs synchronously, so no event
  // (including an early disconnect) can arrive before its handler is registered.
  io.on('connection', (socket) => {
    const user = socket.data.user;
    const uid = user.id;
    socket.join(userRoom(uid));
    for (const cid of socket.data.conversationIds) socket.join(room(cid));
    const count = (online.get(uid) || 0) + 1;
    online.set(uid, count);

    async function init() {
      const contacts = await contactsOf(uid);
      if (count === 1) hub.emitToUsers(contacts, 'presence', { userId: uid, online: true });
      // tell the client who is online among its contacts, and about calls it is still being rung for
      socket.emit('presence:snapshot', { online: contacts.filter(hub.isOnline) });
      for (const call of calls.values()) {
        if (call.invited.has(uid)) socket.emit('call:incoming', { ...callView(call), from: call.initiatorId });
      }
    }

    const safe = (fn) => async (data, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try { reply(await fn(data || {})); } catch (e) { reply({ error: e.message || 'failed' }); }
    };

    socket.on('message:send', safe(async ({ conversationId, body, clientId }) => {
      if (!(await isMember(db, conversationId, uid))) throw new Error('Chat not found');
      return { message: await hub.sendText(user, conversationId, body, clientId) };
    }));

    socket.on('message:read', safe(async ({ conversationId, messageId }) => {
      if (!(await isMember(db, conversationId, uid))) throw new Error('Chat not found');
      await hub.markRead(uid, conversationId, messageId);
      return { ok: true };
    }));

    socket.on('typing', ({ conversationId, typing } = {}) => {
      if (socket.rooms.has(room(conversationId))) {
        socket.to(room(conversationId)).emit('typing', { conversationId, userId: uid, typing: !!typing });
      }
    });

    socket.on('call:start', safe(async ({ conversationId, media, peerId }) => {
      if (!['audio', 'video'].includes(media)) throw new Error('Bad call type');
      if (!peerId) throw new Error('Missing peer id');
      if (!(await isMember(db, conversationId, uid))) throw new Error('Chat not found');
      if (userCall.has(uid)) throw new Error('You are already in a call');
      // join a call that is already running in this chat (group calls)
      for (const c of calls.values()) {
        if (c.conversationId === conversationId) return { existing: true, ...callView(c) };
      }
      const members = (await memberIds(db, conversationId)).filter((m) => m !== uid);
      const { rows: [row] } = await db.query(
        `INSERT INTO calls (conversation_id, initiator_id, media) VALUES ($1,$2,$3) RETURNING id`,
        [conversationId, uid, media]);
      const call = {
        id: row.id, conversationId, media, initiatorId: uid,
        participants: new Map([[uid, { peerId, socketId: socket.id }]]),
        everJoined: new Set([uid]), invited: new Set(), declinedBy: new Set(), answeredAt: null, ended: false,
      };
      calls.set(call.id, call);
      userCall.set(uid, call.id);

      const conv = await getConversation(db, conversationId, uid);
      const busy = [];
      for (const m of members) {
        if (userCall.has(m)) { busy.push(m); continue; }
        call.invited.add(m);
        io.to(userRoom(m)).emit('call:incoming', { ...callView(call), from: uid, conversationName: conv.type === 'group' ? conv.name : null });
      }
      if (call.invited.size === 0) {
        setImmediate(() => endCall(call, busy.length ? 'busy' : 'missed'));
        return { ...callView(call), unavailable: true, busy: busy.length > 0 };
      }
      call.timer = setTimeout(() => {
        const pending = [...call.invited];
        call.invited.clear();
        hub.emitToUsers(pending, 'call:cancelled', { callId: call.id });
        maybeEnd(call);
      }, ringTimeout());
      return callView(call);
    }));

    socket.on('call:accept', safe(async ({ callId, peerId }) => {
      const call = calls.get(callId);
      if (!call) throw new Error('This call has ended');
      if (!peerId) throw new Error('Missing peer id');
      if (!call.invited.has(uid) && !(await isMember(db, call.conversationId, uid))) throw new Error('Not invited');
      if (userCall.has(uid) && userCall.get(uid) !== callId) throw new Error('You are already in a call');
      call.invited.delete(uid);
      const existing = callView(call).participants.filter((p) => p.userId !== uid);
      call.participants.set(uid, { peerId, socketId: socket.id });
      call.everJoined.add(uid);
      userCall.set(uid, callId);
      if (!call.answeredAt) {
        call.answeredAt = Date.now();
        db.query(`UPDATE calls SET status='active', answered_at=now() WHERE id=$1`, [callId]).catch(() => {});
      }
      // stop the ring on this user's other devices
      socket.to(userRoom(uid)).emit('call:cancelled', { callId });
      for (const p of existing) io.to(userRoom(p.userId)).emit('call:joined', { callId, userId: uid, peerId });
      return { ...callView(call), connectTo: existing };
    }));

    socket.on('call:decline', safe(async ({ callId }) => {
      const call = calls.get(callId);
      if (!call || !call.invited.has(uid)) return { ok: true };
      call.invited.delete(uid);
      call.declinedBy.add(uid);
      socket.to(userRoom(uid)).emit('call:cancelled', { callId });
      for (const p of call.participants.keys()) io.to(userRoom(p)).emit('call:declined', { callId, userId: uid });
      maybeEnd(call);
      return { ok: true };
    }));

    socket.on('call:leave', safe(async ({ callId }) => {
      leaveCall(uid, callId);
      return { ok: true };
    }));

    socket.on('call:media', ({ callId, audio, video } = {}) => {
      const call = calls.get(callId);
      if (!call || !call.participants.has(uid)) return;
      for (const p of call.participants.keys()) {
        if (p !== uid) io.to(userRoom(p)).emit('call:media', { callId, userId: uid, audio: !!audio, video: !!video });
      }
    });

    socket.on('disconnect', async () => {
      // leave any call this exact socket was part of
      const callId = userCall.get(uid);
      const call = callId && calls.get(callId);
      if (call && call.participants.get(uid)?.socketId === socket.id) leaveCall(uid, callId);

      const left = (online.get(uid) || 1) - 1;
      if (left > 0) { online.set(uid, left); return; }
      online.delete(uid);
      const { rows: [u] } = await db.query('UPDATE users SET last_seen=now() WHERE id=$1 RETURNING last_seen', [uid]).catch(() => ({ rows: [] }));
      hub.emitToUsers(await contactsOf(uid).catch(() => []), 'presence', { userId: uid, online: false, lastSeen: u?.last_seen });
    });

    init().catch((e) => console.error('socket init failed', e));
  });

  return hub;
}
