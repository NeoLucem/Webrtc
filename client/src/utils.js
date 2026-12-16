export function formatSize(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

export function formatDuration(seconds = 0) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

export const formatTime = (d) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

/** "Today" / "Yesterday" / weekday within a week / date. */
export function dayLabel(d, now = new Date()) {
  const diff = Math.round((startOfDay(now) - startOfDay(d)) / 864e5);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return new Date(d).toLocaleDateString([], { weekday: 'long' });
  return new Date(d).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Chat list timestamp: time today, "Yesterday", weekday or short date. */
export function listTime(d, now = new Date()) {
  const label = dayLabel(d, now);
  if (label === 'Today') return formatTime(d);
  if (label === 'Yesterday') return label;
  const diff = Math.round((startOfDay(now) - startOfDay(d)) / 864e5);
  if (diff < 7) return label;
  return new Date(d).toLocaleDateString([], { day: '2-digit', month: '2-digit', year: '2-digit' });
}

/** Splits messages into [{ day, messages }] groups for day separators. */
export function groupByDay(messages, now = new Date()) {
  const out = [];
  for (const m of messages) {
    const day = dayLabel(m.createdAt, now);
    if (!out.length || out[out.length - 1].day !== day) out.push({ day, messages: [] });
    out[out.length - 1].messages.push(m);
  }
  return out;
}

export function initials(name = '?') {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/** Display title + the other user (for direct chats) as seen by `me`. */
export function chatTitle(conv, meId) {
  if (!conv) return '';
  if (conv.type === 'group') return conv.name;
  const other = conv.members.find((m) => m.id !== meId);
  return other ? other.displayName : 'Me';
}

export const otherMember = (conv, meId) => conv?.type === 'direct' ? conv.members.find((m) => m.id !== meId) : null;

/** One-line preview of a message for the chat list. */
export function preview(msg, meId, members = []) {
  if (!msg) return '';
  const who = msg.senderId === meId ? 'You: ' : '';
  const sender = members.find((m) => m.id === msg.senderId);
  const groupWho = !who && sender && members.length > 2 ? `${sender.displayName}: ` : '';
  const p = who || groupWho;
  switch (msg.type) {
    case 'text': return p + msg.body;
    case 'image': return `${p}📷 ${msg.body || 'Photo'}`;
    case 'video': return `${p}🎥 ${msg.body || 'Video'}`;
    case 'audio': return `${p}🎵 ${msg.file?.name || 'Audio'}`;
    case 'voice': return `${p}🎤 Voice message (${formatDuration(msg.metadata?.duration || 0)})`;
    case 'file': return `${p}📄 ${msg.file?.name || 'File'}`;
    case 'call': return callLabel(msg, meId);
    case 'system': return msg.body;
    default: return '';
  }
}

export function callLabel(msg, meId) {
  const { media, status, duration } = msg.metadata || {};
  const kind = media === 'video' ? 'Video call' : 'Voice call';
  const outgoing = msg.senderId === meId;
  if (status === 'completed') return `${kind} · ${formatDuration(duration)}`;
  if (status === 'declined') return outgoing ? `${kind} · declined` : `Declined ${kind.toLowerCase()}`;
  if (status === 'busy') return `${kind} · busy`;
  return outgoing ? `${kind} · no answer` : `Missed ${kind.toLowerCase()}`;
}

/** Read state of my message: 'read' when every other member has read it, else 'sent'. */
export function receipt(msg, conv, meId) {
  if (!conv || msg.senderId !== meId) return null;
  if (msg.pending) return 'pending';
  const others = conv.members.filter((m) => m.id !== meId);
  if (others.length && others.every((m) => m.lastReadId >= msg.id)) return 'read';
  return 'sent';
}

export function lastSeenText(user, online, now = new Date()) {
  if (online) return 'online';
  if (!user?.lastSeen) return '';
  const label = dayLabel(user.lastSeen, now);
  const t = formatTime(user.lastSeen);
  if (label === 'Today') return `last seen today at ${t}`;
  if (label === 'Yesterday') return `last seen yesterday at ${t}`;
  return `last seen ${label} at ${t}`;
}

/** Pick a MediaRecorder mime type the browser supports for voice notes. */
export function pickAudioMime(isSupported = (t) => globalThis.MediaRecorder?.isTypeSupported?.(t)) {
  for (const t of ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/mp4']) {
    if (isSupported(t)) return t;
  }
  return '';
}
