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

export function stopSpeaking(): void {
  if (isSpeechSynthesisSupported()) {
    window.speechSynthesis.cancel();
  }
}

export function speakAsAanya(
  text: string,
  options?: {
    muted?: boolean;
    onStart?: () => void;
    onEnd?: () => void;
  }
): void {
  if (options?.muted || !isSpeechSynthesisSupported()) {
    options?.onEnd?.();
    return;
  }

  const synth = window.speechSynthesis;
  synth.cancel();

  const cleanText = text
    .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanText) {
    options?.onEnd?.();
    return;
  }

  const utterance = new SpeechSynthesisUtterance(cleanText);
  const voices = synth.getVoices();
  const preferredVoice =
    voices.find(
      (v) =>
        v.lang === 'en-IN' &&
        /female|neerja|heera|aditi|raveena|swara|ananya|kavya/i.test(v.name)
    ) ||
    voices.find((v) => v.lang === 'hi-IN') ||
    voices.find((v) => v.lang === 'en-IN') ||
    voices.find((v) => /female|samantha|victoria|karen|zira/i.test(v.name));

  if (preferredVoice) utterance.voice = preferredVoice;
  utterance.lang = preferredVoice?.lang || 'en-IN';
  utterance.rate = 0.96;
  utterance.pitch = 1.06;

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    options?.onEnd?.();
  };

  utterance.onstart = () => options?.onStart?.();
  utterance.onend = finish;
  utterance.onerror = finish;

  try {
    synth.speak(utterance);
  } catch {
    finish();
  }
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
