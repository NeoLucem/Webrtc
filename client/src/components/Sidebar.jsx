import { useEffect, useState } from 'react';
import { useApp } from '../App.jsx';
import { api } from '../api.js';
import { chatTitle, otherMember, preview, listTime, callLabel, receipt } from '../utils.js';
import { typingNames } from '../store.js';
import Avatar from './Avatar.jsx';
import { NewChatModal, NewGroupModal, ProfileModal } from './Modals.jsx';
import { IconChat, IconGroup, IconSearch, IconLogout, IconCallIn, IconCallOut, IconPhone, IconVideo, IconDoubleCheck, IconCheck } from './Icons.jsx';

export default function Sidebar() {
  const { state, openConversation, logout, connected, calls } = useApp();
  const [q, setQ] = useState('');
  const [tab, setTab] = useState('chats');
  const [modal, setModal] = useState(null);
  const me = state.me;

  const filtered = state.conversations.filter((c) => chatTitle(c, me.id).toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <aside className="sidebar">
      <header className="side-head">
        <button className="avatar-btn" title="Profile" onClick={() => setModal('profile')}>
          <Avatar name={me.displayName} color={me.avatarColor} size={40} />
        </button>
        <div className="grow">
          <div className="side-title">{me.displayName}</div>
          <div className={`conn ${connected ? 'ok' : ''}`}>{connected ? 'Connected' : 'Connecting…'}</div>
        </div>
        <button className="icon-btn" title="New chat" onClick={() => setModal('chat')}><IconChat /></button>
        <button className="icon-btn" title="New group" onClick={() => setModal('group')}><IconGroup /></button>
        <button className="icon-btn" title="Log out" onClick={logout}><IconLogout /></button>
      </header>

      <div className="tabs">
        <button className={tab === 'chats' ? 'on' : ''} onClick={() => setTab('chats')}>Chats</button>
        <button className={tab === 'calls' ? 'on' : ''} onClick={() => setTab('calls')}>Calls</button>
      </div>

      {tab === 'chats' && (
        <>
          <div className="search">
            <IconSearch size={18} />
            <input placeholder="Search chats" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <ul className="chat-list">
            {filtered.map((c) => <ChatRow key={c.id} conv={c} active={c.id === state.activeId} onOpen={() => openConversation(c.id)} />)}
            {!filtered.length && (
              <li className="empty">
                {state.conversations.length ? 'No chats match your search.' : <>No chats yet.<br /><button className="btn primary small" onClick={() => setModal('chat')}>Start a chat</button></>}
              </li>
            )}
          </ul>
        </>
      )}
      {tab === 'calls' && <CallHistory onCall={(conv, media) => calls?.start(conv, media)} />}

      {modal === 'chat' && <NewChatModal onClose={() => setModal(null)} />}
      {modal === 'group' && <NewGroupModal onClose={() => setModal(null)} />}
      {modal === 'profile' && <ProfileModal onClose={() => setModal(null)} />}
    </aside>
  );
}

function ChatRow({ conv, active, onOpen }) {
  const { state } = useApp();
  const meId = state.me.id;
  const other = otherMember(conv, meId);
  const typing = typingNames(state, conv);
  const last = conv.lastMessage;
  const r = last && receipt(last, conv, meId);
  return (
    <li className={`chat-row ${active ? 'active' : ''}`} onClick={onOpen}>
      <Avatar name={chatTitle(conv, meId)} color={other?.avatarColor || '#5b8def'} group={conv.type === 'group'} online={other && state.online[other.id]} size={48} />
      <div className="row-main">
        <div className="row-top">
          <span className="row-title">{chatTitle(conv, meId)}</span>
          <span className={`row-time ${conv.unread ? 'unread' : ''}`}>{last ? listTime(last.createdAt) : ''}</span>
        </div>
        <div className="row-bottom">
          <span className={`row-preview ${typing.length ? 'typing' : ''}`}>
            {typing.length ? (conv.type === 'group' ? `${typing[0]} is typing…` : 'typing…') : (
              <>
                {r === 'read' && <IconDoubleCheck className="tick read" />}
                {r === 'sent' && <IconCheck className="tick" />}
                {preview(last, meId, conv.members)}
              </>
            )}
          </span>
          {conv.unread > 0 && <span className="badge">{conv.unread}</span>}
        </div>
      </div>
    </li>
  );
}

function CallHistory({ onCall }) {
  const { state } = useApp();
  const [calls, setCalls] = useState(null);
  const lastCallMsg = state.conversations.map((c) => c.lastMessage?.type === 'call' ? c.lastMessage.id : 0).join();
  useEffect(() => { api('/calls').then((d) => setCalls(d.calls)).catch(() => setCalls([])); }, [lastCallMsg]);
  if (!calls) return <div className="empty">Loading…</div>;
  if (!calls.length) return <div className="empty">No calls yet. Open a chat and tap the phone or camera icon.</div>;
  const meId = state.me.id;
  return (
    <ul className="chat-list">
      {calls.map((k) => {
        const conv = state.conversations.find((c) => c.id === k.conversationId);
        if (!conv) return null;
        const other = otherMember(conv, meId);
        const outgoing = k.initiatorId === meId;
        const missed = !outgoing && k.status !== 'completed' && k.status !== 'active';
        const dur = k.answeredAt && k.endedAt ? (new Date(k.endedAt) - new Date(k.answeredAt)) / 1000 : 0;
        const label = callLabel({ senderId: k.initiatorId, metadata: { media: k.media, status: k.status, duration: dur } }, meId);
        return (
          <li key={k.id} className="chat-row">
            <Avatar name={chatTitle(conv, meId)} color={other?.avatarColor || '#5b8def'} group={conv.type === 'group'} size={48} />
            <div className="row-main">
              <div className="row-top"><span className={`row-title ${missed ? 'missed' : ''}`}>{chatTitle(conv, meId)}</span></div>
              <div className="row-bottom">
                <span className={`row-preview ${missed ? 'missed' : ''}`}>
                  {outgoing ? <IconCallOut className="tick" /> : <IconCallIn className="tick" />} {label} · {listTime(k.startedAt)}
                </span>
              </div>
            </div>
            <button className="icon-btn accent" title="Call back" onClick={(e) => { e.stopPropagation(); onCall(conv, k.media); }}>
              {k.media === 'video' ? <IconVideo /> : <IconPhone />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
