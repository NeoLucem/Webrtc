import { describe, it, expect } from 'vitest';
import { reducer, initialState, typingNames } from './store.js';

const me = { id: 1, displayName: 'Me' };
const conv = (id, extra = {}) => ({
  id, type: 'direct', unread: 0, updatedAt: '2026-12-16T10:00:00Z',
  members: [{ id: 1, displayName: 'Me', lastReadId: 0 }, { id: 2, displayName: 'Bob', lastReadId: 0 }], ...extra,
});
const msg = (id, extra = {}) => ({ id, conversationId: 10, senderId: 2, type: 'text', body: `m${id}`, createdAt: `2026-12-16T13:0${id}:00Z`, metadata: {}, ...extra });

const base = () => {
  let s = reducer(initialState, { type: 'me', me });
  s = reducer(s, { type: 'conversations', conversations: [conv(10), conv(20, { updatedAt: '2026-12-16T12:00:00Z' })] });
  return s;
};

describe('reducer', () => {
  it('sorts conversations newest first', () => {
    expect(base().conversations.map((c) => c.id)).toEqual([20, 10]);
  });

  it('a new message bumps the chat to the top and counts unread', () => {
    let s = base();
    s = reducer(s, { type: 'message', message: msg(1) });
    expect(s.conversations[0].id).toBe(10);
    expect(s.conversations[0].unread).toBe(1);
    expect(s.conversations[0].lastMessage.body).toBe('m1');
  });

  it('messages in the open, visible chat are not counted unread', () => {
    let s = reducer(base(), { type: 'open', id: 10 });
    s = reducer(s, { type: 'history', id: 10, messages: [], limit: 50 });
    s = reducer(s, { type: 'message', message: msg(1), active: true });
    expect(s.conversations.find((c) => c.id === 10).unread).toBe(0);
    expect(s.messages[10].items).toHaveLength(1);
  });

  it('replaces the optimistic message when the server echo arrives', () => {
    let s = reducer(base(), { type: 'history', id: 10, messages: [], limit: 50 });
    s = reducer(s, { type: 'pending', message: { id: 'tmp-1', conversationId: 10, senderId: 1, type: 'text', body: 'hi', pending: true } });
    expect(s.messages[10].items[0].pending).toBe(true);
    s = reducer(s, { type: 'message', message: msg(5, { senderId: 1, body: 'hi', metadata: { clientId: 'tmp-1' } }) });
    expect(s.messages[10].items.map((m) => m.id)).toEqual([5]);
    // own messages never count as unread, and mark my read pointer
    const c = s.conversations.find((x) => x.id === 10);
    expect(c.unread).toBe(0);
    expect(c.members.find((m) => m.id === 1).lastReadId).toBe(5);
  });

  it('ignores duplicate deliveries', () => {
    let s = reducer(base(), { type: 'history', id: 10, messages: [msg(1)], limit: 50 });
    const again = reducer(s, { type: 'message', message: msg(1) });
    expect(again).toBe(s);
  });

  it('prepends older history without duplicates', () => {
    let s = reducer(base(), { type: 'history', id: 10, messages: [msg(3), msg(4)], limit: 2 });
    expect(s.messages[10].hasMore).toBe(true);
    s = reducer(s, { type: 'history', id: 10, messages: [msg(1), msg(2), msg(3)], limit: 50 });
    expect(s.messages[10].items.map((m) => m.id)).toEqual([1, 2, 3, 4]);
    expect(s.messages[10].hasMore).toBe(false);
  });

  it('tracks read receipts, presence and typing', () => {
    let s = reducer(base(), { type: 'read', conversationId: 10, userId: 2, messageId: 7 });
    expect(s.conversations.find((c) => c.id === 10).members.find((m) => m.id === 2).lastReadId).toBe(7);
    s = reducer(s, { type: 'presence', userId: 2, online: true });
    expect(s.online[2]).toBe(true);
    s = reducer(s, { type: 'presence', userId: 2, online: false, lastSeen: '2026-12-16T14:00:00Z' });
    expect(s.online[2]).toBeUndefined();
    expect(s.conversations[0].members.find((m) => m.id === 2).lastSeen).toBe('2026-12-16T14:00:00Z');
    s = reducer(s, { type: 'typing', conversationId: 10, userId: 2, typing: true });
    expect(typingNames(s, s.conversations.find((c) => c.id === 10))).toEqual(['Bob']);
    s = reducer(s, { type: 'message', message: msg(8) });
    expect(typingNames(s, s.conversations.find((c) => c.id === 10))).toEqual([]);
  });

  it('removing a chat closes it', () => {
    let s = reducer(base(), { type: 'open', id: 20 });
    s = reducer(s, { type: 'conversation:removed', id: 20 });
    expect(s.activeId).toBe(null);
    expect(s.conversations.map((c) => c.id)).toEqual([10]);
  });
});
