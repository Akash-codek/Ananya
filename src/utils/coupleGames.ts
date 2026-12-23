import { STORAGE_KEYS } from '../constants';
import type {
  AanyaMood,
  ChatGameState,
  ChatMessage,
  CoupleGameKind,
  CoupleScoreboard,
  GameChatContext,
  GameChatEntry,
  GameHistoryEntry,
} from '../types';

export const DEFAULT_COUPLE_SCOREBOARD: CoupleScoreboard = {
  youWins: 0,
  aanyaWins: 0,
  gamesPlayed: 0,
  lovePoints: 0,
  bestStreak: 0,
  currentStreak: 0,
  gameHistory: [],
};

const VALID_GAME_KINDS = new Set<CoupleGameKind>([
  'tictactoe',
  'this_or_that',
  'truth_or_dare',
  'quiz',
  'twenty_questions',
  'rapid_fire',
  'complete_shayari',
]);

export function getGameDisplayName(kind: CoupleGameKind): string {
  switch (kind) {
    case 'tictactoe':
      return 'Heart vs Kiss';
    case 'this_or_that':
      return 'Couple Poll';
    case 'truth_or_dare':
      return 'Truth or Dare';
    case 'quiz':
      return 'Love Quiz';
    case 'twenty_questions':
      return '20 Questions';
    case 'rapid_fire':
      return 'Rapid-Fire';
    case 'complete_shayari':
      return 'Shayari Game';
  }
}

export function loadCoupleScoreboard(): CoupleScoreboard {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.coupleScoreboard);
    if (!raw) return DEFAULT_COUPLE_SCOREBOARD;
    const parsed = JSON.parse(raw) as Partial<CoupleScoreboard>;
    const num = (v: unknown) =>
      typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
    const rawHistory = Array.isArray(parsed.gameHistory) ? parsed.gameHistory : [];
    const gameHistory: GameHistoryEntry[] = rawHistory
      .filter((entry): entry is GameHistoryEntry => {
        if (typeof entry !== 'object' || entry === null) return false;
        const e = entry as Partial<GameHistoryEntry>;
        return (
          typeof e.kind === 'string' &&
          VALID_GAME_KINDS.has(e.kind as CoupleGameKind) &&
          typeof e.summary === 'string'
        );
      })
      .slice(-12)
      .map((e) => ({
        kind: e.kind,
        label: typeof e.label === 'string' && e.label.trim() ? e.label.slice(0, 40) : getGameDisplayName(e.kind),
        outcome:
          e.outcome === 'you_won' || e.outcome === 'aanya_won' || e.outcome === 'draw'
            ? e.outcome
            : 'played',
        summary: e.summary.slice(0, 120),
        at: typeof e.at === 'number' && Number.isFinite(e.at) ? e.at : Date.now(),
      }));
    return {
      youWins: num(parsed.youWins),
      aanyaWins: num(parsed.aanyaWins),
      gamesPlayed: num(parsed.gamesPlayed),
      lovePoints: num(parsed.lovePoints),
      bestStreak: num(parsed.bestStreak),
      currentStreak: num(parsed.currentStreak),
      gameHistory,
    };
  } catch {
    return DEFAULT_COUPLE_SCOREBOARD;
  }
}

const BOARD_POS_NAMES = [
  'top-left',
  'top-center',
  'top-right',
  'middle-left',
  'center',
  'middle-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
] as const;

function findNearWinSquares(
  board: Array<'user' | 'aanya' | null>,
  player: 'user' | 'aanya'
): string[] {
  const threats: string[] = [];
  for (const [a, b, c] of WIN_LINES) {
    const cells = [
      { idx: a, val: board[a] },
      { idx: b, val: board[b] },
      { idx: c, val: board[c] },
    ];
    const owned = cells.filter((x) => x.val === player).length;
    const empty = cells.filter((x) => x.val === null);
    if (owned === 2 && empty.length === 1) {
      const name = BOARD_POS_NAMES[empty[0].idx];
      if (!threats.includes(name)) threats.push(name);
    }
  }
  return threats;
}

