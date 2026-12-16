import { useEffect, useRef, useState } from 'react';
import { useApp } from '../App.jsx';
import { chatTitle, formatDuration, otherMember } from '../utils.js';
import Avatar from './Avatar.jsx';
import { IconPhone, IconVideo, IconHangup, IconMic, IconMicOff, IconVideoOff } from './Icons.jsx';

function useCallState(calls) {
  const [s, setS] = useState(calls.state);
  useEffect(() => calls.subscribe(setS), [calls]);
  return s;
}

function MediaEl({ stream, muted, video, className }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream || null;
  }, [stream]);
  return video
    ? <video ref={ref} className={className} autoPlay playsInline muted={muted} />
    : <audio ref={ref} autoPlay muted={muted} />;
}

export default function CallUI() {
  const { calls, state } = useApp();
  const s = useCallState(calls);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (s.status !== 'active') return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [s.status]);

  if (s.status === 'idle') return null;
  const meId = state.me.id;
  const conv = state.conversations.find((c) => c.id === s.conversationId);
  const title = conv ? chatTitle(conv, meId) : 'Call';
  const other = conv && otherMember(conv, meId);
  const caller = conv?.members.find((m) => m.id === s.from);
  const memberName = (id) => conv?.members.find((m) => m.id === id)?.displayName || 'Someone';
  const memberColor = (id) => conv?.members.find((m) => m.id === id)?.avatarColor;

  if (s.status === 'incoming') {
    return (
      <div className="incoming" role="alertdialog" aria-label="Incoming call">
        <Avatar name={conv?.type === 'group' ? title : caller?.displayName} color={caller?.avatarColor} group={conv?.type === 'group'} size={72} />
        <div className="grow">
          <div className="side-title">{conv?.type === 'group' ? `${caller?.displayName || 'Someone'} · ${title}` : caller?.displayName || title}</div>
          <div className="muted">Incoming {s.media === 'video' ? 'video' : 'voice'} call…</div>
        </div>
        <button className="round red" title="Decline" onClick={() => calls.decline()}><IconHangup /></button>
        <button className="round green pulse" title="Accept" onClick={() => calls.accept()}>{s.media === 'video' ? <IconVideo /> : <IconPhone />}</button>
      </div>
    );
  }

  const video = s.media === 'video';
  const remotes = s.remotes;
  let status;
  if (s.error) status = s.error;
  else if (s.status === 'outgoing') status = s.note || 'Ringing…';
  else if (s.status === 'connecting') status = 'Connecting…';
  else status = s.startedAt ? formatDuration((now - s.startedAt) / 1000) : '';

  return (
    <div className={`call-screen ${video ? 'video' : 'audio'}`}>
      <div className="call-top">
        <div className="side-title">{title}</div>
        <div className="call-status">{status}</div>
      </div>

      <div className={`call-grid n${Math.max(1, remotes.length)}`}>
        {remotes.length === 0 && (
          <div className="tile waiting">
            <Avatar name={title} color={other?.avatarColor || '#5b8def'} group={conv?.type === 'group'} size={120} />
          </div>
        )}
        {remotes.map((r) => (
          <div className="tile" key={r.userId}>
            {video && r.video && r.stream
              ? <MediaEl stream={r.stream} video className="remote-video" />
              : (
                <>
                  <Avatar name={memberName(r.userId)} color={memberColor(r.userId)} size={96} />
                  {r.stream && <MediaEl stream={r.stream} video={false} />}
                </>
              )}
            <div className="tile-name">{memberName(r.userId)} {!r.audio && <IconMicOff size={16} />}</div>
          </div>
        ))}
      </div>

      {video && s.localStream && !s.cameraOff && <MediaEl stream={s.localStream} video muted className="local-video" />}

      <div className="call-controls">
        <button className={`round ${s.muted ? 'off' : ''}`} title={s.muted ? 'Unmute' : 'Mute'} onClick={() => calls.toggleMute()}>
          {s.muted ? <IconMicOff /> : <IconMic />}
        </button>
        {video && (
          <button className={`round ${s.cameraOff ? 'off' : ''}`} title={s.cameraOff ? 'Turn camera on' : 'Turn camera off'} onClick={() => calls.toggleCamera()}>
            {s.cameraOff ? <IconVideoOff /> : <IconVideo />}
          </button>
        )}
        <button className="round red" title="End call" onClick={() => calls.hangup()}><IconHangup /></button>
      </div>
    </div>
  );
}
