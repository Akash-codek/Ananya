import { STORAGE_KEYS } from '../constants';
import type { AanyaMood, ChatGameState, CoupleScoreboard } from '../types';

export const DEFAULT_COUPLE_SCOREBOARD: CoupleScoreboard = {
  youWins: 0,
  aanyaWins: 0,
  gamesPlayed: 0,
  lovePoints: 0,
  bestStreak: 0,
  currentStreak: 0,
};

export function loadCoupleScoreboard(): CoupleScoreboard {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.coupleScoreboard);
    if (!raw) return DEFAULT_COUPLE_SCOREBOARD;
    const parsed = JSON.parse(raw) as Partial<CoupleScoreboard>;
    const num = (v: unknown) =>
      typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
    return {
      youWins: num(parsed.youWins),
      aanyaWins: num(parsed.aanyaWins),
      gamesPlayed: num(parsed.gamesPlayed),
      lovePoints: num(parsed.lovePoints),
      bestStreak: num(parsed.bestStreak),
      currentStreak: num(parsed.currentStreak),
    };
  } catch {
    return DEFAULT_COUPLE_SCOREBOARD;
  }
}

export function saveCoupleScoreboard(board: CoupleScoreboard): void {
  try {
    localStorage.setItem(STORAGE_KEYS.coupleScoreboard, JSON.stringify(board));
  } catch {
    // Ignore storage errors
  }
}

const WIN_LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
] as const;

export function evaluateTicTacToe(
  board: Array<'user' | 'aanya' | null>
): { winner: 'user' | 'aanya' | 'draw' | null; winningLine?: number[] } {
  for (const line of WIN_LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a], winningLine: [...line] };
    }
  }
  if (board.every((cell) => cell !== null)) {
    return { winner: 'draw' };
  }
  return { winner: null };
}

export function pickAanyaTicTacToeMove(board: Array<'user' | 'aanya' | null>): number {
  const emptyIndices = board
    .map((cell, idx) => (cell === null ? idx : -1))
    .filter((idx) => idx !== -1);
  if (emptyIndices.length === 0) return -1;

  for (const idx of emptyIndices) {
    const next = [...board];
    next[idx] = 'aanya';
    if (evaluateTicTacToe(next).winner === 'aanya') return idx;
  }

  if (Math.random() < 0.8) {
    for (const idx of emptyIndices) {
      const next = [...board];
      next[idx] = 'user';
      if (evaluateTicTacToe(next).winner === 'user') return idx;
    }
  }

  if (board[4] === null && Math.random() < 0.75) return 4;
  const openCorners = [0, 2, 6, 8].filter((i) => board[i] === null);
  if (openCorners.length > 0 && Math.random() < 0.7) {
    return openCorners[Math.floor(Math.random() * openCorners.length)];
  }

  return emptyIndices[Math.floor(Math.random() * emptyIndices.length)];
}

export const TICTACTOE_VERDICTS = {
  user: [
    'Jeet gaye! Chalo ab ek garam chai aur hug meri taraf se ☕❤️',
    'Smart player ho yaar, dil ke saath game bhi jeet liya 🙈🏆',
  ],
  aanya: [
    'Haha main jeeti! Ab ek pyaari si line likho mere liye 💋✨',
    'Aanya wins! Penalty: turant ek sweet compliment do mujhe 😌💋',
  ],
  draw: [
    'Tie ho gaya! Lagta hai humari soch bilkul barabar chalti hai 🤍',
    'Equal match! Ek aur round ho jaye? 😉',
  ],
};

export function pickVerdict(kind: 'user' | 'aanya' | 'draw'): string {
  const pool = TICTACTOE_VERDICTS[kind];
  return pool[Math.floor(Math.random() * pool.length)];
}

export async function fetchThisOrThatRound(params: {
  mood: AanyaMood;
  userName: string;
  memories: string[];
  recentPrompts: string[];
  sessionId: string;
}): Promise<Extract<ChatGameState, { kind: 'this_or_that' }>> {
  const response = await fetch('/api/game', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'this_or_that', ...params }),
  });
  const data = await response.json();
  return {
    kind: 'this_or_that',
    question: data.question,
    optionA: data.optionA,
    optionB: data.optionB,
    aanyaChoice: data.aanyaChoice === 'B' ? 'B' : 'A',
    aanyaReasonMatch: data.aanyaReasonMatch,
    aanyaReasonMismatch: data.aanyaReasonMismatch,
  };
}

