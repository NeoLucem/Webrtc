import { useEffect, useRef, useState } from 'react';
import { useApp } from '../App.jsx';
import { fileUrl } from '../api.js';
import { formatTime, formatSize, formatDuration, receipt, callLabel } from '../utils.js';
import { IconDoubleCheck, IconCheck, IconClock, IconPlay, IconPause, IconDoc, IconDownload, IconPhone, IconVideo, IconMic } from './Icons.jsx';

const linkify = (text) => text.split(/(https?:\/\/[^\s]+)/g).map((part, i) =>
  /^https?:\/\//.test(part) ? <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a> : part);

export default function Message({ msg, conv, prev }) {
  const { state, calls } = useApp();
  const meId = state.me.id;

  if (msg.type === 'system') return <div className="sys-pill">{msg.body}</div>;
  if (msg.type === 'call') {
    const { media, status } = msg.metadata;
    const missed = status !== 'completed' && msg.senderId !== meId;
    return (
      <div className={`call-pill ${missed ? 'missed' : ''}`}>
        {media === 'video' ? <IconVideo size={16} /> : <IconPhone size={16} />}
        <span>{callLabel(msg, meId)}</span>
        <span className="muted">{formatTime(msg.createdAt)}</span>
        <button className="link" onClick={() => calls?.start(conv, media)}>Call back</button>
      </div>
    );
  }

  const mine = msg.senderId === meId;
  const sender = conv.members.find((m) => m.id === msg.senderId);
  const firstOfRun = !prev || prev.senderId !== msg.senderId || prev.type === 'system' || prev.type === 'call';
  const r = receipt(msg, conv, meId);
  const src = msg.file ? (msg.file.localUrl || (msg.file.id ? fileUrl(msg.file) : null)) : null;

  return (
    <div className={`msg-row ${mine ? 'mine' : ''} ${firstOfRun ? 'first' : ''}`}>
      <div className={`bubble ${msg.type} ${msg.failed ? 'failed' : ''}`}>
        {conv.type === 'group' && !mine && firstOfRun && (
          <div className="sender" style={{ color: sender?.avatarColor }}>{sender?.displayName || 'Former member'}</div>
        )}
        {msg.type === 'image' && src && <ImageBody src={src} />}
        {msg.type === 'video' && src && <video className="media" src={src} controls preload="metadata" />}
        {msg.type === 'audio' && src && <audio className="audio" src={src} controls preload="metadata" />}
        {msg.type === 'voice' && <VoiceNote src={src} duration={msg.metadata?.duration} mine={mine} color={sender?.avatarColor} />}
        {msg.type === 'file' && <FileBody file={msg.file} />}
        {msg.body && <span className="text">{linkify(msg.body)}</span>}
        <span className="meta">
          {formatTime(msg.createdAt)}
          {r === 'pending' && <IconClock className="tick" />}
          {r === 'sent' && <IconCheck className="tick" />}
          {r === 'read' && <IconDoubleCheck className="tick read" />}
        </span>
        {msg.failed && <div className="fail">Not sent</div>}
      </div>
    </div>
  );
}

function ImageBody({ src }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <img className="media" src={src} alt="" loading="lazy" onClick={() => setOpen(true)} />
      {open && (
        <div className="lightbox" onClick={() => setOpen(false)}>
          <img src={src} alt="" />
        </div>
      )}
    </>
  );
}

function FileBody({ file }) {
  if (!file) return null;
  const ext = (file.name.split('.').pop() || '').slice(0, 4).toUpperCase();
  const inner = (
    <>
      <div className="file-icon"><IconDoc size={30} /><span>{ext}</span></div>
      <div className="file-info">
        <div className="file-name">{file.name}</div>
        <div className="muted tiny">{formatSize(file.size)}{ext ? ` · ${ext}` : ''}</div>
      </div>
      {file.id && <IconDownload />}
    </>
  );
  return file.id ? <a className="file-card" href={fileUrl(file, true)} download={file.name}>{inner}</a> : <div className="file-card">{inner}</div>;
}

const BARS = 32;
function VoiceNote({ src, duration = 0, mine, color }) {
  const ref = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [dur, setDur] = useState(duration);
  // a stable pseudo-waveform per message
  const bars = useRef(Array.from({ length: BARS }, (_, i) => 0.3 + 0.7 * Math.abs(Math.sin((i + 1) * (src?.length || 7) * 0.37))));

  useEffect(() => {
    const a = ref.current;
    if (!a) return undefined;
    const onTime = () => setPos(a.currentTime);
    const onEnd = () => { setPlaying(false); setPos(0); };
    const onMeta = () => { if (Number.isFinite(a.duration) && a.duration > 0) setDur(a.duration); };
    a.addEventListener('timeupdate', onTime);
    a.addEventListener('ended', onEnd);
    a.addEventListener('loadedmetadata', onMeta);
    return () => { a.removeEventListener('timeupdate', onTime); a.removeEventListener('ended', onEnd); a.removeEventListener('loadedmetadata', onMeta); };
  }, [src]);

  function toggle() {
    const a = ref.current;
    if (!a) return;
    if (playing) { a.pause(); setPlaying(false); } else { a.playbackRate = speed; a.play().then(() => setPlaying(true)).catch(() => {}); }
  }
  function seek(e) {
    const a = ref.current;
    if (!a || !dur) return;
    const rect = e.currentTarget.getBoundingClientRect();
    a.currentTime = ((e.clientX - rect.left) / rect.width) * dur;
  }
  function cycleSpeed() {
    const next = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
    setSpeed(next);
    if (ref.current) ref.current.playbackRate = next;
  }
  const progress = dur ? pos / dur : 0;
  return (
    <div className="voice">
      <div className="voice-mic" style={{ background: mine ? '#06cf9c' : color || '#53bdeb' }}><IconMic size={18} /></div>
      <button className="voice-play" onClick={toggle} disabled={!src} title={playing ? 'Pause' : 'Play'}>{playing ? <IconPause /> : <IconPlay />}</button>
      <div className="voice-track">
        <div className="wave" onClick={seek}>
          {bars.current.map((h, i) => (
            <span key={i} style={{ height: `${h * 100}%` }} className={i / BARS < progress ? 'on' : ''} />
          ))}
        </div>
        <div className="voice-meta">
          <span>{formatDuration(playing || pos ? pos : dur)}</span>
          <button className="speed" onClick={cycleSpeed}>{speed}×</button>
        </div>
      </div>
      {src && <audio ref={ref} src={src} preload="metadata" />}
    </div>
  );
}
