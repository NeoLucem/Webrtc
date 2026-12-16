import Peer from 'peerjs';
import { startRingtone, startRingback, playHangup, notify } from './sounds.js';

const IDLE = { status: 'idle', callId: null, conversationId: null, media: null, from: null, remotes: [], error: null };

/**
 * Call engine. Socket.io does the ringing/bookkeeping (see server/src/realtime.js) and PeerJS
 * carries the audio/video peer-to-peer. Group calls are a mesh: whoever joins dials everyone
 * already in the call; people already in the call answer automatically.
 */
export class CallManager {
  constructor({ socket, me, iceServers }) {
    this.socket = socket;
    this.me = me;
    this.iceServers = iceServers;
    this.state = { ...IDLE, muted: false, cameraOff: false, startedAt: null };
    this.listeners = new Set();
    this.local = null;          // MediaStream
    this.conns = new Map();     // userId -> MediaConnection
    this.streams = new Map();   // userId -> { stream, audio, video }
    this.stopSound = null;
    this.peer = null;
    this.peerReady = null;
    this.bindSocket();
  }

  // ---------- state ----------
  subscribe(fn) { this.listeners.add(fn); fn(this.state); return () => this.listeners.delete(fn); }
  set(patch) {
    this.state = { ...this.state, ...patch };
    this.state.remotes = [...this.streams.entries()].map(([userId, s]) => ({ userId, ...s }));
    for (const fn of this.listeners) fn(this.state);
  }
  sound(start) { this.stopSound?.(); this.stopSound = start ? start() : null; }

  // ---------- PeerJS ----------
  ensurePeer() {
    if (this.peer && !this.peer.destroyed && !this.peer.disconnected && this.peer.id) return Promise.resolve(this.peer.id);
    if (this.peerReady) return this.peerReady;
    this.peerReady = new Promise((resolve, reject) => {
      const loc = window.location;
      const peer = new Peer({
        host: loc.hostname,
        port: Number(loc.port) || (loc.protocol === 'https:' ? 443 : 80),
        path: '/peerjs',
        secure: loc.protocol === 'https:',
        config: { iceServers: this.iceServers },
        debug: 1,
      });
      this.peer = peer;
      const t = setTimeout(() => reject(new Error('Could not reach the call server')), 10000);
      peer.on('open', (id) => { clearTimeout(t); this.peerReady = null; resolve(id); });
      peer.on('error', (e) => {
        console.warn('peer error', e.type, e);
        if (e.type === 'peer-unavailable') return; // someone left before we dialed them
        clearTimeout(t); this.peerReady = null; reject(e);
      });
      peer.on('disconnected', () => { if (!peer.destroyed) peer.reconnect(); });
      peer.on('call', (conn) => this.onPeerCall(conn));
    });
    return this.peerReady;
  }

  onPeerCall(conn) {
    const { callId, userId } = conn.metadata || {};
    if (!this.local || callId !== this.state.callId || this.state.status === 'idle') { conn.close(); return; }
    conn.answer(this.local);
    this.track(userId, conn);
  }

  dial(userId, peerId) {
    const conn = this.peer.call(peerId, this.local, { metadata: { callId: this.state.callId, userId: this.me.id } });
    if (conn) this.track(userId, conn);
  }

  track(userId, conn) {
    this.conns.get(userId)?.close();
    this.conns.set(userId, conn);
    if (!this.streams.has(userId)) this.streams.set(userId, { stream: null, audio: true, video: this.state.media === 'video' });
    conn.on('stream', (stream) => {
      this.streams.set(userId, { ...this.streams.get(userId), stream });
      this.sound(null);
      this.set({ status: 'active', startedAt: this.state.startedAt || Date.now() });
    });
    conn.on('close', () => { if (this.conns.get(userId) === conn) this.dropUser(userId); });
    conn.on('error', () => { if (this.conns.get(userId) === conn) this.dropUser(userId); });
  }

  dropUser(userId) {
    this.conns.get(userId)?.close();
    this.conns.delete(userId);
    this.streams.delete(userId);
    this.set({});
  }