export function summarizeActiveGame(game: ChatGameState): string {
  switch (game.kind) {
    case 'tictactoe': {
      const userMoves = game.board
        .map((cell, i) => (cell === 'user' ? BOARD_POS_NAMES[i] : null))
        .filter(Boolean);
      const aanyaMoves = game.board
        .map((cell, i) => (cell === 'aanya' ? BOARD_POS_NAMES[i] : null))
        .filter(Boolean);
      const boardDetail =
        userMoves.length > 0 || aanyaMoves.length > 0
          ? ` | Board: Partner ❤️ at [${userMoves.join(', ') || 'none'}], Aanya 💋 at [${aanyaMoves.join(', ') || 'none'}]`
          : ' | Board is empty';
      const userThreats = game.winner === null ? findNearWinSquares(game.board, 'user') : [];
      const aanyaThreats = game.winner === null ? findNearWinSquares(game.board, 'aanya') : [];
      const threatNotes: string[] = [];
      if (aanyaThreats.length > 0) {
        threatNotes.push(`Aanya is 1 move away from WINNING (needs ${aanyaThreats.join(' or ')})`);
      }
      if (userThreats.length > 0) {
        threatNotes.push(`Partner is 1 move away from WINNING (needs ${userThreats.join(' or ')})`);
      }
      const threatDetail = threatNotes.length > 0 ? ` | ALERT: ${threatNotes.join('; ')}` : '';
      if (game.winner === 'user') {
        return `Heart vs Kiss (round FINISHED: Partner WON, Aanya lost! Round score You ${game.userScore}–${game.aanyaScore} Aanya${boardDetail})`;
      }
      if (game.winner === 'aanya') {
        return `Heart vs Kiss (round FINISHED: Aanya WON! Round score You ${game.userScore}–${game.aanyaScore} Aanya${boardDetail})`;
      }
      if (game.winner === 'draw') {
        return `Heart vs Kiss (round FINISHED: Draw! Round score You ${game.userScore}–${game.aanyaScore} Aanya${boardDetail})`;
      }
      return `Heart vs Kiss (in progress — ${game.turn === 'user' ? "partner's turn" : "Aanya's turn"}, round score You ${game.userScore}–${game.aanyaScore} Aanya${boardDetail}${threatDetail})`;
    }
    case 'twenty_questions':
      return `20 Questions (status: ${game.status}, asked ${game.qaLog.length}/${game.maxQuestions})`;
    case 'quiz': {
      const pickedIdx = game.selectedIndex;
      const outcome =
        pickedIdx !== undefined
          ? pickedIdx === game.correctIndex
            ? `answered RIGHT (${game.options[pickedIdx]})`
            : `answered WRONG (picked "${game.options[pickedIdx]}", right was "${game.options[game.correctIndex]}")`
          : 'waiting for partner to pick an option';
      return `Love Quiz — Q: "${game.question.slice(0, 80)}" | Options: ${game.options.join(' / ')} | Status: ${outcome} | Quiz score: ${game.streak}/${game.totalPlayed}`;
    }
    case 'rapid_fire': {
      if (game.currentIndex >= game.questions.length) {
        const matches = game.questions.reduce(
          (acc, q, i) => (game.answers[i] === q.aanyaChoice ? acc + 1 : acc),
          0
        );
        return `Rapid-Fire FINISHED: ${matches}/${game.questions.length} matched (${Math.round((matches / Math.max(1, game.questions.length)) * 100)}% sync)`;
      }
      const q = game.questions[game.currentIndex];
      const picked = game.answers[game.currentIndex];
      return `Rapid-Fire Q${game.currentIndex + 1}/${game.questions.length}: "${q.question}" (${q.optionA} vs ${q.optionB}) | Aanya prefers: ${q.aanyaChoice === 'A' ? q.optionA : q.optionB} | Partner picked: ${picked ? (picked === 'A' ? q.optionA : q.optionB) : 'not yet'}`;
    }
    case 'truth_or_dare':
      return `Truth or Dare (${game.mode ? `${game.mode} round` : 'choosing Truth or Dare'}${game.prompt ? ` — Prompt: "${game.prompt.slice(0, 90)}"` : ''})`;
    case 'this_or_that': {
      const aanyaPick = game.aanyaChoice === 'A' ? game.optionA : game.optionB;
      const partnerPick = game.userChoice
        ? game.userChoice === 'A'
          ? game.optionA
          : game.optionB
        : 'not picked yet';
      return `Couple Poll: "${game.question}" (${game.optionA} vs ${game.optionB}) | Aanya picked: ${aanyaPick} | Partner picked: ${partnerPick}`;
    }
    case 'complete_shayari':
      return `Complete the Shayari — Line 1: "${game.lineOne}"${game.userLineTwo ? ` | Partner line 2: "${game.userLineTwo}" (rating: ${game.rating || 'pending'})` : ' | Waiting for partner line 2'}`;
  }
}

