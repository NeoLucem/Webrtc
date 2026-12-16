import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, once, onceWhere, emit, never } from './helpers.js';

process.env.RING_TIMEOUT_MS = '1500';

let t, alice, bob, carol, dm, group;

before(async () => {
  t = await startTestServer();
  alice = await t.register('Alice');
  bob = await t.register('Bob');
  carol = await t.register('Carol');
  dm = (await t.request('POST', '/api/conversations/direct', { token: alice.token, body: { userId: bob.id } })).data.conversation.id;
  group = (await t.request('POST', '/api/conversations/group', { token: alice.token, body: { name: 'Team', memberIds: [bob.id, carol.id] } })).data.conversation.id;
});
after(async () => { await t?.close(); });

test('sockets reject bad tokens', async () => {
  await assert.rejects(t.connect({ token: 'bad' }), /unauthorized/);
});

test('messages are delivered live, typing and read receipts are relayed', async () => {
  const a = await t.connect(alice);
  const b = await t.connect(bob);
  const c = await t.connect(carol);

  const got = once(b, 'message:new');
  const ack = await emit(a, 'message:send', { conversationId: dm, body: 'live hello', clientId: 'tmp-1' });
  assert.equal(ack.message.body, 'live hello');
  assert.equal(ack.message.metadata.clientId, 'tmp-1');
  const m = await got;
  assert.equal(m.id, ack.message.id);

  // carol is not in the DM and must not see anything
  const notCarol = never(c, 'message:new');
  await emit(a, 'message:send', { conversationId: dm, body: 'secret' });
  await notCarol;

  const typing = once(b, 'typing');
  a.emit('typing', { conversationId: dm, typing: true });
  assert.deepEqual(await typing, { conversationId: dm, userId: alice.id, typing: true });

  const read = once(a, 'message:read');
  await emit(b, 'message:read', { conversationId: dm, messageId: m.id });
  assert.deepEqual(await read, { conversationId: dm, userId: bob.id, messageId: m.id });

  // sending into a chat you are not in fails
  const bad = await emit(c, 'message:send', { conversationId: dm, body: 'x' });
  assert.match(bad.error, /not found/i);

  a.close(); b.close(); c.close();
});

test('presence: contacts see you come online and go offline', async () => {
  // a fresh user, so no sockets from earlier tests are still counted as online
  const dave = await t.register('Dave');
  await t.request('POST', '/api/conversations/direct', { token: dave.token, body: { userId: bob.id } });
  const b = await t.connect(bob);
  const onlineEvt = onceWhere(b, 'presence', (e) => e.userId === dave.id && e.online);
  const a = await t.connect(dave);
  assert.deepEqual(await onlineEvt, { userId: dave.id, online: true });
  const offline = onceWhere(b, 'presence', (e) => e.userId === dave.id && !e.online);
  a.close();
  const evt = await offline;
  assert.equal(evt.userId, dave.id);
  assert.equal(evt.online, false);
  assert.ok(evt.lastSeen);
  b.close();
});

test('new groups appear live for members', async () => {
  const b = await t.connect(bob);
  const upd = once(b, 'conversation:update');
  const msg = once(b, 'message:new');
  await t.request('POST', '/api/conversations/group', { token: alice.token, body: { name: 'Live group', memberIds: [bob.id] } });
  assert.equal((await upd).name, 'Live group');
  assert.equal((await msg).type, 'system');
  b.close();
});

test('1:1 call: ring, accept, peer ids exchanged, hang up, call logged', async () => {
  const a = await t.connect(alice);
  const b = await t.connect(bob);
  const ring = once(b, 'call:incoming');
  const start = await emit(a, 'call:start', { conversationId: dm, media: 'video', peerId: 'peer-alice' });
  assert.ok(start.callId, JSON.stringify(start));
  const inc = await ring;
  assert.equal(inc.callId, start.callId);
  assert.equal(inc.from, alice.id);
  assert.equal(inc.media, 'video');

  const joined = once(a, 'call:joined');
  const acc = await emit(b, 'call:accept', { callId: start.callId, peerId: 'peer-bob' });
  assert.deepEqual(acc.connectTo, [{ userId: alice.id, peerId: 'peer-alice' }]);
  assert.deepEqual(await joined, { callId: start.callId, userId: bob.id, peerId: 'peer-bob' });

  const media = once(a, 'call:media');
  b.emit('call:media', { callId: start.callId, audio: false, video: true });
  assert.deepEqual(await media, { callId: start.callId, userId: bob.id, audio: false, video: true });

  const ended = once(b, 'call:ended');
  const log = once(b, 'message:new');
  await emit(a, 'call:leave', { callId: start.callId });
  assert.equal((await ended).callId, start.callId);
  const logMsg = await log;
  assert.equal(logMsg.type, 'call');
  assert.equal(logMsg.metadata.status, 'completed');
  assert.equal(logMsg.metadata.media, 'video');

  const calls = await t.request('GET', '/api/calls', { token: bob.token });
  assert.equal(calls.data.calls[0].status, 'completed');
  a.close(); b.close();
});