  async getMedia(media) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Calls need HTTPS and a browser with camera/microphone support');
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: media === 'video' ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } : false,
      });
    } catch (e) {
      if (media === 'video') {
        // no camera (or it is busy): carry on with audio only
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        this.set({ cameraOff: true });
        return s;
      }
      throw new Error(e.name === 'NotAllowedError' ? 'Microphone permission was denied' : `Could not open the microphone (${e.message})`);
    }
  }

  // ---------- actions ----------
  async start(conversation, media) {
    if (this.state.status !== 'idle') return;
    this.set({ ...IDLE, status: 'outgoing', conversationId: conversation.id, media, muted: false, cameraOff: false, startedAt: null });
    try {
      const [peerId, stream] = await Promise.all([this.ensurePeer(), this.getMedia(media)]);
      this.local = stream;
      this.set({ localStream: stream });
      const res = await this.emit('call:start', { conversationId: conversation.id, media, peerId });
      if (res.error) throw new Error(res.error);
      if (res.existing) {
        // a group call is already running here: join it
        this.set({ callId: res.callId, media: res.media });
        return this.join(res.callId, peerId);
      }
      this.set({ callId: res.callId });
      if (res.unavailable) {
        this.set({ error: res.busy ? 'Busy on another call' : 'Unavailable' });
        setTimeout(() => this.cleanup(), 2000);
        return;
      }
      this.sound(startRingback);
    } catch (e) {
      this.set({ error: e.message || String(e) });
      setTimeout(() => this.cleanup(), 2500);
    }
  }

  async accept() {
    const { callId, media } = this.state;
    if (this.state.status !== 'incoming') return;
    this.sound(null);
    this.set({ status: 'connecting' });
    try {
      const [peerId, stream] = await Promise.all([this.ensurePeer(), this.getMedia(media)]);
      this.local = stream;
      this.set({ localStream: stream });
      await this.join(callId, peerId);
    } catch (e) {
      this.emit('call:decline', { callId });
      this.set({ error: e.message || String(e) });
      setTimeout(() => this.cleanup(), 2500);
    }
  }

  async join(callId, peerId) {
    const res = await this.emit('call:accept', { callId, peerId });
    if (res.error) throw new Error(res.error);
    this.set({ status: res.connectTo.length ? 'connecting' : 'active', startedAt: Date.now() });
    for (const p of res.connectTo) this.dial(p.userId, p.peerId);
  }

  decline() {
    if (this.state.status !== 'incoming') return;
    this.emit('call:decline', { callId: this.state.callId });
    this.cleanup();
  }

  hangup() {
    if (this.state.callId) this.emit('call:leave', { callId: this.state.callId });
    if (this.state.status !== 'idle') playHangup();
    this.cleanup();
  }

  toggleMute() {
    const muted = !this.state.muted;
    this.local?.getAudioTracks().forEach((t) => { t.enabled = !muted; });
    this.set({ muted });
    this.socket.emit('call:media', { callId: this.state.callId, audio: !muted, video: !this.state.cameraOff });
  }

  toggleCamera() {
    const tracks = this.local?.getVideoTracks() || [];
    if (!tracks.length) return;
    const cameraOff = !this.state.cameraOff;
    tracks.forEach((t) => { t.enabled = !cameraOff; });
    this.set({ cameraOff });
    this.socket.emit('call:media', { callId: this.state.callId, audio: !this.state.muted, video: !cameraOff });
  }

  cleanup() {
    this.sound(null);
    for (const c of this.conns.values()) c.close();
    this.conns.clear();
    this.streams.clear();
    this.local?.getTracks().forEach((t) => t.stop());
    this.local = null;
    this.set({ ...IDLE, muted: false, cameraOff: false, startedAt: null, localStream: null });
  }

  emit(event, data) {
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve({ error: 'The server did not answer' }), 10000);
      this.socket.emit(event, data, (res) => { clearTimeout(t); resolve(res || {}); });
    });
  }

  // ---------- socket events ----------
  bindSocket() {
    const s = this.socket;
    s.on('call:incoming', (c) => {
      if (this.state.status !== 'idle' || c.callId === this.state.callId) return;
      this.set({ ...IDLE, status: 'incoming', callId: c.callId, conversationId: c.conversationId, media: c.media, from: c.from, muted: false, cameraOff: false });
      this.sound(startRingtone);
      notify('Incoming call', `Incoming ${c.media} call`);
    });
    s.on('call:cancelled', ({ callId }) => {
      if (callId === this.state.callId && this.state.status === 'incoming') this.cleanup();
    });
    s.on('call:joined', ({ callId, userId }) => {
      if (callId !== this.state.callId) return;
      this.sound(null);
      if (!this.streams.has(userId)) this.streams.set(userId, { stream: null, audio: true, video: this.state.media === 'video' });
      this.set({ status: this.state.status === 'outgoing' ? 'connecting' : this.state.status, startedAt: this.state.startedAt || Date.now() });
    });
    s.on('call:left', ({ callId, userId }) => { if (callId === this.state.callId) this.dropUser(userId); });
    s.on('call:declined', ({ callId }) => {
      if (callId === this.state.callId && this.state.status === 'outgoing') this.set({ note: 'Declined' });
    });
    s.on('call:media', ({ callId, userId, audio, video }) => {
      if (callId !== this.state.callId) return;
      const cur = this.streams.get(userId);
      if (cur) { this.streams.set(userId, { ...cur, audio, video }); this.set({}); }
    });
    s.on('call:ended', ({ callId, reason }) => {
      if (callId !== this.state.callId) return;
      if (this.state.status === 'outgoing' && reason !== 'hangup') {
        this.sound(null);
        this.set({ error: reason === 'declined' ? 'Call declined' : reason === 'busy' ? 'Busy' : 'No answer' });
        setTimeout(() => this.cleanup(), 2000);
        return;
      }
      playHangup();
      this.cleanup();
    });
  }

  destroy() {
    this.hangup();
    this.peer?.destroy();
    this.listeners.clear();
  }
}
