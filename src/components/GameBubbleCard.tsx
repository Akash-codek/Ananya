import { Check, RotateCcw } from 'lucide-react';
import type { ChatGameState } from '../types';

export interface GameInteractionCallbacks {
  onTicTacToeMove: (messageId: string, cellIndex: number) => void;
  onTicTacToeReset: (messageId: string) => void;
  onThisOrThatPick: (messageId: string, choice: 'A' | 'B') => void;
  onThisOrThatNext: (messageId: string) => void;
  onTruthOrDarePickMode: (messageId: string, mode: 'truth' | 'dare') => void;
  onTruthOrDareAnswerInChat: (messageId: string, prompt: string, mode: 'truth' | 'dare') => void;
  onQuizSelect: (messageId: string, optionIndex: number) => void;
  onQuizNext: (messageId: string) => void;
}

interface GameBubbleCardProps {
  messageId: string;
  game: ChatGameState;
  actions?: GameInteractionCallbacks;
}

export function GameBubbleCard({ messageId, game, actions }: GameBubbleCardProps) {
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
    </div>
  );
}
