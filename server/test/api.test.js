import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

let t, alice, bob, carol;

before(async () => {
  t = await startTestServer();
  alice = await t.register('Alice');
  bob = await t.register('Bob');
  carol = await t.register('Carol');
});
after(async () => { await t?.close(); });

test('serves over HTTPS with health and ICE config', async () => {
  assert.ok(t.base.startsWith('https://'));
  const h = await t.request('GET', '/api/health');
  assert.equal(h.status, 200);
  assert.equal(h.data.ok, true);
  const c = await t.request('GET', '/api/config');
  assert.ok(Array.isArray(c.data.iceServers));
});

test('registration validates input and rejects duplicates', async () => {
  let r = await t.request('POST', '/api/auth/register', { body: { username: 'x', password: 'password1' } });
  assert.equal(r.status, 400);
  r = await t.request('POST', '/api/auth/register', { body: { username: 'validname', password: '123' } });
  assert.equal(r.status, 400);
  r = await t.request('POST', '/api/auth/register', { body: { username: alice.username, password: 'password1' } });
  assert.equal(r.status, 409);
});

test('login works and wrong password is refused', async () => {
  let r = await t.request('POST', '/api/auth/login', { body: { username: alice.username, password: 'password1' } });
  assert.equal(r.status, 200);
  assert.ok(r.data.token);
  assert.match(r.headers.get('set-cookie'), /ciras_token=.*HttpOnly/i);
  r = await t.request('POST', '/api/auth/login', { body: { username: alice.username, password: 'nope' } });
  assert.equal(r.status, 401);
});

test('protected routes need a token', async () => {
  assert.equal((await t.request('GET', '/api/me')).status, 401);
  assert.equal((await t.request('GET', '/api/me', { token: 'garbage' })).status, 401);
  const r = await t.request('GET', '/api/me', { token: alice.token });
  assert.equal(r.data.user.id, alice.id);
  assert.equal(r.data.user.password_hash, undefined);
});

test('profile can be updated', async () => {
  const r = await t.request('PATCH', '/api/me', { token: carol.token, body: { about: 'Busy' } });
  assert.equal(r.data.user.about, 'Busy');
  assert.equal(r.data.user.displayName, 'Carol');
});

test('user search excludes yourself', async () => {
  const r = await t.request('GET', '/api/users?q=bob', { token: alice.token });
  assert.ok(r.data.users.some((u) => u.id === bob.id));
  const self = await t.request('GET', `/api/users?q=${alice.username}`, { token: alice.token });
  assert.equal(self.data.users.length, 0);
});

test('direct chat is created once and messages flow with unread counts', async () => {
  const a = await t.request('POST', '/api/conversations/direct', { token: alice.token, body: { userId: bob.id } });
  const b = await t.request('POST', '/api/conversations/direct', { token: bob.token, body: { userId: alice.id } });
  assert.equal(a.data.conversation.id, b.data.conversation.id, 'same chat both ways');
  const cid = a.data.conversation.id;

  const m = await t.request('POST', `/api/conversations/${cid}/messages`, { token: alice.token, body: { body: 'Hi Bob 👋 ünïcødé' } });
  assert.equal(m.status, 201);
  assert.equal(m.data.message.body, 'Hi Bob 👋 ünïcødé');

  let list = await t.request('GET', '/api/conversations', { token: bob.token });
  let conv = list.data.conversations.find((c) => c.id === cid);
  assert.equal(conv.unread, 1);
  assert.equal(conv.lastMessage.body, 'Hi Bob 👋 ünïcødé');

  await t.request('POST', `/api/conversations/${cid}/read`, { token: bob.token, body: { messageId: m.data.message.id } });
  list = await t.request('GET', '/api/conversations', { token: bob.token });
  conv = list.data.conversations.find((c) => c.id === cid);
  assert.equal(conv.unread, 0);

  const msgs = await t.request('GET', `/api/conversations/${cid}/messages`, { token: bob.token });
  assert.deepEqual(msgs.data.messages.map((x) => x.body), ['Hi Bob 👋 ünïcødé']);

  const one = await t.request('GET', `/api/conversations/${cid}`, { token: bob.token });
  assert.equal(one.data.conversation.id, cid);
  assert.equal(one.data.conversation.members.length, 2);

  // outsiders cannot read it
  assert.equal((await t.request('GET', `/api/conversations/${cid}`, { token: carol.token })).status, 404);
  const no = await t.request('GET', `/api/conversations/${cid}/messages`, { token: carol.token });
  assert.equal(no.status, 404);
  // empty messages are refused
  const empty = await t.request('POST', `/api/conversations/${cid}/messages`, { token: alice.token, body: { body: '   ' } });
  assert.equal(empty.status, 400);
});

test('message history paginates with before=', async () => {
  const { data } = await t.request('POST', '/api/conversations/direct', { token: alice.token, body: { userId: carol.id } });
  const cid = data.conversation.id;
  for (let i = 1; i <= 5; i++) await t.request('POST', `/api/conversations/${cid}/messages`, { token: alice.token, body: { body: `m${i}` } });
  const last2 = await t.request('GET', `/api/conversations/${cid}/messages?limit=2`, { token: carol.token });
  assert.deepEqual(last2.data.messages.map((m) => m.body), ['m4', 'm5']);
  const older = await t.request('GET', `/api/conversations/${cid}/messages?limit=2&before=${last2.data.messages[0].id}`, { token: carol.token });
  assert.deepEqual(older.data.messages.map((m) => m.body), ['m2', 'm3']);
});

