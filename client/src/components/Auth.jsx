import { useState } from 'react';
import { api, setToken } from '../api.js';
import { IconChat, IconLock } from './Icons.jsx';

export default function Auth({ onAuthed }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ username: '', password: '', displayName: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = await api(`/auth/${mode === 'login' ? 'login' : 'register'}`, { method: 'POST', body: form });
      setToken(data.token);
      onAuthed(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-band" />
      <div className="auth-card">
        <div className="auth-logo"><IconChat size={40} /></div>
        <h1>CIRAS Chat</h1>
        <p className="muted">Messages, voice notes, files, and voice &amp; video calls.</p>
        <form onSubmit={submit}>
          <label>Username
            <input autoFocus autoComplete="username" value={form.username} onChange={set('username')} placeholder="e.g. alice" required />
          </label>
          {mode === 'register' && (
            <label>Your name
              <input value={form.displayName} onChange={set('displayName')} placeholder="Shown to your contacts" maxLength={64} />
            </label>
          )}
          <label>Password
            <input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={form.password} onChange={set('password')} required minLength={mode === 'register' ? 6 : undefined} />
          </label>
          {error && <div className="error" role="alert">{error}</div>}
          <button className="btn primary" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}</button>
        </form>
        <button className="link" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
          {mode === 'login' ? "New here? Create an account" : 'Already have an account? Log in'}
        </button>
        <p className="tiny muted"><IconLock /> Served over HTTPS. Calls go directly between browsers.</p>
      </div>
    </div>
  );
}
