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

export type CoupleGameKind = 'tictactoe' | 'this_or_that' | 'truth_or_dare' | 'quiz';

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
    }
  | {
      kind: 'truth_or_dare';
      mode?: 'truth' | 'dare';
      prompt?: string;
      aanyaTease?: string;
      isLoading?: boolean;
      answered?: boolean;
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
  customPhotos?: Array<{ id: string; label: string; aiDescription?: string }>;
  mood?: AanyaMood;
  userName?: string;
  action?: SpecialAction;
  localHour?: number;
  localTime?: string;
  localDate?: string;
  timeZone?: string;
  memories?: string[];
  isVoiceCall?: boolean;
}

export interface CustomAanyaPhoto {
  id: string;
  dataUrl: string;
  label: string;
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