test('groups: create, add members, admin rules, leave', async () => {
  const bad = await t.request('POST', '/api/conversations/group', { token: alice.token, body: { name: 'G', memberIds: [] } });
  assert.equal(bad.status, 400);

  const g = await t.request('POST', '/api/conversations/group', { token: alice.token, body: { name: 'Friends', memberIds: [bob.id] } });
  assert.equal(g.status, 201);
  const gid = g.data.conversation.id;
  assert.equal(g.data.conversation.type, 'group');
  assert.equal(g.data.conversation.members.length, 2);

  const notAdmin = await t.request('POST', `/api/conversations/${gid}/members`, { token: bob.token, body: { userIds: [carol.id] } });
  assert.equal(notAdmin.status, 403);
  const added = await t.request('POST', `/api/conversations/${gid}/members`, { token: alice.token, body: { userIds: [carol.id] } });
  assert.equal(added.data.conversation.members.length, 3);

  const msgs = await t.request('GET', `/api/conversations/${gid}/messages`, { token: carol.token });
  assert.ok(msgs.data.messages.some((m) => m.type === 'system' && m.body.includes('added Carol')));

  // admin leaves -> someone else becomes admin
  await t.request('POST', `/api/conversations/${gid}/leave`, { token: alice.token });
  const after = await t.request('GET', '/api/conversations', { token: bob.token });
  const conv = after.data.conversations.find((c) => c.id === gid);
  assert.equal(conv.members.length, 2);
  assert.ok(conv.members.some((m) => m.role === 'admin'));
  const gone = await t.request('GET', `/api/conversations/${gid}/messages`, { token: alice.token });
  assert.equal(gone.status, 404);
});

test('file sharing: upload, download, range requests, access control', async () => {
  const { data } = await t.request('POST', '/api/conversations/direct', { token: alice.token, body: { userId: bob.id } });
  const cid = data.conversation.id;
  const content = Buffer.from('Hello file sharing! '.repeat(100));
  const form = new FormData();
  form.append('file', new Blob([content], { type: 'text/plain' }), 'notes é.txt');
  form.append('caption', 'see attached');
  const up = await t.request('POST', `/api/conversations/${cid}/files`, { token: alice.token, form });
  assert.equal(up.status, 201);
  const msg = up.data.message;
  assert.equal(msg.type, 'file');
  assert.equal(msg.body, 'see attached');
  assert.equal(msg.file.name, 'notes é.txt');
  assert.equal(msg.file.size, content.length);

  const dl = await t.request('GET', `/api/files/${msg.file.id}`, { token: bob.token });
  assert.equal(dl.status, 200);
  assert.ok(dl.data.equals(content));
  assert.match(dl.headers.get('content-disposition'), /attachment/);

  const part = await t.request('GET', `/api/files/${msg.file.id}`, { token: bob.token, headers: { range: 'bytes=6-9' } });
  assert.equal(part.status, 206);
  assert.equal(part.data.toString(), 'file');
  assert.equal(part.headers.get('content-range'), `bytes 6-9/${content.length}`);

  const denied = await t.request('GET', `/api/files/${msg.file.id}`, { token: carol.token });
  assert.equal(denied.status, 404);
});

test('voice messages and images get the right message type', async () => {
  const { data } = await t.request('POST', '/api/conversations/direct', { token: bob.token, body: { userId: carol.id } });
  const cid = data.conversation.id;
  const voice = new FormData();
  voice.append('file', new Blob([Buffer.alloc(2048, 1)], { type: 'audio/webm' }), 'voice.webm');
  voice.append('voice', 'true');
  voice.append('duration', '3.46');
  const v = await t.request('POST', `/api/conversations/${cid}/files`, { token: bob.token, form: voice });
  assert.equal(v.data.message.type, 'voice');
  assert.equal(v.data.message.metadata.duration, 3.5);

  const img = new FormData();
  img.append('file', new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), 'pic.png');
  const i = await t.request('POST', `/api/conversations/${cid}/files`, { token: bob.token, form: img });
  assert.equal(i.data.message.type, 'image');
  const dl = await t.request('GET', `/api/files/${i.data.message.file.id}`, { token: carol.token });
  assert.match(dl.headers.get('content-disposition'), /inline/);
});

test('files over the size limit are refused', async () => {
  const small = await startTestServer({ maxUploadBytes: 1024, embeddedPgPort: undefined, db: t.srv.db, port: 0 });
  try {
    const u = await small.register('Dan');
    const { data } = await small.request('POST', '/api/conversations/direct', { token: u.token, body: { userId: alice.id } });
    const form = new FormData();
    form.append('file', new Blob([Buffer.alloc(4096)]), 'big.bin');
    const r = await small.request('POST', `/api/conversations/${data.conversation.id}/files`, { token: u.token, form });
    assert.equal(r.status, 413);
  } finally { await small.close(); }
});

test('unknown API routes return 404 JSON', async () => {
  const r = await t.request('GET', '/api/nope', { token: alice.token });
  assert.equal(r.status, 404);
  assert.equal(r.data.error, 'Not found');
});
