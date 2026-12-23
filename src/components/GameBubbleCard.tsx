import { useState, type FormEvent } from 'react';
import { Check, HelpCircle, RotateCcw, SendHorizonal, Sparkles } from 'lucide-react';
import type { ChatGameState, GameChatEntry } from '../types';

export interface GameInteractionCallbacks {
  onTicTacToeMove: (messageId: string, cellIndex: number) => void;
  onTicTacToeReset: (messageId: string) => void;
  onThisOrThatPick: (messageId: string, choice: 'A' | 'B') => void;
  onThisOrThatNext: (messageId: string) => void;
  onTruthOrDarePickMode: (messageId: string, mode: 'truth' | 'dare') => void;
  onTruthOrDareAnswerInChat: (messageId: string, prompt: string, mode: 'truth' | 'dare') => void;
  onQuizSelect: (messageId: string, optionIndex: number) => void;
  onQuizNext: (messageId: string) => void;
  onTwentyQuestionsAsk: (messageId: string, question: string) => void;
  onTwentyQuestionsGiveUp: (messageId: string) => void;
  onTwentyQuestionsNext: (messageId: string) => void;
  onRapidFirePick: (messageId: string, choice: 'A' | 'B') => void;
  onRapidFireNextQuestion: (messageId: string) => void;
  onRapidFireReplay: (messageId: string) => void;
  onShayariSubmit: (messageId: string, lineTwo: string) => void;
  onShayariNext: (messageId: string) => void;
  onGameChatSend: (messageId: string, text: string) => void;
}

interface GameMiniChatProps {
  messageId: string;
  chatLog?: GameChatEntry[];
  isLoading?: boolean;
  placeholder?: string;
  quickPrompts: string[];
  onSend?: (messageId: string, text: string) => void;
}

function GameMiniChat({
  messageId,
  chatLog = [],
  isLoading = false,
  placeholder = 'Talk about this game...',
  quickPrompts,
  onSend,
}: GameMiniChatProps) {
  const [draft, setDraft] = useState('');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned || isLoading || !onSend) return;
    setDraft('');
    onSend(messageId, cleaned);
  };

  return (
    <div className="mt-2.5 pt-2.5 border-t border-[#dce3e6] dark:border-[#2a3942] space-y-2">
      {chatLog.length > 0 && (
        <div className="max-h-32 overflow-y-auto space-y-1.5 pr-0.5 chat-scroll">
          {chatLog.map((entry, idx) => (
            <div
              key={idx}
              className={`px-2.5 py-1.5 rounded-lg text-[12px] leading-snug ${
                entry.sender === 'user'
                  ? 'ml-6 bg-[#d9fdd3] dark:bg-[#005c4b] text-[#111b21] dark:text-[#e9edef]'
                  : 'mr-4 bg-white dark:bg-[#202c33] border border-[#dce3e6]/70 dark:border-[#2c3c46] text-[#111b21] dark:text-[#e9edef]'
              }`}
            >
              {entry.sender === 'aanya' && (
                <span className="font-semibold text-[#008069] dark:text-[#7ef2d4] mr-1">
                  Aanya:
                </span>
              )}
              <span>{entry.text}</span>
            </div>
          ))}
        </div>
      )}

      {chatLog.length === 0 && quickPrompts.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {quickPrompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={isLoading}
              onClick={() => onSend?.(messageId, prompt)}
              className="px-2 py-1 rounded-md bg-white dark:bg-[#202c33] border border-[#dce3e6] dark:border-[#2c3c46] text-[11px] text-[#3b4a54] dark:text-[#cbd5dc] hover:border-[#00a884] cursor-pointer disabled:opacity-50"
            >
              {prompt}
            </button>
          ))}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
        <input
          type="text"
          maxLength={180}
          value={draft}
          disabled={isLoading}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={isLoading ? 'Aanya is replying...' : placeholder}
          aria-label="Chat inside this game"
          className="flex-1 min-w-0 h-8.5 px-2.5 rounded-lg bg-white dark:bg-[#202c33] border border-[#dce3e6] dark:border-[#2c3c46] text-[12.5px] text-[#111b21] dark:text-[#e9edef] placeholder:text-[#667781] dark:placeholder:text-[#8696a0] focus:outline-none focus:ring-2 focus:ring-[#00a884]"
        />
        <button
          type="submit"
          disabled={isLoading || !draft.trim()}
          aria-label="Send game message"
          className="w-8.5 h-8.5 rounded-lg bg-[#00a884] hover:bg-[#008f72] disabled:opacity-45 text-white flex items-center justify-center shrink-0 cursor-pointer"
        >
          <SendHorizonal className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );
}

