import { useEffect, useState } from 'react';
import { useApp } from '../App.jsx';
import { api } from '../api.js';
import { lastSeenText } from '../utils.js';
import Avatar from './Avatar.jsx';
import { IconClose, IconSearch } from './Icons.jsx';

export function Modal({ title, onClose, children, footer }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label={title}>
        <header><h2>{title}</h2><button className="icon-btn" onClick={onClose} title="Close"><IconClose /></button></header>
        <div className="modal-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

function useUserSearch(q, exclude = []) {
  const [users, setUsers] = useState([]);
  useEffect(() => {
    const t = setTimeout(() => {
      api(`/users?q=${encodeURIComponent(q)}`).then((d) => setUsers(d.users.filter((u) => !exclude.includes(u.id)))).catch(() => {});
    }, 200);
    return () => clearTimeout(t);
  }, [q, exclude.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  return users;
}

function UserRow({ user, onClick, right }) {
  const { state } = useApp();
  return (
    <li className="chat-row" onClick={onClick}>
      <Avatar name={user.displayName} color={user.avatarColor} online={state.online[user.id] || user.online} size={40} />
      <div className="row-main">
        <div className="row-title">{user.displayName} <span className="muted">@{user.username}</span></div>
        <div className="row-preview">{user.about}</div>
      </div>
      {right}
    </li>
  );
}

export function NewChatModal({ onClose }) {
  const { dispatch, openConversation } = useApp();
  const [q, setQ] = useState('');
  const users = useUserSearch(q);
  async function start(u) {
    const d = await api('/conversations/direct', { method: 'POST', body: { userId: u.id } });
    dispatch({ type: 'conversation', conversation: d.conversation });
    openConversation(d.conversation.id);
    onClose();
  }
  return (
    <Modal title="New chat" onClose={onClose}>
      <div className="search"><IconSearch size={18} /><input autoFocus placeholder="Search people by name or username" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <ul className="chat-list">
        {users.map((u) => <UserRow key={u.id} user={u} onClick={() => start(u)} />)}
        {!users.length && <li className="empty">No one found. Ask a friend to create an account on this server.</li>}
      </ul>
    </Modal>
  );
}

export function NewGroupModal({ onClose }) {
  const { dispatch, openConversation } = useApp();
  const [q, setQ] = useState('');
  const [name, setName] = useState('');
  const [picked, setPicked] = useState([]);
  const [error, setError] = useState('');
  const users = useUserSearch(q);
  const toggle = (u) => setPicked(picked.some((p) => p.id === u.id) ? picked.filter((p) => p.id !== u.id) : [...picked, u]);
  async function create() {
    try {
      const d = await api('/conversations/group', { method: 'POST', body: { name, memberIds: picked.map((p) => p.id) } });
      dispatch({ type: 'conversation', conversation: d.conversation });
      openConversation(d.conversation.id);
      onClose();
    } catch (e) { setError(e.message); }
  }
  return (
    <Modal title="New group" onClose={onClose}
      footer={<button className="btn primary" disabled={!name.trim() || !picked.length} onClick={create}>Create group ({picked.length + 1})</button>}>
      <input className="field" autoFocus placeholder="Group name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      {picked.length > 0 && (
        <div className="chips">{picked.map((p) => <span key={p.id} className="chip" onClick={() => toggle(p)}>{p.displayName} ×</span>)}</div>
      )}
      <div className="search"><IconSearch size={18} /><input placeholder="Add people" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <ul className="chat-list">
        {users.map((u) => (
          <UserRow key={u.id} user={u} onClick={() => toggle(u)}
            right={<input type="checkbox" readOnly checked={picked.some((p) => p.id === u.id)} />} />
        ))}
      </ul>
      {error && <div className="error">{error}</div>}
    </Modal>
  );
}

export function ProfileModal({ onClose }) {
  const { state, dispatch } = useApp();
  const [displayName, setName] = useState(state.me.displayName);
  const [about, setAbout] = useState(state.me.about);
  const [saved, setSaved] = useState(false);
  async function save() {
    const d = await api('/me', { method: 'PATCH', body: { displayName, about } });
    dispatch({ type: 'me', me: d.user });
    setSaved(true);
    setTimeout(onClose, 500);
  }
  return (
    <Modal title="Profile" onClose={onClose} footer={<button className="btn primary" onClick={save}>{saved ? 'Saved' : 'Save'}</button>}>
      <div className="profile-top">
        <Avatar name={displayName} color={state.me.avatarColor} size={96} />
        <div className="muted">@{state.me.username}</div>
      </div>
      <label className="lbl">Your name<input className="field" value={displayName} maxLength={64} onChange={(e) => setName(e.target.value)} /></label>
      <label className="lbl">About<input className="field" value={about} maxLength={140} onChange={(e) => setAbout(e.target.value)} /></label>
    </Modal>
  );
}

export function ChatInfo({ conv, onClose }) {
  const { state, dispatch } = useApp();
  const meId = state.me.id;
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  const users = useUserSearch(adding ? q : '', conv.members.map((m) => m.id));
  const isAdmin = conv.myRole === 'admin';

  async function add(u) {
    const d = await api(`/conversations/${conv.id}/members`, { method: 'POST', body: { userIds: [u.id] } });
    dispatch({ type: 'conversation', conversation: d.conversation });
  }
  async function leave() {
    if (!confirm(`Leave "${conv.name}"?`)) return;
    await api(`/conversations/${conv.id}/leave`, { method: 'POST' });
    dispatch({ type: 'conversation:removed', id: conv.id });
  }

  if (conv.type === 'direct') {
    const other = conv.members.find((m) => m.id !== meId);
    return (
      <Modal title="Contact info" onClose={onClose}>
        <div className="profile-top">
          <Avatar name={other.displayName} color={other.avatarColor} size={96} />
          <h3>{other.displayName}</h3>
          <div className="muted">@{other.username} · {lastSeenText(other, state.online[other.id])}</div>
          <p>{other.about}</p>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Group info" onClose={onClose}
      footer={<button className="btn danger" onClick={leave}>Leave group</button>}>
      <div className="profile-top">
        <Avatar name={conv.name} group color="#5b8def" size={96} />
        <h3>{conv.name}</h3>
        <div className="muted">Group · {conv.members.length} members</div>
      </div>
      {isAdmin && !adding && <button className="btn small" onClick={() => setAdding(true)}>+ Add members</button>}
      {adding && (
        <>
          <div className="search"><IconSearch size={18} /><input autoFocus placeholder="Search people to add" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <ul className="chat-list short">{users.map((u) => <UserRow key={u.id} user={u} onClick={() => add(u)} right={<span className="muted">Add</span>} />)}</ul>
        </>
      )}
      <ul className="chat-list">
        {conv.members.map((m) => (
          <UserRow key={m.id} user={{ ...m, displayName: m.id === meId ? 'You' : m.displayName }}
            right={m.role === 'admin' ? <span className="tag">Admin</span> : null} />
        ))}
      </ul>
    </Modal>
  );
}
