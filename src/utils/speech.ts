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
const STREAM_CONNECT_TIMEOUT_MS = 8500;
const UNARY_TTS_TIMEOUT_MS = 7000;
const audioUrlCache = new Map<string, string>();
let activeAudio: HTMLAudioElement | null = null;
let activeAbort: AbortController | null = null;
let activeFinish: (() => void) | null = null;
let activeCtx: AudioContext | null = null;
let activeSources: AudioBufferSourceNode[] = [];
let streamDrainTimer: number | null = null;
let fallbackEndTimer: number | null = null;
let playSequence = 0;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!activeCtx || activeCtx.state === 'closed') {
    try {
      activeCtx = new Ctor({ sampleRate: PCM_SAMPLE_RATE });
    } catch {
      try {
        activeCtx = new Ctor();
      } catch {
        return null;
      }
    }
  }
  return activeCtx;
}

// Call synchronously inside a user click/tap so mobile & Chrome allow streaming audio later
export function unlockSpeechAudio(): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    ctx.resume().catch(() => {
      // Ignore unlock failures; browser fallback handles it
    });
  }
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

function resetActiveSpeech(notifyEnd: boolean): void {
  playSequence += 1;

  if (streamDrainTimer !== null) {
    window.clearTimeout(streamDrainTimer);
    streamDrainTimer = null;
  }

  if (fallbackEndTimer !== null) {
    window.clearTimeout(fallbackEndTimer);
    fallbackEndTimer = null;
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
    if (notifyEnd) fn();
  }
}

export function stopSpeaking(): void {
  resetActiveSpeech(true);
}

function speakWithBrowserFallback(
  cleanText: string,
  seq: number,
  mood: AanyaMood,
  onStart?: () => void,
  finish?: () => void
): void {
  if (seq !== playSequence || !isSpeechSynthesisSupported()) {
    if (seq === playSequence) finish?.();
    return;
  }

  const synth = window.speechSynthesis;
  try {
    synth.cancel();
  } catch {
    // Ignore cancel errors
  }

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
  utterance.rate = mood === 'secret' ? 0.9 : 0.98;
  utterance.pitch = mood === 'secret' ? 0.98 : 1.06;
  utterance.volume = mood === 'secret' ? 0.55 : 1;

  // Guard against Chromium silently dropping utterance.onend
  const maxFallbackMs = Math.min(14000, Math.max(2500, cleanText.length * 95));
  if (fallbackEndTimer !== null) window.clearTimeout(fallbackEndTimer);
  fallbackEndTimer = window.setTimeout(() => {
    fallbackEndTimer = null;
    if (seq === playSequence) finish?.();
  }, maxFallbackMs);

  const done = () => {
    if (fallbackEndTimer !== null) {
      window.clearTimeout(fallbackEndTimer);
      fallbackEndTimer = null;
    }
    if (seq === playSequence) finish?.();
  };

  utterance.onstart = () => {
    if (seq === playSequence) onStart?.();
  };
  utterance.onend = done;
  utterance.onerror = done;

  try {
    synth.speak(utterance);
  } catch {
    done();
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

async function resumeContextWithTimeout(ctx: AudioContext, timeoutMs = 700): Promise<boolean> {
  if (ctx.state !== 'suspended') return true;
  let timer: number | null = null;
  try {
    const resumed = await Promise.race([
      ctx.resume().then(() => true).catch(() => false),
      new Promise<boolean>((resolve) => {
        timer = window.setTimeout(() => resolve(false), timeoutMs);
      }),
    ]);
    return resumed && (ctx.state as AudioContextState) === 'running';
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  outerController: AbortController,
  timeoutMs: number
): Promise<Response> {
  const localController = new AbortController();
  const onOuterAbort = () => localController.abort();
  outerController.signal.addEventListener('abort', onOuterAbort, { once: true });
  const timer = window.setTimeout(() => localController.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...init,
      signal: localController.signal,
    });
    window.clearTimeout(timer);
    return response;
  } catch (err) {
    window.clearTimeout(timer);
    throw err;
  } finally {
    outerController.signal.removeEventListener('abort', onOuterAbort);
  }
}

async function streamPcmSpeech(
  cleanText: string,
  mood: AanyaMood,
  cacheKey: string,
  seq: number,
  controller: AbortController,
  onStart: (() => void) | undefined,
  finish: () => void
): Promise<'ok' | 'rate_limited' | 'failed'> {
  const ctx = getAudioContext();
  if (!ctx) return 'failed';

  const ready = await resumeContextWithTimeout(ctx, 700);
  if (seq !== playSequence) return 'ok';
  if (!ready) return 'failed';

  let response: Response;
  try {
    response = await fetchWithTimeout(
      '/api/tts/stream',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: cleanText, mood }),
      },
      controller,
      STREAM_CONNECT_TIMEOUT_MS
    );
  } catch {
    return seq !== playSequence ? 'ok' : 'failed';
  }

  if (seq !== playSequence) return 'ok';
  if (response.status === 429) return 'rate_limited';
  if (!response.ok || !response.body) return 'failed';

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
      return 'ok';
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

  if (totalSamples === 0) return 'failed';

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

  return 'ok';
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
  // Suppress stale onEnd so replacing speech never races the new utterance
  resetActiveSpeech(false);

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
      // 1) Fast streaming PCM path with connect timeout
      const streamResult = await streamPcmSpeech(
        cleanText,
        mood,
        cacheKey,
        seq,
        controller,
        options?.onStart,
        finish
      );
      if (seq !== playSequence) return;
      if (streamResult === 'ok') {
        if (activeAbort === controller) activeAbort = null;
        return;
      }
      if (streamResult === 'rate_limited') {
        if (activeAbort === controller) activeAbort = null;
        speakWithBrowserFallback(cleanText, seq, mood, options?.onStart, finish);
        return;
      }

      // 2) Unary WAV fallback with timeout
      let response: Response;
      try {
        response = await fetchWithTimeout(
          '/api/tts',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: cleanText, mood }),
          },
          controller,
          UNARY_TTS_TIMEOUT_MS
        );
      } catch {
        if (seq !== playSequence) return;
        if (activeAbort === controller) activeAbort = null;
        speakWithBrowserFallback(cleanText, seq, mood, options?.onStart, finish);
        return;
      }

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
    } catch {
      if (activeAbort === controller) activeAbort = null;
      if (seq !== playSequence) return;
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
