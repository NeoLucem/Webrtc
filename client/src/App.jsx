import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api, getToken, setToken, upload } from './api.js';
import { reducer, initialState } from './store.js';
import { CallManager } from './calls.js';
import { playMessageSound, notify, requestNotifications } from './sounds.js';
import { chatTitle, preview } from './utils.js';
import Auth from './components/Auth.jsx';
import Sidebar from './components/Sidebar.jsx';
import ChatPane from './components/ChatPane.jsx';
import CallUI from './components/CallUI.jsx';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);
const PAGE = 50;

export default function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [booting, setBooting] = useState(!!getToken());
  const [connected, setConnected] = useState(false);
  const [calls, setCalls] = useState(null);
  const socketRef = useRef(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  // restore session
  useEffect(() => {
    if (!getToken()) return;
    api('/me').then((d) => dispatch({ type: 'me', me: d.user })).catch(() => setToken(null)).finally(() => setBooting(false));
  }, []);

  const meId = state.me?.id;

  // connect realtime once signed in
  useEffect(() => {
    if (!meId) return undefined;
    const socket = io({ auth: { token: getToken() }, transports: ['websocket', 'polling'] });
    socketRef.current = socket;
    let manager = null;

    const isVisibleActive = (cid) => stateRef.current.activeId === cid && !document.hidden;

    socket.on('connect', () => {
      setConnected(true);
      // refresh after (re)connecting so nothing missed while offline is lost
      api('/conversations').then((d) => dispatch({ type: 'conversations', conversations: d.conversations })).catch(() => {});
    });
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', (e) => {
      if (e.message === 'unauthorized') { setToken(null); dispatch({ type: 'logout' }); }
    });
    socket.on('message:new', async (m) => {
      if (!stateRef.current.conversations.some((c) => c.id === m.conversationId)) {
        // first message of a chat someone else just started with us
        try {
          const d = await api(`/conversations/${m.conversationId}`);
          dispatch({ type: 'conversation', conversation: { ...d.conversation, unread: Math.max(0, d.conversation.unread - 1) } });
        } catch { return; }
      }
      const active = isVisibleActive(m.conversationId);
      dispatch({ type: 'message', message: m, active });
      if (m.senderId !== meId && m.type !== 'system') {
        if (active) socket.emit('message:read', { conversationId: m.conversationId, messageId: m.id });
        if (m.type !== 'call') {
          playMessageSound();
          const conv = stateRef.current.conversations.find((c) => c.id === m.conversationId);
          if (conv) notify(chatTitle(conv, meId), preview(m, meId, conv.members));
        }
      }
    });
    socket.on('message:read', (r) => dispatch({ type: 'read', ...r }));
    socket.on('conversation:update', (c) => dispatch({ type: 'conversation', conversation: c }));
    socket.on('conversation:removed', ({ id }) => dispatch({ type: 'conversation:removed', id }));
    socket.on('presence', (p) => dispatch({ type: 'presence', ...p }));
    socket.on('presence:snapshot', (p) => dispatch({ type: 'presence:snapshot', ...p }));
    socket.on('typing', (t) => dispatch({ type: 'typing', ...t }));

    api('/config').then((cfg) => {
      manager = new CallManager({ socket, me: stateRef.current.me, iceServers: cfg.iceServers });
      setCalls(manager);
    }).catch(() => {});
    requestNotifications();

    return () => {
      manager?.destroy();
      socket.close();
      socketRef.current = null;
      setCalls(null);
    };
  }, [meId]);

  // mark the open chat read when the tab becomes visible again
  useEffect(() => {
    const onVis = () => {
      const s = stateRef.current;
      if (document.hidden || !s.activeId) return;
      const items = s.messages[s.activeId]?.items || [];
      const last = [...items].reverse().find((m) => typeof m.id === 'number');
      if (last) socketRef.current?.emit('message:read', { conversationId: s.activeId, messageId: last.id });
      dispatch({ type: 'open', id: s.activeId });
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const loadHistory = useCallback(async (id, before) => {
    const d = await api(`/conversations/${id}/messages?limit=${PAGE}${before ? `&before=${before}` : ''}`);
    dispatch({ type: 'history', id, messages: d.messages, limit: PAGE });
    return d.messages;
  }, []);

  const openConversation = useCallback(async (id) => {
    dispatch({ type: 'open', id });
    if (id == null) return;
    let items = stateRef.current.messages[id]?.items;
    if (!stateRef.current.messages[id]?.loaded) items = await loadHistory(id);
    const last = [...(items || [])].reverse().find((m) => typeof m.id === 'number');
    if (last) socketRef.current?.emit('message:read', { conversationId: id, messageId: last.id });
  }, [loadHistory]);

  const sendText = useCallback((conversationId, body) => {
    const clientId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    dispatch({ type: 'pending', message: { id: clientId, conversationId, senderId: meId, type: 'text', body, metadata: {}, createdAt: new Date().toISOString(), pending: true } });
    socketRef.current?.timeout(15000).emit('message:send', { conversationId, body, clientId }, (err, res) => {
      if (err || res?.error) dispatch({ type: 'pending:failed', conversationId, tempId: clientId });
    });
  }, [meId]);

  const sendFile = useCallback(async (conversationId, file, { voice = false, duration, caption = '' } = {}) => {
    const clientId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const type = voice ? 'voice' : file.type.startsWith('image/') ? 'image' : file.type.startsWith('video/') ? 'video' : 'file';
    const localUrl = URL.createObjectURL(file);
    dispatch({ type: 'pending', message: {
      id: clientId, conversationId, senderId: meId, type, body: caption, createdAt: new Date().toISOString(), pending: true,
      metadata: { duration, progress: 0 }, file: { name: file.name, size: file.size, mime: file.type, localUrl },
    } });
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('clientId', clientId);
    if (voice) form.append('voice', 'true');
    if (duration) form.append('duration', String(duration));
    if (caption) form.append('caption', caption);
    try {
      await upload(`/conversations/${conversationId}/files`, form);
    } catch (e) {
      dispatch({ type: 'pending:failed', conversationId, tempId: clientId });
      alert(e.message);
    }
  }, [meId]);

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setToken(null);
    dispatch({ type: 'logout' });
  }, []);

  const value = useMemo(() => ({
    state, dispatch, socket: socketRef, calls, connected, openConversation, loadHistory, sendText, sendFile, logout,
  }), [state, calls, connected, openConversation, loadHistory, sendText, sendFile, logout]);

  if (booting) return <div className="splash"><div className="spinner" /></div>;
  if (!state.me) return <Auth onAuthed={(me) => dispatch({ type: 'me', me })} />;

  return (
    <Ctx.Provider value={value}>
      <div className={`app ${state.activeId ? 'chat-open' : ''}`}>
        <Sidebar />
        <ChatPane />
        {calls && <CallUI />}
      </div>
    </Ctx.Provider>
  );
}
