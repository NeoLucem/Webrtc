import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../App.jsx';
import { chatTitle, otherMember, lastSeenText, groupByDay } from '../utils.js';
import { typingNames } from '../store.js';
import Avatar from './Avatar.jsx';
import Message from './Message.jsx';
import Composer from './Composer.jsx';
import { ChatInfo } from './Modals.jsx';
import { IconBack, IconPhone, IconVideo, IconMenu, IconLock, IconChat } from './Icons.jsx';

export default function ChatPane() {
  const { state, openConversation, calls } = useApp();
  const conv = state.conversations.find((c) => c.id === state.activeId);
  const [info, setInfo] = useState(false);
  const [dragging, setDragging] = useState(false);
  const composerRef = useRef(null);

  useEffect(() => setInfo(false), [conv?.id]);

  if (!conv) {
    return (
      <main className="pane empty-pane">
        <div className="welcome">
          <div className="welcome-icon"><IconChat size={72} /></div>
          <h2>CIRAS Chat</h2>
          <p className="muted">Pick a chat on the left, or start a new one.<br />Send messages, photos, files and voice notes, and make voice or video calls.</p>
          <p className="tiny muted"><IconLock /> Calls are peer-to-peer over WebRTC.</p>
        </div>
      </main>
    );
  }

  const meId = state.me.id;
  const other = otherMember(conv, meId);
  const typing = typingNames(state, conv);
  let subtitle;
  if (typing.length) subtitle = conv.type === 'group' ? `${typing.join(', ')} ${typing.length > 1 ? 'are' : 'is'} typing…` : 'typing…';
  else if (other) subtitle = lastSeenText(other, state.online[other.id]);
  else subtitle = conv.members.map((m) => (m.id === meId ? 'You' : m.displayName)).join(', ');
  const inCall = calls && calls.state.status !== 'idle';

  return (
    <main className="pane"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); composerRef.current?.addFiles(e.dataTransfer.files); }}>
      <header className="chat-head">
        <button className="icon-btn back" onClick={() => openConversation(null)} title="Back"><IconBack /></button>
        <button className="head-who" onClick={() => setInfo(true)}>
          <Avatar name={chatTitle(conv, meId)} color={other?.avatarColor || '#5b8def'} group={conv.type === 'group'} size={40} />
          <div className="grow">
            <div className="side-title">{chatTitle(conv, meId)}</div>
            <div className={`subtitle ${typing.length ? 'typing' : ''}`}>{subtitle}</div>
          </div>
        </button>
        <button className="icon-btn" title="Video call" disabled={inCall} onClick={() => calls?.start(conv, 'video')}><IconVideo /></button>
        <button className="icon-btn" title="Voice call" disabled={inCall} onClick={() => calls?.start(conv, 'audio')}><IconPhone /></button>
        <button className="icon-btn" title="Info" onClick={() => setInfo(true)}><IconMenu /></button>
      </header>
      <Messages conv={conv} />
      <Composer ref={composerRef} conv={conv} />
      {dragging && <div className="drop-hint">Drop files to send</div>}
      {info && <ChatInfo conv={conv} onClose={() => setInfo(false)} />}
    </main>
  );
}

function Messages({ conv }) {
  const { state, loadHistory } = useApp();
  const box = useRef(null);
  const stick = useRef(true);
  const prevHeight = useRef(0);
  const loadingOlder = useRef(false);
  const data = state.messages[conv.id];
  const items = data?.items || [];
  const lastId = items.length ? items[items.length - 1].id : null;

  // keep pinned to the bottom for new messages; keep position when older ones load on top
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (loadingOlder.current) {
      el.scrollTop = el.scrollHeight - prevHeight.current;
      loadingOlder.current = false;
    } else if (stick.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [items.length, lastId]);

  useEffect(() => { stick.current = true; if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [conv.id]);

  async function onScroll(e) {
    const el = e.currentTarget;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 60 && data?.hasMore && !loadingOlder.current) {
      const first = items.find((m) => typeof m.id === 'number');
      if (!first) return;
      loadingOlder.current = true;
      prevHeight.current = el.scrollHeight;
      try { await loadHistory(conv.id, first.id); } catch { loadingOlder.current = false; }
    }
  }

  return (
    <div className="messages" ref={box} onScroll={onScroll}>
      {!data?.loaded && <div className="center"><div className="spinner" /></div>}
      {data?.loaded && !items.length && <div className="sys-pill">No messages yet. Say hi 👋</div>}
      {groupByDay(items).map((g) => (
        <div key={g.day + g.messages[0].id}>
          <div className="day-sep"><span>{g.day}</span></div>
          {g.messages.map((m, i) => <Message key={m.id} msg={m} conv={conv} prev={g.messages[i - 1]} />)}
        </div>
      ))}
    </div>
  );
}
