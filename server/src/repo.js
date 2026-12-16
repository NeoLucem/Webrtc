// Data-access helpers shared by the REST API and the realtime layer.

const COLORS = ['#00a884', '#53bdeb', '#ff7f50', '#a66cff', '#e542a3', '#ffb000', '#25d366', '#06cf9c', '#d9534f', '#5b8def'];
export const pickColor = (seed) => COLORS[Math.abs([...seed].reduce((a, c) => a * 31 + c.charCodeAt(0), 7)) % COLORS.length];

export const publicUser = (u) => u && ({
  id: u.id,
  username: u.username,
  displayName: u.display_name,
  about: u.about,
  avatarColor: u.avatar_color,
  lastSeen: u.last_seen,
});

const MESSAGE_SELECT = `
  SELECT m.id, m.conversation_id, m.sender_id, m.type, m.body, m.metadata, m.created_at,
         f.id AS f_id, f.original_name AS f_name, f.mime AS f_mime, f.size AS f_size
    FROM messages m LEFT JOIN files f ON f.id = m.file_id`;

export const serializeMessage = (r) => ({
  id: Number(r.id),
  conversationId: r.conversation_id,
  senderId: r.sender_id,
  type: r.type,
  body: r.body,
  metadata: r.metadata || {},
  createdAt: r.created_at,
  file: r.f_id ? { id: r.f_id, name: r.f_name, mime: r.f_mime, size: Number(r.f_size) } : null,
});

export async function isMember(db, conversationId, userId) {
  const { rowCount } = await db.query(
    'SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2', [conversationId, userId]);
  return rowCount > 0;
}

export async function memberIds(db, conversationId) {
  const { rows } = await db.query('SELECT user_id FROM conversation_members WHERE conversation_id=$1', [conversationId]);
  return rows.map((r) => r.user_id);
}

export async function insertMessage(db, { conversationId, senderId, type, body = '', fileId = null, metadata = {} }) {
  const { rows: [ins] } = await db.query(
    `INSERT INTO messages (conversation_id, sender_id, type, body, file_id, metadata)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [conversationId, senderId, type, body, fileId, metadata]);
  if (senderId) {
    await db.query('UPDATE conversation_members SET last_read_id=$1 WHERE conversation_id=$2 AND user_id=$3',
      [ins.id, conversationId, senderId]);
  }
  const { rows: [row] } = await db.query(`${MESSAGE_SELECT} WHERE m.id=$1`, [ins.id]);
  return serializeMessage(row);
}

export async function listMessages(db, conversationId, { before, limit = 50 } = {}) {
  const params = [conversationId, Math.min(Number(limit) || 50, 200)];
  let where = 'm.conversation_id=$1';
  if (before) { params.push(before); where += ' AND m.id < $3'; }
  const { rows } = await db.query(`${MESSAGE_SELECT} WHERE ${where} ORDER BY m.id DESC LIMIT $2`, params);
  return rows.reverse().map(serializeMessage);
}

/** Full conversation summary as seen by `userId` (members, last message, unread count). */
export async function getConversation(db, conversationId, userId) {
  const list = await listConversations(db, userId, conversationId);
  return list[0] || null;
}

export async function listConversations(db, userId, onlyId = null) {
  const params = [userId];
  let filter = '';
  if (onlyId) { params.push(onlyId); filter = 'AND c.id = $2'; }
  const { rows } = await db.query(`
    SELECT c.id, c.type, c.name, c.created_by, c.created_at, me.last_read_id, me.role AS my_role,
      (SELECT count(*) FROM messages m WHERE m.conversation_id=c.id AND m.id > me.last_read_id
         AND (m.sender_id IS DISTINCT FROM $1)) AS unread,
      (SELECT max(id) FROM messages m WHERE m.conversation_id=c.id) AS last_id
    FROM conversations c
    JOIN conversation_members me ON me.conversation_id=c.id AND me.user_id=$1
    WHERE true ${filter}`, params);
  if (!rows.length) return [];

  const ids = rows.map((r) => r.id);
  const { rows: members } = await db.query(`
    SELECT cm.conversation_id, cm.role, cm.last_read_id, u.*
      FROM conversation_members cm JOIN users u ON u.id=cm.user_id
     WHERE cm.conversation_id = ANY($1)`, [ids]);
  const lastIds = rows.map((r) => r.last_id).filter(Boolean);
  const { rows: lastMsgs } = lastIds.length
    ? await db.query(`${MESSAGE_SELECT} WHERE m.id = ANY($1)`, [lastIds])
    : { rows: [] };
  const lastById = new Map(lastMsgs.map((m) => [m.conversation_id, serializeMessage(m)]));

  return rows.map((r) => {
    const mem = members.filter((m) => m.conversation_id === r.id).map((m) => ({
      ...publicUser(m), role: m.role, lastReadId: Number(m.last_read_id),
    }));
    const lastMessage = lastById.get(r.id) || null;
    return {
      id: r.id,
      type: r.type,
      name: r.name,
      createdBy: r.created_by,
      createdAt: r.created_at,
      myRole: r.my_role,
      unread: Number(r.unread),
      members: mem,
      lastMessage,
      updatedAt: lastMessage ? lastMessage.createdAt : r.created_at,
    };
  }).sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
}