export async function fetchTruthOrDarePrompt(params: {
  choice: 'truth' | 'dare';
  mood: AanyaMood;
  userName: string;
  memories: string[];
  recentPrompts: string[];
  sessionId: string;
}): Promise<{ prompt: string; aanyaTease: string }> {
  const response = await fetch('/api/game', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'truth_or_dare', ...params }),
  });
  const data = await response.json();
  return {
    prompt: data.prompt,
    aanyaTease: data.aanyaTease,
  };
}

export async function fetchQuizRound(params: {
  mood: AanyaMood;
  userName: string;
  memories: string[];
  recentPrompts: string[];
  sessionId: string;
  streak: number;
  totalPlayed: number;
}): Promise<Extract<ChatGameState, { kind: 'quiz' }>> {
  const response = await fetch('/api/game', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'quiz', ...params }),
  });
  const data = await response.json();
  return {
    kind: 'quiz',
    question: data.question,
    options: Array.isArray(data.options) ? data.options : [],
    correctIndex: typeof data.correctIndex === 'number' ? data.correctIndex : 0,
    rightReaction: data.rightReaction,
    wrongReaction: data.wrongReaction,
    streak: params.streak,
    totalPlayed: params.totalPlayed,
  };
}

export async function fetchTwentyQuestionsStart(params: {
  mood: AanyaMood;
  userName: string;
  memories: string[];
  recentPrompts: string[];
  sessionId: string;
}): Promise<Extract<ChatGameState, { kind: 'twenty_questions' }>> {
  const response = await fetch('/api/game', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'twenty_questions_start', ...params }),
  });
  const data = await response.json();
  return {
    kind: 'twenty_questions',
    category: data.category || 'Desi Vibe',
    secretItem: data.secretItem || 'Masala Chai',
    hintText: data.hintText,
    maxQuestions: 20,
    qaLog: [],
    status: 'playing',
  };
}

export async function fetchTwentyQuestionsAnswer(params: {
  mood: AanyaMood;
  userName: string;
  memories: string[];
  sessionId: string;
  secretItem: string;
  category: string;
  question: string;
  questionsUsed: number;
  maxQuestions: number;
}): Promise<{ answer: string; isCorrectGuess: boolean; verdictText: string }> {
  const response = await fetch('/api/game', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'twenty_questions_ask', ...params }),
  });
  const data = await response.json();
  return {
    answer: data.answer || 'Hmm close ho...',
    isCorrectGuess: Boolean(data.isCorrectGuess),
    verdictText: data.verdictText || '',
  };
}

export async function fetchRapidFireRound(params: {
  mood: AanyaMood;
  userName: string;
  memories: string[];
  recentPrompts: string[];
  sessionId: string;
}): Promise<Extract<ChatGameState, { kind: 'rapid_fire' }>> {
  const response = await fetch('/api/game', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'rapid_fire', ...params }),
  });
  const data = await response.json();
  return {
    kind: 'rapid_fire',
    questions: Array.isArray(data.questions) ? data.questions : [],
    currentIndex: 0,
    answers: [],
  };
}

export async function fetchShayariStart(params: {
  mood: AanyaMood;
  userName: string;
  memories: string[];
  recentPrompts: string[];
  sessionId: string;
}): Promise<Extract<ChatGameState, { kind: 'complete_shayari' }>> {
  const response = await fetch('/api/game', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'complete_shayari_start', ...params }),
  });
  const data = await response.json();
  return {
    kind: 'complete_shayari',
    lineOne: data.lineOne || 'Chaand ko bhi aaj thodi jalan ho rahi hogi...',
    rhymeHint: data.rhymeHint,
  };
}

export async function fetchShayariJudge(params: {
  mood: AanyaMood;
  userName: string;
  memories: string[];
  sessionId: string;
  lineOne: string;
  userLineTwo: string;
}): Promise<{ rating: string; aanyaReaction: string }> {
  const response = await fetch('/api/game', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'complete_shayari_judge', ...params }),
  });
  const data = await response.json();
  return {
    rating: data.rating || '10/10',
    aanyaReaction: data.aanyaReaction || 'Waah waah! Dil jeet liya tumne 🙈❤️',
  };
}
