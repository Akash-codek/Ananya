/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  Camera,
  CheckCheck,
  ImageIcon,
  Mic,
  Moon,
  MoreVertical,
  Phone,
  Plus,
  SendHorizonal,
  Smile,
  Sun,
  Trash2,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  AANYA_PROFILE,
  AANYA_STATUS_SLIDES,
  CHAT_MOOD_OPTIONS,
  COUPLE_GAMES,
  FUN_ACTIONS,
  MOOD_OPTIONS,
  QUICK_STARTERS,
  SECRET_MOOD_META,
  STORAGE_KEYS,
  getIndianGreeting,
} from './constants';
import type {
  AanyaMood,
  ChatApiResponse,
  ChatGameState,
  ChatMessage,
  CoupleGameKind,
  CoupleScoreboard,
  CustomAanyaPhoto,
  PresenceStatus,
  ReplyQuote,
  SpecialAction,
  StatusSlide,
} from './types';
import { Avatar } from './components/Avatar';
import { EmojiPicker } from './components/EmojiPicker';
import type { GameInteractionCallbacks } from './components/GameBubbleCard';
import { MessageBubble, TypingBubble } from './components/MessageBubble';
import { PhotoLightbox } from './components/PhotoLightbox';
import { ProfileDrawer } from './components/ProfileDrawer';
import { StatusViewer } from './components/StatusViewer';
import { VoiceCallModal } from './components/VoiceCallModal';
import {
  playReceiveChime,
  playSendPop,
  unlockAudio,
} from './utils/sounds';
import {
  formatDuration,
  getSpeechRecognitionCtor,
  speakAsAanya,
  stopSpeaking,
  unlockSpeechAudio,
  type SpeechRecognitionInstance,
} from './utils/speech';
import {
  extractQuickMemoriesFromText,
  loadInitialMemories,
  mergeMemories,
} from './utils/memory';
import {
  MAX_CUSTOM_PHOTOS,
  analyzeCustomPhoto,
  loadCustomAvatar,
  loadCustomPhotos,
  saveCustomAvatar,
  saveCustomPhotos,
} from './utils/customPhotos';
import {
  DEFAULT_COUPLE_SCOREBOARD,
  buildGameChatContext,
  detectGameLaunchIntent,
  evaluateTicTacToe,
  fetchQuizRound,
  fetchRapidFireRound,
  fetchGameChatReply,
  fetchShayariJudge,
  fetchShayariStart,
  fetchThisOrThatRound,
  fetchTruthOrDarePrompt,
  fetchTwentyQuestionsAnswer,
  fetchTwentyQuestionsStart,
  getGameDisplayName,
  loadCoupleScoreboard,
  pickAanyaTicTacToeMove,
  pickVerdict,
  saveCoupleScoreboard,
  summarizeActiveGame,
} from './utils/coupleGames';
import {
  detectAanyaPromise,
  detectPendingActionFromMessages,
  detectUserDirectActionRequest,
  isUserConfirmingPendingAction,
  pickTeaseMessage,
  type PendingAction,
} from './utils/actionPromises';

function formatStatusTime(timestamp?: number): string {
  if (!timestamp) return 'Today';
  const diffMin = Math.max(0, Math.round((Date.now() - timestamp) / 60_000));
  if (diffMin < 2) return 'Just now';
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 6) return `${diffHours} ${diffHours === 1 ? 'hour' : 'hours'} ago`;
  return new Date(timestamp).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function loadInitialMessages(): ChatMessage[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.messages);
    if (!raw) return [getIndianGreeting(loadUserName())];
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed
        .filter(
          (m): m is ChatMessage =>
            typeof m === 'object' &&
            m !== null &&
            typeof (m as ChatMessage).id === 'string' &&
            ((m as ChatMessage).sender === 'user' || (m as ChatMessage).sender === 'aanya') &&
            typeof (m as ChatMessage).text === 'string' &&
            typeof (m as ChatMessage).timestamp === 'number'
        )
        .map((m) => {
          if (!m.game) return m;
          if (m.game.kind === 'truth_or_dare' && m.game.isLoading) {
            return { ...m, game: { ...m.game, isLoading: false } };
          }
          if (
            (m.game.kind === 'this_or_that' ||
              m.game.kind === 'quiz' ||
              m.game.kind === 'rapid_fire') &&
            m.game.isLoadingNext
          ) {
            return { ...m, game: { ...m.game, isLoadingNext: false } };
          }
          if (
            (m.game.kind === 'twenty_questions' || m.game.kind === 'complete_shayari') &&
            (m.game.isLoading || m.game.isLoadingNext)
          ) {
            return { ...m, game: { ...m.game, isLoading: false, isLoadingNext: false } };
          }
          return m;
        });
    }
  } catch {
    // Fallback cleanly if localStorage is malformed
  }
  return [getIndianGreeting(loadUserName())];
}

function loadSentPhotoIds(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.sentPhotos);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
}

function loadInitialTheme(): boolean {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.theme);
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
  } catch {
    // Ignore storage access errors
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

function loadInitialMuted(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEYS.muted) === 'true';
  } catch {
    return false;
  }
}

function loadInitialMood(): AanyaMood {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.mood);
    if (
      saved === 'sweet' ||
      saved === 'filmy' ||
      saved === 'nakhre' ||
      saved === 'latenight' ||
      saved === 'secret'
    ) {
      return saved;
    }
  } catch {
    // Ignore
  }
  return 'sweet';
}

function loadInitialAdultMode(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEYS.adultMode) === 'true';
  } catch {
    return false;
  }
}

function loadUserName(): string {
  try {
    return localStorage.getItem(STORAGE_KEYS.userName) || '';
  } catch {
    return '';
  }
}

function loadStatusSeen(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEYS.statusSeen) === 'true';
  } catch {
    return false;
  }
}

function formatDateSeparator(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfDate) / 86_400_000);

  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

