import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Keyboard,
  Mic,
  MicOff,
  PhoneOff,
  SendHorizonal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AANYA_PROFILE } from '../constants';
import type { AanyaMood } from '../types';
import { Avatar } from './Avatar';
import { playCallEnd, playCallRing, unlockAudio } from '../utils/sounds';
import {
  formatDuration,
  getSpeechRecognitionCtor,
  speakAsAanya,
  stopSpeaking,
  unlockSpeechAudio,
  type SpeechRecognitionInstance,
} from '../utils/speech';
import { LiveCallClient } from '../utils/liveCall';

type CallPhase =
  | 'calling'
  | 'preparing'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'muted'
  | 'unsupported';

interface VoiceCallResult {
  reply?: string;
  error?: string;
}

interface VoiceCallModalProps {
  open: boolean;
  sessionId?: string;
  isMuted: boolean;
  userName: string;
  mood: AanyaMood;
  memories?: string[];
  recentMessages?: Array<{ sender: 'user' | 'aanya'; text: string }>;
  onChangeMood: (mood: AanyaMood) => void;
  onClose: () => void;
  onVoiceTurn: (spokenText: string, moodOverride: AanyaMood) => Promise<VoiceCallResult>;
}

const PAUSE_GAP_STORAGE_KEY = 'aanya_pause_gap_ms_v1';
const PAUSE_GAP_OPTIONS = [800, 1200, 1800] as const;

