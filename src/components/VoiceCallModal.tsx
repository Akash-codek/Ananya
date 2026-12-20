import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Mic,
  MicOff,
  PhoneOff,
  SendHorizonal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AANYA_PROFILE } from '../constants';
import { Avatar } from './Avatar';
import { playCallEnd, playCallRing, unlockAudio } from '../utils/sounds';
import {
  formatDuration,
  getSpeechRecognitionCtor,
  speakAsAanya,
  stopSpeaking,
  type SpeechRecognitionInstance,
} from '../utils/speech';

type CallPhase = 'calling' | 'listening' | 'thinking' | 'speaking' | 'muted' | 'unsupported';

interface VoiceCallModalProps {
  open: boolean;
  isMuted: boolean;
  userName: string;
  onClose: () => void;
  onVoiceTurn: (spokenText: string) => Promise<string | null>;
}

export function VoiceCallModal({
  open,
  isMuted,
  userName,
  onClose,
  onVoiceTurn,
}: VoiceCallModalProps) {
  const [phase, setPhase] = useState<CallPhase>('calling');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [micMuted, setMicMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [liveUserText, setLiveUserText] = useState('');
  const [aanyaCaption, setAanyaCaption] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState('');

  const openRef = useRef(open);
  const micMutedRef = useRef(micMuted);
  const speakerMutedRef = useRef(speakerMuted);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const timerRef = useRef<number | null>(null);
  const ringTimerRef = useRef<number | null>(null);
  const processingRef = useRef(false);
  const silenceTimerRef = useRef<number | null>(null);
  const pendingTranscriptRef = useRef('');

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    micMutedRef.current = micMuted;
  }, [micMuted]);

  useEffect(() => {
    speakerMutedRef.current = speakerMuted;
  }, [speakerMuted]);

  const stopRecognition = useCallback(() => {
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // Ignore already stopped errors
      }
    }
  }, []);

  const startListeningRef = useRef<() => void>(() => {});

  const handleTurn = useCallback(
    async (spoken: string) => {
      const cleaned = spoken.trim();
      if (!cleaned || processingRef.current || !openRef.current) return;

      processingRef.current = true;
      stopRecognition();
      setLiveUserText(cleaned);
      setPhase('thinking');
      setNotice(null);

      try {
        const reply = await onVoiceTurn(cleaned);
        if (!openRef.current) return;

        if (!reply) {
          setNotice('Aanya didn’t catch that clearly—try saying it again.');
          processingRef.current = false;
          if (!micMutedRef.current) startListeningRef.current();
          return;
        }

        setAanyaCaption(reply);
        setPhase('speaking');

        speakAsAanya(reply, {
          muted: speakerMutedRef.current,
          onEnd: () => {
            processingRef.current = false;
            if (!openRef.current) return;
            if (micMutedRef.current) {
              setPhase('muted');
            } else {
              startListeningRef.current();
            }
          },
        });
      } catch {
        processingRef.current = false;
        if (!openRef.current) return;
        setNotice('Connection hiccup—try speaking again in a second.');
        if (!micMutedRef.current) startListeningRef.current();
      }
    },
    [onVoiceTurn, stopRecognition]
  );

  const startListening = useCallback(() => {
    if (!openRef.current || processingRef.current) return;
    if (micMutedRef.current) {
      setPhase('muted');
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setPhase('unsupported');
      setNotice('Live mic works best in Chrome, Edge, or Safari. You can type below to talk.');
      return;
    }

    stopRecognition();
    pendingTranscriptRef.current = '';

    try {
      const rec = new Ctor();
      rec.lang = 'en-IN';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onstart = () => {
        if (!openRef.current) return;
        setPhase('listening');
      };

      rec.onresult = (event) => {
        if (!openRef.current || processingRef.current) return;

        let combined = '';
        let hasFinal = false;
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          combined += result[0]?.transcript || '';
          if (result.isFinal) hasFinal = true;
        }

        const cleaned = combined.trim();
        if (!cleaned) return;

        pendingTranscriptRef.current = cleaned;
        setLiveUserText(cleaned);

        if (silenceTimerRef.current) {
          window.clearTimeout(silenceTimerRef.current);
        }

        // Send promptly after a short natural pause
        const delay = hasFinal ? 550 : 1250;
        silenceTimerRef.current = window.setTimeout(() => {
          const finalText = pendingTranscriptRef.current.trim();
          pendingTranscriptRef.current = '';
          if (finalText) {
            void handleTurn(finalText);
          }
        }, delay);
      };

      rec.onerror = (event) => {
        if (!openRef.current) return;
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setPhase('unsupported');
          setNotice('Microphone permission was blocked. Allow mic access or type below to keep talking.');
          return;
        }
        if (event.error === 'no-speech' || event.error === 'aborted') {
          return;
        }
        setNotice('Couldn’t hear you clearly—try again.');
      };

      rec.onend = () => {
        if (!openRef.current || processingRef.current || micMutedRef.current) return;
        // Gently restart recognition so the call stays hands-free
        if (recognitionRef.current === rec) {
          const pending = pendingTranscriptRef.current.trim();
          if (pending) {
            pendingTranscriptRef.current = '';
            void handleTurn(pending);
          } else {
            window.setTimeout(() => {
              if (openRef.current && !processingRef.current && !micMutedRef.current) {
                startListeningRef.current();
              }
            }, 300);
          }
        }
      };

      recognitionRef.current = rec;
      rec.start();
    } catch {
      setPhase('unsupported');
      setNotice('Could not start the microphone. You can still type below to talk.');
    }
  }, [handleTurn, stopRecognition]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  // Call lifecycle (ring -> greet -> listen)
  useEffect(() => {
    if (!open) {
      stopRecognition();
      stopSpeaking();
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (ringTimerRef.current) window.clearTimeout(ringTimerRef.current);
      timerRef.current = null;
      ringTimerRef.current = null;
      processingRef.current = false;
      setElapsedSeconds(0);
      setLiveUserText('');
      setAanyaCaption('');
      setNotice(null);
      setMicMuted(false);
      setTextDraft('');
      setPhase('calling');
      return;
    }

    unlockAudio();
    setPhase('calling');
    playCallRing(isMuted);

    const namePart = userName.trim() ? ` ${userName.trim()}` : '';
    const greeting = `Hello${namePart}! Arey kitni der baad call kiya... suno, aaj kaisa raha din tumhara?`;

    ringTimerRef.current = window.setTimeout(() => {
      if (!openRef.current) return;

      setElapsedSeconds(0);
      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);

      setAanyaCaption(greeting);
      setPhase('speaking');

      speakAsAanya(greeting, {
        muted: speakerMutedRef.current,
        onEnd: () => {
          if (!openRef.current) return;
          startListeningRef.current();
        },
      });
    }, 950);

    return () => {
      stopRecognition();
      stopSpeaking();
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (ringTimerRef.current) window.clearTimeout(ringTimerRef.current);
    };
  }, [open, isMuted, userName, stopRecognition]);

  const handleEndCall = useCallback(() => {
    stopRecognition();
    stopSpeaking();
    playCallEnd(isMuted);
    onClose();
  }, [isMuted, onClose, stopRecognition]);

  const handleToggleMic = () => {
    setMicMuted((prev) => {
      const next = !prev;
      if (next) {
        stopRecognition();
        if (!processingRef.current) setPhase('muted');
      } else if (!processingRef.current) {
        startListening();
      }
      return next;
    });
  };

  const handleToggleSpeaker = () => {
    setSpeakerMuted((prev) => {
      const next = !prev;
      if (next) {
        stopSpeaking();
        if (phase === 'speaking') {
          processingRef.current = false;
          if (micMutedRef.current) setPhase('muted');
          else startListening();
        }
      }
      return next;
    });
  };

  const handleTextSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = textDraft.trim();
    if (!cleaned || processingRef.current) return;
    setTextDraft('');
    void handleTurn(cleaned);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleEndCall();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, handleEndCall]);

  if (!open) return null;

  const statusText =
    phase === 'calling'
      ? 'Calling...'
      : phase === 'listening'
        ? 'Listening...'
        : phase === 'thinking'
          ? 'Thinking...'
          : phase === 'speaking'
            ? 'Speaking...'
            : phase === 'muted'
              ? 'Mic muted'
              : 'Voice chat';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Voice call with Aanya"
      className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-gradient-to-b from-[#0b1f1c] via-[#0b141a] to-[#081014] text-white px-6 py-8 sm:py-10 animate-message-in"
    >
      {/* Subtle top label & live call timer */}
      <div className="text-center">
        <p className="text-xs font-medium tracking-wide text-[#7ce5ca]">
          Aanya voice call
        </p>
        <h2 className="mt-1.5 text-3xl font-semibold font-display tracking-tight">
          {AANYA_PROFILE.name}
        </h2>
        <p className="mt-1 text-sm text-white/75 tabular-nums flex items-center justify-center gap-2">
          <span>{statusText}</span>
          {phase !== 'calling' && (
            <>
              <span aria-hidden="true">·</span>
              <span>{formatDuration(elapsedSeconds)}</span>
            </>
          )}
        </p>
      </div>

      {/* Center portrait with subtle pulsing speaking/listening rings */}
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-7 w-full max-w-md">
        <div className="relative flex items-center justify-center">
          {(phase === 'calling' || phase === 'speaking' || phase === 'listening') && (
            <>
              <span
                aria-hidden="true"
                className={`absolute w-44 h-44 sm:w-52 sm:h-52 rounded-full border ${
                  phase === 'speaking'
                    ? 'border-[#00a884]/55 animate-ping'
                    : 'border-white/20 animate-pulse'
                }`}
                style={{ animationDuration: phase === 'speaking' ? '1.8s' : '2.4s' }}
              />
              <span
                aria-hidden="true"
                className={`absolute w-40 h-40 sm:w-48 sm:h-48 rounded-full ${
                  phase === 'speaking'
                    ? 'bg-[#00a884]/20'
                    : phase === 'listening'
                      ? 'bg-white/10'
                      : 'bg-white/5'
                } transition-colors duration-300`}
              />
            </>
          )}

          <Avatar
            src={AANYA_PROFILE.avatarUrl}
            alt={AANYA_PROFILE.name}
            sizeClass="w-36 h-36 sm:w-44 sm:h-44"
            className="relative z-10 shadow-2xl ring-2 ring-white/20"
          />
        </div>

        {/* Live waveform while Aanya speaks */}
        {phase === 'speaking' && (
          <div className="flex items-center justify-center gap-1 h-5" aria-hidden="true">
            <span className="wave-bar w-1 h-3 rounded-full bg-[#00d4a6]" style={{ animationDelay: '0ms' }} />
            <span className="wave-bar w-1 h-5 rounded-full bg-[#00d4a6]" style={{ animationDelay: '120ms' }} />
            <span className="wave-bar w-1 h-4 rounded-full bg-[#00d4a6]" style={{ animationDelay: '240ms' }} />
            <span className="wave-bar w-1 h-5 rounded-full bg-[#00d4a6]" style={{ animationDelay: '360ms' }} />
            <span className="wave-bar w-1 h-3 rounded-full bg-[#00d4a6]" style={{ animationDelay: '480ms' }} />
          </div>
        )}

        {/* Live spoken captions */}
        <div className="w-full space-y-2.5 text-center px-2">
          {aanyaCaption && (
            <p className="text-[15.5px] leading-relaxed text-white/95 line-clamp-3">
              {aanyaCaption}
            </p>
          )}
          {liveUserText && (
            <p className="text-[13.5px] text-[#7ce5ca] italic line-clamp-2">
              You: &ldquo;{liveUserText}&rdquo;
            </p>
          )}
          {notice && (
            <p className="text-xs text-amber-200/90 leading-relaxed">
              {notice}
            </p>
          )}
        </div>

        {/* Clean text fallback input when mic isn't available/blocked */}
        {phase === 'unsupported' && (
          <form onSubmit={handleTextSubmit} className="w-full flex items-center gap-2 pt-1">
            <input
              type="text"
              value={textDraft}
              onChange={(e) => setTextDraft(e.target.value)}
              placeholder="Type what you want to say..."
              className="flex-1 h-11 px-4 rounded-full bg-white/12 text-white placeholder:text-white/60 text-sm border border-white/20 focus:outline-none focus:ring-2 focus:ring-[#00a884]"
            />
            <button
              type="submit"
              disabled={!textDraft.trim()}
              aria-label="Send spoken message"
              className="w-11 h-11 rounded-full shrink-0 flex items-center justify-center bg-[#00a884] text-white disabled:opacity-40 cursor-pointer"
            >
              <SendHorizonal className="w-4 h-4 ml-0.5" />
            </button>
          </form>
        )}
      </div>

      {/* Bottom Call Controls */}
      <div className="flex items-center justify-center gap-6 sm:gap-8 pb-safe">
        <button
          type="button"
          onClick={handleToggleSpeaker}
          aria-label={speakerMuted ? 'Unmute Aanya voice' : 'Mute Aanya voice'}
          className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
            speakerMuted
              ? 'bg-white text-[#0b141a]'
              : 'bg-white/15 hover:bg-white/25 text-white'
          }`}
        >
          {speakerMuted ? (
            <VolumeX className="w-6 h-6" />
          ) : (
            <Volume2 className="w-6 h-6" />
          )}
        </button>

        <button
          type="button"
          onClick={handleToggleMic}
          aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
          className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
            micMuted
              ? 'bg-white text-[#0b141a]'
              : 'bg-white/15 hover:bg-white/25 text-white'
          }`}
        >
          {micMuted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
        </button>

        <button
          type="button"
          onClick={handleEndCall}
          aria-label="End voice call"
          className="w-16 h-16 rounded-full flex items-center justify-center bg-[#e53935] hover:bg-[#d32f2f] active:scale-95 text-white shadow-lg transition-all cursor-pointer"
        >
          <PhoneOff className="w-7 h-7" />
        </button>
      </div>
    </div>
  );
}