export function buildGameChatContext(
  scoreboard: CoupleScoreboard,
  messages: ChatMessage[],
  floatingGameMessageId: string | null
): GameChatContext | undefined {
  const recentGameMsg = [...messages].reverse().find((m) => Boolean(m.game));
  const floatingGameMsg = floatingGameMessageId
    ? messages.find((m) => m.id === floatingGameMessageId && Boolean(m.game))
    : undefined;
  const activeMsg = floatingGameMsg ?? recentGameMsg;
  const history = scoreboard.gameHistory ?? [];

  if (scoreboard.gamesPlayed === 0 && history.length === 0 && !activeMsg?.game) {
    return undefined;
  }

  return {
    youWins: scoreboard.youWins,
    aanyaWins: scoreboard.aanyaWins,
    gamesPlayed: scoreboard.gamesPlayed,
    lovePoints: scoreboard.lovePoints,
    bestStreak: scoreboard.bestStreak,
    currentStreak: scoreboard.currentStreak,
    lastGameKind:
      activeMsg?.game?.kind ?? (history.length > 0 ? history[history.length - 1].kind : undefined),
    recentResults: history.slice(-6).map((h) => h.summary),
    activeGameSummary: activeMsg?.game ? summarizeActiveGame(activeMsg.game) : undefined,
  };
}

export function detectGameLaunchIntent(params: {
  userText: string;
  lastAanyaText: string;
  recentMessages: ChatMessage[];
  lastGameKind: CoupleGameKind | null;
  gamesPlayed: number;
}): CoupleGameKind | null {
  const text = params.userText.toLowerCase().trim();
  if (!text) return null;

  // 1) Explicit named game requests
  if (/\b(heart\s*(?:vs|versus)\s*kiss|tic\s*-?\s*tac\s*-?\s*toe|xo\s*game)\b/i.test(text)) {
    return 'tictactoe';
  }
  if (/\b(truth\s*(?:or|ya)\s*dare)\b/i.test(text)) {
    return 'truth_or_dare';
  }
  if (/\b(this\s*(?:or|ya)\s*that|couple\s*poll)\b/i.test(text)) {
    return 'this_or_that';
  }
  if (/\b(20\s*questions?|twenty\s*questions?)\b/i.test(text)) {
    return 'twenty_questions';
  }
  if (/\b(rapid\s*-?\s*fire)\b/i.test(text)) {
    return 'rapid_fire';
  }
  if (/\b(love\s*quiz|quiz\s*khel)\b/i.test(text)) {
    return 'quiz';
  }
  if (/\b(complete\s*(?:the\s*)?shayari|shayari\s*game|adhoori\s*shayari)\b/i.test(text)) {
    return 'complete_shayari';
  }

  const fallbackKind: CoupleGameKind = params.lastGameKind ?? 'tictactoe';

  // 2) Explicit play / rematch / start-game commands
  const explicitPlayOrRematch =
    /\b(rematch|play\s*again|start\s*(?:a|the)?\s*game|open\s*(?:the\s*)?game|new\s*(?:game|round)|let'?s\s*play|ok\s*play\s*karo|play\s*karo|play\s*karen|khel(?:te|o|en|na)\s*(?:hain|na|phir|fir)?|fir\s*se\s*khel|phir\s*se\s*khel|ek\s*aur\s*(?:game|round|baar\s*khel)|game\s*(?:khel|start|on|open|laga|lagao|bhejo)|board\s*(?:open|bhejo|laga))\b/i.test(
      text
    );
  if (explicitPlayOrRematch) {
    return fallbackKind;
  }

  // 3) Taunts / challenges right after a game or when Aanya just teased about a match
  const hasRecentGame =
    params.gamesPlayed > 0 ||
    params.recentMessages.slice(-14).some((m) => Boolean(m.game));
  const aanyaChallenged = /\b(haraungi|jeet\s*(?:ke|kar)|meri\s*baari|khelte|rematch|round|game|score|heart\s*vs\s*kiss|underestimate|haar)\b/i.test(
    params.lastAanyaText.toLowerCase()
  );
  const userChallenged =
    /\b(ek\s*baar\s*(?:toh?\s*)?jeet|jeet\s*ke\s*dik(?:ha|a)o|win\s*kar\s*ke\s*dik(?:ha|a)o|hara\s*ke\s*dik(?:ha|a)o|can'?t\s*(?:even\s*)?win|cannot\s*(?:even\s*)?win|never\s*win|kitn[ia]\s*dumb|dumb\s*(?:ho|hai|girl)|you\s*(?:are|'re)\s*dumb|haar\s*gayi|haari\s*hui|prove\s*it|show\s*me\s*you\s*can\s*win)\b/i.test(
      text
    );

  if (userChallenged && (hasRecentGame || aanyaChallenged)) {
    return fallbackKind;
  }

  return null;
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

export async function fetchGameChatReply(params: {
  gameKind: CoupleGameKind;
  gameTitle: string;
  gameStateSummary: string;
  scoreboardSummary: string;
  chatLog: GameChatEntry[];
  userMessage: string;
  mood: AanyaMood;
  userName: string;
  sessionId: string;
}): Promise<string> {
  const response = await fetch('/api/game/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await response.json()) as { reply?: string };
  return data.reply?.trim() || 'Hehe chal na, pehle apni chaal chal phir baat karte hain 😏';
}