test('declined call ends and is logged as declined', async () => {
  const a = await t.connect(alice);
  const b = await t.connect(bob);
  const ring = once(b, 'call:incoming');
  const start = await emit(a, 'call:start', { conversationId: dm, media: 'audio', peerId: 'pa' });
  await ring;
  const ended = once(a, 'call:ended');
  const declined = once(a, 'call:declined');
  await emit(b, 'call:decline', { callId: start.callId });
  assert.equal((await declined).userId, bob.id);
  assert.equal((await ended).reason, 'declined');
  a.close(); b.close();
});

test('unanswered call times out as missed and stops ringing', async () => {
  const a = await t.connect(alice);
  const b = await t.connect(bob);
  const ring = once(b, 'call:incoming');
  const start = await emit(a, 'call:start', { conversationId: dm, media: 'audio', peerId: 'pa' });
  await ring;
  const cancelled = once(b, 'call:cancelled', 4000);
  const log = once(a, 'message:new', 4000);
  assert.equal((await cancelled).callId, start.callId);
  assert.equal((await log).metadata.status, 'missed');
  a.close(); b.close();
});

test('caller hanging up while ringing cancels the ring', async () => {
  const a = await t.connect(alice);
  const b = await t.connect(bob);
  const ring = once(b, 'call:incoming');
  const start = await emit(a, 'call:start', { conversationId: dm, media: 'audio', peerId: 'pa' });
  await ring;
  const cancelled = once(b, 'call:cancelled');
  await emit(a, 'call:leave', { callId: start.callId });
  assert.equal((await cancelled).callId, start.callId);
  a.close(); b.close();
});

test('group call: everyone is rung, late joiner connects to all, call continues when one leaves', async () => {
  const a = await t.connect(alice);
  const b = await t.connect(bob);
  const c = await t.connect(carol);
  const ringB = once(b, 'call:incoming');
  const ringC = once(c, 'call:incoming');
  const start = await emit(a, 'call:start', { conversationId: group, media: 'video', peerId: 'pa' });
  await ringB; await ringC;

  const accB = await emit(b, 'call:accept', { callId: start.callId, peerId: 'pb' });
  assert.deepEqual(accB.connectTo.map((p) => p.peerId), ['pa']);
  const accC = await emit(c, 'call:accept', { callId: start.callId, peerId: 'pc' });
  assert.deepEqual(accC.connectTo.map((p) => p.peerId).sort(), ['pa', 'pb']);

  const left = once(c, 'call:left');
  const noEnd = never(c, 'call:ended', 300);
  await emit(a, 'call:leave', { callId: start.callId });
  assert.equal((await left).userId, alice.id);
  await noEnd;

  // starting a call in the same group while one is running offers to join it
  const again = await emit(a, 'call:start', { conversationId: group, media: 'video', peerId: 'pa2' });
  assert.equal(again.existing, true);
  assert.equal(again.callId, start.callId);

  const ended = once(c, 'call:ended');
  await emit(b, 'call:leave', { callId: start.callId });
  await ended;
  a.close(); b.close(); c.close();
});

test('calling someone already on a call reports busy', async () => {
  const a = await t.connect(alice);
  const b = await t.connect(bob);
  const c = await t.connect(carol);
  // bob and carol are in a call
  const bc = (await t.request('POST', '/api/conversations/direct', { token: bob.token, body: { userId: carol.id } })).data.conversation.id;
  const ring = once(c, 'call:incoming');
  const s1 = await emit(b, 'call:start', { conversationId: bc, media: 'audio', peerId: 'pb' });
  await ring;
  await emit(c, 'call:accept', { callId: s1.callId, peerId: 'pc' });

  const s2 = await emit(a, 'call:start', { conversationId: dm, media: 'audio', peerId: 'pa' });
  assert.equal(s2.unavailable, true);
  assert.equal(s2.busy, true);

  const dup = await emit(b, 'call:start', { conversationId: dm, media: 'audio', peerId: 'pb2' });
  assert.match(dup.error, /already in a call/);

  const ended = once(c, 'call:ended');
  const logged = onceWhere(c, 'message:new', (m) => m.type === 'call' && m.metadata.callId === s1.callId);
  b.close(); // disconnecting drops you out of the call
  await ended;
  assert.equal((await logged).metadata.status, 'completed');
  a.close(); c.close();
});
