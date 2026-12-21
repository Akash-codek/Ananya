import type { AanyaMood } from '../types';

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  0: { transcript: string; confidence?: number };
  [index: number]: { transcript: string; confidence?: number };
}

export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionErrorEventLike {
  error: string;
}

export interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported(): boolean {
  return Boolean(getSpeechRecognitionCtor());
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

// Client-side cache of generated natural Hinglish audio clips (replays are instant & use 0 API calls)
const AUDIO_CACHE_LIMIT = 30;
const PCM_SAMPLE_RATE = 24000;
const audioUrlCache = new Map<string, string>();
let activeAudio: HTMLAudioElement | null = null;
let activeAbort: AbortController | null = null;
let activeFinish: (() => void) | null = null;
let activeCtx: AudioContext | null = null;
let activeSources: AudioBufferSourceNode[] = [];
let streamDrainTimer: number | null = null;
let playSequence = 0;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!activeCtx || activeCtx.state === 'closed') {
    activeCtx = new Ctor({ sampleRate: PCM_SAMPLE_RATE });
  }
  return activeCtx;
}

function getCachedAudioUrl(key: string): string | null {
  const url = audioUrlCache.get(key);
  if (!url) return null;
  audioUrlCache.delete(key);
  audioUrlCache.set(key, url);
  return url;
}

function setCachedAudioUrl(key: string, url: string): void {
  const existing = audioUrlCache.get(key);
  if (existing && existing !== url) {
    URL.revokeObjectURL(existing);
    audioUrlCache.delete(key);
  }
  audioUrlCache.set(key, url);
  if (audioUrlCache.size > AUDIO_CACHE_LIMIT) {
    const oldestKey = audioUrlCache.keys().next().value;
    if (oldestKey) {
      const oldestUrl = audioUrlCache.get(oldestKey);
      if (oldestUrl) URL.revokeObjectURL(oldestUrl);
      audioUrlCache.delete(oldestKey);
    }
  }
}

function cleanTextForSpeech(text: string): string {
  return text
    .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, '')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildWavBlobFromPcm(pcmChunks: Uint8Array[]): Blob {
  let totalBytes = 0;
  for (const chunk of pcmChunks) totalBytes += chunk.byteLength;
  const usableBytes = totalBytes - (totalBytes % 2);
  const buffer = new ArrayBuffer(44 + usableBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + usableBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, PCM_SAMPLE_RATE, true);
  view.setUint32(28, PCM_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, usableBytes, true);

  const out = new Uint8Array(buffer, 44);
  let offset = 0;
  for (const chunk of pcmChunks) {
    if (offset >= usableBytes) break;
    const copyLen = Math.min(chunk.byteLength, usableBytes - offset);
    out.set(chunk.subarray(0, copyLen), offset);
    offset += copyLen;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export function stopSpeaking(): void {
  playSequence += 1;

  if (streamDrainTimer !== null) {
    window.clearTimeout(streamDrainTimer);
    streamDrainTimer = null;
  }

  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }

  for (const node of activeSources) {
    try {
      node.onended = null;
      node.stop();
    } catch {
      // Ignore already stopped sources
    }
  }
  activeSources = [];

  if (activeAudio) {
    activeAudio.onplay = null;
    activeAudio.onended = null;
    activeAudio.onerror = null;
    activeAudio.pause();
    activeAudio.src = '';
    activeAudio = null;
  }

  if (isSpeechSynthesisSupported()) {
    window.speechSynthesis.cancel();
  }

  if (activeFinish) {
    const fn = activeFinish;
    activeFinish = null;
    fn();
  }
}

function speakWithBrowserFallback(
  cleanText: string,
  seq: number,
  mood: AanyaMood,
  onStart?: () => void,
  finish?: () => void
): void {
  if (seq !== playSequence || !isSpeechSynthesisSupported()) {
    finish?.();
    return;
  }

  const synth = window.speechSynthesis;
  synth.cancel();

  const utterance = new SpeechSynthesisUtterance(cleanText);
  const voices = synth.getVoices();
  const preferredVoice =
    voices.find((v) => v.lang === 'hi-IN' && /female|swara|lekha|aditi|neerja|heera/i.test(v.name)) ||
    voices.find((v) => v.lang === 'hi-IN') ||
    voices.find(
      (v) =>
        v.lang === 'en-IN' &&
        /female|neerja|heera|aditi|raveena|swara|ananya|kavya/i.test(v.name)
    ) ||
    voices.find((v) => v.lang === 'en-IN') ||
    voices.find((v) => /female|samantha|victoria|karen|zira/i.test(v.name));

  if (preferredVoice) utterance.voice = preferredVoice;
  utterance.lang = preferredVoice?.lang || 'hi-IN';
  utterance.rate = mood === 'secret' ? 0.9 : 0.96;
  utterance.pitch = mood === 'secret' ? 0.98 : 1.06;
  utterance.volume = mood === 'secret' ? 0.55 : 1;

  utterance.onstart = () => {
    if (seq === playSequence) onStart?.();
  };
  utterance.onend = () => {
    if (seq === playSequence) finish?.();
  };
  utterance.onerror = () => {
    if (seq === playSequence) finish?.();
  };

  try {
    synth.speak(utterance);
  } catch {
    if (seq === playSequence) finish?.();
  }
}

function playBlobUrl(
  url: string,
  seq: number,
  onStart: (() => void) | undefined,
  finish: () => void,
  onPlaybackFailure: () => void
): void {
  if (seq !== playSequence) {
    finish();
    return;
  }

  const audio = new Audio(url);
  activeAudio = audio;

  audio.onplay = () => {
    if (seq === playSequence) onStart?.();
  };
  audio.onended = () => {
    if (seq === playSequence) {
      activeAudio = null;
      finish();
    }
  };
  audio.onerror = () => {
    if (seq === playSequence) {
      activeAudio = null;
      onPlaybackFailure();
    }
  };

  audio.play().catch(() => {
    if (seq === playSequence) {
      activeAudio = null;
      onPlaybackFailure();
    }
  });
}

async function streamPcmSpeech(
  cleanText: string,
  mood: AanyaMood,
  cacheKey: string,
  seq: number,
  controller: AbortController,
  onStart: (() => void) | undefined,
  finish: () => void
): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;

  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      return false;
    }
  }

  const response = await fetch('/api/tts/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: cleanText, mood }),
    signal: controller.signal,
  });

  if (seq !== playSequence) return true;
  if (!response.ok || !response.body) return false;

  const reader = response.body.getReader();
  const collectedChunks: Uint8Array[] = [];
  let leftover: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
  let nextPlayTime = ctx.currentTime + 0.04;
  let started = false;
  let totalSamples = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (seq !== playSequence) {
      try {
        await reader.cancel();
      } catch {
        // Ignore
      }
      return true;
    }
    if (done) break;
    if (!value || value.byteLength === 0) continue;

    collectedChunks.push(value);

    // Combine with any trailing single byte to stay aligned on 16-bit PCM frames
    let merged: Uint8Array<ArrayBufferLike>;
    if (leftover.byteLength > 0) {
      merged = new Uint8Array(leftover.byteLength + value.byteLength);
      merged.set(leftover, 0);
      merged.set(value, leftover.byteLength);
    } else {
      merged = value;
    }

    const usableLen = merged.byteLength - (merged.byteLength % 2);
    if (usableLen < 2) {
      leftover = merged;
      continue;
    }
    leftover = merged.subarray(usableLen);

    const frameCount = usableLen / 2;
    const view = new DataView(merged.buffer, merged.byteOffset, usableLen);
    const audioBuffer = ctx.createBuffer(1, frameCount, PCM_SAMPLE_RATE);
    const channelData = audioBuffer.getChannelData(0);
    for (let i = 0; i < frameCount; i += 1) {
      channelData[i] = view.getInt16(i * 2, true) / 32768;
    }

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const startAt = Math.max(ctx.currentTime + 0.015, nextPlayTime);
    source.start(startAt);
    nextPlayTime = startAt + audioBuffer.duration;
    totalSamples += frameCount;

    activeSources.push(source);
    source.onended = () => {
      const idx = activeSources.indexOf(source);
      if (idx !== -1) activeSources.splice(idx, 1);
    };

    if (!started) {
      started = true;
      onStart?.();
    }
  }

  if (totalSamples === 0) return false;

  // Save as WAV Blob URL so replays are instant with 0 API calls
  try {
    const wavBlob = buildWavBlobFromPcm(collectedChunks);
    setCachedAudioUrl(cacheKey, URL.createObjectURL(wavBlob));
  } catch {
    // Ignore cache failure
  }

  const remainingMs = Math.max(0, Math.ceil((nextPlayTime - ctx.currentTime) * 1000) + 60);
  streamDrainTimer = window.setTimeout(() => {
    streamDrainTimer = null;
    if (seq === playSequence) {
      activeSources = [];
      finish();
    }
  }, remainingMs);

  return true;
}