function loadPauseGapMs(): number {
  try {
    const raw = Number(localStorage.getItem(PAUSE_GAP_STORAGE_KEY));
    if (PAUSE_GAP_OPTIONS.includes(raw as (typeof PAUSE_GAP_OPTIONS)[number])) {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 1200;
}

export function VoiceCallModal({
  open,
  sessionId,
  isMuted,
  userName,
  mood,
  memories = [],
  recentMessages = [],
  onChangeMood,
  onClose,
  onVoiceTurn,
}: VoiceCallModalProps) {
  const [phase, setPhase] = useState<CallPhase>('calling');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [micMuted, setMicMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [liveDraftText, setLiveDraftText] = useState('');
  const [lastUserText, setLastUserText] = useState('');
  const [aanyaCaption, setAanyaCaption] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState('');
  const [showTextBox, setShowTextBox] = useState(false);
  const [isLiveMode, setIsLiveMode] = useState(false);
  const [pauseGapMs, setPauseGapMs] = useState<number>(() => loadPauseGapMs());
  const [micLevel, setMicLevel] = useState(0);

  const openRef = useRef(open);
  const sessionIdRef = useRef(sessionId);
  const micMutedRef = useRef(micMuted);
  const speakerMutedRef = useRef(speakerMuted);
  const moodRef = useRef(mood);
  const pauseGapMsRef = useRef(pauseGapMs);
  const memoriesRef = useRef(memories);
  const recentMessagesRef = useRef(recentMessages);
  const previousMoodRef = useRef<AanyaMood>(mood === 'secret' ? 'sweet' : mood);
  const liveClientRef = useRef<LiveCallClient | null>(null);
  const liveModeRef = useRef(false);
  const liveInputBufRef = useRef('');
  const liveOutputBufRef = useRef('');
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const timerRef = useRef<number | null>(null);
  const ringTimerRef = useRef<number | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const speakWatchdogRef = useRef<number | null>(null);
  const processingRef = useRef(false);
  const silenceTimerRef = useRef<number | null>(null);
  const pendingTranscriptRef = useRef('');
  const turnSeqRef = useRef(0);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  useEffect(() => {
    memoriesRef.current = memories;
  }, [memories]);

  useEffect(() => {
    recentMessagesRef.current = recentMessages;
  }, [recentMessages]);

  useEffect(() => {
    micMutedRef.current = micMuted;
  }, [micMuted]);

  useEffect(() => {
    speakerMutedRef.current = speakerMuted;
  }, [speakerMuted]);

  useEffect(() => {
    pauseGapMsRef.current = pauseGapMs;
  }, [pauseGapMs]);

  useEffect(() => {
    moodRef.current = mood;
    if (mood !== 'secret') {
      previousMoodRef.current = mood;
    }
    if (liveModeRef.current && liveClientRef.current) {
      liveClientRef.current.setMood(mood);
    }
  }, [mood]);

  const clearSpeakWatchdog = useCallback(() => {
    if (speakWatchdogRef.current) {
      window.clearTimeout(speakWatchdogRef.current);
      speakWatchdogRef.current = null;
    }
  }, []);

  const stopRecognition = useCallback(() => {
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (restartTimerRef.current) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onstart = null;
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

  const resumeListeningAfterSpeech = useCallback(
    (seq: number) => {
      if (seq !== turnSeqRef.current) return;
      clearSpeakWatchdog();
      processingRef.current = false;
      pendingTranscriptRef.current = '';
      setLiveDraftText('');
      if (!openRef.current) return;
      if (micMutedRef.current) {
        setPhase('muted');
      } else {
        startListeningRef.current();
      }
    },
    [clearSpeakWatchdog]
  );

  const speakWithGuard = useCallback(
    (line: string, lineMood: AanyaMood, seq: number) => {
      clearSpeakWatchdog();
      setAanyaCaption(line);
      setLiveDraftText('');
      pendingTranscriptRef.current = '';

      if (speakerMutedRef.current) {
        resumeListeningAfterSpeech(seq);
        return;
      }

      setPhase('preparing');

      // Safety watchdog: never leave the call stuck even if TTS/browser audio silently fails
      speakWatchdogRef.current = window.setTimeout(() => {
        speakWatchdogRef.current = null;
        if (seq !== turnSeqRef.current || !openRef.current) return;
        stopSpeaking();
        resumeListeningAfterSpeech(seq);
      }, 20_000);

      speakAsAanya(line, {
        muted: false,
        mood: lineMood,
        sessionId: sessionIdRef.current,
        onStart: () => {
          if (seq !== turnSeqRef.current || !openRef.current) return;
          setPhase('speaking');
          clearSpeakWatchdog();
          // Restart watchdog generously once audio actually begins playing
          speakWatchdogRef.current = window.setTimeout(() => {
            speakWatchdogRef.current = null;
            if (seq !== turnSeqRef.current || !openRef.current) return;
            stopSpeaking();
            resumeListeningAfterSpeech(seq);
          }, 22_000);
        },
        onEnd: () => {
          resumeListeningAfterSpeech(seq);
        },
      });
    },
    [clearSpeakWatchdog, resumeListeningAfterSpeech]
  );

  const handleTurn = useCallback(
    async (spoken: string) => {
      const cleaned = spoken.trim();
      if (!cleaned || processingRef.current || !openRef.current) return;

      const seq = (turnSeqRef.current += 1);
      processingRef.current = true;
      pendingTranscriptRef.current = '';
      clearSpeakWatchdog();
      stopRecognition();
      setLiveDraftText('');
      setLastUserText(cleaned);
      setPhase('thinking');
      setNotice(null);

      const turnMood = moodRef.current;

      try {
        const result = await onVoiceTurn(cleaned, turnMood);
        if (seq !== turnSeqRef.current || !openRef.current) return;

        if (!result.reply) {
          setNotice(
            result.error || 'Aanya couldn’t reply right now—try speaking again in a second.'
          );
          processingRef.current = false;
          if (!micMutedRef.current) startListeningRef.current();
          else setPhase('muted');
          return;
        }

        speakWithGuard(result.reply, turnMood, seq);
      } catch {
        if (seq !== turnSeqRef.current || !openRef.current) return;
        processingRef.current = false;
        setNotice('Connection hiccup—try speaking again in a second.');
        if (!micMutedRef.current) startListeningRef.current();
        else setPhase('muted');
      }
    },
    [clearSpeakWatchdog, onVoiceTurn, speakWithGuard, stopRecognition]
  );

  const scheduleRestart = useCallback((delayMs = 150) => {
    if (restartTimerRef.current) window.clearTimeout(restartTimerRef.current);
    restartTimerRef.current = window.setTimeout(() => {
      restartTimerRef.current = null;
      if (openRef.current && !processingRef.current && !micMutedRef.current) {
        startListeningRef.current();
      }
    }, delayMs);
  }, []);

  const startListening = useCallback(() => {
    if (!openRef.current || processingRef.current) return;
    if (micMutedRef.current) {
      setPhase('muted');
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setPhase('unsupported');
      setShowTextBox(true);
      setNotice('Live mic works best in Chrome, Edge, or Safari. You can type below to talk.');
      return;
    }

    stopRecognition();
    pendingTranscriptRef.current = '';
    setLiveDraftText('');

    try {
      const rec = new Ctor();
      rec.lang = 'en-IN';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 3;

      rec.onstart = () => {
        if (!openRef.current || processingRef.current) return;
        setPhase('listening');
      };

      rec.onresult = (event) => {
        if (!openRef.current || processingRef.current) return;

        // Always aggregate from index 0 so earlier finalized words are never dropped
        let finalText = '';
        let interimText = '';
        let lastChunkFinal = false;

        for (let i = 0; i < event.results.length; i += 1) {
          const result = event.results[i];
          let bestAlt = result[0];
          if (result.length > 1) {
            for (let a = 1; a < result.length; a += 1) {
              const candidate = result[a];
              if (
                candidate?.transcript &&
                (candidate.confidence ?? 0) > (bestAlt?.confidence ?? -1)
              ) {
                bestAlt = candidate;
              }
            }
          }
          const segment = bestAlt?.transcript || '';
          if (result.isFinal) {
            finalText += `${segment} `;
          } else {
            interimText += `${segment} `;
          }
          if (i === event.results.length - 1) {
            lastChunkFinal = result.isFinal;
          }
        }

        const cleaned = `${finalText} ${interimText}`.replace(/\s+/g, ' ').trim();
        if (!cleaned) return;

        pendingTranscriptRef.current = cleaned;
        setLiveDraftText(cleaned);

        if (silenceTimerRef.current) {
          window.clearTimeout(silenceTimerRef.current);
        }

        // Wait the user's chosen pause gap after they stop talking before sending
        const baseGap = pauseGapMsRef.current;
        const delay = lastChunkFinal ? baseGap : baseGap + 600;
        silenceTimerRef.current = window.setTimeout(() => {
          const captured = pendingTranscriptRef.current.trim();
          pendingTranscriptRef.current = '';
          setLiveDraftText('');
          if (captured) {
            void handleTurn(captured);
          }
        }, delay);
      };

      rec.onerror = (event) => {
        if (!openRef.current) return;
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          stopRecognition();
          setPhase('unsupported');
          setShowTextBox(true);
          setNotice('Microphone permission was blocked. Allow mic access or type below to keep talking.');
          return;
        }
        if (event.error === 'aborted' || event.error === 'no-speech') {
          return;
        }
        if (event.error === 'audio-capture') {
          setNotice('Mic looks busy—checking again...');
          scheduleRestart(600);
          return;
        }
        if (event.error === 'network') {
          setNotice('Mic connection blinked—reconnecting...');
          scheduleRestart(450);
          return;
        }
        scheduleRestart(350);
      };

      rec.onend = () => {
        if (!openRef.current || processingRef.current || micMutedRef.current) return;
        if (recognitionRef.current === rec) {
          recognitionRef.current = null;
          const pending = pendingTranscriptRef.current.trim();
          if (pending) {
            pendingTranscriptRef.current = '';
            setLiveDraftText('');
            void handleTurn(pending);
          } else {
            scheduleRestart(140);
          }
        }
      };

      recognitionRef.current = rec;
      rec.start();
    } catch {
      scheduleRestart(500);
    }
  }, [handleTurn, scheduleRestart, stopRecognition]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  // Call lifecycle (ring -> greet -> listen)
  useEffect(() => {
    if (!open) {
      turnSeqRef.current += 1;
      clearSpeakWatchdog();
      stopRecognition();
      stopSpeaking();
      liveClientRef.current?.close();
      liveClientRef.current = null;
      liveModeRef.current = false;
      liveInputBufRef.current = '';
      liveOutputBufRef.current = '';
      setIsLiveMode(false);
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (ringTimerRef.current) window.clearTimeout(ringTimerRef.current);
      timerRef.current = null;
      ringTimerRef.current = null;
      processingRef.current = false;
      pendingTranscriptRef.current = '';
      setElapsedSeconds(0);
      setLiveDraftText('');
      setLastUserText('');
      setAanyaCaption('');
      setNotice(null);
      setMicMuted(false);
      setSpeakerMuted(false);
      setTextDraft('');
      setShowTextBox(false);
      setPhase('calling');
      return;
    }

    unlockAudio();
    unlockSpeechAudio();
    const seq = (turnSeqRef.current += 1);
    processingRef.current = true;
    liveModeRef.current = false;
    liveInputBufRef.current = '';
    liveOutputBufRef.current = '';
    setIsLiveMode(false);
    setPhase('calling');
    playCallRing(isMuted);

    const activeMood = moodRef.current;
    const namePart = userName.trim() ? ` ${userName.trim()}` : '';
    const fallbackGreeting =
      activeMood === 'secret'
        ? 'Shhh... suno, mom paas hain... dheere bolo na.'
        : `Hello${namePart}! Arey suno, aaj kaisa raha din?`;

    const startCallTimer = () => {
      if (timerRef.current) return;
      setElapsedSeconds(0);
      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
    };

    const startTurnBasedFallback = () => {
      if (!openRef.current || seq !== turnSeqRef.current) return;
      liveClientRef.current?.close();
      liveClientRef.current = null;
      liveModeRef.current = false;
      setIsLiveMode(false);
      startCallTimer();
      speakWithGuard(fallbackGreeting, moodRef.current, seq);
    };

    const liveClient = new LiveCallClient({
      onReady: () => {
        if (!openRef.current || seq !== turnSeqRef.current) return;
        liveModeRef.current = true;
        setIsLiveMode(true);
        processingRef.current = false;
        setNotice(null);
        startCallTimer();
        setPhase(micMutedRef.current ? 'muted' : 'listening');
      },
      onSpeakingChange: (speaking) => {
        if (!openRef.current || seq !== turnSeqRef.current) return;
        if (speaking) {
          setMicLevel(0);
          setPhase('speaking');
        } else {
          setPhase(micMutedRef.current ? 'muted' : 'listening');
        }
      },
      onMicLevel: (level) => {
        if (!openRef.current || seq !== turnSeqRef.current) return;
        setMicLevel(level);
      },
      onInputTranscript: (chunk) => {
        if (!openRef.current || seq !== turnSeqRef.current) return;
        if (liveOutputBufRef.current) {
          liveOutputBufRef.current = '';
        }
        liveInputBufRef.current = `${liveInputBufRef.current} ${chunk}`.replace(/\s+/g, ' ').trim();
        setLiveDraftText(liveInputBufRef.current);
      },
      onOutputTranscript: (chunk) => {
        if (!openRef.current || seq !== turnSeqRef.current) return;
        if (liveInputBufRef.current) {
          setLastUserText(liveInputBufRef.current);
          liveInputBufRef.current = '';
          setLiveDraftText('');
        }
        liveOutputBufRef.current = `${liveOutputBufRef.current} ${chunk}`.replace(/\s+/g, ' ').trim();
        const cleanedCaption = liveOutputBufRef.current
          .replace(/\*[^*\n]{0,80}\*/g, ' ')
          .replace(/\[[^\]\n]{0,80}\]/g, ' ')
          .replace(/\([^)\n]{0,80}\)/g, ' ')
          .replace(/[*[(][^*\])]{0,80}$/, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (cleanedCaption) {
          setAanyaCaption(cleanedCaption);
        }
      },
      onTurnComplete: () => {
        if (!openRef.current || seq !== turnSeqRef.current) return;
        if (liveInputBufRef.current) {
          setLastUserText(liveInputBufRef.current);
          liveInputBufRef.current = '';
          setLiveDraftText('');
        }
        liveOutputBufRef.current = '';
      },
      onInterrupted: () => {
        if (!openRef.current || seq !== turnSeqRef.current) return;
        liveOutputBufRef.current = '';
        setPhase(micMutedRef.current ? 'muted' : 'listening');
      },
      onFallback: () => {
        startTurnBasedFallback();
      },
      onClosed: () => {
        if (!openRef.current || seq !== turnSeqRef.current) return;
        setNotice('Live call ended—tap End & call again.');
      },
    });
    liveClientRef.current = liveClient;

    ringTimerRef.current = window.setTimeout(() => {
      if (!openRef.current || seq !== turnSeqRef.current) return;
      void liveClient.start({
        sessionId: sessionIdRef.current,
        mood: activeMood,
        userName,
        memories: memoriesRef.current,
        recentMessages: recentMessagesRef.current,
        micMuted: micMutedRef.current,
        speakerMuted: speakerMutedRef.current,
        silenceDurationMs: pauseGapMsRef.current,
      });
    }, 350);

    return () => {
      turnSeqRef.current += 1;
      clearSpeakWatchdog();
      stopRecognition();
      stopSpeaking();
      liveClientRef.current?.close();
      liveClientRef.current = null;
      liveModeRef.current = false;
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (ringTimerRef.current) window.clearTimeout(ringTimerRef.current);
      timerRef.current = null;
      ringTimerRef.current = null;
    };
  }, [open, isMuted, userName, clearSpeakWatchdog, speakWithGuard, stopRecognition]);

  const handleEndCall = useCallback(() => {
    turnSeqRef.current += 1;
    clearSpeakWatchdog();
    stopRecognition();
    stopSpeaking();
    liveClientRef.current?.close();
    liveClientRef.current = null;
    liveModeRef.current = false;
    setIsLiveMode(false);
    playCallEnd(isMuted);
    onClose();
  }, [clearSpeakWatchdog, isMuted, onClose, stopRecognition]);

  const handleInterruptAndTalk = useCallback(() => {
    unlockSpeechAudio();
    if (liveModeRef.current && liveClientRef.current) {
      liveClientRef.current.stopPlaybackQueue();
      liveOutputBufRef.current = '';
      if (micMutedRef.current) {
        setMicMuted(false);
        liveClientRef.current.setMicMuted(false);
      }
      setPhase('listening');
      return;
    }
    turnSeqRef.current += 1;
    clearSpeakWatchdog();
    stopSpeaking();
    processingRef.current = false;
    pendingTranscriptRef.current = '';
    setLiveDraftText('');
    setNotice(null);
    if (micMutedRef.current) {
      setMicMuted(false);
    }
    startListeningRef.current();
  }, [clearSpeakWatchdog]);

  const handleSendPendingNow = useCallback(() => {
    const captured = pendingTranscriptRef.current.trim();
    if (!captured || processingRef.current) return;
    pendingTranscriptRef.current = '';
    setLiveDraftText('');
    void handleTurn(captured);
  }, [handleTurn]);

  const handleToggleMic = () => {
    unlockSpeechAudio();
    setMicMuted((prev) => {
      const next = !prev;
      if (liveModeRef.current && liveClientRef.current) {
        liveClientRef.current.setMicMuted(next);
        setPhase(next ? 'muted' : 'listening');
        return next;
      }
      if (next) {
        stopRecognition();
        pendingTranscriptRef.current = '';
        setLiveDraftText('');
        if (!processingRef.current) setPhase('muted');
      } else {
        if (phase === 'preparing' || phase === 'speaking') {
          turnSeqRef.current += 1;
          clearSpeakWatchdog();
          stopSpeaking();
          processingRef.current = false;
        }
        if (!processingRef.current) startListening();
      }
      return next;
    });
  };

  const handleToggleSpeaker = () => {
    unlockSpeechAudio();
    setSpeakerMuted((prev) => {
      const next = !prev;
      if (liveModeRef.current && liveClientRef.current) {
        liveClientRef.current.setSpeakerMuted(next);
        return next;
      }
      if (next && (phase === 'speaking' || phase === 'preparing')) {
        const seq = turnSeqRef.current;
        clearSpeakWatchdog();
        stopSpeaking();
        resumeListeningAfterSpeech(seq);
      }
      return next;
    });
  };

  const handleCyclePauseGap = () => {
    setPauseGapMs((prev) => {
      const idx = PAUSE_GAP_OPTIONS.indexOf(prev as (typeof PAUSE_GAP_OPTIONS)[number]);
      const next = PAUSE_GAP_OPTIONS[(idx + 1) % PAUSE_GAP_OPTIONS.length];
      try {
        localStorage.setItem(PAUSE_GAP_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      if (liveModeRef.current) {
        setNotice(`Pause gap set to ${(next / 1000).toFixed(1)}s (applies on next call).`);
      }
      return next;
    });
  };

  const handleToggleSecret = () => {
    if (mood === 'secret') {
      onChangeMood(previousMoodRef.current || 'sweet');
    } else {
      previousMoodRef.current = mood;
      onChangeMood('secret');
    }
  };

  const handleTextSubmit = (e: FormEvent) => {
    e.preventDefault();
    unlockSpeechAudio();
    const cleaned = textDraft.trim();
    if (!cleaned) return;
    if (liveModeRef.current && liveClientRef.current) {
      liveOutputBufRef.current = '';
      setLastUserText(cleaned);
      setLiveDraftText('');
      setTextDraft('');
      liveClientRef.current.sendText(cleaned);
      return;
    }
    if (phase === 'preparing' || phase === 'speaking') {
      turnSeqRef.current += 1;
      clearSpeakWatchdog();
      stopSpeaking();
      processingRef.current = false;
    }
    if (processingRef.current) return;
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

  const isSecret = mood === 'secret';

  const statusText =
    phase === 'calling'
      ? 'Calling...'
      : phase === 'preparing'
        ? isSecret
          ? 'Whispering...'
          : 'Connecting voice...'
        : phase === 'listening'
          ? isSecret
            ? 'Whisper mode · Listening...'
            : 'Listening...'
          : phase === 'thinking'
            ? 'Thinking...'
            : phase === 'speaking'
              ? isSecret
                ? 'Whispering...'
                : 'Speaking...'
              : phase === 'muted'
                ? 'Mic muted'
                : 'Voice chat';

  const displayedUserText = liveDraftText || lastUserText;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Voice call with Aanya"
      className="fixed inset-0 h-[100dvh] z-50 flex flex-col items-center justify-between overflow-hidden bg-gradient-to-b from-[#0b1f1c] via-[#0b141a] to-[#081014] text-white px-5 py-5 sm:py-8 animate-message-in"
    >
      {/* Subtle top label & live call timer */}
      <div className="text-center shrink-0">
        <p className="text-xs font-medium tracking-wide text-[#7ce5ca]">
          {isSecret
            ? isLiveMode
              ? 'Live · Chupke secret call 🤫'
              : 'Chupke secret call 🤫'
            : isLiveMode
              ? 'Live voice call'
              : 'Aanya voice call'}
        </p>
        <h2 className="mt-1 text-2xl sm:text-3xl font-semibold font-display tracking-tight">
          {AANYA_PROFILE.name}
        </h2>
        <p className="mt-0.5 text-xs sm:text-sm text-white/75 tabular-nums flex items-center justify-center gap-2">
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
      <div className="flex-1 min-h-0 w-full max-w-md flex flex-col items-center justify-center gap-4 sm:gap-6 overflow-y-auto py-3">
        <div className="relative flex items-center justify-center shrink-0">
          {(phase === 'calling' ||
            phase === 'preparing' ||
            phase === 'speaking' ||
            phase === 'listening') && (
            <>
              <span
                aria-hidden="true"
                className={`absolute w-36 h-36 sm:w-48 sm:h-48 rounded-full border ${
                  phase === 'speaking'
                    ? 'border-[#00a884]/55 animate-ping'
                    : 'border-white/20 animate-pulse'
                }`}
                style={{ animationDuration: phase === 'speaking' ? '1.8s' : '2.4s' }}
              />
              <span
                aria-hidden="true"
                className={`absolute w-32 h-32 sm:w-44 sm:h-44 rounded-full ${
                  phase === 'speaking'
                    ? 'bg-[#00a884]/20'
                    : phase === 'listening'
                      ? micLevel > 0.12
                        ? 'bg-[#00a884]/25'
                        : 'bg-white/10'
                      : 'bg-white/5'
                } transition-transform duration-100 ease-out`}
                style={
                  phase === 'listening' && micLevel > 0.05
                    ? { transform: `scale(${1 + Math.min(0.24, micLevel * 0.24)})` }
                    : undefined
                }
              />
            </>
          )}

          <Avatar
            src={AANYA_PROFILE.avatarUrl}
            alt={AANYA_PROFILE.name}
            sizeClass="w-28 h-28 sm:w-40 sm:h-40"
            className="relative z-10 shadow-2xl ring-2 ring-white/20"
          />
        </div>

        {/* Live waveform while Aanya speaks */}
        {phase === 'speaking' && (
          <div className="flex items-center justify-center gap-1 h-4 shrink-0" aria-hidden="true">
            <span className="wave-bar w-1 h-2.5 rounded-full bg-[#00d4a6]" style={{ animationDelay: '0ms' }} />
            <span className="wave-bar w-1 h-4 rounded-full bg-[#00d4a6]" style={{ animationDelay: '120ms' }} />
            <span className="wave-bar w-1 h-3 rounded-full bg-[#00d4a6]" style={{ animationDelay: '240ms' }} />
            <span className="wave-bar w-1 h-4 rounded-full bg-[#00d4a6]" style={{ animationDelay: '360ms' }} />
            <span className="wave-bar w-1 h-2.5 rounded-full bg-[#00d4a6]" style={{ animationDelay: '480ms' }} />
          </div>
        )}

        {/* Live spoken captions */}
        <div className="w-full space-y-2 text-center px-2 shrink-0">
          {aanyaCaption && (
            <p className="text-[15px] leading-relaxed text-white/95 line-clamp-3">
              {aanyaCaption}
            </p>
          )}
          {displayedUserText && (
            <p
              className={`text-[13px] italic line-clamp-2 ${
                liveDraftText ? 'text-[#7ce5ca]' : 'text-white/60'
              }`}
            >
              You: &ldquo;{displayedUserText}&rdquo;
            </p>
          )}
          {(phase === 'preparing' || phase === 'speaking') && (
            <button
              type="button"
              onClick={handleInterruptAndTalk}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 text-xs font-medium text-white/90 transition-colors cursor-pointer"
            >
              <Mic className="w-3.5 h-3.5" />
              <span>Tap to speak</span>
            </button>
          )}
          {!isLiveMode && phase === 'listening' && liveDraftText.trim().length > 0 && (
            <button
              type="button"
              onClick={handleSendPendingNow}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#00a884]/25 hover:bg-[#00a884]/40 border border-[#00a884]/50 text-xs font-medium text-[#b5f5e5] transition-colors cursor-pointer"
            >
              <SendHorizonal className="w-3.5 h-3.5" />
              <span>Send now</span>
            </button>
          )}
          {notice && (
            <p className="text-xs text-amber-200/90 leading-relaxed">
              {notice}
            </p>
          )}
        </div>

        {/* Clean text fallback input when mic isn't available/blocked or toggled */}
        {(phase === 'unsupported' || showTextBox) && (
          <form onSubmit={handleTextSubmit} className="w-full flex items-center gap-2 pt-1 shrink-0">
            <input
              type="text"
              value={textDraft}
              onChange={(e) => setTextDraft(e.target.value)}
              placeholder="Type what you want to say..."
              className="flex-1 h-10 px-4 rounded-full bg-white/12 text-white placeholder:text-white/60 text-sm border border-white/20 focus:outline-none focus:ring-2 focus:ring-[#00a884]"
            />
            <button
              type="submit"
              disabled={!textDraft.trim() || phase === 'thinking'}
              aria-label="Send spoken message"
              className="w-10 h-10 rounded-full shrink-0 flex items-center justify-center bg-[#00a884] text-white disabled:opacity-40 cursor-pointer"
            >
              <SendHorizonal className="w-4 h-4 ml-0.5" />
            </button>
          </form>
        )}
      </div>

      {/* Bottom Call Controls — always pinned inside viewport */}
      <div className="flex flex-col items-center gap-3 pb-safe shrink-0 pt-1">
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={handleToggleSecret}
            className={`px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
              isSecret
                ? 'bg-[#00a884]/25 border-[#00a884] text-[#9bf0d9]'
                : 'bg-white/10 border-white/15 text-white/80 hover:bg-white/20'
            }`}
          >
            {isSecret ? '🤫 Chupke mode ON' : '🤫 Chupke mode'}
          </button>

          <button
            type="button"
            onClick={handleCyclePauseGap}
            title="How long Aanya waits after you stop speaking"
            className="px-3 py-1.5 rounded-full text-xs font-medium border bg-white/10 border-white/15 text-white/85 hover:bg-white/20 transition-colors cursor-pointer tabular-nums"
          >
            Gap {(pauseGapMs / 1000).toFixed(1)}s
          </button>

          {phase !== 'unsupported' && (
            <button
              type="button"
              onClick={() => setShowTextBox((prev) => !prev)}
              aria-label={showTextBox ? 'Hide text input' : 'Type in call'}
              title="Type instead of mic"
              className={`px-3 py-1.5 rounded-full text-xs font-medium border flex items-center gap-1.5 transition-colors cursor-pointer ${
                showTextBox
                  ? 'bg-white/20 border-white/30 text-white'
                  : 'bg-white/10 border-white/15 text-white/80 hover:bg-white/20'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5" />
              <span>Type</span>
            </button>
          )}
        </div>

        <div className="flex items-center justify-center gap-6 sm:gap-8">
          <button
            type="button"
            onClick={handleToggleSpeaker}
            aria-label={speakerMuted ? 'Unmute Aanya voice' : 'Mute Aanya voice'}
            className={`w-13 h-13 sm:w-14 sm:h-14 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              speakerMuted
                ? 'bg-white text-[#0b141a]'
                : 'bg-white/15 hover:bg-white/25 text-white'
            }`}
          >
            {speakerMuted ? (
              <VolumeX className="w-5 h-5 sm:w-6 sm:h-6" />
            ) : (
              <Volume2 className="w-5 h-5 sm:w-6 sm:h-6" />
            )}
          </button>

          <button
            type="button"
            onClick={handleToggleMic}
            aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
            className={`w-13 h-13 sm:w-14 sm:h-14 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              micMuted
                ? 'bg-white text-[#0b141a]'
                : 'bg-white/15 hover:bg-white/25 text-white'
            }`}
          >
            {micMuted ? (
              <MicOff className="w-5 h-5 sm:w-6 sm:h-6" />
            ) : (
              <Mic className="w-5 h-5 sm:w-6 sm:h-6" />
            )}
          </button>

          <button
            type="button"
            onClick={handleEndCall}
            aria-label="End voice call"
            className="w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center bg-[#e53935] hover:bg-[#d32f2f] active:scale-95 text-white shadow-lg transition-all cursor-pointer"
          >
            <PhoneOff className="w-6 h-6 sm:w-7 sm:h-7" />
          </button>
        </div>
      </div>
    </div>
  );
}
