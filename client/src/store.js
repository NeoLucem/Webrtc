// Pure reducer for the chat state; kept free of React so it can be unit-tested.

export const initialState = {
  me: null,
  conversations: [],              // sorted, newest first
  messages: {},                   // conversationId -> { items, hasMore, loaded }
  activeId: null,
  online: {},                     // userId -> true
  typing: {},                     // conversationId -> { userId: expiresAt }
};

const sortConvs = (list) => [...list].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));

function upsertConv(list, conv) {
  const i = list.findIndex((c) => c.id === conv.id);
  if (i === -1) return sortConvs([conv, ...list]);
  const next = [...list];
  next[i] = { ...list[i], ...conv };
  return sortConvs(next);
}

export function reducer(state, action) {
  switch (action.type) {
    case 'me':
      return { ...state, me: action.me };

    case 'logout':
      return { ...initialState };

    case 'conversations':
      return { ...state, conversations: sortConvs(action.conversations) };

    case 'conversation':
      return { ...state, conversations: upsertConv(state.conversations, action.conversation) };

    case 'conversation:removed': {
      const { [action.id]: _drop, ...messages } = state.messages;
      return {
        ...state,
        messages,
        conversations: state.conversations.filter((c) => c.id !== action.id),
        activeId: state.activeId === action.id ? null : state.activeId,
      };
    }

    case 'open': {
      const conversations = state.conversations.map((c) => (c.id === action.id ? { ...c, unread: 0 } : c));
      return { ...state, activeId: action.id, conversations };
    }

    case 'history': {
      const cur = state.messages[action.id] || { items: [] };
      const known = new Set(cur.items.map((m) => m.id));
      const older = action.messages.filter((m) => !known.has(m.id));
      return {
        ...state,
        messages: {
          ...state.messages,
          [action.id]: { items: [...older, ...cur.items], hasMore: action.messages.length >= action.limit, loaded: true },
        },
      };
    }

    case 'pending': {
      // optimistic message shown before the server confirms it
      const m = action.message;
      const cur = state.messages[m.conversationId] || { items: [], hasMore: false, loaded: false };
      return { ...state, messages: { ...state.messages, [m.conversationId]: { ...cur, items: [...cur.items, m] } } };
    }

    case 'pending:failed': {
      const cur = state.messages[action.conversationId];
      if (!cur) return state;
      const items = cur.items.map((m) => (m.id === action.tempId ? { ...m, failed: true, pending: false } : m));
      return { ...state, messages: { ...state.messages, [action.conversationId]: { ...cur, items } } };
    }

    case 'pending:remove': {
      const cur = state.messages[action.conversationId];
      if (!cur) return state;
      return { ...state, messages: { ...state.messages, [action.conversationId]: { ...cur, items: cur.items.filter((m) => m.id !== action.tempId) } } };
    }

    case 'message': {
      const m = action.message;
      const cid = m.conversationId;
      const cur = state.messages[cid];
      let messages = state.messages;
      if (cur) {
        if (cur.items.some((x) => x.id === m.id)) return state;
        const clientId = m.metadata?.clientId;
        const items = clientId ? cur.items.filter((x) => x.id !== clientId) : cur.items;
        messages = { ...state.messages, [cid]: { ...cur, items: [...items, m] } };
      }
      const conv = state.conversations.find((c) => c.id === cid);
      if (!conv) return { ...state, messages };
      const mine = m.senderId === state.me?.id;
      const isActive = action.active && state.activeId === cid;
      let members = conv.members;
      if (mine) members = members.map((u) => (u.id === m.senderId ? { ...u, lastReadId: m.id } : u));
      const typing = { ...state.typing };
      if (typing[cid] && m.senderId) { const t = { ...typing[cid] }; delete t[m.senderId]; typing[cid] = t; }
      return {
        ...state,
        messages,
        typing,
        conversations: upsertConv(state.conversations, {
          ...conv,
          members,
          lastMessage: m,
          updatedAt: m.createdAt,
          unread: mine || isActive || m.type === 'system' ? conv.unread : conv.unread + 1,
        }),
      };
    }

    case 'read': {
      const conversations = state.conversations.map((c) => (c.id !== action.conversationId ? c : {
        ...c,
        members: c.members.map((u) => (u.id === action.userId ? { ...u, lastReadId: Math.max(u.lastReadId, action.messageId) } : u)),
      }));
      return { ...state, conversations };
    }

    case 'presence': {
      const online = { ...state.online };
      if (action.online) online[action.userId] = true; else delete online[action.userId];
      const conversations = action.lastSeen
        ? state.conversations.map((c) => ({ ...c, members: c.members.map((u) => (u.id === action.userId ? { ...u, lastSeen: action.lastSeen } : u)) }))
        : state.conversations;
      return { ...state, online, conversations };
    }

    case 'presence:snapshot':
      return { ...state, online: Object.fromEntries(action.online.map((id) => [id, true])) };

    case 'typing': {
      const t = { ...(state.typing[action.conversationId] || {}) };
      if (action.typing) t[action.userId] = Date.now() + 6000; else delete t[action.userId];
      return { ...state, typing: { ...state.typing, [action.conversationId]: t } };
    }

    default:
      return state;
  }
}

/** Names of people currently typing in a conversation. */
export function typingNames(state, conv, now = Date.now()) {
  const t = state.typing[conv?.id] || {};
  return Object.entries(t)
    .filter(([, exp]) => exp > now)
    .map(([uid]) => conv.members.find((m) => m.id === Number(uid))?.displayName)
    .filter(Boolean);
}
