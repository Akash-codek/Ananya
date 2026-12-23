export type MessageSender = 'user' | 'aanya';

export type MessageStatus = 'sending' | 'sent' | 'delivered' | 'read';

export type AanyaMood = 'sweet' | 'filmy' | 'nakhre' | 'latenight' | 'secret';

export type SpecialAction = 'shayari' | 'song' | 'dialogue' | 'game';

export interface ReplyQuote {
  id: string;
  sender: MessageSender;
  text: string;
}

export interface SongDedication {
  title: string;
  artist: string;
  movie: string;
  line: string;
}

export type CoupleGameKind =
  | 'tictactoe'
  | 'this_or_that'
  | 'truth_or_dare'
  | 'quiz'
  | 'twenty_questions'
  | 'rapid_fire'
  | 'complete_shayari';

export interface GameHistoryEntry {
  kind: CoupleGameKind;
  label: string;
  outcome: 'you_won' | 'aanya_won' | 'draw' | 'played';
  summary: string;
  at: number;
}

export interface CoupleScoreboard {
  youWins: number;
  aanyaWins: number;
  gamesPlayed: number;
  lovePoints: number;
  bestStreak: number;
  currentStreak: number;
  gameHistory?: GameHistoryEntry[];
}

export interface GameChatContext {
  youWins: number;
  aanyaWins: number;
  gamesPlayed: number;
  lovePoints: number;
  bestStreak: number;
  currentStreak: number;
  lastGameKind?: CoupleGameKind;
  recentResults: string[];
  activeGameSummary?: string;
}

export interface GameChatEntry {
  sender: 'user' | 'aanya';
  text: string;
}

export type ChatGameState =
  | {
      kind: 'tictactoe';
      board: Array<'user' | 'aanya' | null>;
      turn: 'user' | 'aanya';
      winner: 'user' | 'aanya' | 'draw' | null;
      winningLine?: number[];
      verdictText?: string;
      userScore: number;
      aanyaScore: number;
      chatLog?: GameChatEntry[];
      isChatLoading?: boolean;
    }
  | {
      kind: 'this_or_that';
      question: string;
      optionA: string;
      optionB: string;
      aanyaChoice: 'A' | 'B';
      aanyaReasonMatch: string;
      aanyaReasonMismatch: string;
      userChoice?: 'A' | 'B';
      isLoadingNext?: boolean;
      chatLog?: GameChatEntry[];
      isChatLoading?: boolean;
    }
  | {
      kind: 'truth_or_dare';
      mode?: 'truth' | 'dare';
      prompt?: string;
      aanyaTease?: string;
      isLoading?: boolean;
      answered?: boolean;
      chatLog?: GameChatEntry[];
      isChatLoading?: boolean;
    }
  | {
      kind: 'quiz';
      question: string;
      options: string[];
      correctIndex: number;
      rightReaction: string;
      wrongReaction: string;
      selectedIndex?: number;
      streak: number;
      totalPlayed: number;
      isLoadingNext?: boolean;
      chatLog?: GameChatEntry[];
      isChatLoading?: boolean;
    }
  | {
      kind: 'twenty_questions';
      category: string;
      secretItem: string;
      hintText?: string;
      maxQuestions: number;
      qaLog: Array<{ question: string; answer: string; isCorrect?: boolean }>;
      status: 'playing' | 'won' | 'lost' | 'gave_up';
      verdictText?: string;
      isLoading?: boolean;
      isLoadingNext?: boolean;
    }
  | {
      kind: 'rapid_fire';
      questions: Array<{
        question: string;
        optionA: string;
        optionB: string;
        aanyaChoice: 'A' | 'B';
        matchNote: string;
        mismatchNote: string;
      }>;
      currentIndex: number;
      answers: Array<'A' | 'B'>;
      isLoadingNext?: boolean;
      chatLog?: GameChatEntry[];
      isChatLoading?: boolean;
    }
  | {
      kind: 'complete_shayari';
      lineOne: string;
      rhymeHint?: string;
      userLineTwo?: string;
      rating?: string;
      aanyaReaction?: string;
      isLoading?: boolean;
      isLoadingNext?: boolean;
      chatLog?: GameChatEntry[];
      isChatLoading?: boolean;
    };

export interface ChatMessage {
  id: string;
  sender: MessageSender;
  text: string;
  timestamp: number;
  status?: MessageStatus;
  imageUrl?: string;
  imageId?: string;
  imageAlt?: string;
  isViewOnce?: boolean;
  viewOnceOpened?: boolean;
  isError?: boolean;
  reaction?: string;
  replyTo?: ReplyQuote;
  song?: SongDedication;
  actionTag?: SpecialAction;
  isVoiceNote?: boolean;
  voiceDuration?: number;
  game?: ChatGameState;
}

export interface ChatApiRequest {
  messages: Array<{
    sender: MessageSender;
    text: string;
    hasImage?: boolean;
    replyToText?: string;
  }>;
  requestPhoto?: boolean;
  sentPhotoIds?: string[];
  customPhotos?: Array<{
    id: string;
    label: string;
    category?: CustomPhotoCategory;
    keywords?: string[];
    aiDescription?: string;
  }>;
  mood?: AanyaMood;
  userName?: string;
  action?: SpecialAction;
  localHour?: number;
  localTime?: string;
  localDate?: string;
  timeZone?: string;
  memories?: string[];
  isVoiceCall?: boolean;
  adultMode?: boolean;
  gameContext?: GameChatContext;
}

export type CustomPhotoCategory = 'selfie' | 'private';

export interface CustomAanyaPhoto {
  id: string;
  dataUrl: string;
  label: string;
  category?: CustomPhotoCategory;
  keywords?: string[];
  aiDescription?: string;
  statusCaption?: string;
  addedAt?: number;
}

export interface StatusSlide {
  id: string;
  imageUrl: string;
  caption: string;
  timeLabel: string;
}

export interface ChatApiResponse {
  reply: string;
  imageUrl?: string;
  imageId?: string;
  imageAlt?: string;
  isCustomPhoto?: boolean;
  isPrivatePhoto?: boolean;
  photoFallback?: boolean;
  isPhotoRequest: boolean;
  isVoiceNote?: boolean;
  song?: SongDedication;
  actionTag?: SpecialAction;
  memoryUpdates?: string[];
}

export type PresenceStatus =
  | 'Online'
  | 'Typing...'
  | 'Sending a photo...'
  | 'Writing shayari...'
  | 'Picking a song...'
  | 'Last seen just now';
