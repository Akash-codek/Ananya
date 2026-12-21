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
const UNARY_TTS_TIMEOUT_MS = 18000;
const audioUrlCache = new Map<string, string>();
const exhaustedTtsSessions = new Set<string>();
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

// Call synchronously inside a user click/tap so mobile & Chrome allow audio playback smoothly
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
    .replace(/\*[^*\n]{1,80}\*/g, ' ')
    .replace(/\[[^\]\n]{1,80}\]/g, ' ')
    .replace(/\([^)\n]{1,80}\)/g, ' ')
    .replace(/\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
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

export function speakAsAanya(
  text: string,
  options?: {
    muted?: boolean;
    mood?: AanyaMood;
    sessionId?: string;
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

  const sessionId = options?.sessionId?.trim() || '';
  if (sessionId && exhaustedTtsSessions.has(sessionId)) {
    speakWithBrowserFallback(cleanText, seq, mood, options?.onStart, finish);
    return;
  }

  const controller = new AbortController();
  activeAbort = controller;

  void (async () => {
    try {
      // Fast unary WAV path (gemini-4-live returns complete WAV with Zephyr voice)
      let response: Response;
      try {
        response = await fetchWithTimeout(
          '/api/tts',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: cleanText, mood, ...(sessionId ? { sessionId } : {}) }),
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
        if (sessionId && response.status === 429) {
          try {
            const errData = (await response.json()) as { sessionExhausted?: boolean };
            if (errData?.sessionExhausted) {
              exhaustedTtsSessions.add(sessionId);
            }
          } catch {
            // Ignore JSON parse errors
          }
        }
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