interface GameBubbleCardProps {
  messageId: string;
  game: ChatGameState;
  actions?: GameInteractionCallbacks;
}

export function GameBubbleCard({ messageId, game, actions }: GameBubbleCardProps) {
  const [twentyQDraft, setTwentyQDraft] = useState('');
  const [show20QHint, setShow20QHint] = useState(false);
  const [shayariDraft, setShayariDraft] = useState('');
  const [showShayariHint, setShowShayariHint] = useState(false);

  if (game.kind === 'tictactoe') {
    const winSet = new Set(game.winningLine ?? []);
    const isFinished = game.winner !== null;
    const isAanyaThinking = !isFinished && game.turn === 'aanya';

    return (
      <div className="mb-1.5 rounded-xl bg-[#f3f6f5] dark:bg-[#172229] border border-[#dce3e6] dark:border-[#2a3942] p-3">
        <div className="flex items-center justify-between gap-2 text-xs text-[#54656f] dark:text-[#8696a0]">
          <span className="font-semibold text-[#008069] dark:text-[#00a884]">
            Heart vs Kiss
          </span>
          <span className="tabular-nums">
            You {game.userScore} · {game.aanyaScore} Aanya
          </span>
        </div>

        <div
          role="grid"
          aria-label="Heart versus Kiss tic-tac-toe board"
          className="mt-2.5 grid grid-cols-3 gap-1.5"
        >
          {game.board.map((cell, idx) => {
            const isWinCell = winSet.has(idx);
            const canPlay = !isFinished && game.turn === 'user' && cell === null;
            return (
              <button
                key={idx}
                type="button"
                disabled={!canPlay}
                onClick={() => actions?.onTicTacToeMove(messageId, idx)}
                aria-label={
                  cell === 'user'
                    ? `Square ${idx + 1}: Your heart`
                    : cell === 'aanya'
                      ? `Square ${idx + 1}: Aanya kiss`
                      : `Square ${idx + 1}: Empty`
                }
                className={`h-[56px] rounded-lg border text-2xl flex items-center justify-center transition-all select-none ${
                  isWinCell
                    ? 'bg-[#e7f8f3] dark:bg-[#0c352d] border-[#00a884] scale-[1.02]'
                    : cell !== null
                      ? 'bg-white dark:bg-[#202c33] border-[#dce3e6] dark:border-[#2c3c46]'
                      : canPlay
                        ? 'bg-white dark:bg-[#202c33] border-[#dce3e6] dark:border-[#2c3c46] hover:border-[#00a884] hover:bg-[#f7fbf9] dark:hover:bg-[#1d2c33] active:scale-95 cursor-pointer'
                        : 'bg-white/70 dark:bg-[#202c33]/70 border-[#dce3e6] dark:border-[#2c3c46]'
                }`}
              >
                {cell === 'user' ? '❤️' : cell === 'aanya' ? '💋' : ''}
              </button>
            );
          })}
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-2">
          <p className="text-[12.5px] leading-snug text-[#111b21] dark:text-[#e9edef] min-w-0 flex-1">
            {isFinished
              ? game.verdictText || 'Round complete!'
              : isAanyaThinking
                ? 'Aanya is picking her move...'
                : 'Your turn — tap any square ❤️'}
          </p>
          {isFinished && (
            <button
              type="button"
              onClick={() => actions?.onTicTacToeReset(messageId)}
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#00a884] hover:bg-[#008f72] text-white text-xs font-medium flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Play again</span>
            </button>
          )}
        </div>

        <GameMiniChat
          messageId={messageId}
          chatLog={game.chatLog}
          isLoading={game.isChatLoading}
          placeholder="Tease Aanya or ask about her move..."
          quickPrompts={
            isFinished
              ? ['Rematch?', 'Kaise jeeti/haari?']
              : ['Vo kyu choose kiya?', 'Haarogi kya?']
          }
          onSend={actions?.onGameChatSend}
        />
      </div>
    );
  }

  if (game.kind === 'this_or_that') {
    const picked = game.userChoice;
    const isMatch = picked !== undefined && picked === game.aanyaChoice;
    const options: Array<{ key: 'A' | 'B'; text: string }> = [
      { key: 'A', text: game.optionA },
      { key: 'B', text: game.optionB },
    ];

    return (
      <div className="mb-1.5 rounded-xl bg-[#f3f6f5] dark:bg-[#172229] border border-[#dce3e6] dark:border-[#2a3942] p-3">
        <div className="flex items-center justify-between gap-2 text-xs text-[#54656f] dark:text-[#8696a0]">
          <span className="font-semibold text-[#008069] dark:text-[#00a884]">
            Couple Poll
          </span>
          <span>Tap your pick</span>
        </div>

        <p className="mt-1.5 text-[14.5px] font-medium leading-snug text-[#111b21] dark:text-[#e9edef]">
          {game.question}
        </p>

        <div className="mt-2.5 space-y-2">
          {options.map((opt) => {
            const userSelected = picked === opt.key;
            const aanyaSelected = picked !== undefined && game.aanyaChoice === opt.key;
            const whoPicked =
              userSelected && aanyaSelected
                ? 'You & Aanya'
                : userSelected
                  ? 'You'
                  : aanyaSelected
                    ? 'Aanya'
                    : '';

            return (
              <button
                key={opt.key}
                type="button"
                disabled={picked !== undefined || Boolean(game.isLoadingNext)}
                onClick={() => actions?.onThisOrThatPick(messageId, opt.key)}
                className={`w-full min-h-[44px] px-3 py-2 rounded-lg border text-left transition-colors flex items-center justify-between gap-2.5 ${
                  userSelected
                    ? 'bg-[#e7f8f3] dark:bg-[#0c352d] border-[#00a884] text-[#005946] dark:text-[#a6f4df]'
                    : aanyaSelected
                      ? 'bg-white dark:bg-[#202c33] border-[#00a884]/50 text-[#111b21] dark:text-[#e9edef]'
                      : picked === undefined
                        ? 'bg-white dark:bg-[#202c33] border-[#dce3e6] dark:border-[#2c3c46] hover:border-[#00a884] text-[#111b21] dark:text-[#e9edef] cursor-pointer'
                        : 'bg-white/60 dark:bg-[#202c33]/60 border-[#dce3e6] dark:border-[#2c3c46] text-[#667781] dark:text-[#8696a0]'
                }`}
              >
                <span className="text-[13.5px] leading-snug flex-1 min-w-0">
                  {opt.text}
                </span>
                {whoPicked && (
                  <span className="text-[11.5px] font-semibold text-[#008069] dark:text-[#00a884] shrink-0 flex items-center gap-1">
                    <Check className="w-3.5 h-3.5" />
                    <span>{whoPicked}</span>
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {picked !== undefined && (
          <div className="mt-2.5 pt-2.5 border-t border-[#dce3e6] dark:border-[#2a3942]">
            <p className="text-[13px] leading-relaxed text-[#111b21] dark:text-[#e9edef]">
              {isMatch ? game.aanyaReasonMatch : game.aanyaReasonMismatch}
            </p>
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                disabled={Boolean(game.isLoadingNext)}
                onClick={() => actions?.onThisOrThatNext(messageId)}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#00a884] hover:bg-[#008f72] disabled:opacity-50 text-white text-xs font-medium transition-colors cursor-pointer"
              >
                {game.isLoadingNext ? 'Loading...' : 'Next round'}
              </button>
            </div>
          </div>
        )}
        <GameMiniChat
          messageId={messageId}
          chatLog={game.chatLog}
          isLoading={game.isChatLoading}
          placeholder="Talk about these two choices..."
          quickPrompts={['Why did you pick that?', 'Tum kya chunti?']}
          onSend={actions?.onGameChatSend}
        />
      </div>
    );
  }

  if (game.kind === 'truth_or_dare') {
    const activeMode = game.mode;
    return (
      <div className="mb-1.5 rounded-xl bg-[#f3f6f5] dark:bg-[#172229] border border-[#dce3e6] dark:border-[#2a3942] p-3">
        <div className="flex items-center justify-between gap-2 text-xs text-[#54656f] dark:text-[#8696a0]">
          <span className="font-semibold text-[#008069] dark:text-[#00a884]">
            Truth or Dare
          </span>
          {activeMode && (
            <span>{activeMode === 'truth' ? 'Truth round' : 'Dare round'}</span>
          )}
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#e6ecea] dark:bg-[#111b21]">
          <button
            type="button"
            disabled={Boolean(game.isLoading)}
            onClick={() => actions?.onTruthOrDarePickMode(messageId, 'truth')}
            className={`min-h-[38px] rounded-md text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
              activeMode === 'truth'
                ? 'bg-white dark:bg-[#202c33] text-[#008069] dark:text-[#00a884] shadow-xs'
                : 'text-[#54656f] dark:text-[#aebac1] hover:text-[#111b21] dark:hover:text-[#e9edef]'
            }`}
          >
            Truth
          </button>
          <button
            type="button"
            disabled={Boolean(game.isLoading)}
            onClick={() => actions?.onTruthOrDarePickMode(messageId, 'dare')}
            className={`min-h-[38px] rounded-md text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
              activeMode === 'dare'
                ? 'bg-white dark:bg-[#202c33] text-[#008069] dark:text-[#00a884] shadow-xs'
                : 'text-[#54656f] dark:text-[#aebac1] hover:text-[#111b21] dark:hover:text-[#e9edef]'
            }`}
          >
            Dare
          </button>
        </div>

        {game.isLoading ? (
          <p className="mt-3 text-[13.5px] text-[#667781] dark:text-[#8696a0]">
            Aanya kuch interesting soch rahi hai...
          </p>
        ) : game.prompt ? (
          <div className="mt-2.5">
            <p className="text-[14.5px] font-medium leading-snug text-[#111b21] dark:text-[#e9edef]">
              {game.prompt}
            </p>
            {game.aanyaTease && (
              <p className="mt-1.5 text-[12.5px] text-[#54656f] dark:text-[#8696a0] leading-snug">
                {game.aanyaTease}
              </p>
            )}
            <div className="mt-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() =>
                  actions?.onTruthOrDareAnswerInChat(
                    messageId,
                    game.prompt!,
                    activeMode || 'truth'
                  )
                }
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#00a884] hover:bg-[#008f72] text-white text-xs font-medium transition-colors cursor-pointer"
              >
                Answer in chat
              </button>
            </div>
          </div>
        ) : (
          <p className="mt-2.5 text-[13px] text-[#54656f] dark:text-[#aebac1]">
            Choose Truth or Dare above—dekhte hain kaun kitna bold hai 🙈
          </p>
        )}
        <GameMiniChat
          messageId={messageId}
          chatLog={game.chatLog}
          isLoading={game.isChatLoading}
          placeholder="Answer or tease about this Truth/Dare..."
          quickPrompts={['Tum bhi batao!', 'Too bold yaar 🙈']}
          onSend={actions?.onGameChatSend}
        />
      </div>
    );
  }

  if (game.kind === 'twenty_questions') {
    const isPlaying = game.status === 'playing';
    const handleAskSubmit = (e: FormEvent) => {
      e.preventDefault();
      const cleaned = twentyQDraft.trim();
      if (!cleaned || game.isLoading || !isPlaying) return;
      setTwentyQDraft('');
      actions?.onTwentyQuestionsAsk(messageId, cleaned);
    };

    return (
      <div className="mb-1.5 rounded-xl bg-[#f3f6f5] dark:bg-[#172229] border border-[#dce3e6] dark:border-[#2a3942] p-3">
        <div className="flex items-center justify-between gap-2 text-xs text-[#54656f] dark:text-[#8696a0]">
          <span className="font-semibold text-[#008069] dark:text-[#00a884]">
            20 Questions · {game.category}
          </span>
          <span className="tabular-nums">
            {game.qaLog.length}/{game.maxQuestions}
          </span>
        </div>

        <p className="mt-1.5 text-[13px] leading-snug text-[#54656f] dark:text-[#aebac1]">
          Guess what Aanya is thinking! Ask yes/no questions or guess directly.
        </p>

        {game.hintText && isPlaying && (
          <div className="mt-2">
            {show20QHint ? (
              <p className="px-2.5 py-1.5 rounded-lg bg-[#e7f8f3] dark:bg-[#0c352d] text-[12px] text-[#005946] dark:text-[#a6f4df]">
                Hint: {game.hintText}
              </p>
            ) : (
              <button
                type="button"
                onClick={() => setShow20QHint(true)}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[#008069] dark:text-[#00a884] hover:underline cursor-pointer"
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span>Show Aanya&apos;s hint</span>
              </button>
            )}
          </div>
        )}

        {game.qaLog.length > 0 && (
          <div className="mt-2.5 max-h-40 overflow-y-auto space-y-1.5 pr-0.5 chat-scroll">
            {game.qaLog.map((entry, i) => (
              <div
                key={i}
                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#202c33] border border-[#dce3e6]/70 dark:border-[#2c3c46] text-[12.5px]"
              >
                <p className="font-medium text-[#111b21] dark:text-[#e9edef]">
                  Q{i + 1}: {entry.question}
                </p>
                <p className="text-[#008069] dark:text-[#7ef2d4] mt-0.5">
                  {entry.answer}
                </p>
              </div>
            ))}
          </div>
        )}

        {isPlaying ? (
          <div className="mt-2.5 space-y-2">
            {game.qaLog.length === 0 && (
              <div className="flex flex-wrap gap-1.5">
                {['Khane ki cheez hai?', 'Romantic hai?', 'Place hai?'].map((quickQ) => (
                  <button
                    key={quickQ}
                    type="button"
                    disabled={Boolean(game.isLoading)}
                    onClick={() => actions?.onTwentyQuestionsAsk(messageId, quickQ)}
                    className="px-2.5 py-1 rounded-md bg-white dark:bg-[#202c33] border border-[#dce3e6] dark:border-[#2c3c46] text-[11.5px] text-[#3b4a54] dark:text-[#cbd5dc] hover:border-[#00a884] cursor-pointer disabled:opacity-50"
                  >
                    {quickQ}
                  </button>
                ))}
              </div>
            )}

            <form onSubmit={handleAskSubmit} className="flex items-center gap-1.5">
              <input
                type="text"
                maxLength={140}
                value={twentyQDraft}
                disabled={Boolean(game.isLoading)}
                onChange={(e) => setTwentyQDraft(e.target.value)}
                placeholder="Ask yes/no or type your guess..."
                aria-label="Ask a 20 Questions question or guess"
                className="flex-1 min-w-0 h-9 px-2.5 rounded-lg bg-white dark:bg-[#202c33] border border-[#dce3e6] dark:border-[#2c3c46] text-[13px] text-[#111b21] dark:text-[#e9edef] placeholder:text-[#667781] dark:placeholder:text-[#8696a0] focus:outline-none focus:ring-2 focus:ring-[#00a884]"
              />
              <button
                type="submit"
                disabled={Boolean(game.isLoading) || !twentyQDraft.trim()}
                aria-label="Ask question"
                className="w-9 h-9 rounded-lg bg-[#00a884] hover:bg-[#008f72] disabled:opacity-45 text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                <SendHorizonal className="w-4 h-4" />
              </button>
            </form>

            {game.qaLog.length >= 2 && (
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={Boolean(game.isLoading)}
                  onClick={() => actions?.onTwentyQuestionsGiveUp(messageId)}
                  className="text-[11.5px] text-[#667781] dark:text-[#8696a0] hover:text-[#d92d20] dark:hover:text-[#f97066] cursor-pointer"
                >
                  Reveal answer
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-2.5 pt-2.5 border-t border-[#dce3e6] dark:border-[#2a3942]">
            <p className="text-[12.5px] font-semibold text-[#008069] dark:text-[#00a884]">
              Answer: {game.secretItem}
            </p>
            {game.verdictText && (
              <p className="mt-0.5 text-[13px] text-[#111b21] dark:text-[#e9edef]">
                {game.verdictText}
              </p>
            )}
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                disabled={Boolean(game.isLoadingNext)}
                onClick={() => {
                  setShow20QHint(false);
                  actions?.onTwentyQuestionsNext(messageId);
                }}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#00a884] hover:bg-[#008f72] disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{game.isLoadingNext ? 'Loading...' : 'New secret'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (game.kind === 'rapid_fire') {
    const total = game.questions.length;
    const isFinished = total > 0 && game.currentIndex >= total;

    if (isFinished) {
      const matches = game.questions.reduce(
        (acc, q, i) => (game.answers[i] === q.aanyaChoice ? acc + 1 : acc),
        0
      );
      const pct = Math.round((matches / total) * 100);
      const summary =
        pct >= 80
          ? 'Soulmate level sync! Hum dono ek hi frequency pe chalte hain 💘✨'
          : pct >= 50
            ? 'Cute balance! Thodi masti, thodi alag pasand—perfect jodi 😉🤍'
            : 'Opposites attract! Chalo ab coffee pe baith ke debate karte hain ☕😜';

      return (
        <div className="mb-1.5 rounded-xl bg-[#f3f6f5] dark:bg-[#172229] border border-[#dce3e6] dark:border-[#2a3942] p-3">
          <div className="flex items-center justify-between gap-2 text-xs text-[#54656f] dark:text-[#8696a0]">
            <span className="font-semibold text-[#008069] dark:text-[#00a884]">
              Rapid-Fire Compatibility
            </span>
            <span className="tabular-nums font-semibold text-[#008069] dark:text-[#00a884]">
              {pct}% Sync
            </span>
          </div>

          <p className="mt-2 text-lg font-semibold text-[#111b21] dark:text-[#e9edef]">
            {matches}/{total} Same Picks!
          </p>
          <p className="mt-1 text-[13px] leading-relaxed text-[#111b21] dark:text-[#e9edef]">
            {summary}
          </p>

          <div className="mt-2.5 flex justify-end">
            <button
              type="button"
              disabled={Boolean(game.isLoadingNext)}
              onClick={() => actions?.onRapidFireReplay(messageId)}
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#00a884] hover:bg-[#008f72] disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{game.isLoadingNext ? 'Loading...' : 'Play again'}</span>
            </button>
          </div>
          <GameMiniChat
            messageId={messageId}
            chatLog={game.chatLog}
            isLoading={game.isChatLoading}
            placeholder="Talk about your compatibility score..."
            quickPrompts={['Kitne % match tha?', 'Ek aur round?']}
            onSend={actions?.onGameChatSend}
          />
        </div>
      );
    }

    const q = game.questions[game.currentIndex];
    const picked = game.answers[game.currentIndex];
    const isMatch = picked !== undefined && picked === q?.aanyaChoice;
    const isLast = game.currentIndex >= total - 1;

    return (
      <div className="mb-1.5 rounded-xl bg-[#f3f6f5] dark:bg-[#172229] border border-[#dce3e6] dark:border-[#2a3942] p-3">
        <div className="flex items-center justify-between gap-2 text-xs text-[#54656f] dark:text-[#8696a0]">
          <span className="font-semibold text-[#008069] dark:text-[#00a884]">
            Rapid-Fire Compatibility
          </span>
          <span className="tabular-nums">
            {game.currentIndex + 1}/{total}
          </span>
        </div>

        {q && (
          <>
            <p className="mt-1.5 text-[14.5px] font-medium leading-snug text-[#111b21] dark:text-[#e9edef]">
              {q.question}
            </p>
            <div className="mt-2.5 space-y-1.5">
              {(
                [
                  { key: 'A', text: q.optionA },
                  { key: 'B', text: q.optionB },
                ] as const
              ).map((opt) => {
                const userSelected = picked === opt.key;
                const aanyaSelected = picked !== undefined && q.aanyaChoice === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    disabled={picked !== undefined}
                    onClick={() => actions?.onRapidFirePick(messageId, opt.key)}
                    className={`w-full min-h-[42px] px-3 py-2 rounded-lg border text-left text-[13.5px] flex items-center justify-between gap-2 transition-colors ${
                      userSelected
                        ? 'bg-[#e7f8f3] dark:bg-[#0c352d] border-[#00a884] text-[#005946] dark:text-[#a6f4df]'
                        : aanyaSelected
                          ? 'bg-white dark:bg-[#202c33] border-[#00a884]/50 text-[#111b21] dark:text-[#e9edef]'
                          : picked === undefined
                            ? 'bg-white dark:bg-[#202c33] border-[#dce3e6] dark:border-[#2c3c46] hover:border-[#00a884] text-[#111b21] dark:text-[#e9edef] cursor-pointer'
                            : 'bg-white/60 dark:bg-[#202c33]/60 border-[#dce3e6] dark:border-[#2c3c46] text-[#667781] dark:text-[#8696a0]'
                    }`}
                  >
                    <span className="min-w-0 flex-1">{opt.text}</span>
                    {(userSelected || aanyaSelected) && (
                      <span className="text-[11px] font-semibold text-[#008069] dark:text-[#00a884] shrink-0">
                        {userSelected && aanyaSelected ? 'Both' : userSelected ? 'You' : 'Aanya'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {picked !== undefined && (
              <div className="mt-2.5 pt-2 border-t border-[#dce3e6] dark:border-[#2a3942] flex items-center justify-between gap-2">
                <p className="text-[12.5px] text-[#111b21] dark:text-[#e9edef] min-w-0 flex-1">
                  {isMatch ? q.matchNote : q.mismatchNote}
                </p>
                <button
                  type="button"
                  onClick={() => actions?.onRapidFireNextQuestion(messageId)}
                  className="min-h-[34px] px-3 py-1 rounded-lg bg-[#00a884] hover:bg-[#008f72] text-white text-xs font-medium shrink-0 cursor-pointer"
                >
                  {isLast ? 'See score' : 'Next'}
                </button>
              </div>
            )}
          </>
        )}
        <GameMiniChat
          messageId={messageId}
          chatLog={game.chatLog}
          isLoading={game.isChatLoading}
          placeholder="Joke about this Rapid-Fire pick..."
          quickPrompts={['Why that pick?', 'Match hua kya?']}
          onSend={actions?.onGameChatSend}
        />
      </div>
    );
  }

  if (game.kind === 'complete_shayari') {
    const handleShayariForm = (e: FormEvent) => {
      e.preventDefault();
      const cleaned = shayariDraft.trim();
      if (!cleaned || game.isLoading || game.userLineTwo) return;
      setShayariDraft('');
      actions?.onShayariSubmit(messageId, cleaned);
    };

    return (
      <div className="mb-1.5 rounded-xl bg-[#f3f6f5] dark:bg-[#172229] border border-[#dce3e6] dark:border-[#2a3942] p-3">
        <div className="flex items-center justify-between gap-2 text-xs text-[#54656f] dark:text-[#8696a0]">
          <span className="font-semibold text-[#008069] dark:text-[#00a884]">
            Complete the Shayari
          </span>
          {game.rating && (
            <span className="font-semibold text-[#008069] dark:text-[#00a884]">
              Waah {game.rating}
            </span>
          )}
        </div>

        <div className="mt-2 p-2.5 rounded-lg bg-white dark:bg-[#202c33] border border-[#dce3e6]/70 dark:border-[#2c3c46]">
          <p className="text-[14px] italic leading-relaxed text-[#111b21] dark:text-[#e9edef]">
            &ldquo;{game.lineOne}&rdquo;
          </p>
          {game.userLineTwo && (
            <p className="mt-1 text-[14px] italic font-medium leading-relaxed text-[#008069] dark:text-[#7ef2d4]">
              &ldquo;{game.userLineTwo}&rdquo;
            </p>
          )}
        </div>

        {!game.userLineTwo ? (
          <div className="mt-2.5 space-y-2">
            {game.rhymeHint && (
              <div>
                {showShayariHint ? (
                  <p className="text-[12px] text-[#008069] dark:text-[#7ef2d4]">
                    Rhyme ideas: {game.rhymeHint}
                  </p>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowShayariHint(true)}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-[#008069] dark:text-[#00a884] hover:underline cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Rhyme hint</span>
                  </button>
                )}
              </div>
            )}
            <form onSubmit={handleShayariForm} className="flex items-center gap-1.5">
              <input
                type="text"
                maxLength={160}
                value={shayariDraft}
                disabled={Boolean(game.isLoading)}
                onChange={(e) => setShayariDraft(e.target.value)}
                placeholder="Write the 2nd line..."
                aria-label="Complete the second line of the shayari"
                className="flex-1 min-w-0 h-9 px-2.5 rounded-lg bg-white dark:bg-[#202c33] border border-[#dce3e6] dark:border-[#2c3c46] text-[13px] text-[#111b21] dark:text-[#e9edef] placeholder:text-[#667781] dark:placeholder:text-[#8696a0] focus:outline-none focus:ring-2 focus:ring-[#00a884]"
              />
              <button
                type="submit"
                disabled={Boolean(game.isLoading) || !shayariDraft.trim()}
                aria-label="Submit shayari line"
                className="h-9 px-3 rounded-lg bg-[#00a884] hover:bg-[#008f72] disabled:opacity-45 text-white text-xs font-medium shrink-0 cursor-pointer"
              >
                {game.isLoading ? '...' : 'Send'}
              </button>
            </form>
          </div>
        ) : (
          <div className="mt-2.5 pt-2 border-t border-[#dce3e6] dark:border-[#2a3942]">
            {game.aanyaReaction && (
              <p className="text-[13px] leading-relaxed text-[#111b21] dark:text-[#e9edef]">
                {game.aanyaReaction}
              </p>
            )}
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                disabled={Boolean(game.isLoadingNext)}
                onClick={() => {
                  setShowShayariHint(false);
                  actions?.onShayariNext(messageId);
                }}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#00a884] hover:bg-[#008f72] disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{game.isLoadingNext ? 'Loading...' : 'New shayari'}</span>
              </button>
            </div>
          </div>
        )}
        <GameMiniChat
          messageId={messageId}
          chatLog={game.chatLog}
          isLoading={game.isChatLoading}
          placeholder="Ask for a tip or tease about the shayari..."
          quickPrompts={['Hint do na', 'Kaisa tha mera?']}
          onSend={actions?.onGameChatSend}
        />
      </div>
    );
  }

  // Know Me Quiz
  const answered = game.selectedIndex !== undefined;
  const isRight = answered && game.selectedIndex === game.correctIndex;

  return (
    <div className="mb-1.5 rounded-xl bg-[#f3f6f5] dark:bg-[#172229] border border-[#dce3e6] dark:border-[#2a3942] p-3">
      <div className="flex items-center justify-between gap-2 text-xs text-[#54656f] dark:text-[#8696a0]">
        <span className="font-semibold text-[#008069] dark:text-[#00a884]">
          Know Me Quiz
        </span>
        <span className="tabular-nums">
          Score {game.streak}/{game.totalPlayed}
        </span>
      </div>

      <p className="mt-1.5 text-[14.5px] font-medium leading-snug text-[#111b21] dark:text-[#e9edef]">
        {game.question}
      </p>

      <div className="mt-2.5 space-y-1.5">
        {game.options.map((option, idx) => {
          const isPicked = game.selectedIndex === idx;
          const isCorrectOption = idx === game.correctIndex;

          let stateClass =
            'bg-white dark:bg-[#202c33] border-[#dce3e6] dark:border-[#2c3c46] hover:border-[#00a884] text-[#111b21] dark:text-[#e9edef] cursor-pointer';
          if (answered) {
            if (isCorrectOption) {
              stateClass =
                'bg-[#e7f8f3] dark:bg-[#0c352d] border-[#00a884] text-[#005946] dark:text-[#a6f4df]';
            } else if (isPicked) {
              stateClass =
                'bg-[#fff3f0] dark:bg-[#3a2326] border-[#d92d20]/60 text-[#7a2e2e] dark:text-[#ffd6d6]';
            } else {
              stateClass =
                'bg-white/60 dark:bg-[#202c33]/60 border-[#dce3e6] dark:border-[#2c3c46] text-[#667781] dark:text-[#8696a0]';
            }
          }

          return (
            <button
              key={idx}
              type="button"
              disabled={answered || Boolean(game.isLoadingNext)}
              onClick={() => actions?.onQuizSelect(messageId, idx)}
              className={`w-full min-h-[42px] px-3 py-2 rounded-lg border text-left text-[13.5px] leading-snug transition-colors flex items-center justify-between gap-2 ${stateClass}`}
            >
              <span className="min-w-0 flex-1">{option}</span>
              {answered && isCorrectOption && (
                <Check className="w-4 h-4 text-[#008069] dark:text-[#00a884] shrink-0" />
              )}
            </button>
          );
        })}
      </div>

      {answered && (
        <div className="mt-2.5 pt-2.5 border-t border-[#dce3e6] dark:border-[#2a3942]">
          <p className="text-[13px] leading-relaxed text-[#111b21] dark:text-[#e9edef]">
            {isRight ? game.rightReaction : game.wrongReaction}
          </p>
          <div className="mt-2 flex justify-end">
            <button
              type="button"
              disabled={Boolean(game.isLoadingNext)}
              onClick={() => actions?.onQuizNext(messageId)}
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#00a884] hover:bg-[#008f72] disabled:opacity-50 text-white text-xs font-medium transition-colors cursor-pointer"
            >
              {game.isLoadingNext ? 'Loading...' : 'Next question'}
            </button>
          </div>
        </div>
      )}
      <GameMiniChat
        messageId={messageId}
        chatLog={game.chatLog}
        isLoading={game.isChatLoading}
        placeholder="Ask for a clue or tease about the quiz..."
        quickPrompts={['Hint do na', 'Why is that right?']}
        onSend={actions?.onGameChatSend}
      />
    </div>
  );
}