function formatSidebarTime(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  if (isToday) {
    return date.toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function isSameDay(a: number, b: number): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
}

function createId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function App() {
  const [messages, setMessages] = useState<ChatMessage[]>(loadInitialMessages);
  const [sentPhotoIds, setSentPhotoIds] = useState<string[]>(loadSentPhotoIds);
  const [isDark, setIsDark] = useState<boolean>(loadInitialTheme);
  const [isMuted, setIsMuted] = useState<boolean>(loadInitialMuted);
  const [mood, setMood] = useState<AanyaMood>(loadInitialMood);
  const [adultMode, setAdultMode] = useState<boolean>(loadInitialAdultMode);
  const adultModeRef = useRef<boolean>(adultMode);
  const lastRegularMoodRef = useRef<AanyaMood>(mood === 'secret' ? 'sweet' : mood);
  const [userName, setUserName] = useState<string>(loadUserName);
  const [memories, setMemories] = useState<string[]>(() => loadInitialMemories(messages));
  const [statusSeen, setStatusSeen] = useState<boolean>(loadStatusSeen);
  const [customAvatar, setCustomAvatar] = useState<string | null>(loadCustomAvatar);
  const [customPhotos, setCustomPhotos] = useState<CustomAanyaPhoto[]>(loadCustomPhotos);
  const [scoreboard, setScoreboard] = useState<CoupleScoreboard>(loadCoupleScoreboard);
  const [photoNotice, setPhotoNotice] = useState<string | null>(null);

  const activeAvatarUrl = customAvatar || AANYA_PROFILE.avatarUrl;

  const [inputValue, setInputValue] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [presence, setPresence] = useState<PresenceStatus>('Online');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [extrasOpen, setExtrasOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [callOpen, setCallOpen] = useState(false);
  const [lightboxMessage, setLightboxMessage] = useState<ChatMessage | null>(null);
  const [sidebarConfirmClear, setSidebarConfirmClear] = useState(false);
  const [replyTarget, setReplyTarget] = useState<ReplyQuote | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  // Voice note recorder state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [voiceDraft, setVoiceDraft] = useState('');
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);

  const [lastFailedPayload, setLastFailedPayload] = useState<{
    text: string;
    requestPhoto: boolean;
    action?: SpecialAction;
    replyTo?: ReplyQuote;
  } | null>(null);

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const presenceTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const recorderRef = useRef<SpeechRecognitionInstance | null>(null);
  const recordingTimerRef = useRef<number | null>(null);
  const voiceDraftRef = useRef('');
  const recordingSecondsRef = useRef(0);
  const callHistoryRef = useRef<Array<{ sender: 'user' | 'aanya'; text: string }>>([]);
  const messagesRef = useRef<ChatMessage[]>(messages);
  messagesRef.current = messages;
  const scoreboardRef = useRef<CoupleScoreboard>(scoreboard);
  scoreboardRef.current = scoreboard;
  const startCoupleGameRef = useRef<
    ((kind: CoupleGameKind, options?: { bypassSending?: boolean }) => Promise<void>) | null
  >(null);
  const gameActionsRef = useRef<{
    onTicTacToeReset: (messageId: string) => void;
    onThisOrThatNext: (messageId: string) => void;
    onTruthOrDarePickMode: (messageId: string, mode: 'truth' | 'dare') => void;
    onQuizNext: (messageId: string) => void;
    onTwentyQuestionsNext: (messageId: string) => void;
    onRapidFireReplay: (messageId: string) => void;
    onShayariNext: (messageId: string) => void;
  } | null>(null);
  const chatSessionIdRef = useRef<string>(createId('chat'));
  const [callSessionId, setCallSessionId] = useState<string>('');
  const callSessionIdRef = useRef<string>('');
  const backfilledPhotoIdsRef = useRef<Set<string>>(new Set());
  const pendingActionRef = useRef<PendingAction | null>(null);
  const sendMessageRef = useRef<
    ((
      rawText: string,
      options?: {
        requestPhoto?: boolean;
        action?: SpecialAction;
        overrideReplyTo?: ReplyQuote;
        isVoiceNote?: boolean;
        voiceDuration?: number;
        skipAutoSpeak?: boolean;
        bypassSending?: boolean;
        skipTease?: boolean;
        silentUserTurn?: boolean;
      }
    ) => Promise<string | null>) | null
  >(null);
  const actionFollowupTimerRef = useRef<number | null>(null);

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem(STORAGE_KEYS.theme, isDark ? 'dark' : 'light');
    } catch {
      // Ignore
    }
  }, [isDark]);

  // Persist messages
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.messages, JSON.stringify(messages.slice(-150)));
    } catch {
      // Ignore
    }
  }, [messages]);

  // Persist sent photo IDs
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.sentPhotos, JSON.stringify(sentPhotoIds));
    } catch {
      // Ignore
    }
  }, [sentPhotoIds]);

  // Persist preferences
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.muted, String(isMuted));
    } catch {
      // Ignore
    }
  }, [isMuted]);

  useEffect(() => {
    if (mood !== 'secret') {
      lastRegularMoodRef.current = mood;
    }
    try {
      localStorage.setItem(STORAGE_KEYS.mood, mood);
    } catch {
      // Ignore
    }
  }, [mood]);

  const handleToggleChupke = useCallback(() => {
    setMood((prev) => (prev === 'secret' ? lastRegularMoodRef.current : 'secret'));
  }, []);

  useEffect(() => {
    adultModeRef.current = adultMode;
    try {
      localStorage.setItem(STORAGE_KEYS.adultMode, String(adultMode));
    } catch {
      // Ignore
    }
  }, [adultMode]);

  const handleToggleAdultMode = useCallback(() => {
    setAdultMode((prev) => {
      const next = !prev;
      adultModeRef.current = next;
      return next;
    });
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.userName, userName);
    } catch {
      // Ignore
    }
  }, [userName]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.memories, JSON.stringify(memories));
    } catch {
      // Ignore
    }
  }, [memories]);

  useEffect(() => {
    saveCoupleScoreboard(scoreboard);
  }, [scoreboard]);

  // Cleanup speech synthesis & voice recorder on unmount
  useEffect(() => {
    return () => {
      stopSpeaking();
      if (recordingTimerRef.current) window.clearInterval(recordingTimerRef.current);
      if (recorderRef.current) {
        try {
          recorderRef.current.abort();
        } catch {
          // Ignore
        }
      }
    };
  }, []);

  // Unlock Web Audio API on first user gesture
  useEffect(() => {
    const unlock = () => {
      unlockAudio();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // Gentle presence idle swap
  useEffect(() => {
    if (isSending) return;
    if (presenceTimerRef.current) window.clearTimeout(presenceTimerRef.current);
    setPresence('Online');
    presenceTimerRef.current = window.setTimeout(() => {
      setPresence('Last seen just now');
    }, 45_000);
    return () => {
      if (presenceTimerRef.current) window.clearTimeout(presenceTimerRef.current);
    };
  }, [messages.length, isSending]);

  // Auto-scroll smoothly when new messages or typing state change
  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, isSending]);

  // Auto-size textarea cleanly (single-line centered at 42px, expands up to ~4 lines)
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const minHeight = 42;
    const maxHeight = 112;
    el.style.height = 'auto';
    const nextHeight = Math.min(Math.max(el.scrollHeight, minHeight), maxHeight);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [inputValue]);

  const sharedPhotos = useMemo(
    () => messages.filter((m) => m.sender === 'aanya' && Boolean(m.imageUrl) && !m.isViewOnce),
    [messages]
  );

  const lastMessage = messages[messages.length - 1];
  const currentMoodMeta =
    MOOD_OPTIONS.find((m) => m.id === mood) ?? MOOD_OPTIONS[0];

  const statusSlides = useMemo<StatusSlide[]>(() => {
    const publicPhotos = customPhotos.filter((p) => p.category !== 'private');
    if (publicPhotos.length === 0) return AANYA_STATUS_SLIDES;
    return publicPhotos.map((photo) => ({
      id: photo.id,
      imageUrl: photo.dataUrl,
      caption:
        photo.statusCaption ||
        (photo.label ? `${photo.label} vibes ✨🤍` : 'Aaj bas tumhari yaad aur yeh moment ✨🤍'),
      timeLabel: formatStatusTime(photo.addedAt),
    }));
  }, [customPhotos]);

  // Backfill vision descriptions & status captions for any saved custom photos missing them
  useEffect(() => {
    const pending = customPhotos.filter(
      (p) =>
        (!p.aiDescription || (p.category !== 'private' && !p.statusCaption)) &&
        !backfilledPhotoIdsRef.current.has(p.id)
    );
    if (pending.length === 0) return;

    let cancelled = false;
    pending.forEach((p) => backfilledPhotoIdsRef.current.add(p.id));

    void (async () => {
      const updates = new Map<string, { aiDescription?: string; statusCaption?: string }>();
      for (const item of pending) {
        if (cancelled) return;
        const result = await analyzeCustomPhoto(item.dataUrl, item.label, mood, userName);
        if (result.aiDescription || result.statusCaption) {
          updates.set(item.id, result);
        }
      }
      if (cancelled || updates.size === 0) return;
      setCustomPhotos((prev) => {
        const next = prev.map((photo) => {
          const patch = updates.get(photo.id);
          if (!patch) return photo;
          return {
            ...photo,
            aiDescription: photo.aiDescription || patch.aiDescription,
            statusCaption: photo.statusCaption || patch.statusCaption,
          };
        });
        saveCustomPhotos(next);
        return next;
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [customPhotos, mood, userName]);

  const handleOpenStatus = useCallback(() => {
    setStatusOpen(true);
    setStatusSeen(true);
    try {
      localStorage.setItem(STORAGE_KEYS.statusSeen, 'true');
    } catch {
      // Ignore
    }
  }, []);

  const handleUpdateAvatar = useCallback((dataUrl: string | null): boolean => {
    const saved = saveCustomAvatar(dataUrl);
    if (!saved) {
      setPhotoNotice('Browser storage is full—try removing an older photo first.');
      return false;
    }
    setPhotoNotice(null);
    setCustomAvatar(dataUrl);
    return true;
  }, []);

  const handleAddCustomPhotos = useCallback(
    (photos: CustomAanyaPhoto[]): boolean => {
      if (photos.length === 0) return true;
      const next = [...photos, ...customPhotos].slice(0, MAX_CUSTOM_PHOTOS);
      const saved = saveCustomPhotos(next);
      if (!saved) {
        setPhotoNotice('Browser storage is full—try removing an older photo first.');
        return false;
      }
      photos.forEach((p) => backfilledPhotoIdsRef.current.add(p.id));
      setPhotoNotice(null);
      setCustomPhotos(next);
      setStatusSeen(false);
      try {
        localStorage.removeItem(STORAGE_KEYS.statusSeen);
      } catch {
        // Ignore
      }
      return true;
    },
    [customPhotos]
  );

  const handleUpdateCustomPhoto = useCallback(
    (id: string, patch: Partial<CustomAanyaPhoto>): boolean => {
      const next = customPhotos.map((p) => (p.id === id ? { ...p, ...patch } : p));
      const saved = saveCustomPhotos(next);
      if (!saved) {
        setPhotoNotice('Browser storage is full—try removing an older photo first.');
        return false;
      }
      if (patch.category === 'private' && customAvatar) {
        const updated = next.find((p) => p.id === id);
        if (updated && customAvatar === updated.dataUrl) {
          saveCustomAvatar(null);
          setCustomAvatar(null);
        }
      }
      setPhotoNotice(null);
      setCustomPhotos(next);
      return true;
    },
    [customAvatar, customPhotos]
  );

  const handleRemoveCustomPhoto = useCallback(
    (id: string) => {
      const removed = customPhotos.find((p) => p.id === id);
      const next = customPhotos.filter((p) => p.id !== id);
      saveCustomPhotos(next);
      setCustomPhotos(next);
      setSentPhotoIds((prev) => prev.filter((photoId) => photoId !== id));
      if (removed && customAvatar === removed.dataUrl) {
        saveCustomAvatar(null);
        setCustomAvatar(null);
      }
      setPhotoNotice(null);
    },
    [customAvatar, customPhotos]
  );

  const handleToggleSpeak = useCallback(
    (msg: ChatMessage) => {
      if (speakingId === msg.id) {
        stopSpeaking();
        setSpeakingId(null);
        return;
      }
      setSpeakingId(msg.id);
      speakAsAanya(msg.text, {
        muted: false,
        mood,
        sessionId: chatSessionIdRef.current,
        onEnd: () => setSpeakingId(null),
      });
    },
    [mood, speakingId]
  );

  const handleReact = useCallback((messageId: string, emoji: string) => {
    unlockAudio();
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? { ...m, reaction: m.reaction === emoji ? undefined : emoji }
          : m
      )
    );
  }, []);

  const handleStartReply = useCallback((msg: ChatMessage) => {
    setReplyTarget({
      id: msg.id,
      sender: msg.sender,
      text: msg.text || (msg.isViewOnce ? 'View-once photo' : msg.imageUrl ? 'Photo' : 'Message'),
    });
    inputRef.current?.focus();
  }, []);

  const handleOpenImage = useCallback((msg: ChatMessage) => {
    if (msg.isViewOnce) {
      if (msg.viewOnceOpened || !msg.imageUrl) return;
      setLightboxMessage(msg);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id
            ? { ...m, viewOnceOpened: true, imageUrl: undefined }
            : m
        )
      );
      return;
    }
    setLightboxMessage(msg);
  }, []);

  const handleJumpToMessage = useCallback((messageId: string) => {
    const el = document.getElementById(`msg-${messageId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedId(messageId);
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedId(null);
    }, 950);
  }, []);

  const openVoiceCall = useCallback(() => {
    unlockAudio();
    unlockSpeechAudio();
    stopSpeaking();
    setSpeakingId(null);
    const nextCallSessionId = createId('call');
    callSessionIdRef.current = nextCallSessionId;
    setCallSessionId(nextCallSessionId);
    setCallOpen(true);
  }, []);

  const triggerPromisedAction = useCallback(
    (pending: PendingAction, opts?: { skipTease?: boolean; delayMs?: number }) => {
      if (actionFollowupTimerRef.current) {
        window.clearTimeout(actionFollowupTimerRef.current);
        actionFollowupTimerRef.current = null;
      }

      if (!opts?.skipTease) {
        const teaseText = pickTeaseMessage(pending.type, mood);
        const teaseMsg: ChatMessage = {
          id: createId('aanya'),
          sender: 'aanya',
          text: teaseText,
          timestamp: Date.now(),
          status: 'read',
        };
        setMessages((prev) => [...prev.filter((m) => !m.isError), teaseMsg]);
        playReceiveChime(isMuted);
      }

      const delayMs = opts?.delayMs ?? 780;
      actionFollowupTimerRef.current = window.setTimeout(() => {
        actionFollowupTimerRef.current = null;
        if (pending.type === 'photo') {
          void sendMessageRef.current?.('Ek pyaari si selfie bhejo na 📸', {
            requestPhoto: true,
            bypassSending: true,
            skipTease: true,
            silentUserTurn: true,
          });
        } else if (pending.type === 'voice') {
          void sendMessageRef.current?.('Apni voice note sunao na', {
            bypassSending: true,
            skipTease: true,
            silentUserTurn: true,
          });
        } else if (pending.type === 'call') {
          openVoiceCall();
        } else if (pending.type === 'game') {
          const desiredKind: CoupleGameKind = pending.gameKind ?? 'tictactoe';
          const list = messagesRef.current;
          const targetMsg =
            (pending.targetMessageId
              ? list.find((m) => m.id === pending.targetMessageId && m.game?.kind === desiredKind)
              : undefined) ??
            [...list].reverse().find((m) => m.game?.kind === desiredKind);
          const actions = gameActionsRef.current;

          if (targetMsg?.game && actions) {
            if (targetMsg.game.kind === 'tictactoe') {
              actions.onTicTacToeReset(targetMsg.id);
            } else if (targetMsg.game.kind === 'this_or_that') {
              actions.onThisOrThatNext(targetMsg.id);
            } else if (targetMsg.game.kind === 'truth_or_dare') {
              actions.onTruthOrDarePickMode(targetMsg.id, targetMsg.game.mode ?? 'truth');
            } else if (targetMsg.game.kind === 'quiz') {
              actions.onQuizNext(targetMsg.id);
            } else if (targetMsg.game.kind === 'twenty_questions') {
              actions.onTwentyQuestionsNext(targetMsg.id);
            } else if (targetMsg.game.kind === 'rapid_fire') {
              actions.onRapidFireReplay(targetMsg.id);
            } else if (targetMsg.game.kind === 'complete_shayari') {
              actions.onShayariNext(targetMsg.id);
            }
            handleJumpToMessage(targetMsg.id);
          } else {
            void startCoupleGameRef.current?.(desiredKind, {
              bypassSending: true,
            });
          }
        }
      }, delayMs);
    },
    [handleJumpToMessage, isMuted, mood, openVoiceCall]
  );

  const sendMessage = useCallback(
    async (
      rawText: string,
      options?: {
        requestPhoto?: boolean;
        action?: SpecialAction;
        overrideReplyTo?: ReplyQuote;
        isVoiceNote?: boolean;
        voiceDuration?: number;
        skipAutoSpeak?: boolean;
        bypassSending?: boolean;
        skipTease?: boolean;
        silentUserTurn?: boolean;
      }
    ): Promise<string | null> => {
      const requestPhoto = Boolean(options?.requestPhoto);
      const action = options?.action;
      const isVoiceNote = Boolean(options?.isVoiceNote);
      const voiceDuration = options?.voiceDuration;
      const bypassSending = Boolean(options?.bypassSending);
      const skipTease = Boolean(options?.skipTease);
      const silentUserTurn = Boolean(options?.silentUserTurn);
      const activeReply = options?.overrideReplyTo ?? replyTarget ?? undefined;
      const trimmed = rawText.trim();
      if ((!trimmed && !requestPhoto && !action) || (isSending && !bypassSending)) return null;

      unlockAudio();
      if (!silentUserTurn) {
        playSendPop(isMuted);
      }
      setEmojiOpen(false);
      setExtrasOpen(false);
      setVoiceNotice(null);
      setLastFailedPayload(null);

      const userText = trimmed || 'Ek pyaari si selfie bhejo na 📸';

      // Handle user confirming a previously promised action or making a direct photo/call/voice request:
      // send one teasing line first, then execute the real action automatically.
      if (!requestPhoto && !action && !isVoiceNote && !skipTease && !bypassSending) {
        const recentHistory = messagesRef.current.filter((m) => !m.isError);
        const recentGameMsg = [...recentHistory].reverse().find((m) => Boolean(m.game));
        const historyEntries = scoreboardRef.current.gameHistory ?? [];
        const fallbackGameKind =
          recentGameMsg?.game?.kind ??
          (historyEntries.length > 0 ? historyEntries[historyEntries.length - 1].kind : null);

        const pending =
          pendingActionRef.current ??
          detectPendingActionFromMessages(recentHistory, fallbackGameKind);
        const confirmedPending =
          pending && isUserConfirmingPendingAction(userText, pending.type) ? pending : null;
        const directRequest = confirmedPending ? null : detectUserDirectActionRequest(userText);

        if (confirmedPending || directRequest) {
          const userMsgId = createId('user');
          const userMessage: ChatMessage = {
            id: userMsgId,
            sender: 'user',
            text: userText,
            timestamp: Date.now(),
            status: 'read',
            replyTo: activeReply,
          };
          setMessages((prev) => [...prev.filter((m) => !m.isError), userMessage]);
          setInputValue('');
          setReplyTarget(null);
          pendingActionRef.current = null;

          const targetAction: PendingAction =
            confirmedPending ?? { type: directRequest! };
          window.setTimeout(() => {
            triggerPromisedAction(targetAction, { skipTease: false, delayMs: 820 });
          }, 260);
          return null;
        }
      }

      const userMsgId = createId('user');
      const userMessage: ChatMessage = {
        id: userMsgId,
        sender: 'user',
        text: userText,
        timestamp: Date.now(),
        status: 'sent',
        replyTo: activeReply,
        isVoiceNote,
        voiceDuration,
      };

      const cleanHistory = messagesRef.current.filter((m) => !m.isError);
      const nextHistoryForApi = [...cleanHistory, userMessage];

      if (!silentUserTurn) {
        setMessages((prev) => [...prev.filter((m) => !m.isError), userMessage]);
        setInputValue('');
        setReplyTarget(null);
      }
      setIsSending(true);

      if (requestPhoto) setPresence('Sending a photo...');
      else if (action === 'shayari') setPresence('Writing shayari...');
      else if (action === 'song') setPresence('Picking a song...');
      else setPresence('Typing...');

      const deliveredTimer = window.setTimeout(() => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === userMsgId && m.status === 'sent' ? { ...m, status: 'delivered' } : m
          )
        );
      }, 280);

      const readTimer = window.setTimeout(() => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === userMsgId && (m.status === 'sent' || m.status === 'delivered')
              ? { ...m, status: 'read' }
              : m
          )
        );
      }, 650);

      try {
        const now = new Date();
        const timeZone =
          typeof Intl !== 'undefined'
            ? Intl.DateTimeFormat().resolvedOptions().timeZone
            : undefined;
        const localTime = now.toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit',
        });
        const localDate = now.toLocaleDateString([], {
          weekday: 'long',
          month: 'long',
          day: 'numeric',
        });

        const quickFacts = extractQuickMemoriesFromText(userText);
        const memoriesForTurn =
          quickFacts.length > 0 ? mergeMemories(memories, quickFacts) : memories;
        if (quickFacts.length > 0) {
          setMemories((prev) => mergeMemories(prev, quickFacts));
        }

        const gameContext = buildGameChatContext(
          scoreboardRef.current,
          nextHistoryForApi,
          null
        );

        const apiPayload = {
          messages: nextHistoryForApi.slice(-36).map((m) => ({
            sender: m.sender,
            text: m.text,
            hasImage: Boolean(m.imageUrl),
            replyToText: m.replyTo?.text,
          })),
          requestPhoto,
          sentPhotoIds,
          customPhotos: customPhotos.map(({ id, label, category, keywords, aiDescription }) => ({
            id,
            label,
            category: category === 'private' ? 'private' : 'selfie',
            keywords,
            aiDescription,
          })),
          mood,
          adultMode: adultModeRef.current,
          userName: userName.trim(),
          memories: memoriesForTurn,
          action,
          sessionId: chatSessionIdRef.current,
          localHour: now.getHours(),
          localTime,
          localDate,
          timeZone,
          gameContext,
        };

        const response = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(apiPayload),
        });

        const data = (await response.json()) as Partial<ChatApiResponse> & {
          error?: string;
        };

        if (!response.ok) {
          throw new Error(data.error || 'Could not reach Aanya right now.');
        }

        if (Array.isArray(data.memoryUpdates) && data.memoryUpdates.length > 0) {
          const updates = data.memoryUpdates;
          setMemories((prev) => mergeMemories(prev, updates));
        }

        if (data.imageId) {
          setSentPhotoIds((prev) =>
            prev.includes(data.imageId!) ? prev : [...prev, data.imageId!]
          );
        }

        const resolvedImageUrl =
          data.isCustomPhoto && data.imageId
            ? (customPhotos.find((p) => p.id === data.imageId)?.dataUrl ?? data.imageUrl)
            : data.imageUrl;

        const finalReplyText = data.reply || 'Hmm, suno na... kuch kehna tha tumse 🙈';
        const replyIsVoiceNote = Boolean(data.isVoiceNote);
        const estimatedDuration = replyIsVoiceNote
          ? Math.max(3, Math.round(finalReplyText.trim().split(/\s+/).length / 2.3))
          : undefined;

        const replyMessage: ChatMessage = {
          id: createId('aanya'),
          sender: 'aanya',
          text: finalReplyText,
          timestamp: Date.now(),
          status: 'read',
          imageUrl: resolvedImageUrl,
          imageId: data.imageId,
          imageAlt: data.imageAlt,
          isViewOnce: Boolean(data.isPrivatePhoto) || undefined,
          viewOnceOpened: data.isPrivatePhoto ? false : undefined,
          song: data.song,
          actionTag: data.actionTag,
          isVoiceNote: replyIsVoiceNote,
          voiceDuration: estimatedDuration,
        };

        window.clearTimeout(deliveredTimer);
        window.clearTimeout(readTimer);

        setMessages((prev) => [
          ...prev.map((m) =>
            !silentUserTurn && m.id === userMsgId ? { ...m, status: 'read' as const } : m
          ),
          replyMessage,
        ]);
        playReceiveChime(isMuted);

        // Auto-open game card or follow through on Aanya's own promises (photo, voice, call, rematch)
        let launchedGameOnTurn = false;
        const recentGameMsg = [...cleanHistory].reverse().find((m) => Boolean(m.game));
        const historyEntries = scoreboardRef.current.gameHistory ?? [];
        const lastGameKind =
          recentGameMsg?.game?.kind ??
          (historyEntries.length > 0 ? historyEntries[historyEntries.length - 1].kind : null);

        if (!requestPhoto && !action && !isVoiceNote && mood !== 'secret') {
          const prevAanyaMsg = [...cleanHistory].reverse().find((m) => m.sender === 'aanya');
          const detectedKind = detectGameLaunchIntent({
            userText,
            lastAanyaText: `${prevAanyaMsg?.text ?? ''} ${replyMessage.text}`,
            recentMessages: cleanHistory,
            lastGameKind,
            gamesPlayed: scoreboardRef.current.gamesPlayed,
          });
          if (detectedKind) {
            launchedGameOnTurn = true;
            const activeUnfinishedMsg = [...cleanHistory]
              .reverse()
              .find((m) => {
                if (!m.game || m.game.kind !== detectedKind) return false;
                if (m.game.kind === 'tictactoe') return m.game.winner === null;
                if (m.game.kind === 'twenty_questions') return m.game.status === 'playing';
                if (m.game.kind === 'rapid_fire') return m.game.answers.length < m.game.questions.length;
                if (m.game.kind === 'complete_shayari') return !m.game.userLineTwo;
                if (m.game.kind === 'this_or_that') return m.game.userChoice === undefined;
                if (m.game.kind === 'quiz') return m.game.selectedIndex === undefined;
                return false;
              });
            if (activeUnfinishedMsg) {
              handleJumpToMessage(activeUnfinishedMsg.id);
            } else {
              window.setTimeout(() => {
                void startCoupleGameRef.current?.(detectedKind, { bypassSending: true });
              }, 260);
            }
          }
        }

        if (!requestPhoto && !action && !isVoiceNote && !skipTease && !resolvedImageUrl && !replyIsVoiceNote) {
          const promised = detectAanyaPromise(replyMessage.text, {
            userText,
            lastGameKind,
          });
          if (promised && !(launchedGameOnTurn && promised.type === 'game')) {
            if (promised.immediate) {
              triggerPromisedAction(promised, { skipTease: true, delayMs: 750 });
            } else {
              pendingActionRef.current = promised;
            }
          }
        }

        if ((isVoiceNote || replyIsVoiceNote) && !options?.skipAutoSpeak && !isMuted) {
          setSpeakingId(replyMessage.id);
          speakAsAanya(replyMessage.text, {
            muted: false,
            mood,
            sessionId: chatSessionIdRef.current,
            onEnd: () => setSpeakingId((cur) => (cur === replyMessage.id ? null : cur)),
          });
        }

        return replyMessage.text;
      } catch (err) {
        window.clearTimeout(deliveredTimer);
        window.clearTimeout(readTimer);
        const errorText =
          err instanceof Error
            ? err.message
            : 'Could not reach Aanya right now. Please try again.';

        setLastFailedPayload({ text: userText, requestPhoto, action, replyTo: activeReply });
        setMessages((prev) => [
          ...prev,
          {
            id: createId('err'),
            sender: 'aanya',
            text: errorText,
            timestamp: Date.now(),
            isError: true,
          },
        ]);
        return null;
      } finally {
        setIsSending(false);
        setPresence('Online');
        if (!callOpen) {
          inputRef.current?.focus();
        }
      }
    },
    [adultMode, callOpen, customPhotos, handleJumpToMessage, isMuted, isSending, memories, mood, replyTarget, sentPhotoIds, triggerPromisedAction, userName]
  );
  sendMessageRef.current = sendMessage;

  const stopVoiceRecorder = useCallback(() => {
    if (recordingTimerRef.current) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    const rec = recorderRef.current;
    recorderRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // Ignore
      }
    }
    setIsRecording(false);
  }, []);

  const handleStartRecording = useCallback(() => {
    if (isRecording || isSending) return;
    unlockAudio();
    stopSpeaking();
    setSpeakingId(null);
    setEmojiOpen(false);
    setExtrasOpen(false);
    setVoiceNotice(null);

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceNotice('Voice notes work best in Chrome, Edge, or Safari.');
      return;
    }

    voiceDraftRef.current = '';
    recordingSecondsRef.current = 0;
    setVoiceDraft('');
    setRecordingSeconds(0);

    try {
      const rec = new Ctor();
      rec.lang = 'en-IN';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onresult = (event) => {
        let full = '';
        for (let i = 0; i < event.results.length; i += 1) {
          full += `${event.results[i][0]?.transcript || ''} `;
        }
        const cleaned = full.replace(/\s+/g, ' ').trim();
        voiceDraftRef.current = cleaned;
        setVoiceDraft(cleaned);
      };

      rec.onerror = (event) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          stopVoiceRecorder();
          setVoiceNotice('Microphone blocked. Allow mic permission to send voice notes.');
        }
      };

      rec.onend = () => {
        if (recordingTimerRef.current) {
          window.clearInterval(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }
      };

      recorderRef.current = rec;
      rec.start();
      setIsRecording(true);
      playSendPop(isMuted);

      recordingTimerRef.current = window.setInterval(() => {
        recordingSecondsRef.current += 1;
        setRecordingSeconds(recordingSecondsRef.current);
      }, 1000);
    } catch {
      stopVoiceRecorder();
      setVoiceNotice('Could not access microphone right now.');
    }
  }, [isMuted, isRecording, isSending, stopVoiceRecorder]);

  const handleCancelRecording = useCallback(() => {
    stopVoiceRecorder();
    voiceDraftRef.current = '';
    recordingSecondsRef.current = 0;
    setVoiceDraft('');
    setRecordingSeconds(0);
  }, [stopVoiceRecorder]);

  const handleSendRecording = useCallback(() => {
    const spokenText = voiceDraftRef.current.trim();
    const duration = Math.max(1, recordingSecondsRef.current);
    stopVoiceRecorder();
    voiceDraftRef.current = '';
    recordingSecondsRef.current = 0;
    setVoiceDraft('');
    setRecordingSeconds(0);

    if (!spokenText) {
      setVoiceNotice('Didn’t catch any words—try speaking a little closer to the mic.');
      return;
    }

    void sendMessage(spokenText, {
      isVoiceNote: true,
      voiceDuration: duration,
    });
  }, [sendMessage, stopVoiceRecorder]);

  const handleVoiceCallTurn = useCallback(
    async (
      spokenText: string,
      moodOverride: AanyaMood
    ): Promise<{ reply?: string; error?: string }> => {
      const trimmed = spokenText.trim();
      if (!trimmed) return { error: 'Didn’t catch any words—try again.' };

      const quickFacts = extractQuickMemoriesFromText(trimmed);
      const memoriesForTurn =
        quickFacts.length > 0 ? mergeMemories(memories, quickFacts) : memories;
      if (quickFacts.length > 0) {
        setMemories((prev) => mergeMemories(prev, quickFacts));
      }

      const recentChatContext = messages
        .filter((m) => !m.isError)
        .slice(-10)
        .map((m) => ({
          sender: m.sender,
          text: m.text,
          hasImage: Boolean(m.imageUrl),
          replyToText: m.replyTo?.text,
        }));

      const nextCallHistory = [
        ...callHistoryRef.current.slice(-16),
        { sender: 'user' as const, text: trimmed },
      ];

      const now = new Date();
      const timeZone =
        typeof Intl !== 'undefined'
          ? Intl.DateTimeFormat().resolvedOptions().timeZone
          : undefined;

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 20_000);
      let response: Response;
      try {
        response = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: [...recentChatContext, ...nextCallHistory],
            mood: moodOverride,
            userName: userName.trim(),
            memories: memoriesForTurn,
            isVoiceCall: true,
            sessionId: callSessionIdRef.current || undefined,
            localHour: now.getHours(),
            localTime: now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
            localDate: now.toLocaleDateString([], {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
            }),
            timeZone,
          }),
          signal: controller.signal,
        });
      } catch {
        return { error: 'Reply timed out—try speaking again.' };
      } finally {
        window.clearTimeout(timeoutId);
      }

      const data = (await response.json()) as Partial<ChatApiResponse> & {
        error?: string;
      };

      if (!response.ok) {
        return { error: data.error || 'Could not reach Aanya right now.' };
      }
      if (!data.reply) {
        return { error: 'Aanya couldn’t reply right now—try again.' };
      }

      if (Array.isArray(data.memoryUpdates) && data.memoryUpdates.length > 0) {
        const updates = data.memoryUpdates;
        setMemories((prev) => mergeMemories(prev, updates));
      }

      // Keep voice call turns inside the call session only (never added to main chat)
      callHistoryRef.current = [
        ...nextCallHistory,
        { sender: 'aanya' as const, text: data.reply },
      ].slice(-18);

      return { reply: data.reply };
    },
    [memories, messages, userName]
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(inputValue);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage(inputValue);
    }
  };

  const handleEmojiSelect = (emoji: string) => {
    setInputValue((prev) => prev + emoji);
    inputRef.current?.focus();
  };

  const handleFunAction = (actionId: SpecialAction, promptText: string) => {
    void sendMessage(promptText, { action: actionId });
  };

  const awardScoreboard = useCallback(
    (update: {
      youWin?: number;
      aanyaWin?: number;
      played?: number;
      lovePoints?: number;
      streakResult?: 'hit' | 'miss' | 'keep';
      historyEntry?: {
        kind: CoupleGameKind;
        outcome: 'you_won' | 'aanya_won' | 'draw' | 'played';
        summary: string;
      };
    }) => {
      setScoreboard((prev) => {
        const nextStreak =
          update.streakResult === 'hit'
            ? prev.currentStreak + 1
            : update.streakResult === 'miss'
              ? 0
              : prev.currentStreak;
        const prevHistory = prev.gameHistory ?? [];
        const nextHistory = update.historyEntry
          ? [
              ...prevHistory,
              {
                kind: update.historyEntry.kind,
                label: getGameDisplayName(update.historyEntry.kind),
                outcome: update.historyEntry.outcome,
                summary: update.historyEntry.summary.slice(0, 120),
                at: Date.now(),
              },
            ].slice(-12)
          : prevHistory;
        return {
          youWins: prev.youWins + (update.youWin ?? 0),
          aanyaWins: prev.aanyaWins + (update.aanyaWin ?? 0),
          gamesPlayed: prev.gamesPlayed + (update.played ?? 0),
          lovePoints: prev.lovePoints + (update.lovePoints ?? 0),
          currentStreak: nextStreak,
          bestStreak: Math.max(prev.bestStreak, nextStreak),
          gameHistory: nextHistory,
        };
      });
    },
    []
  );

  const handleResetScoreboard = useCallback(() => {
    setScoreboard(DEFAULT_COUPLE_SCOREBOARD);
  }, []);

  const getRecentGamePrompts = useCallback((): string[] => {
    return messagesRef.current
      .map((m) => {
        if (!m.game) return '';
        if (m.game.kind === 'this_or_that' || m.game.kind === 'quiz') return m.game.question;
        if (m.game.kind === 'truth_or_dare') return m.game.prompt || '';
        if (m.game.kind === 'twenty_questions') return m.game.secretItem;
        if (m.game.kind === 'rapid_fire') return m.game.questions.map((q) => q.question).join(' | ');
        if (m.game.kind === 'complete_shayari') return m.game.lineOne;
        return '';
      })
      .filter(Boolean)
      .slice(-8);
  }, []);

  const handleStartCoupleGame = useCallback(
    async (kind: CoupleGameKind, options?: { bypassSending?: boolean }) => {
      if (isSending && !options?.bypassSending) return;
      unlockAudio();
      setExtrasOpen(false);
      setEmojiOpen(false);
      playSendPop(isMuted);

      if (kind === 'tictactoe') {
        const gameMessage: ChatMessage = {
          id: createId('game'),
          sender: 'aanya',
          text: 'Chalo Heart vs Kiss khelte hain! Pehli chaal tumhari ❤️',
          timestamp: Date.now(),
          status: 'read',
          game: {
            kind: 'tictactoe',
            board: Array(9).fill(null),
            turn: 'user',
            winner: null,
            userScore: 0,
            aanyaScore: 0,
          },
        };
        setMessages((prev) => [...prev.filter((m) => !m.isError), gameMessage]);
        playReceiveChime(isMuted);
        return;
      }

      if (kind === 'truth_or_dare') {
        const gameMessage: ChatMessage = {
          id: createId('game'),
          sender: 'aanya',
          text: 'Truth or Dare khelte hain! Truth chuno ya Dare? 🙈',
          timestamp: Date.now(),
          status: 'read',
          game: {
            kind: 'truth_or_dare',
          },
        };
        setMessages((prev) => [...prev.filter((m) => !m.isError), gameMessage]);
        playReceiveChime(isMuted);
        return;
      }

      setIsSending(true);
      setPresence('Typing...');
      try {
        const recentPrompts = getRecentGamePrompts();
        if (kind === 'this_or_that') {
          const game = await fetchThisOrThatRound({
            mood,
            userName: userName.trim(),
            memories,
            recentPrompts,
            sessionId: chatSessionIdRef.current,
          });
          const gameMessage: ChatMessage = {
            id: createId('game'),
            sender: 'aanya',
            text: 'Chalo dekhte hain humari pasand kitni milti hai 👀✨',
            timestamp: Date.now(),
            status: 'read',
            game,
          };
          setMessages((prev) => [...prev.filter((m) => !m.isError), gameMessage]);
          playReceiveChime(isMuted);
        } else if (kind === 'twenty_questions') {
          const game = await fetchTwentyQuestionsStart({
            mood,
            userName: userName.trim(),
            memories,
            recentPrompts,
            sessionId: chatSessionIdRef.current,
          });
          const gameMessage: ChatMessage = {
            id: createId('game'),
            sender: 'aanya',
            text: 'Maine ek secret cheez sochi hai 🔮 20 questions mein guess karo!',
            timestamp: Date.now(),
            status: 'read',
            game,
          };
          setMessages((prev) => [...prev.filter((m) => !m.isError), gameMessage]);
          playReceiveChime(isMuted);
        } else if (kind === 'rapid_fire') {
          const game = await fetchRapidFireRound({
            mood,
            userName: userName.trim(),
            memories,
            recentPrompts,
            sessionId: chatSessionIdRef.current,
          });
          const gameMessage: ChatMessage = {
            id: createId('game'),
            sender: 'aanya',
            text: 'Rapid-Fire time ⚡ Dekhte hain humari compatibility kitne % hai!',
            timestamp: Date.now(),
            status: 'read',
            game,
          };
          setMessages((prev) => [...prev.filter((m) => !m.isError), gameMessage]);
          playReceiveChime(isMuted);
        } else if (kind === 'complete_shayari') {
          const game = await fetchShayariStart({
            mood,
            userName: userName.trim(),
            memories,
            recentPrompts,
            sessionId: chatSessionIdRef.current,
          });
          const gameMessage: ChatMessage = {
            id: createId('game'),
            sender: 'aanya',
            text: 'Ek adhoori shayari likhi hai... doosri line tum poori karo 🪶❤️',
            timestamp: Date.now(),
            status: 'read',
            game,
          };
          setMessages((prev) => [...prev.filter((m) => !m.isError), gameMessage]);
          playReceiveChime(isMuted);
        } else {
          const game = await fetchQuizRound({
            mood,
            userName: userName.trim(),
            memories,
            recentPrompts,
            sessionId: chatSessionIdRef.current,
            streak: 0,
            totalPlayed: 0,
          });
          const gameMessage: ChatMessage = {
            id: createId('game'),
            sender: 'aanya',
            text: 'Dekhte hain tum mujhe kitna jaante ho ☕🤍',
            timestamp: Date.now(),
            status: 'read',
            game,
          };
          setMessages((prev) => [...prev.filter((m) => !m.isError), gameMessage]);
          playReceiveChime(isMuted);
        }
      } catch {
        // Fallback already handled inside /api/game; ignore transient UI failure
      } finally {
        setIsSending(false);
        setPresence('Online');
      }
    },
    [getRecentGamePrompts, isMuted, isSending, memories, mood, userName]
  );

  startCoupleGameRef.current = handleStartCoupleGame;

  // Drive Aanya's Tic-Tac-Toe move reliably whenever any board is waiting on Aanya (even after reload)
  useEffect(() => {
    const pendingGameMsg = messages.find(
      (msg) =>
        msg.game?.kind === 'tictactoe' &&
        msg.game.winner === null &&
        msg.game.turn === 'aanya'
    );
    if (!pendingGameMsg) return;

    const timer = window.setTimeout(() => {
      const current = messagesRef.current.find((m) => m.id === pendingGameMsg.id);
      if (!current || current.game?.kind !== 'tictactoe') return;
      const g = current.game;
      if (g.winner !== null || g.turn !== 'aanya') return;
      const moveIdx = pickAanyaTicTacToeMove(g.board);
      if (moveIdx === -1) return;
      const nextBoard = [...g.board];
      nextBoard[moveIdx] = 'aanya';
      const check = evaluateTicTacToe(nextBoard);
      const nextAanyaScore = check.winner === 'aanya' ? g.aanyaScore + 1 : g.aanyaScore;

      setMessages((prev) =>
        prev.map((msg) => {
          if (msg.id !== pendingGameMsg.id || msg.game?.kind !== 'tictactoe') return msg;
          if (msg.game.winner !== null || msg.game.turn !== 'aanya') return msg;
          return {
            ...msg,
            game: {
              ...msg.game,
              board: nextBoard,
              turn: 'user',
              winner: check.winner,
              winningLine: check.winningLine,
              verdictText: check.winner ? pickVerdict(check.winner) : undefined,
              aanyaScore: nextAanyaScore,
            },
          };
        })
      );

      if (check.winner === 'aanya') {
        awardScoreboard({
          aanyaWin: 1,
          played: 1,
          lovePoints: 5,
          streakResult: 'miss',
          historyEntry: {
            kind: 'tictactoe',
            outcome: 'aanya_won',
            summary: 'Heart vs Kiss: Aanya won',
          },
        });
      } else if (check.winner === 'draw') {
        awardScoreboard({
          played: 1,
          lovePoints: 5,
          streakResult: 'keep',
          historyEntry: {
            kind: 'tictactoe',
            outcome: 'draw',
            summary: 'Heart vs Kiss: Draw',
          },
        });
      }
      playReceiveChime(isMuted);
    }, 420);

    return () => window.clearTimeout(timer);
  }, [awardScoreboard, isMuted, messages]);

  const gameActions = useMemo<GameInteractionCallbacks>(
    () => ({
      onTicTacToeMove: (messageId, cellIndex) => {
        unlockAudio();
        const existing = messagesRef.current.find((m) => m.id === messageId);
        if (!existing || existing.game?.kind !== 'tictactoe') return;
        const g = existing.game;
        if (g.winner !== null || g.turn !== 'user' || g.board[cellIndex] !== null) return;

        const nextBoard = [...g.board];
        nextBoard[cellIndex] = 'user';
        const check = evaluateTicTacToe(nextBoard);
        const nextUserScore = check.winner === 'user' ? g.userScore + 1 : g.userScore;

        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.id !== messageId || msg.game?.kind !== 'tictactoe') return msg;
            if (
              msg.game.winner !== null ||
              msg.game.turn !== 'user' ||
              msg.game.board[cellIndex] !== null
            ) {
              return msg;
            }
            if (check.winner) {
              return {
                ...msg,
                game: {
                  ...msg.game,
                  board: nextBoard,
                  turn: 'user',
                  winner: check.winner,
                  winningLine: check.winningLine,
                  verdictText: pickVerdict(check.winner),
                  userScore: nextUserScore,
                },
              };
            }
            return {
              ...msg,
              game: {
                ...msg.game,
                board: nextBoard,
                turn: 'aanya',
              },
            };
          })
        );

        if (check.winner === 'user') {
          awardScoreboard({
            youWin: 1,
            played: 1,
            lovePoints: 15,
            streakResult: 'hit',
            historyEntry: {
              kind: 'tictactoe',
              outcome: 'you_won',
              summary: 'Heart vs Kiss: Partner won (Aanya lost)',
            },
          });
        } else if (check.winner === 'draw') {
          awardScoreboard({
            played: 1,
            lovePoints: 5,
            streakResult: 'keep',
            historyEntry: {
              kind: 'tictactoe',
              outcome: 'draw',
              summary: 'Heart vs Kiss: Draw',
            },
          });
        }
        playSendPop(isMuted);
      },

      onTicTacToeReset: (messageId) => {
        unlockAudio();
        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.id !== messageId || msg.game?.kind !== 'tictactoe') return msg;
            return {
              ...msg,
              game: {
                ...msg.game,
                board: Array(9).fill(null),
                turn: 'user',
                winner: null,
                winningLine: undefined,
                verdictText: undefined,
              },
            };
          })
        );
      },

      onThisOrThatPick: (messageId, choice) => {
        unlockAudio();
        const existing = messagesRef.current.find((m) => m.id === messageId);
        if (!existing || existing.game?.kind !== 'this_or_that') return;
        if (existing.game.userChoice !== undefined) return;
        const isMatch = choice === existing.game.aanyaChoice;

        playSendPop(isMuted);
        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.id !== messageId || msg.game?.kind !== 'this_or_that') return msg;
            if (msg.game.userChoice !== undefined) return msg;
            return {
              ...msg,
              game: {
                ...msg.game,
                userChoice: choice,
              },
            };
          })
        );
        awardScoreboard({
          played: 1,
          lovePoints: isMatch ? 12 : 6,
          streakResult: isMatch ? 'hit' : 'miss',
          historyEntry: {
            kind: 'this_or_that',
            outcome: 'played',
            summary: isMatch
              ? 'Couple Poll: Matched picks together'
              : 'Couple Poll: Different picks',
          },
        });
      },

      onThisOrThatNext: (messageId) => {
        unlockAudio();
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === messageId && msg.game?.kind === 'this_or_that'
              ? { ...msg, game: { ...msg.game, isLoadingNext: true } }
              : msg
          )
        );
        void fetchThisOrThatRound({
          mood,
          userName: userName.trim(),
          memories,
          recentPrompts: getRecentGamePrompts(),
          sessionId: chatSessionIdRef.current,
        })
          .then((nextGame) => {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId && msg.game?.kind === 'this_or_that'
                  ? { ...msg, game: nextGame }
                  : msg
              )
            );
            playReceiveChime(isMuted);
          })
          .catch(() => {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId && msg.game?.kind === 'this_or_that'
                  ? { ...msg, game: { ...msg.game, isLoadingNext: false } }
                  : msg
              )
            );
          });
      },

      onTruthOrDarePickMode: (messageId, mode) => {
        unlockAudio();
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === messageId && msg.game?.kind === 'truth_or_dare'
              ? { ...msg, game: { ...msg.game, mode, isLoading: true, answered: false } }
              : msg
          )
        );
        void fetchTruthOrDarePrompt({
          choice: mode,
          mood,
          userName: userName.trim(),
          memories,
          recentPrompts: getRecentGamePrompts(),
          sessionId: chatSessionIdRef.current,
        })
          .then((res) => {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId && msg.game?.kind === 'truth_or_dare'
                  ? {
                      ...msg,
                      game: {
                        kind: 'truth_or_dare',
                        mode,
                        prompt: res.prompt,
                        aanyaTease: res.aanyaTease,
                        isLoading: false,
                      },
                    }
                  : msg
              )
            );
            playReceiveChime(isMuted);
          })
          .catch(() => {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId && msg.game?.kind === 'truth_or_dare'
                  ? { ...msg, game: { ...msg.game, isLoading: false } }
                  : msg
              )
            );
          });
      },

      onTruthOrDareAnswerInChat: (messageId, prompt, mode) => {
        const existing = messagesRef.current.find((m) => m.id === messageId);
        if (existing?.game?.kind === 'truth_or_dare' && !existing.game.answered) {
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === messageId && msg.game?.kind === 'truth_or_dare'
                ? { ...msg, game: { ...msg.game, answered: true } }
                : msg
            )
          );
          awardScoreboard({
            played: 1,
            lovePoints: 10,
            streakResult: 'hit',
            historyEntry: {
              kind: 'truth_or_dare',
              outcome: 'played',
              summary: `Truth or Dare: Played a ${mode} round`,
            },
          });
        }
        setReplyTarget({
          id: messageId,
          sender: 'aanya',
          text: `${mode === 'dare' ? 'Dare' : 'Truth'}: ${prompt}`,
        });
        inputRef.current?.focus();
      },

      onQuizSelect: (messageId, optionIndex) => {
        unlockAudio();
        const existing = messagesRef.current.find((m) => m.id === messageId);
        if (!existing || existing.game?.kind !== 'quiz') return;
        if (existing.game.selectedIndex !== undefined) return;
        const isCorrect = optionIndex === existing.game.correctIndex;

        playSendPop(isMuted);
        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.id !== messageId || msg.game?.kind !== 'quiz') return msg;
            if (msg.game.selectedIndex !== undefined) return msg;
            return {
              ...msg,
              game: {
                ...msg.game,
                selectedIndex: optionIndex,
                streak: isCorrect ? msg.game.streak + 1 : msg.game.streak,
                totalPlayed: msg.game.totalPlayed + 1,
              },
            };
          })
        );
        awardScoreboard({
          youWin: isCorrect ? 1 : 0,
          aanyaWin: isCorrect ? 0 : 1,
          played: 1,
          lovePoints: isCorrect ? 15 : 5,
          streakResult: isCorrect ? 'hit' : 'miss',
          historyEntry: {
            kind: 'quiz',
            outcome: isCorrect ? 'you_won' : 'aanya_won',
            summary: isCorrect
              ? 'Love Quiz: Partner answered right and won'
              : 'Love Quiz: Partner guessed wrong (Aanya won)',
          },
        });
      },

      onQuizNext: (messageId) => {
        unlockAudio();
        const existing = messagesRef.current.find((m) => m.id === messageId);
        const currentStreak = existing?.game?.kind === 'quiz' ? existing.game.streak : 0;
        const currentTotal = existing?.game?.kind === 'quiz' ? existing.game.totalPlayed : 0;

        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === messageId && msg.game?.kind === 'quiz'
              ? { ...msg, game: { ...msg.game, isLoadingNext: true } }
              : msg
          )
        );
        void fetchQuizRound({
          mood,
          userName: userName.trim(),
          memories,
          recentPrompts: getRecentGamePrompts(),
          sessionId: chatSessionIdRef.current,
          streak: currentStreak,
          totalPlayed: currentTotal,
        })
          .then((nextGame) => {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId && msg.game?.kind === 'quiz'
                  ? { ...msg, game: nextGame }
                  : msg
              )
            );
            playReceiveChime(isMuted);
          })
          .catch(() => {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId && msg.game?.kind === 'quiz'
                  ? { ...msg, game: { ...msg.game, isLoadingNext: false } }
                  : msg
              )
            );
          });
      },

      onTwentyQuestionsAsk: (messageId, question) => {
        unlockAudio();
        const existing = messagesRef.current.find((m) => m.id === messageId);
        if (!existing || existing.game?.kind !== 'twenty_questions') return;
        const g = existing.game;
        if (g.status !== 'playing' || g.isLoading) return;

        playSendPop(isMuted);
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === messageId && msg.game?.kind === 'twenty_questions'
              ? { ...msg, game: { ...msg.game, isLoading: true } }
              : msg
          )
        );

        void fetchTwentyQuestionsAnswer({
          mood,
          userName: userName.trim(),
          memories,
          sessionId: chatSessionIdRef.current,
          secretItem: g.secretItem,
          category: g.category,
          question,
          questionsUsed: g.qaLog.length + 1,
          maxQuestions: g.maxQuestions,
        })
          .then((res) => {
            const nextCount = g.qaLog.length + 1;
            const nextStatus: 'playing' | 'won' | 'lost' = res.isCorrectGuess
              ? 'won'
              : nextCount >= g.maxQuestions
                ? 'lost'
                : 'playing';

            setMessages((prev) =>
              prev.map((msg) => {
                if (msg.id !== messageId || msg.game?.kind !== 'twenty_questions') return msg;
                return {
                  ...msg,
                  game: {
                    ...msg.game,
                    qaLog: [
                      ...msg.game.qaLog,
                      { question, answer: res.answer, isCorrect: res.isCorrectGuess },
                    ],
                    status: nextStatus,
                    verdictText:
                      nextStatus === 'playing'
                        ? undefined
                        : res.verdictText ||
                          (nextStatus === 'won'
                            ? `Bilkul sahi! "${msg.game.secretItem}" hi socha tha maine 🎉❤️`
                            : `20 questions ho gaye! Answer tha "${msg.game.secretItem}" 😉`),
                    isLoading: false,
                  },
                };
              })
            );

            if (nextStatus === 'won') {
              awardScoreboard({
                youWin: 1,
                played: 1,
                lovePoints: 25,
                streakResult: 'hit',
                historyEntry: {
                  kind: 'twenty_questions',
                  outcome: 'you_won',
                  summary: '20 Questions: Partner guessed right and won',
                },
              });
            } else if (nextStatus === 'lost') {
              awardScoreboard({
                aanyaWin: 1,
                played: 1,
                lovePoints: 8,
                streakResult: 'miss',
                historyEntry: {
                  kind: 'twenty_questions',
                  outcome: 'aanya_won',
                  summary: '20 Questions: Aanya won (partner ran out of guesses)',
                },
              });
            }
            playReceiveChime(isMuted);
          })
          .catch(() => {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId && msg.game?.kind === 'twenty_questions'
                  ? { ...msg, game: { ...msg.game, isLoading: false } }
                  : msg
              )
            );
          });
      },

      onTwentyQuestionsGiveUp: (messageId) => {
        unlockAudio();
        const existing = messagesRef.current.find((m) => m.id === messageId);
        if (!existing || existing.game?.kind !== 'twenty_questions') return;
        if (existing.game.status !== 'playing') return;

        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === messageId && msg.game?.kind === 'twenty_questions'
              ? {
                  ...msg,
                  game: {
                    ...msg.game,
                    status: 'gave_up',
                    verdictText: `Chalo koi nahi! Maine "${msg.game.secretItem}" socha tha 😉`,
                    isLoading: false,
                  },
                }
              : msg
          )
        );
        awardScoreboard({
          aanyaWin: 1,
          played: 1,
          lovePoints: 5,
          streakResult: 'miss',
          historyEntry: {
            kind: 'twenty_questions',
            outcome: 'aanya_won',
            summary: '20 Questions: Aanya won (partner gave up)',
          },
        });
      },

      onTwentyQuestionsNext: (messageId) => {
        unlockAudio();
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === messageId && msg.game?.kind === 'twenty_questions'
              ? { ...msg, game: { ...msg.game, isLoadingNext: true } }
              : msg
          )
        );
        void fetchTwentyQuestionsStart({
          mood,
          userName: userName.trim(),
          memories,
          recentPrompts: getRecentGamePrompts(),
          sessionId: chatSessionIdRef.current,
        })
          .then((nextGame) => {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId && msg.game?.kind === 'twenty_questions'
                  ? { ...msg, game: nextGame }
                  : msg
              )
            );
            playReceiveChime(isMuted);
          })
          .catch(() => {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId && msg.game?.kind === 'twenty_questions'
                  ? { ...msg, game: { ...msg.game, isLoadingNext: false } }
                  : msg
              )
            );
          });
      },

      onRapidFirePick: (messageId, choice) => {
        unlockAudio();
        const existing = messagesRef.current.find((m) => m.id === messageId);
        if (!existing || existing.game?.kind !== 'rapid_fire') return;
        const g = existing.game;
        if (g.answers[g.currentIndex] !== undefined) return;

        playSendPop(isMuted);
        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.id !== messageId || msg.game?.kind !== 'rapid_fire') return msg;
            if (msg.game.answers[msg.game.currentIndex] !== undefined) return msg;
            const nextAnswers = [...msg.game.answers];
            nextAnswers[msg.game.currentIndex] = choice;
            return {
              ...msg,
              game: {
                ...msg.game,
                answers: nextAnswers,
              },
            };
          })
        );
      },

      onRapidFireNextQuestion: (messageId) => {
        unlockAudio();
        const existing = messagesRef.current.find((m) => m.id === messageId);
        if (!existing || existing.game?.kind !== 'rapid_fire') return;
        const g = existing.game;
        const nextIndex = g.currentIndex + 1;
        const isCompleting = nextIndex >= g.questions.length;

        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === messageId && msg.game?.kind === 'rapid_fire'
              ? {
                  ...msg,
                  game: {
                    ...msg.game,
                    currentIndex: msg.game.currentIndex + 1,
                  },
                }
              : msg
          )
        );

        if (isCompleting && g.questions.length > 0) {
          const matches = g.questions.reduce(
            (acc, q, idx) => (g.answers[idx] === q.aanyaChoice ? acc + 1 : acc),
            0
          );
          const won = matches >= Math.ceil(g.questions.length / 2);
          awardScoreboard({
            youWin: won ? 1 : 0,
            aanyaWin: won ? 0 : 1,
            played: 1,
            lovePoints: 10 + matches * 4,
            streakResult: won ? 'hit' : 'keep',
            historyEntry: {
              kind: 'rapid_fire',
              outcome: won ? 'you_won' : 'aanya_won',
              summary: `Rapid-Fire: ${matches}/${g.questions.length} matched (${won ? 'Partner won' : 'Aanya won'})`,
            },
          });
          playReceiveChime(isMuted);
        }
      },

      onRapidFireReplay: (messageId) => {
        unlockAudio();
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === messageId && msg.game?.kind === 'rapid_fire'
              ? { ...msg, game: { ...msg.game, isLoadingNext: true } }
              : msg
          )
        );
        void fetchRapidFireRound({
          mood,
          userName: userName.trim(),
          memories,
          recentPrompts: getRecentGamePrompts(),
          sessionId: chatSessionIdRef.current,
        })
          .then((nextGame) => {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId && msg.game?.kind === 'rapid_fire'
                  ? { ...msg, game: nextGame }
                  : msg
              )
            );
            playReceiveChime(isMuted);
          })
          .catch(() => {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId && msg.game?.kind === 'rapid_fire'
                  ? { ...msg, game: { ...msg.game, isLoadingNext: false } }
                  : msg
              )
            );
          });
      },

      onShayariSubmit: (messageId, lineTwo) => {
        unlockAudio();
        const existing = messagesRef.current.find((m) => m.id === messageId);
        if (!existing || existing.game?.kind !== 'complete_shayari') return;
        const g = existing.game;
        if (g.userLineTwo || g.isLoading) return;

        playSendPop(isMuted);
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === messageId && msg.game?.kind === 'complete_shayari'
              ? { ...msg, game: { ...msg.game, isLoading: true } }
              : msg
          )
        );

        void fetchShayariJudge({
          mood,
          userName: userName.trim(),
          memories,
          sessionId: chatSessionIdRef.current,
          lineOne: g.lineOne,
          userLineTwo: lineTwo,
        })
          .then((res) => {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId && msg.game?.kind === 'complete_shayari'
                  ? {
                      ...msg,
                      game: {
                        ...msg.game,
                        userLineTwo: lineTwo,
                        rating: res.rating,
                        aanyaReaction: res.aanyaReaction,
                        isLoading: false,
                      },
                    }
                  : msg
              )
            );
            awardScoreboard({
              youWin: 1,
              played: 1,
              lovePoints: 15,
              streakResult: 'hit',
              historyEntry: {
                kind: 'complete_shayari',
                outcome: 'you_won',
                summary: 'Shayari Game: Partner completed a shayari line',
              },
            });
            playReceiveChime(isMuted);

            const shayariPromise = detectAanyaPromise(res.aanyaReaction, {
              userText: lineTwo,
              lastGameKind: 'complete_shayari',
              targetMessageId: messageId,
            });
            if (shayariPromise) {
              if (shayariPromise.immediate) {
                triggerPromisedAction(shayariPromise, { skipTease: true, delayMs: 850 });
              } else {
                pendingActionRef.current = shayariPromise;
              }
            }
          })
          .catch(() => {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId && msg.game?.kind === 'complete_shayari'
                  ? { ...msg, game: { ...msg.game, isLoading: false } }
                  : msg
              )
            );
          });
      },

      onShayariNext: (messageId) => {
        unlockAudio();
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === messageId && msg.game?.kind === 'complete_shayari'
              ? { ...msg, game: { ...msg.game, isLoadingNext: true } }
              : msg
          )
        );
        void fetchShayariStart({
          mood,
          userName: userName.trim(),
          memories,
          recentPrompts: getRecentGamePrompts(),
          sessionId: chatSessionIdRef.current,
        })
          .then((nextGame) => {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId && msg.game?.kind === 'complete_shayari'
                  ? { ...msg, game: nextGame }
                  : msg
              )
            );
            playReceiveChime(isMuted);
          })
          .catch(() => {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId && msg.game?.kind === 'complete_shayari'
                  ? { ...msg, game: { ...msg.game, isLoadingNext: false } }
                  : msg
              )
            );
          });
      },

      onGameChatSend: (messageId, text) => {
        unlockAudio();
        const existing = messagesRef.current.find((m) => m.id === messageId);
        if (!existing?.game || existing.game.kind === 'twenty_questions') return;
        const cleaned = text.trim();
        if (!cleaned || existing.game.isChatLoading) return;

        const prevLog = existing.game.chatLog ?? [];
        const nextLog = [...prevLog, { sender: 'user' as const, text: cleaned }].slice(-16);
        const gameSnapshot = existing.game;

        // Intercept confirmations ONLY when Aanya actually suggested/promised an action first
        // (or when the user uses an explicit command like "pic bejo", "call karo", "voice sunao").
        const lastAanyaGameEntry = [...prevLog].reverse().find((c) => c.sender === 'aanya');
        const lastUserGameEntry = [...prevLog].reverse().find((c) => c.sender === 'user');
        const localGamePromise = lastAanyaGameEntry?.text
          ? detectAanyaPromise(lastAanyaGameEntry.text, {
              userText: lastUserGameEntry?.text,
              lastGameKind: gameSnapshot.kind,
              targetMessageId: messageId,
            })
          : null;
        const pendingForGameChat =
          localGamePromise ??
          pendingActionRef.current ??
          detectPendingActionFromMessages(
            messagesRef.current.filter((m) => !m.isError),
            gameSnapshot.kind
          );
        const confirmedInGame =
          pendingForGameChat && isUserConfirmingPendingAction(cleaned, pendingForGameChat.type)
            ? pendingForGameChat
            : null;
        const directInGame = confirmedInGame ? null : detectUserDirectActionRequest(cleaned);

        if (confirmedInGame || directInGame) {
          const targetAction: PendingAction = confirmedInGame
            ? {
                ...confirmedInGame,
                gameKind:
                  confirmedInGame.type === 'game'
                    ? (confirmedInGame.gameKind ?? gameSnapshot.kind)
                    : undefined,
                targetMessageId:
                  confirmedInGame.type === 'game'
                    ? (confirmedInGame.targetMessageId ?? messageId)
                    : undefined,
              }
            : {
                type: directInGame!,
                gameKind: directInGame === 'game' ? gameSnapshot.kind : undefined,
                targetMessageId: directInGame === 'game' ? messageId : undefined,
              };
          const teaseText = pickTeaseMessage(targetAction.type, mood);
          pendingActionRef.current = null;

          setMessages((prev) =>
            prev.map((msg) => {
              if (msg.id !== messageId || !msg.game || msg.game.kind === 'twenty_questions') {
                return msg;
              }
              return {
                ...msg,
                game: {
                  ...msg.game,
                  chatLog: nextLog,
                  isChatLoading: false,
                },
              };
            })
          );
          playSendPop(isMuted);

          window.setTimeout(() => {
            setMessages((prev) =>
              prev.map((msg) => {
                if (msg.id !== messageId || !msg.game || msg.game.kind === 'twenty_questions') {
                  return msg;
                }
                const curLog = msg.game.chatLog ?? [];
                return {
                  ...msg,
                  game: {
                    ...msg.game,
                    chatLog: [...curLog, { sender: 'aanya' as const, text: teaseText }].slice(-16),
                    isChatLoading: false,
                  },
                };
              })
            );
            playReceiveChime(isMuted);
            triggerPromisedAction(targetAction, { skipTease: true, delayMs: 760 });
          }, 260);
          return;
        }

        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.id !== messageId || !msg.game || msg.game.kind === 'twenty_questions') {
              return msg;
            }
            return {
              ...msg,
              game: {
                ...msg.game,
                chatLog: nextLog,
                isChatLoading: true,
              },
            };
          })
        );
        playSendPop(isMuted);

        const sb = scoreboardRef.current;
        const scoreboardSummary =
          sb.gamesPlayed > 0 || sb.youWins > 0 || sb.aanyaWins > 0
            ? `Partner ${sb.youWins} wins – Aanya ${sb.aanyaWins} wins (${sb.gamesPlayed} played, best streak ${sb.bestStreak})`
            : '';

        void fetchGameChatReply({
          gameKind: gameSnapshot.kind,
          gameTitle: getGameDisplayName(gameSnapshot.kind),
          gameStateSummary: summarizeActiveGame(gameSnapshot),
          scoreboardSummary,
          chatLog: prevLog.slice(-8),
          userMessage: cleaned,
          mood,
          userName: userName.trim(),
          sessionId: chatSessionIdRef.current,
        })
          .then((replyText) => {
            setMessages((prev) =>
              prev.map((msg) => {
                if (msg.id !== messageId || !msg.game || msg.game.kind === 'twenty_questions') {
                  return msg;
                }
                const curLog = msg.game.chatLog ?? [];
                return {
                  ...msg,
                  game: {
                    ...msg.game,
                    chatLog: [...curLog, { sender: 'aanya' as const, text: replyText }].slice(-16),
                    isChatLoading: false,
                  },
                };
              })
            );
            playReceiveChime(isMuted);

            const gameChatPromise = detectAanyaPromise(replyText, {
              userText: cleaned,
              lastGameKind: gameSnapshot.kind,
              targetMessageId: messageId,
            });
            if (gameChatPromise) {
              if (gameChatPromise.immediate) {
                triggerPromisedAction(gameChatPromise, { skipTease: true, delayMs: 800 });
              } else {
                pendingActionRef.current = gameChatPromise;
              }
            }
          })
          .catch(() => {
            setMessages((prev) =>
              prev.map((msg) => {
                if (msg.id !== messageId || !msg.game || msg.game.kind === 'twenty_questions') {
                  return msg;
                }
                return {
                  ...msg,
                  game: {
                    ...msg.game,
                    isChatLoading: false,
                  },
                };
              })
            );
          });
      },
    }),
    [awardScoreboard, getRecentGamePrompts, isMuted, memories, mood, triggerPromisedAction, userName]
  );
  gameActionsRef.current = gameActions;

  const handleReplyToStatus = (replyText: string, statusCaption: string) => {
    void sendMessage(replyText, {
      overrideReplyTo: {
        id: 'status-reply',
        sender: 'aanya',
        text: `Status: ${statusCaption}`,
      },
    });
  };

  const handleClearChat = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingId(null);
    chatSessionIdRef.current = createId('chat');
    setMessages([getIndianGreeting(userName)]);
    setSentPhotoIds([]);
    setReplyTarget(null);
    setLastFailedPayload(null);
    setSidebarConfirmClear(false);
    try {
      localStorage.removeItem(STORAGE_KEYS.messages);
      localStorage.removeItem(STORAGE_KEYS.sentPhotos);
    } catch {
      // Ignore
    }
  };

  const handleRetry = () => {
    if (!lastFailedPayload || isSending) return;
    const { text, requestPhoto, action, replyTo } = lastFailedPayload;
    setMessages((prev) => {
      const cleaned = prev.filter((m) => !m.isError);
      if (cleaned.length > 0 && cleaned[cleaned.length - 1].sender === 'user') {
        cleaned.pop();
      }
      return cleaned;
    });
    void sendMessage(text, { requestPhoto, action, overrideReplyTo: replyTo });
  };

  return (
    <div className="h-[100dvh] w-full flex overflow-hidden bg-[#eae6df] dark:bg-[#0c1317] text-[#111b21] dark:text-[#e9edef] transition-colors duration-200">
      {/* Desktop WhatsApp Web Left Sidebar */}
      <aside className="hidden lg:flex w-[350px] xl:w-[380px] shrink-0 flex-col bg-white dark:bg-[#111b21] border-r border-[#d1d7db] dark:border-[#222e35]">
        {/* Sidebar Header */}
        <div className="h-[60px] px-4 flex items-center justify-between bg-[#f0f2f5] dark:bg-[#202c33] border-b border-[#e2e6ea] dark:border-[#2a3942] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-[19px] font-bold font-display tracking-tight text-[#111b21] dark:text-[#e9edef] whitespace-nowrap">
              Aanya
            </h1>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                unlockAudio();
                setIsMuted((prev) => !prev);
              }}
              aria-label={isMuted ? 'Unmute chat sounds' : 'Mute chat sounds'}
              title={isMuted ? 'Unmute sounds' : 'Mute sounds'}
              className="w-10 h-10 flex items-center justify-center rounded-full text-[#54656f] dark:text-[#aebac1] hover:bg-[#e2e6ea] dark:hover:bg-[#2a3942] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884]"
            >
              {isMuted ? (
                <VolumeX className="w-[19px] h-[19px]" />
              ) : (
                <Volume2 className="w-[19px] h-[19px]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setIsDark((prev) => !prev)}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              title={isDark ? 'Light mode' : 'Dark mode'}
              className="w-10 h-10 flex items-center justify-center rounded-full text-[#54656f] dark:text-[#aebac1] hover:bg-[#e2e6ea] dark:hover:bg-[#2a3942] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884]"
            >
              {isDark ? (
                <Sun className="w-[19px] h-[19px]" />
              ) : (
                <Moon className="w-[19px] h-[19px]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setSidebarConfirmClear((prev) => !prev)}
              aria-label="Clear chat"
              title="Clear chat"
              className="w-10 h-10 flex items-center justify-center rounded-full text-[#54656f] dark:text-[#aebac1] hover:bg-[#e2e6ea] dark:hover:bg-[#2a3942] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884]"
            >
              <Trash2 className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>

        {/* Inline clear confirmation */}
        {sidebarConfirmClear && (
          <div className="px-4 py-3 bg-[#fff5f5] dark:bg-[#2b1f22] border-b border-[#f5c7c0] dark:border-[#593237] animate-message-in">
            <p className="text-xs text-[#7a2e2e] dark:text-[#ffd6d6]">
              Clear all saved messages and start fresh with Aanya?
            </p>
            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                onClick={handleClearChat}
                className="px-3 py-1.5 rounded-md bg-[#d92d20] text-white text-xs font-medium hover:bg-[#b42318] transition-colors cursor-pointer"
              >
                Clear chat
              </button>
              <button
                type="button"
                onClick={() => setSidebarConfirmClear(false)}
                className="px-3 py-1.5 rounded-md bg-white dark:bg-[#2a3942] text-[#111b21] dark:text-[#e9edef] text-xs font-medium border border-[#d1d7db] dark:border-[#364752] hover:bg-[#f0f2f5] dark:hover:bg-[#364752] transition-colors cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto chat-scroll">
          {/* Active Chat Row with clickable Status Ring */}
          <div className="px-4 py-3.5 flex items-center gap-3.5 bg-[#f0f2f5] dark:bg-[#2a3942] border-b border-[#e9edef] dark:border-[#222e35]">
            <button
              type="button"
              onClick={handleOpenStatus}
              aria-label="View Aanya's status updates"
              title="Tap to view status"
              className={`p-[2px] rounded-full shrink-0 transition-transform hover:scale-105 cursor-pointer ${
                statusSeen
                  ? 'ring-2 ring-[#8696a0]/50'
                  : 'ring-2 ring-[#00a884]'
              }`}
            >
              <Avatar
                src={activeAvatarUrl}
                alt={AANYA_PROFILE.name}
                sizeClass="w-11 h-11"
              />
            </button>

            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="flex-1 min-w-0 text-left cursor-pointer focus-visible:outline-none"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[16px] font-medium truncate">
                  {AANYA_PROFILE.name}
                </span>
                {lastMessage && (
                  <span className="text-[12px] tabular-nums text-[#667781] dark:text-[#8696a0] shrink-0">
                    {formatSidebarTime(lastMessage.timestamp)}
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex items-center gap-1 text-[13.5px] text-[#54656f] dark:text-[#8696a0] min-w-0">
                {isSending ? (
                  <span className="text-[#008069] dark:text-[#00a884] font-medium truncate">
                    {presence.toLowerCase()}
                  </span>
                ) : (
                  <>
                    {lastMessage?.sender === 'user' && (
                      <CheckCheck className="w-4 h-4 text-[#53bdeb] shrink-0" />
                    )}
                    {lastMessage?.imageUrl && (
                      <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="truncate">
                      {lastMessage?.text || AANYA_PROFILE.about}
                    </span>
                  </>
                )}
              </div>
            </button>
          </div>

          {/* Mood Switcher */}
          <div className="px-4 py-4 border-b border-[#e9edef] dark:border-[#222e35]">
            <div className="flex items-center justify-between mb-2.5">
              <h2 className="text-xs font-semibold text-[#54656f] dark:text-[#8696a0]">
                Aanya&apos;s mood
              </h2>
              <button
                type="button"
                onClick={handleOpenStatus}
                className="text-xs font-medium text-[#008069] dark:text-[#00a884] hover:underline cursor-pointer"
              >
                {statusSeen ? 'View status' : 'New status'}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {CHAT_MOOD_OPTIONS.map((option) => {
                const active = option.id === mood;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setMood(option.id)}
                    className={`px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer border ${
                      active
                        ? 'bg-[#e7f8f3] dark:bg-[#0c352d] border-[#00a884] text-[#006954] dark:text-[#7ef2d4]'
                        : 'bg-[#f6f7f8] dark:bg-[#1a252b] border-transparent text-[#3b4a54] dark:text-[#cbd5dc] hover:bg-[#edf0f2] dark:hover:bg-[#24323a]'
                    }`}
                  >
                    <div className="text-[13px] font-medium flex items-center gap-1.5 whitespace-nowrap">
                      <span>{option.emoji}</span>
                      <span>{option.label}</span>
                    </div>
                  </button>
                );
              })}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                type="button"
                role="switch"
                aria-checked={mood === 'secret'}
                onClick={handleToggleChupke}
                className={`px-2.5 py-2 rounded-lg border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                  mood === 'secret'
                    ? 'bg-[#e7f8f3] dark:bg-[#0c352d] border-[#00a884] text-[#006954] dark:text-[#7ef2d4]'
                    : 'bg-[#f6f7f8] dark:bg-[#1a252b] border-transparent text-[#3b4a54] dark:text-[#cbd5dc] hover:bg-[#edf0f2] dark:hover:bg-[#24323a]'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium flex items-center gap-1 whitespace-nowrap">
                    <span>{SECRET_MOOD_META.emoji}</span>
                    <span>{SECRET_MOOD_META.label}</span>
                  </div>
                  <p className="text-[10.5px] opacity-75 truncate">
                    {mood === 'secret' ? 'ON · Short' : 'Short replies'}
                  </p>
                </div>
                <span
                  className={`w-8 h-[18px] rounded-full p-[2px] transition-colors shrink-0 flex items-center ${
                    mood === 'secret' ? 'bg-[#00a884]' : 'bg-[#cbd5dc] dark:bg-[#3b4a54]'
                  }`}
                >
                  <span
                    className={`w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-transform ${
                      mood === 'secret' ? 'translate-x-3.5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={adultMode}
                onClick={handleToggleAdultMode}
                className={`px-2.5 py-2 rounded-lg border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                  adultMode
                    ? 'bg-[#fff1f2] dark:bg-[#3b151e] border-[#e11d48] text-[#9f1239] dark:text-[#fda4af]'
                    : 'bg-[#f6f7f8] dark:bg-[#1a252b] border-transparent text-[#3b4a54] dark:text-[#cbd5dc] hover:bg-[#edf0f2] dark:hover:bg-[#24323a]'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium flex items-center gap-1 whitespace-nowrap">
                    <span>🔥</span>
                    <span>Adult</span>
                  </div>
                  <p className="text-[10.5px] opacity-75 truncate">
                    {adultMode ? 'ON · Normal' : 'Normal length'}
                  </p>
                </div>
                <span
                  className={`w-8 h-[18px] rounded-full p-[2px] transition-colors shrink-0 flex items-center ${
                    adultMode ? 'bg-[#e11d48]' : 'bg-[#cbd5dc] dark:bg-[#3b4a54]'
                  }`}
                >
                  <span
                    className={`w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-transform ${
                      adultMode ? 'translate-x-3.5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            </div>
          </div>

          {/* Interactive Indian Fun Actions */}
          <div className="px-4 py-4 border-b border-[#e9edef] dark:border-[#222e35]">
            <h2 className="text-xs font-semibold text-[#54656f] dark:text-[#8696a0] mb-2.5">
              Dil ki baatein
            </h2>
            <div className="grid grid-cols-3 gap-1.5">
              {FUN_ACTIONS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={isSending}
                  onClick={() => handleFunAction(item.id, item.promptText)}
                  className="px-2 py-2 rounded-lg bg-[#f6f7f8] dark:bg-[#1a252b] hover:bg-[#e7f8f3] dark:hover:bg-[#15312b] text-[12.5px] font-medium text-[#111b21] dark:text-[#e9edef] hover:text-[#006954] dark:hover:text-[#7ef2d4] flex items-center justify-center gap-1 transition-colors disabled:opacity-45 cursor-pointer whitespace-nowrap"
                >
                  <span>{item.emoji}</span>
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Interactive Couple Games + Shared Scoreboard */}
          <div className="px-4 py-4 border-b border-[#e9edef] dark:border-[#222e35]">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-xs font-semibold text-[#54656f] dark:text-[#8696a0]">
                Couple games
              </h2>
              {scoreboard.lovePoints > 0 && (
                <span className="text-[11px] font-medium tabular-nums text-[#008069] dark:text-[#00a884]">
                  {scoreboard.lovePoints} pts
                </span>
              )}
            </div>

            <div className="mb-2.5 px-2.5 py-2 rounded-lg bg-[#f6f7f8] dark:bg-[#1a252b] flex items-center justify-between gap-2 text-[11.5px]">
              <div className="flex items-center gap-1.5 min-w-0">
                <Trophy className="w-3.5 h-3.5 text-[#00a884] shrink-0" />
                <span className="font-medium text-[#111b21] dark:text-[#e9edef] tabular-nums truncate">
                  You {scoreboard.youWins} – {scoreboard.aanyaWins} Aanya
                </span>
              </div>
              <span className="text-[#667781] dark:text-[#8696a0] tabular-nums shrink-0">
                Best streak {scoreboard.bestStreak}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {COUPLE_GAMES.map((game, idx) => (
                <button
                  key={game.id}
                  type="button"
                  disabled={isSending}
                  onClick={() => void handleStartCoupleGame(game.id)}
                  className={`px-2.5 py-2 rounded-lg bg-[#f6f7f8] dark:bg-[#1a252b] hover:bg-[#e7f8f3] dark:hover:bg-[#15312b] text-left text-[#111b21] dark:text-[#e9edef] hover:text-[#006954] dark:hover:text-[#7ef2d4] transition-colors disabled:opacity-45 cursor-pointer ${
                    COUPLE_GAMES.length % 2 === 1 && idx === COUPLE_GAMES.length - 1 ? 'col-span-2' : ''
                  }`}
                >
                  <div className="text-[13px] font-medium flex items-center gap-1.5 whitespace-nowrap">
                    <span>{game.emoji}</span>
                    <span className="truncate">{game.label}</span>
                  </div>
                  <p className="text-[11px] text-[#667781] dark:text-[#8696a0] mt-0.5 truncate">
                    {game.sublabel}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {/* Shared Moments Section */}
          <div className="px-4 py-4 border-b border-[#e9edef] dark:border-[#222e35]">
            <div className="flex items-center justify-between mb-2.5">
              <h2 className="text-xs font-semibold text-[#54656f] dark:text-[#8696a0]">
                Moments
              </h2>
              <span className="text-xs tabular-nums text-[#667781] dark:text-[#8696a0]">
                {sharedPhotos.length} {sharedPhotos.length === 1 ? 'photo' : 'photos'}
              </span>
            </div>

            {sharedPhotos.length === 0 ? (
              <p className="text-[13px] leading-relaxed text-[#667781] dark:text-[#8696a0]">
                Tap the camera icon in chat to ask Aanya for a candid selfie.
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {sharedPhotos.map((photo) => (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => handleOpenImage(photo)}
                    aria-label="View shared photo"
                    className="aspect-[3/4] rounded-lg overflow-hidden bg-[#e9edef] dark:bg-[#202c33] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884]"
                  >
                    <img
                      src={photo.imageUrl}
                      alt={photo.imageAlt || 'Candid photo from Aanya'}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover hover:scale-105 transition-transform duration-200"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Quick Starters */}
          <div className="px-4 py-4">
            <h2 className="text-xs font-semibold text-[#54656f] dark:text-[#8696a0] mb-1.5">
              Quick replies
            </h2>
            <div className="divide-y divide-[#e9edef] dark:divide-[#202c33]">
              {QUICK_STARTERS.map((starter) => (
                <button
                  key={starter}
                  type="button"
                  disabled={isSending}
                  onClick={() => void sendMessage(starter)}
                  className="w-full py-2.5 text-left text-[13.5px] text-[#3b4a54] dark:text-[#cbd5dc] hover:text-[#008069] dark:hover:text-[#00a884] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        </div>
      </aside>

      {/* Main Chat Pane */}
      <main className="flex-1 min-w-0 flex flex-col h-full relative">
        {/* Top WhatsApp Header */}
        <header className="h-[60px] px-3 sm:px-4 flex items-center justify-between gap-2 bg-[#f0f2f5] dark:bg-[#202c33] border-b border-[#e2e6ea] dark:border-[#2a3942] shrink-0 z-20">
          <div className="flex items-center gap-2.5 min-w-0">
            {/* Avatar with WhatsApp status ring */}
            <button
              type="button"
              onClick={handleOpenStatus}
              aria-label="View Aanya's status"
              title="Tap to view status"
              className={`p-[2px] rounded-full shrink-0 transition-transform hover:scale-105 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884] ${
                statusSeen ? 'ring-2 ring-[#8696a0]/50' : 'ring-2 ring-[#00a884]'
              }`}
            >
              <Avatar
                src={activeAvatarUrl}
                alt={AANYA_PROFILE.name}
                sizeClass="w-9 h-9"
              />
            </button>

            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="min-w-0 text-left py-1 pr-2 rounded-lg hover:bg-[#e7ebee]/70 dark:hover:bg-[#2a3942]/70 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884]"
            >
              <div className="text-[16px] font-semibold font-display leading-tight text-[#111b21] dark:text-[#e9edef] truncate">
                {AANYA_PROFILE.name}
              </div>
              <div
                className={`text-[12.5px] leading-tight mt-0.5 truncate transition-colors ${
                  isSending
                    ? 'text-[#008069] dark:text-[#00a884] font-medium'
                    : 'text-[#667781] dark:text-[#8696a0]'
                }`}
              >
                {isSending ? presence : `${presence} · ${currentMoodMeta.label} mood`}
              </div>
            </button>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={openVoiceCall}
              aria-label="Start voice call with Aanya"
              title="Voice call"
              className="min-w-[42px] min-h-[42px] flex items-center justify-center rounded-full text-[#008069] dark:text-[#00a884] hover:bg-[#e2e6ea] dark:hover:bg-[#2a3942] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884]"
            >
              <Phone className="w-[19px] h-[19px]" />
            </button>

            <button
              type="button"
              onClick={() => {
                unlockAudio();
                setIsMuted((prev) => !prev);
              }}
              aria-label={isMuted ? 'Unmute chat sounds' : 'Mute chat sounds'}
              title={isMuted ? 'Unmute sounds' : 'Mute sounds'}
              className="lg:hidden min-w-[42px] min-h-[42px] flex items-center justify-center rounded-full text-[#54656f] dark:text-[#aebac1] hover:bg-[#e2e6ea] dark:hover:bg-[#2a3942] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884]"
            >
              {isMuted ? (
                <VolumeX className="w-[20px] h-[20px]" />
              ) : (
                <Volume2 className="w-[20px] h-[20px]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setIsDark((prev) => !prev)}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              title={isDark ? 'Light mode' : 'Dark mode'}
              className="min-w-[42px] min-h-[42px] flex items-center justify-center rounded-full text-[#54656f] dark:text-[#aebac1] hover:bg-[#e2e6ea] dark:hover:bg-[#2a3942] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884]"
            >
              {isDark ? (
                <Sun className="w-[20px] h-[20px]" />
              ) : (
                <Moon className="w-[20px] h-[20px]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              aria-label="Contact info and settings"
              title="Contact info"
              className="min-w-[42px] min-h-[42px] flex items-center justify-center rounded-full text-[#54656f] dark:text-[#aebac1] hover:bg-[#e2e6ea] dark:hover:bg-[#2a3942] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884]"
            >
              <MoreVertical className="w-[20px] h-[20px]" />
            </button>
          </div>
        </header>

        {/* Scrollable Message Thread */}
        <section
          aria-label="Chat messages"
          className="flex-1 min-h-0 overflow-y-auto chat-scroll chat-wallpaper-light px-3 sm:px-6 md:px-10 lg:px-12 xl:px-16 py-4"
        >
          <div className="max-w-4xl mx-auto flex flex-col">
            {messages.map((msg, index) => {
              const prev = messages[index - 1];
              const showDateDivider = !prev || !isSameDay(prev.timestamp, msg.timestamp);
              const showTail =
                !prev || showDateDivider || prev.sender !== msg.sender || Boolean(prev.isError);

              return (
                <div key={msg.id} className="flex flex-col">
                  {showDateDivider && (
                    <div className="flex justify-center my-3">
                      <span className="text-[12px] font-medium text-[#54656f] dark:text-[#99aeb8] bg-white/85 dark:bg-[#182229]/90 px-3 py-1 rounded-md shadow-[0_1px_0.5px_rgba(11,20,26,0.08)]">
                        {formatDateSeparator(msg.timestamp)}
                      </span>
                    </div>
                  )}

                  <MessageBubble
                    message={msg}
                    showTail={showTail}
                    isHighlighted={highlightedId === msg.id}
                    isSpeaking={speakingId === msg.id}
                    onImageClick={handleOpenImage}
                    onReact={handleReact}
                    onReply={handleStartReply}
                    onJumpToMessage={handleJumpToMessage}
                    onToggleSpeak={handleToggleSpeak}
                    onRetry={msg.isError ? handleRetry : undefined}
                    gameActions={gameActions}
                  />
                </div>
              );
            })}

            {isSending && (
              <TypingBubble
                label={
                  presence !== 'Typing...' && presence !== 'Online'
                    ? presence
                    : undefined
                }
              />
            )}

            <div ref={threadEndRef} className="h-2 shrink-0" />
          </div>
        </section>

        {/* Bottom Input Area */}
        <footer className="relative bg-[#f0f2f5] dark:bg-[#202c33] border-t border-[#e2e6ea] dark:border-[#2a3942] px-2 sm:px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shrink-0 z-20">
          <EmojiPicker
            open={emojiOpen}
            onSelect={handleEmojiSelect}
            onClose={() => setEmojiOpen(false)}
          />

          {/* Expandable Indian Interactive Actions Tray ("Dil ki baatein", Games & Mood) */}
          {extrasOpen && (
            <div className="animate-message-in max-w-4xl mx-auto mb-2 px-1 space-y-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <span className="text-[11.5px] font-medium text-[#667781] dark:text-[#8696a0] px-1 shrink-0">
                  Games:
                </span>
                {COUPLE_GAMES.map((game) => (
                  <button
                    key={game.id}
                    type="button"
                    disabled={isSending}
                    onClick={() => void handleStartCoupleGame(game.id)}
                    className="px-3 py-1.5 rounded-full bg-white dark:bg-[#2a3942] border border-[#e2e6ea] dark:border-[#364752] text-[13px] font-medium text-[#111b21] dark:text-[#e9edef] hover:border-[#00a884] hover:text-[#008069] dark:hover:text-[#00a884] flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors disabled:opacity-45 cursor-pointer"
                  >
                    <span>{game.emoji}</span>
                    <span>{game.label}</span>
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {FUN_ACTIONS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={isSending}
                    onClick={() => handleFunAction(item.id, item.promptText)}
                    className="px-3 py-1.5 rounded-full bg-white dark:bg-[#2a3942] border border-[#e2e6ea] dark:border-[#364752] text-[13px] font-medium text-[#111b21] dark:text-[#e9edef] hover:border-[#00a884] hover:text-[#008069] dark:hover:text-[#00a884] flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors disabled:opacity-45 cursor-pointer"
                  >
                    <span>{item.emoji}</span>
                    <span>{item.label}</span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setExtrasOpen(false);
                    handleOpenStatus();
                  }}
                  className="px-3 py-1.5 rounded-full bg-white dark:bg-[#2a3942] border border-[#e2e6ea] dark:border-[#364752] text-[13px] font-medium text-[#008069] dark:text-[#00a884] shrink-0 whitespace-nowrap cursor-pointer"
                >
                  Aanya&apos;s status
                </button>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar lg:hidden">
                <span className="text-[11.5px] font-medium text-[#667781] dark:text-[#8696a0] px-1 shrink-0">
                  Mood:
                </span>
                {CHAT_MOOD_OPTIONS.map((option) => {
                  const active = option.id === mood;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => setMood(option.id)}
                      className={`px-2.5 py-1 rounded-full text-[12px] font-medium shrink-0 whitespace-nowrap border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#e7f8f3] dark:bg-[#0c352d] border-[#00a884] text-[#006954] dark:text-[#7ef2d4]'
                          : 'bg-white dark:bg-[#2a3942] border-[#e2e6ea] dark:border-[#364752] text-[#54656f] dark:text-[#aebac1]'
                      }`}
                    >
                      {option.emoji} {option.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  role="switch"
                  aria-checked={mood === 'secret'}
                  onClick={handleToggleChupke}
                  className={`px-2.5 py-1 rounded-full text-[12px] font-medium shrink-0 whitespace-nowrap border transition-colors cursor-pointer ${
                    mood === 'secret'
                      ? 'bg-[#e7f8f3] dark:bg-[#0c352d] border-[#00a884] text-[#006954] dark:text-[#7ef2d4]'
                      : 'bg-white dark:bg-[#2a3942] border-[#e2e6ea] dark:border-[#364752] text-[#54656f] dark:text-[#aebac1]'
                  }`}
                >
                  {SECRET_MOOD_META.emoji} {SECRET_MOOD_META.label} · {mood === 'secret' ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={adultMode}
                  onClick={handleToggleAdultMode}
                  className={`px-2.5 py-1 rounded-full text-[12px] font-medium shrink-0 whitespace-nowrap border transition-colors cursor-pointer ${
                    adultMode
                      ? 'bg-[#fff1f2] dark:bg-[#3b151e] border-[#e11d48] text-[#9f1239] dark:text-[#fda4af]'
                      : 'bg-white dark:bg-[#2a3942] border-[#e2e6ea] dark:border-[#364752] text-[#54656f] dark:text-[#aebac1]'
                  }`}
                >
                  🔥 Adult · {adultMode ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>
          )}

          {/* Quoted Reply Preview Bar */}
          {replyTarget && (
            <div className="animate-message-in max-w-4xl mx-auto mb-2 px-3 py-2 rounded-xl bg-white dark:bg-[#2a3942] border border-[#e2e6ea] dark:border-[#364752] flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-semibold text-[#008069] dark:text-[#00a884]">
                  Replying to {replyTarget.sender === 'user' ? 'yourself' : 'Aanya'}
                </p>
                <p className="text-[13px] text-[#54656f] dark:text-[#aebac1] truncate">
                  {replyTarget.text}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReplyTarget(null)}
                aria-label="Cancel reply"
                className="w-8 h-8 flex items-center justify-center rounded-full text-[#54656f] dark:text-[#aebac1] hover:bg-[#f0f2f5] dark:hover:bg-[#364752] shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {voiceNotice && (
            <div className="animate-message-in max-w-4xl mx-auto mb-2 px-3 py-1.5 rounded-lg bg-[#fff8e6] dark:bg-[#2f281a] border border-[#f5dfa3] dark:border-[#5c4a21] flex items-center justify-between gap-2 text-xs text-[#7c5809] dark:text-[#ffe099]">
              <span>{voiceNotice}</span>
              <button
                type="button"
                onClick={() => setVoiceNotice(null)}
                aria-label="Dismiss notice"
                className="p-0.5 rounded hover:bg-black/5 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {isRecording ? (
            <div className="animate-message-in max-w-4xl mx-auto flex items-center gap-2">
              <div className="flex-1 min-w-0 min-h-[46px] flex items-center gap-3 bg-white dark:bg-[#2a3942] rounded-[23px] px-3 py-1.5 border border-[#00a884]/60 shadow-[0_1px_1px_rgba(11,20,26,0.06)]">
                <button
                  type="button"
                  onClick={handleCancelRecording}
                  aria-label="Cancel voice note"
                  title="Discard"
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[#d92d20] dark:text-[#f97066] hover:bg-[#fee4e2] dark:hover:bg-[#3f2224] shrink-0 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-[18px] h-[18px]" />
                </button>

                <span className="w-2.5 h-2.5 rounded-full bg-[#e53935] animate-pulse shrink-0" aria-hidden="true" />
                <span className="text-[13.5px] font-medium tabular-nums text-[#111b21] dark:text-[#e9edef] shrink-0">
                  {formatDuration(recordingSeconds)}
                </span>

                <div className="flex items-center gap-[3px] h-4 shrink-0" aria-hidden="true">
                  <span className="wave-bar w-[2px] h-2 bg-[#00a884] rounded-full" style={{ animationDelay: '0ms' }} />
                  <span className="wave-bar w-[2px] h-4 bg-[#00a884] rounded-full" style={{ animationDelay: '140ms' }} />
                  <span className="wave-bar w-[2px] h-3 bg-[#00a884] rounded-full" style={{ animationDelay: '280ms' }} />
                  <span className="wave-bar w-[2px] h-4 bg-[#00a884] rounded-full" style={{ animationDelay: '420ms' }} />
                </div>

                <p className="flex-1 min-w-0 text-[13.5px] text-[#54656f] dark:text-[#aebac1] truncate">
                  {voiceDraft || 'Listening... speak in Hinglish or English'}
                </p>
              </div>

              <button
                type="button"
                onClick={handleSendRecording}
                aria-label="Send voice note"
                title="Send voice note"
                className="w-[46px] h-[46px] rounded-full shrink-0 flex items-center justify-center bg-[#00a884] hover:bg-[#008f72] active:scale-95 text-white shadow-sm transition-all cursor-pointer"
              >
                <SendHorizonal className="w-[20px] h-[20px] ml-0.5" />
              </button>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="max-w-4xl mx-auto flex items-end gap-2"
            >
              {/* Typing bar pill */}
              <div
                onClick={(e) => {
                  if (e.target === e.currentTarget) {
                    inputRef.current?.focus();
                  }
                }}
                className="flex-1 min-w-0 min-h-[46px] flex items-end gap-0.5 bg-white dark:bg-[#2a3942] rounded-[23px] px-1.5 py-[2px] border border-[#e3e7ea] dark:border-transparent shadow-[0_1px_1px_rgba(11,20,26,0.06)] focus-within:border-[#00a884]/70 focus-within:ring-2 focus-within:ring-[#00a884]/20 transition-colors cursor-text"
              >
                <button
                  type="button"
                  onClick={() => {
                    unlockAudio();
                    setEmojiOpen(false);
                    setExtrasOpen((prev) => !prev);
                  }}
                  aria-label="More romantic actions"
                  aria-expanded={extrasOpen}
                  title="Shayari, songs & moods"
                  className={`w-[38px] h-[42px] sm:w-[40px] flex items-center justify-center rounded-full shrink-0 transition-transform duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884] ${
                    extrasOpen
                      ? 'rotate-45 text-[#008069] dark:text-[#00a884]'
                      : 'text-[#54656f] dark:text-[#aebac1] hover:text-[#111b21] dark:hover:text-[#e9edef]'
                  }`}
                >
                  <Plus className="w-[21px] h-[21px]" />
                </button>

                <button
                  type="button"
                  data-emoji-trigger="true"
                  onClick={() => {
                    unlockAudio();
                    setExtrasOpen(false);
                    setEmojiOpen((prev) => !prev);
                  }}
                  aria-label="Open emoji picker"
                  aria-expanded={emojiOpen}
                  title="Emojis"
                  className={`w-[36px] h-[42px] sm:w-[40px] flex items-center justify-center rounded-full shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884] ${
                    emojiOpen
                      ? 'text-[#008069] dark:text-[#00a884]'
                      : 'text-[#54656f] dark:text-[#aebac1] hover:text-[#111b21] dark:hover:text-[#e9edef]'
                  }`}
                >
                  <Smile className="w-[20px] h-[20px]" />
                </button>

                <textarea
                  ref={inputRef}
                  rows={1}
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Message Aanya..."
                  aria-label="Type a message"
                  style={{ height: '42px' }}
                  className="flex-1 min-w-0 min-h-[42px] max-h-[112px] py-[10px] px-1.5 bg-transparent text-[16px] sm:text-[15px] leading-[22px] text-[#111b21] dark:text-[#e9edef] placeholder:text-[#667781] dark:placeholder:text-[#8696a0] resize-none overflow-hidden focus:outline-none chat-scroll"
                />

                <button
                  type="button"
                  disabled={isSending}
                  onClick={() =>
                    void sendMessage(
                      inputValue.trim() || 'Ek pyaari si selfie bhejo na 📸',
                      { requestPhoto: true }
                    )
                  }
                  aria-label="Ask Aanya for a photo"
                  title="Ask for a selfie"
                  className="w-[38px] h-[42px] sm:w-[40px] flex items-center justify-center rounded-full shrink-0 text-[#54656f] dark:text-[#aebac1] hover:text-[#008069] dark:hover:text-[#00a884] disabled:opacity-45 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884]"
                >
                  <Camera className="w-[20px] h-[20px]" />
                </button>
              </div>

              {/* Morphing Send / Voice Note Mic Button */}
              {inputValue.trim() ? (
                <button
                  type="submit"
                  disabled={isSending}
                  aria-label="Send message"
                  className="w-[46px] h-[46px] rounded-full shrink-0 flex items-center justify-center bg-[#00a884] hover:bg-[#008f72] active:scale-95 disabled:bg-[#c8d0d4] dark:disabled:bg-[#324048] text-white disabled:text-[#667781] dark:disabled:text-[#8696a0] shadow-sm transition-all cursor-pointer disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884] focus-visible:ring-offset-2 focus-visible:ring-offset-[#f0f2f5] dark:focus-visible:ring-offset-[#202c33]"
                >
                  <SendHorizonal className="w-[20px] h-[20px] ml-0.5" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isSending}
                  onClick={handleStartRecording}
                  aria-label="Record voice message"
                  title="Send voice note"
                  className="w-[46px] h-[46px] rounded-full shrink-0 flex items-center justify-center bg-[#00a884] hover:bg-[#008f72] active:scale-95 disabled:bg-[#c8d0d4] dark:disabled:bg-[#324048] text-white disabled:text-[#667781] dark:disabled:text-[#8696a0] shadow-sm transition-all cursor-pointer disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884] focus-visible:ring-offset-2 focus-visible:ring-offset-[#f0f2f5] dark:focus-visible:ring-offset-[#202c33]"
                >
                  <Mic className="w-[20px] h-[20px]" />
                </button>
              )}
            </form>
          )}
        </footer>
      </main>

      {/* Contact Info / Settings Drawer */}
      <ProfileDrawer
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        avatarUrl={activeAvatarUrl}
        hasCustomAvatar={Boolean(customAvatar)}
        onUpdateAvatar={handleUpdateAvatar}
        customPhotos={customPhotos}
        onAddCustomPhotos={handleAddCustomPhotos}
        onUpdateCustomPhoto={handleUpdateCustomPhoto}
        onRemoveCustomPhoto={handleRemoveCustomPhoto}
        statusCount={statusSlides.length}
        photoNotice={photoNotice}
        onClearPhotoNotice={() => setPhotoNotice(null)}
        isDark={isDark}
        onToggleTheme={() => setIsDark((prev) => !prev)}
        isMuted={isMuted}
        onToggleMute={() => {
          unlockAudio();
          setIsMuted((prev) => !prev);
        }}
        mood={mood}
        onChangeMood={setMood}
        onToggleChupke={handleToggleChupke}
        adultMode={adultMode}
        onToggleAdultMode={handleToggleAdultMode}
        userName={userName}
        onChangeUserName={setUserName}
        memories={memories}
        onAddMemory={(note) => setMemories((prev) => mergeMemories(prev, [note]))}
        onRemoveMemory={(idx) =>
          setMemories((prev) => prev.filter((_, itemIdx) => itemIdx !== idx))
        }
        onOpenStatus={handleOpenStatus}
        sharedPhotos={sharedPhotos}
        onOpenPhoto={handleOpenImage}
        scoreboard={scoreboard}
        onResetScoreboard={handleResetScoreboard}
        onClearChat={handleClearChat}
      />

      {/* WhatsApp Status Story Viewer */}
      <StatusViewer
        open={statusOpen}
        avatarUrl={activeAvatarUrl}
        slides={statusSlides}
        onClose={() => setStatusOpen(false)}
        onReplyToStatus={handleReplyToStatus}
      />

      {/* Photo Lightbox Modal */}
      <PhotoLightbox
        message={lightboxMessage}
        avatarUrl={activeAvatarUrl}
        onClose={() => setLightboxMessage(null)}
      />

      {/* Live Voice Call Overlay */}
      <VoiceCallModal
        open={callOpen}
        sessionId={callSessionId}
        isMuted={isMuted}
        userName={userName}
        avatarUrl={activeAvatarUrl}
        mood={mood}
        memories={memories}
        recentMessages={messages
          .filter((m) => !m.isError)
          .slice(-10)
          .map((m) => ({ sender: m.sender, text: m.text }))}
        onChangeMood={setMood}
        onClose={() => {
          callHistoryRef.current = [];
          callSessionIdRef.current = '';
          setCallSessionId('');
          setCallOpen(false);
        }}
        onVoiceTurn={handleVoiceCallTurn}
      />
    </div>
  );
}
