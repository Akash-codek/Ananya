import { useState } from 'react';
import {
  Check,
  CheckCheck,
  Clock,
  ImageIcon,
  Lock,
  Mic,
  Music2,
  Pause,
  Play,
  Reply,
  RotateCcw,
  SmilePlus,
} from 'lucide-react';
import { REACTION_EMOJIS } from '../constants';
import { formatDuration } from '../utils/speech';
import type { ChatMessage } from '../types';
import { GameBubbleCard, type GameInteractionCallbacks } from './GameBubbleCard';

interface MessageBubbleProps {
  message: ChatMessage;
  showTail: boolean;
  isHighlighted?: boolean;
  isSpeaking?: boolean;
  onImageClick: (message: ChatMessage) => void;
  onReact: (messageId: string, emoji: string) => void;
  onReply: (message: ChatMessage) => void;
  onJumpToMessage: (messageId: string) => void;
  onToggleSpeak?: (message: ChatMessage) => void;
  onRetry?: () => void;
  gameActions?: GameInteractionCallbacks;
}

function formatMessageTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function ReceiptTicks({ status }: { status?: ChatMessage['status'] }) {
  if (status === 'sending') {
    return (
      <Clock
        className="w-[13px] h-[13px] text-[#667781] dark:text-[#8696a0] shrink-0"
        strokeWidth={2}
        aria-label="Sending"
      />
    );
  }
  if (status === 'sent') {
    return (
      <Check
        className="w-[15px] h-[15px] text-[#667781] dark:text-[#8696a0] shrink-0"
        strokeWidth={2.2}
        aria-label="Sent"
      />
    );
  }
  if (status === 'delivered') {
    return (
      <CheckCheck
        className="w-[15px] h-[15px] text-[#667781] dark:text-[#8696a0] shrink-0"
        strokeWidth={2.2}
        aria-label="Delivered"
      />
    );
  }
  return (
    <CheckCheck
      className="w-[15px] h-[15px] text-[#53bdeb] shrink-0"
      strokeWidth={2.2}
      aria-label="Read"
    />
  );
}