export function speakAsAanya(
  text: string,
  options?: {
    muted?: boolean;
    mood?: AanyaMood;
    onStart?: () => void;
    onEnd?: () => void;
  }
): void {
  stopSpeaking();

  if (options?.muted) {
    options?.onEnd?.();
    return;
  }

  const cleanText = cleanTextForSpeech(text);
  if (!cleanText) {
    options?.onEnd?.();
    return;
  }

  const mood: AanyaMood = options?.mood ?? 'sweet';
  const seq = playSequence;
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    if (activeFinish === finish) activeFinish = null;
    options?.onEnd?.();
  };
  activeFinish = finish;

  const cacheKey = `${mood}:${cleanText.toLowerCase()}`;
  const cachedUrl = getCachedAudioUrl(cacheKey);
  if (cachedUrl) {
    playBlobUrl(cachedUrl, seq, options?.onStart, finish, () => {
      speakWithBrowserFallback(cleanText, seq, mood, options?.onStart, finish);
    });
    return;
  }

  const controller = new AbortController();
  activeAbort = controller;

  void (async () => {
    try {
      // 1) Fast streaming PCM path — starts speaking on the very first chunk!
      const streamed = await streamPcmSpeech(
        cleanText,
        mood,
        cacheKey,
        seq,
        controller,
        options?.onStart,
        finish
      );
      if (seq !== playSequence) return;
      if (streamed) {
        if (activeAbort === controller) activeAbort = null;
        return;
      }

      // 2) Unary WAV fallback
      const response = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: cleanText, mood }),
        signal: controller.signal,
      });

      if (seq !== playSequence) return;
      if (activeAbort === controller) activeAbort = null;

      if (!response.ok) {
        speakWithBrowserFallback(cleanText, seq, mood, options?.onStart, finish);
        return;
      }

      const blob = await response.blob();
      if (seq !== playSequence || blob.size === 0) {
        if (seq === playSequence) {
          speakWithBrowserFallback(cleanText, seq, mood, options?.onStart, finish);
        }
        return;
      }

      const objectUrl = URL.createObjectURL(blob);
      setCachedAudioUrl(cacheKey, objectUrl);

      playBlobUrl(objectUrl, seq, options?.onStart, finish, () => {
        speakWithBrowserFallback(cleanText, seq, mood, options?.onStart, finish);
      });
    } catch (err) {
      if (activeAbort === controller) activeAbort = null;
      if (seq !== playSequence) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      speakWithBrowserFallback(cleanText, seq, mood, options?.onStart, finish);
    }
  })();
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
