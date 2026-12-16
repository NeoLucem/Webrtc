import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useApp } from '../App.jsx';
import { formatDuration, formatSize, pickAudioMime } from '../utils.js';
import { IconSend, IconMic, IconClip, IconSmile, IconTrash, IconClose, IconDoc } from './Icons.jsx';

const EMOJI = '😀 😂 🥲 😊 😍 😘 😎 🤔 😴 😢 😭 😡 👍 👎 👏 🙏 💪 🔥 ✨ 🎉 ❤️ 💔 👀 ✅ ❌ ☕ 🍕 🎂 ⚽ 🚀'.split(' ');

const Composer = forwardRef(function Composer({ conv }, ref) {
  const { sendText, sendFile, socket } = useApp();
  const [text, setText] = useState('');
  const [emoji, setEmoji] = useState(false);
  const [staged, setStaged] = useState([]); // files waiting for "send"
  const [caption, setCaption] = useState('');
  const [rec, setRec] = useState(null);     // { started, elapsed }
  const recorder = useRef(null);
  const input = useRef(null);
  const fileInput = useRef(null);
  const typingSent = useRef(0);

  useImperativeHandle(ref, () => ({ addFiles: (list) => setStaged((s) => [...s, ...Array.from(list)]) }), []);

  // reset per chat; stop typing indicator when leaving
  useEffect(() => { setText(''); setStaged([]); setCaption(''); input.current?.focus(); }, [conv.id]);
  useEffect(() => () => cancelRecording(), [conv.id]); // eslint-disable-line react-hooks/exhaustive-deps

  function emitTyping(typing) {
    const now = Date.now();
    if (typing && now - typingSent.current < 2500) return;
    typingSent.current = typing ? now : 0;
    socket.current?.emit('typing', { conversationId: conv.id, typing });
  }

  function submit(e) {
    e?.preventDefault();
    const body = text.trim();
    if (!body) return;
    sendText(conv.id, body);
    setText('');
    setEmoji(false);
    emitTyping(false);
    input.current?.focus();
  }

  function sendStaged() {
    staged.forEach((f, i) => sendFile(conv.id, f, { caption: i === staged.length - 1 ? caption.trim() : '' }));
    setStaged([]);
    setCaption('');
  }

  // ---------- voice notes ----------
  async function startRecording() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      alert('Voice messages need HTTPS and a browser that supports recording.');
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      alert('Microphone permission was denied.');
      return;
    }
    const mimeType = pickAudioMime();
    const mr = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 32000 } : undefined);
    const chunks = [];
    mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    mr.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const r = recorder.current;
      recorder.current = null;
      if (!r || r.cancelled) return;
      const duration = (Date.now() - r.started) / 1000;
      if (duration < 0.6) return; // accidental tap
      const type = mr.mimeType || mimeType || 'audio/webm';
      const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
      const file = new File([new Blob(chunks, { type })], `voice-${new Date().toISOString().replace(/[:.]/g, '-')}.${ext}`, { type });
      sendFile(conv.id, file, { voice: true, duration });
    };
    mr.start(250);
    const started = Date.now();
    recorder.current = { mr, started, cancelled: false, timer: setInterval(() => setRec({ started, elapsed: (Date.now() - started) / 1000 }), 200) };
    setRec({ started, elapsed: 0 });
  }

  function stopRecording(cancel) {
    const r = recorder.current;
    if (!r) return;
    clearInterval(r.timer);
    r.cancelled = cancel;
    if (r.mr.state !== 'inactive') r.mr.stop();
    setRec(null);
  }
  const cancelRecording = () => stopRecording(true);

  if (staged.length) {
    return (
      <div className="staging">
        <div className="staging-head">
          <button className="icon-btn" onClick={() => setStaged([])} title="Cancel"><IconClose /></button>
          <span>Send {staged.length} file{staged.length > 1 ? 's' : ''}</span>
        </div>
        <div className="staging-list">
          {staged.map((f, i) => (
            <div key={i} className="staged">
              {f.type.startsWith('image/') ? <img src={URL.createObjectURL(f)} alt="" /> : <IconDoc size={36} />}
              <div className="tiny ellipsis">{f.name}</div>
              <div className="tiny muted">{formatSize(f.size)}</div>
              <button className="x" onClick={() => setStaged(staged.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
        </div>
        <form className="composer" onSubmit={(e) => { e.preventDefault(); sendStaged(); }}>
          <input className="grow" autoFocus placeholder="Add a caption" value={caption} onChange={(e) => setCaption(e.target.value)} />
          <button className="send-btn" title="Send"><IconSend /></button>
        </form>
      </div>
    );
  }

  return (
    <div className="composer-wrap">
      {emoji && (
        <div className="emoji-panel">
          {EMOJI.map((em) => <button key={em} onClick={() => { setText((t) => t + em); input.current?.focus(); }}>{em}</button>)}
        </div>
      )}
      {rec ? (
        <div className="composer recording">
          <button className="icon-btn" title="Discard" onClick={cancelRecording}><IconTrash /></button>
          <span className="rec-dot" />
          <span className="rec-time">{formatDuration(rec.elapsed)}</span>
          <span className="grow muted">Recording voice message…</span>
          <button className="send-btn" title="Send voice message" onClick={() => stopRecording(false)}><IconSend /></button>
        </div>
      ) : (
        <form className="composer" onSubmit={submit}>
          <button type="button" className={`icon-btn ${emoji ? 'accent' : ''}`} title="Emoji" onClick={() => setEmoji(!emoji)}><IconSmile /></button>
          <button type="button" className="icon-btn" title="Attach files" onClick={() => fileInput.current?.click()}><IconClip /></button>
          <input type="file" multiple hidden ref={fileInput} onChange={(e) => { setStaged(Array.from(e.target.files)); e.target.value = ''; }} />
          <textarea
            ref={input}
            rows={1}
            className="grow"
            placeholder="Type a message"
            value={text}
            maxLength={4000}
            onChange={(e) => { setText(e.target.value); emitTyping(!!e.target.value); }}
            onBlur={() => emitTyping(false)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }}
            onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); setStaged(Array.from(e.clipboardData.files)); } }}
          />
          {text.trim()
            ? <button className="send-btn" title="Send"><IconSend /></button>
            : <button type="button" className="send-btn" title="Record voice message" onClick={startRecording}><IconMic /></button>}
        </form>
      )}
    </div>
  );
});

export default Composer;
