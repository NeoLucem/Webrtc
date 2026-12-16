// All sounds are synthesized with the Web Audio API, so there are no audio assets to ship.
let ctx = null;
const audio = () => {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
};

// Browsers only allow audio after a user gesture; unlock on the first click/key.
if (typeof window !== 'undefined') {
  const unlock = () => { audio(); window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

function tone(freq, start, dur, { type = 'sine', gain = 0.18, dest } = {}) {
  const c = audio();
  if (!c) return;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(0, start);
  g.gain.linearRampToValueAtTime(gain, start + 0.02);
  g.gain.setValueAtTime(gain, start + dur - 0.05);
  g.gain.linearRampToValueAtTime(0, start + dur);
  osc.connect(g).connect(dest || c.destination);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

/** Short two-note chime for a new message. */
export function playMessageSound() {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.01;
  tone(880, t, 0.09, { type: 'triangle', gain: 0.15 });
  tone(1320, t + 0.1, 0.14, { type: 'triangle', gain: 0.12 });
}

function loop(pattern, period) {
  let stopped = false;
  let timer = null;
  const run = () => {
    if (stopped) return;
    const c = audio();
    if (c) pattern(c.currentTime + 0.02);
    timer = setTimeout(run, period);
  };
  run();
  return () => { stopped = true; clearTimeout(timer); };
}

/** Incoming call ringtone: a rising marimba-like phrase, repeating. Returns stop(). */
export function startRingtone() {
  return loop((t) => {
    const notes = [659, 784, 988, 784, 659, 784, 988, 1175];
    notes.forEach((f, i) => tone(f, t + i * 0.13, 0.12, { type: 'triangle', gain: 0.2 }));
  }, 2600);
}

/** Outgoing call ringback: classic double beep. Returns stop(). */
export function startRingback() {
  return loop((t) => {
    tone(425, t, 0.4, { gain: 0.08 });
    tone(425, t + 0.6, 0.4, { gain: 0.08 });
  }, 3000);
}

export function playHangup() {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.01;
  [480, 400, 320].forEach((f, i) => tone(f, t + i * 0.16, 0.14, { gain: 0.12 }));
}

/** Ask for notification permission once; used for background message/call alerts. */
export function notify(title, body) {
  if (typeof Notification === 'undefined' || !document.hidden) return;
  if (Notification.permission === 'granted') {
    try { new Notification(title, { body, silent: true }); } catch { /* ignore */ }
  }
}
export function requestNotifications() {
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
}
