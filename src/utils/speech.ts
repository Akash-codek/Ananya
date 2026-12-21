export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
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

// Client-side cache of generated natural Hinglish WAV clips (replays are instant & use 0 API calls)
const AUDIO_CACHE_LIMIT = 30;
const audioUrlCache = new Map<string, string>();
let activeAudio: HTMLAudioElement | null = null;
let activeAbort: AbortController | null = null;
let activeFinish: (() => void) | null = null;
let playSequence = 0;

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

export function stopSpeaking(): void {
  playSequence += 1;

  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }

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
  utterance.rate = 0.96;
  utterance.pitch = 1.04;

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

export function speakAsAanya(
  text: string,
  options?: {
    muted?: boolean;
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

  const seq = playSequence;
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    if (activeFinish === finish) activeFinish = null;
    options?.onEnd?.();
  };
  activeFinish = finish;

  const cacheKey = cleanText.toLowerCase();
  const cachedUrl = getCachedAudioUrl(cacheKey);
  if (cachedUrl) {
    playBlobUrl(cachedUrl, seq, options?.onStart, finish, () => {
      speakWithBrowserFallback(cleanText, seq, options?.onStart, finish);
    });
    return;
  }

  const controller = new AbortController();
  activeAbort = controller;

  void (async () => {
    try {
      const response = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: cleanText }),
        signal: controller.signal,
      });

      if (seq !== playSequence) return;
      if (activeAbort === controller) activeAbort = null;

      if (!response.ok) {
        speakWithBrowserFallback(cleanText, seq, options?.onStart, finish);
        return;
      }

      const blob = await response.blob();
      if (seq !== playSequence || blob.size === 0) {
        if (seq === playSequence) {
          speakWithBrowserFallback(cleanText, seq, options?.onStart, finish);
        }
        return;
      }

      const objectUrl = URL.createObjectURL(blob);
      setCachedAudioUrl(cacheKey, objectUrl);

      playBlobUrl(objectUrl, seq, options?.onStart, finish, () => {
        speakWithBrowserFallback(cleanText, seq, options?.onStart, finish);
      });
    } catch (err) {
      if (activeAbort === controller) activeAbort = null;
      if (seq !== playSequence) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      speakWithBrowserFallback(cleanText, seq, options?.onStart, finish);
    }
  })();
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