export function MessageBubble({
  message,
  showTail,
  isHighlighted = false,
  isSpeaking = false,
  onImageClick,
  onReact,
  onReply,
  onJumpToMessage,
  onToggleSpeak,
  onRetry,
  gameActions,
}: MessageBubbleProps) {
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  const isUser = message.sender === 'user';
  const isViewOnce = Boolean(message.isViewOnce);
  const hasImage = Boolean(message.imageUrl) && !isViewOnce;
  const hasSong = Boolean(message.song);
  const hasGame = Boolean(message.game);
  const timeLabel = formatMessageTime(message.timestamp);
  const isAanyaVoiceNote = !isUser && Boolean(message.isVoiceNote);

  return (
    <div
      id={`msg-${message.id}`}
      className={`group/row animate-message-in flex items-center gap-1.5 w-full ${
        isUser ? 'justify-end' : 'justify-start'
      } ${showTail ? 'mt-2.5' : 'mt-0.5'} ${message.reaction ? 'mb-3.5' : ''}`}
      onMouseLeave={() => setPickerOpen(false)}
    >
      {/* Left action controls for user messages */}
      {isUser && !message.isError && (
        <div className="hidden sm:flex items-center gap-0.5 opacity-0 group-hover/row:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
          <button
            type="button"
            onClick={() => onReply(message)}
            aria-label="Reply to message"
            title="Reply"
            className="w-7 h-7 flex items-center justify-center rounded-full bg-white/80 dark:bg-[#202c33]/90 text-[#54656f] dark:text-[#aebac1] hover:text-[#008069] dark:hover:text-[#00a884] shadow-xs cursor-pointer"
          >
            <Reply className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setPickerOpen((prev) => !prev)}
            aria-label="React to message"
            title="React"
            className="w-7 h-7 flex items-center justify-center rounded-full bg-white/80 dark:bg-[#202c33]/90 text-[#54656f] dark:text-[#aebac1] hover:text-[#008069] dark:hover:text-[#00a884] shadow-xs cursor-pointer"
          >
            <SmilePlus className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div
        className={`relative shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] dark:shadow-[0_1px_0.5px_rgba(0,0,0,0.35)] transition-shadow ${
          isHighlighted ? 'animate-reply-flash' : ''
        } ${
          hasImage
            ? 'w-[min(284px,calc(100%-56px))] sm:w-[292px] p-1.5'
            : hasGame
              ? 'w-[min(332px,88%)] px-3 pt-2.5 pb-1.5'
              : hasSong
                ? 'w-[min(320px,85%)] px-3 pt-2 pb-1.5'
                : 'max-w-[85%] sm:max-w-[70%] md:max-w-[64%] lg:max-w-[56%] px-3 pt-2 pb-1.5'
        } ${
          isUser
            ? `bg-[#d9fdd3] dark:bg-[#005c4b] text-[#111b21] dark:text-[#e9edef] rounded-xl ${
                showTail ? 'rounded-tr-[2px]' : ''
              }`
            : message.isError
              ? `bg-[#fff3f0] dark:bg-[#3a2326] text-[#7a2e2e] dark:text-[#ffd6d6] rounded-xl border border-[#f5c7c0] dark:border-[#63363c] ${
                  showTail ? 'rounded-tl-[2px]' : ''
                }`
              : `bg-white dark:bg-[#202c33] text-[#111b21] dark:text-[#e9edef] rounded-xl ${
                  showTail ? 'rounded-tl-[2px]' : ''
                }`
        }`}
        onDoubleClick={() => {
          if (!message.isError) onReact(message.id, '❤️');
        }}
      >
        {/* Floating reaction picker popover */}
        {pickerOpen && !message.isError && (
          <div
            role="menu"
            aria-label="Choose a reaction"
            className={`animate-message-in absolute -top-11 z-30 flex items-center gap-0.5 px-1.5 py-1 rounded-full bg-white dark:bg-[#233138] border border-[#e2e6ea] dark:border-[#31414a] shadow-lg ${
              isUser ? 'right-0' : 'left-0'
            }`}
          >
            {REACTION_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  onReact(message.id, emoji);
                  setPickerOpen(false);
                }}
                aria-label={`React with ${emoji}`}
                className={`w-8 h-8 flex items-center justify-center rounded-full text-[18px] hover:bg-[#f0f2f5] dark:hover:bg-[#31414a] active:scale-90 transition-transform cursor-pointer ${
                  message.reaction === emoji ? 'bg-[#d9fdd3]/70 dark:bg-[#005c4b]/70' : ''
                }`}
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        {/* Classic WhatsApp corner tail */}
        {showTail && !message.isError && (
          <svg
            viewBox="0 0 8 13"
            width="8"
            height="13"
            aria-hidden="true"
            className={`pointer-events-none absolute top-0 ${
              isUser
                ? '-right-[7px] text-[#d9fdd3] dark:text-[#005c4b]'
                : '-left-[7px] text-white dark:text-[#202c33] scale-x-[-1]'
            }`}
          >
            <path
              fill="currentColor"
              d="M5.188 1H0v11.193l6.467-8.625C7.526 2.156 6.958 1 5.188 1z"
            />
          </svg>
        )}

        {/* Quoted reply header inside bubble */}
        {message.replyTo && (
          <button
            type="button"
            onClick={() => onJumpToMessage(message.replyTo!.id)}
            className={`w-full text-left mb-1.5 px-2.5 py-1.5 rounded-lg bg-black/[0.045] dark:bg-black/25 hover:bg-black/[0.07] dark:hover:bg-black/35 transition-colors cursor-pointer ${
              hasImage ? 'mt-0.5' : ''
            }`}
          >
            <p className="text-[11.5px] font-semibold text-[#008069] dark:text-[#00a884] leading-tight">
              {message.replyTo.sender === 'user' ? 'You' : 'Aanya'}
            </p>
            <p className="text-[12.5px] text-[#54656f] dark:text-[#aebac1] truncate mt-0.5">
              {message.replyTo.text}
            </p>
          </button>
        )}

        {/* WhatsApp View Once private photo */}
        {isViewOnce && (
          !message.viewOnceOpened && message.imageUrl ? (
            <button
              type="button"
              onClick={() => onImageClick(message)}
              aria-label="Open private view-once photo"
              className="mb-1.5 w-full min-w-[228px] px-3 py-2.5 rounded-xl bg-[#f0f6f4] dark:bg-[#172429] hover:bg-[#e7f3ef] dark:hover:bg-[#1d2e35] border border-[#dce7e3] dark:border-[#2a3942] flex items-center gap-3 text-left transition-colors cursor-pointer"
            >
              <span className="w-8 h-8 rounded-full border-2 border-dashed border-[#00a884] text-[#008069] dark:text-[#00a884] text-[13px] font-bold flex items-center justify-center shrink-0">
                1
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-semibold text-[#111b21] dark:text-[#e9edef] leading-tight">
                  Photo
                </p>
                <p className="text-[11.5px] text-[#008069] dark:text-[#00a884] mt-0.5">
                  Tap to view once
                </p>
              </div>
              <Lock className="w-4 h-4 text-[#008069] dark:text-[#00a884] shrink-0" />
            </button>
          ) : (
            <div className="mb-1.5 min-w-[220px] px-3 py-2 rounded-xl bg-[#f6f7f8] dark:bg-[#182229] border border-[#e3e8eb] dark:border-[#26343d] flex items-center gap-2.5 text-[#667781] dark:text-[#8696a0]">
              <span className="w-7 h-7 rounded-full border border-dashed border-[#8696a0]/60 text-[12px] font-semibold flex items-center justify-center shrink-0 opacity-75">
                1
              </span>
              <span className="text-[13.5px] italic">Opened</span>
            </div>
          )
        )}

        {/* WhatsApp image bubble */}
        {hasImage && message.imageUrl && (
          <button
            type="button"
            onClick={() => onImageClick(message)}
            aria-label="Open photo"
            className="group relative block w-full aspect-[3/4] rounded-lg overflow-hidden bg-[#e9edef] dark:bg-[#111b21] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884]"
          >
            {!imageLoaded && !imageFailed && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#e9edef] dark:bg-[#182229]">
                <ImageIcon className="w-7 h-7 text-[#8696a0]/60 animate-pulse" />
              </div>
            )}

            {imageFailed ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center bg-gradient-to-br from-[#e7efe9] to-[#dce6e2] dark:from-[#1f2c34] dark:to-[#182229]">
                <ImageIcon className="w-8 h-8 text-[#008069] dark:text-[#00a884]" />
                <span className="text-xs text-[#54656f] dark:text-[#aebac1]">
                  Photo couldn&apos;t load right now
                </span>
              </div>
            ) : (
              <img
                src={message.imageUrl}
                alt={message.imageAlt || 'Candid photo from Aanya'}
                referrerPolicy="no-referrer"
                onLoad={() => setImageLoaded(true)}
                onError={() => {
                  setImageFailed(true);
                  setImageLoaded(true);
                }}
                className={`w-full h-full object-cover transition-all duration-300 group-hover:scale-[1.02] ${
                  imageLoaded ? 'opacity-100' : 'opacity-0'
                }`}
              />
            )}

            {!message.text && (
              <div className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/70 via-black/30 to-transparent flex items-end justify-end px-2.5 pb-1.5">
                <span className="text-[11px] tabular-nums text-white/95 flex items-center gap-1">
                  {timeLabel}
                  {isUser && <ReceiptTicks status={message.status} />}
                </span>
              </div>
            )}
          </button>
        )}

        {/* Bollywood Song Dedication Card */}
        {hasSong && message.song && (
          <div className="mb-2 p-2.5 rounded-lg bg-[#f3f6f5] dark:bg-[#172229] flex items-center gap-3 min-w-[230px]">
            <div className="w-11 h-11 rounded-lg bg-[#008069] dark:bg-[#00a884] text-white flex items-center justify-center shrink-0">
              <Music2 className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-semibold leading-tight text-[#111b21] dark:text-[#e9edef] truncate">
                {message.song.title}
              </p>
              <p className="text-[12px] text-[#54656f] dark:text-[#8696a0] truncate mt-0.5">
                {message.song.artist} · {message.song.movie}
              </p>
              <p className="text-[12px] italic text-[#008069] dark:text-[#00a884] mt-1 line-clamp-2">
                &ldquo;{message.song.line}&rdquo;
              </p>
            </div>
          </div>
        )}

        {/* Interactive Couple Game Card */}
        {hasGame && message.game && (
          <GameBubbleCard
            messageId={message.id}
            game={message.game}
            actions={gameActions}
          />
        )}

        {/* Aanya playable WhatsApp Voice Note Card (audio-only, no transcript below) */}
        {isAanyaVoiceNote && (
          <div className="px-2.5 py-2 rounded-xl bg-[#f0f6f4] dark:bg-[#172429] flex items-center gap-2.5 min-w-[232px]">
            <button
              type="button"
              onClick={() => onToggleSpeak?.(message)}
              aria-label={isSpeaking ? 'Pause voice note' : 'Play voice note'}
              className="w-9 h-9 rounded-full shrink-0 flex items-center justify-center bg-[#00a884] hover:bg-[#008f72] text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884]"
            >
              {isSpeaking ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-[3px] h-5" aria-hidden="true">
                {[10, 16, 12, 20, 14, 18, 11, 17, 13, 19, 12, 15, 9, 16, 12, 18, 10, 14].map(
                  (h, i) => (
                    <span
                      key={i}
                      className={`w-[2.5px] rounded-full transition-colors ${
                        isSpeaking
                          ? 'wave-bar bg-[#00a884]'
                          : 'bg-[#8696a0]/65 dark:bg-[#6e818c]'
                      }`}
                      style={{
                        height: `${h}px`,
                        animationDelay: isSpeaking ? `${(i % 6) * 110}ms` : undefined,
                      }}
                    />
                  )
                )}
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-[#54656f] dark:text-[#8696a0] tabular-nums">
                <span>{formatDuration(message.voiceDuration || 4)}</span>
                <span>{timeLabel}</span>
              </div>
            </div>
          </div>
        )}

        {/* User voice note compact indicator */}
        {isUser && message.isVoiceNote && (
          <div className="mb-1 flex items-center gap-1.5 text-[11.5px] font-medium text-[#008069] dark:text-[#7ce5ca]">
            <Mic className="w-3.5 h-3.5 shrink-0" />
            <span>Voice message</span>
            {typeof message.voiceDuration === 'number' && message.voiceDuration > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{formatDuration(message.voiceDuration)}</span>
              </>
            )}
          </div>
        )}

        {/* Main message text (hidden for Aanya voice notes so only the audio player shows) */}
        {message.text && !isAanyaVoiceNote && (
          <div className={`${hasImage ? 'px-1.5 pt-2 pb-1' : ''}`}>
            <p className="text-[15px] leading-[1.45] whitespace-pre-wrap break-words">
              {message.text}
            </p>

            {/* Footer row with timestamp */}
            <div className="mt-0.5 flex items-center justify-end gap-2">
              <div
                className={`flex items-center gap-1 text-[11px] leading-none tabular-nums select-none ${
                  message.isError
                    ? 'text-[#9e4747] dark:text-[#ffb4b4]'
                    : isUser
                      ? 'text-[#5b6f63] dark:text-[#a8d5cb]'
                      : 'text-[#667781] dark:text-[#8696a0]'
                }`}
              >
                <span>{timeLabel}</span>
                {isUser && <ReceiptTicks status={message.status} />}
              </div>
            </div>
          </div>
        )}

        {/* Mobile inline quick-action tap strip on tap/focus isn't bulky; keep pinned reaction clean */}
        {message.reaction && (
          <button
            type="button"
            onClick={() => onReact(message.id, message.reaction!)}
            aria-label={`Remove reaction ${message.reaction}`}
            title="Tap to remove reaction"
            className={`absolute -bottom-3 z-10 min-w-[26px] h-[24px] px-1.5 rounded-full bg-white dark:bg-[#233138] border border-[#e2e6ea] dark:border-[#31414a] shadow-sm text-[13px] leading-none flex items-center justify-center hover:scale-110 transition-transform cursor-pointer ${
              isUser ? 'right-2.5' : 'left-2.5'
            }`}
          >
            {message.reaction}
          </button>
        )}

        {message.isError && onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#b42318] dark:text-[#ffb4b4] hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884] rounded"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Try again
          </button>
        )}
      </div>

      {/* Right action controls for Aanya's messages */}
      {!isUser && !message.isError && (
        <div className="flex items-center gap-0.5 sm:opacity-0 sm:group-hover/row:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
          <button
            type="button"
            onClick={() => setPickerOpen((prev) => !prev)}
            aria-label="React to message"
            title="React"
            className="w-7 h-7 flex items-center justify-center rounded-full bg-white/80 dark:bg-[#202c33]/90 text-[#54656f] dark:text-[#aebac1] hover:text-[#008069] dark:hover:text-[#00a884] shadow-xs cursor-pointer"
          >
            <SmilePlus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onReply(message)}
            aria-label="Reply to message"
            title="Reply"
            className="w-7 h-7 flex items-center justify-center rounded-full bg-white/80 dark:bg-[#202c33]/90 text-[#54656f] dark:text-[#aebac1] hover:text-[#008069] dark:hover:text-[#00a884] shadow-xs cursor-pointer"
          >
            <Reply className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export function TypingBubble({ label }: { label?: string }) {
  return (
    <div className="animate-message-in flex justify-start mt-2">
      <div className="relative bg-white dark:bg-[#202c33] rounded-xl rounded-tl-[2px] px-3.5 py-2.5 shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] dark:shadow-[0_1px_0.5px_rgba(0,0,0,0.35)]">
        <svg
          viewBox="0 0 8 13"
          width="8"
          height="13"
          aria-hidden="true"
          className="pointer-events-none absolute top-0 -left-[7px] text-white dark:text-[#202c33] scale-x-[-1]"
        >
          <path
            fill="currentColor"
            d="M5.188 1H0v11.193l6.467-8.625C7.526 2.156 6.958 1 5.188 1z"
          />
        </svg>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 py-0.5" aria-label={label || 'Aanya is typing'}>
            <span className="typing-dot w-[7px] h-[7px] rounded-full bg-[#8696a0]" />
            <span className="typing-dot w-[7px] h-[7px] rounded-full bg-[#8696a0]" />
            <span className="typing-dot w-[7px] h-[7px] rounded-full bg-[#8696a0]" />
          </div>
          {label && (
            <span className="text-xs text-[#667781] dark:text-[#8696a0] whitespace-nowrap">
              {label}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
