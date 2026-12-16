import { describe, it, expect } from 'vitest';
import {
  formatSize, formatDuration, dayLabel, groupByDay, initials, chatTitle, preview, callLabel, receipt, pickAudioMime, listTime,
} from './utils.js';

const now = new Date('2026-12-16T15:00:00');
const me = 1;
const direct = { type: 'direct', members: [{ id: 1, displayName: 'Me', lastReadId: 10 }, { id: 2, displayName: 'Bob', lastReadId: 5 }] };
const group = { type: 'group', name: 'Team', members: [...direct.members, { id: 3, displayName: 'Carol', lastReadId: 9 }] };

describe('formatting', () => {
  it('formats sizes', () => {
    expect(formatSize(500)).toBe('500 B');
    expect(formatSize(1536)).toBe('1.5 KB');
    expect(formatSize(25 * 1024 * 1024)).toBe('25 MB');
  });
  it('formats durations', () => {
    expect(formatDuration(5)).toBe('0:05');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3725)).toBe('1:02:05');
  });
  it('labels days', () => {
    expect(dayLabel('2026-12-16T08:00:00', now)).toBe('Today');
    expect(dayLabel('2026-12-15T23:00:00', now)).toBe('Yesterday');
    expect(dayLabel('2026-12-01T10:00:00', now)).toMatch(/2026/);
    expect(listTime('2026-12-15T10:00:00', now)).toBe('Yesterday');
  });
  it('groups messages by day', () => {
    const g = groupByDay([
      { id: 1, createdAt: '2026-12-15T10:00:00' },
      { id: 2, createdAt: '2026-12-16T10:00:00' },
      { id: 3, createdAt: '2026-12-16T11:00:00' },
    ], now);
    expect(g.map((x) => [x.day, x.messages.length])).toEqual([['Yesterday', 1], ['Today', 2]]);
  });
  it('makes initials', () => {
    expect(initials('Ada Lovelace')).toBe('AL');
    expect(initials('bob')).toBe('B');
    expect(initials('')).toBe('?');
  });
});

describe('chat helpers', () => {
  it('titles chats', () => {
    expect(chatTitle(direct, me)).toBe('Bob');
    expect(chatTitle(group, me)).toBe('Team');
  });
  it('previews messages', () => {
    expect(preview({ type: 'text', body: 'hi', senderId: 1 }, me, direct.members)).toBe('You: hi');
    expect(preview({ type: 'text', body: 'yo', senderId: 3 }, me, group.members)).toBe('Carol: yo');
    expect(preview({ type: 'voice', senderId: 2, metadata: { duration: 7 } }, me, direct.members)).toBe('🎤 Voice message (0:07)');
    expect(preview({ type: 'file', senderId: 2, file: { name: 'a.pdf' } }, me, direct.members)).toBe('📄 a.pdf');
  });
  it('labels calls', () => {
    expect(callLabel({ senderId: 2, metadata: { media: 'video', status: 'missed' } }, me)).toBe('Missed video call');
    expect(callLabel({ senderId: 1, metadata: { media: 'audio', status: 'missed' } }, me)).toBe('Voice call · no answer');
    expect(callLabel({ senderId: 1, metadata: { media: 'audio', status: 'completed', duration: 62 } }, me)).toBe('Voice call · 1:02');
  });
  it('computes read receipts', () => {
    expect(receipt({ id: 5, senderId: 1 }, direct, me)).toBe('read');
    expect(receipt({ id: 6, senderId: 1 }, direct, me)).toBe('sent');
    expect(receipt({ id: 9, senderId: 1 }, group, me)).toBe('sent');
    expect(receipt({ id: 4, senderId: 2 }, direct, me)).toBe(null);
    expect(receipt({ id: 'tmp', senderId: 1, pending: true }, direct, me)).toBe('pending');
  });
  it('picks a supported recording format', () => {
    expect(pickAudioMime((t) => t === 'audio/mp4')).toBe('audio/mp4');
    expect(pickAudioMime(() => false)).toBe('');
  });
});
