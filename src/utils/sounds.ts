let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  return audioCtx;
}

/**
 * Unlocks Web Audio API on the first user gesture so sound effects play reliably
 * in desktop and mobile browsers.
 */
export function unlockAudio(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {
      // Ignore autoplay errors before genuine gesture
    });
  }
}

/**
 * Soft tactile bubble-pop played when the user sends a message.
 */
export function playSendPop(muted: boolean): void {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(340, now);
  osc.frequency.exponentialRampToValueAtTime(620, now + 0.055);
  osc.frequency.exponentialRampToValueAtTime(480, now + 0.11);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(0.09, now + 0.014);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + 0.13);
}

/**
 * Gentle, warm two-note marimba chime played when Aanya replies.
 */
export function playReceiveChime(muted: boolean): void {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }

  const now = ctx.currentTime;
  const notes = [
    { freq: 587.33, start: 0, dur: 0.22, peak: 0.065 }, // D5
    { freq: 783.99, start: 0.085, dur: 0.34, peak: 0.075 }, // G5
  ];

  for (const note of notes) {
    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(note.freq, now + note.start);

    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(note.freq * 2, now + note.start);

    const overtoneGain = ctx.createGain();
    overtoneGain.gain.setValueAtTime(0.08, now + note.start);

    gain.gain.setValueAtTime(0.0001, now + note.start);
    gain.gain.linearRampToValueAtTime(note.peak, now + note.start + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.dur);

    osc.connect(gain);
    overtone.connect(overtoneGain);
    overtoneGain.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now + note.start);
    overtone.start(now + note.start);
    osc.stop(now + note.start + note.dur + 0.02);
    overtone.stop(now + note.start + note.dur + 0.02);
  }
}

/**
 * Soft, pleasant WhatsApp-style ring tone when starting a voice call with Aanya.
 */
export function playCallRing(muted: boolean): void {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }

  const now = ctx.currentTime;
  const tones = [
    { freq: 440, start: 0, dur: 0.48 },
    { freq: 480, start: 0, dur: 0.48 },
  ];

  for (const t of tones) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(t.freq, now + t.start);

    gain.gain.setValueAtTime(0.0001, now + t.start);
    gain.gain.linearRampToValueAtTime(0.032, now + t.start + 0.04);
    gain.gain.setValueAtTime(0.03, now + t.start + t.dur - 0.06);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + t.start + t.dur);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + t.start);
    osc.stop(now + t.start + t.dur + 0.02);
  }
}

/**
 * Gentle soft descending tone when ending a voice call.
 */
export function playCallEnd(muted: boolean): void {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }

  const now = ctx.currentTime;
  const notes = [
    { freq: 493.88, start: 0, dur: 0.14 }, // B4
    { freq: 392.0, start: 0.11, dur: 0.22 }, // G4
  ];

  for (const n of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(n.freq, now + n.start);
    gain.gain.setValueAtTime(0.0001, now + n.start);
    gain.gain.linearRampToValueAtTime(0.055, now + n.start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + n.start);
    osc.stop(now + n.start + n.dur + 0.02);
  }
}
