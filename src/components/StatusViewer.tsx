import { useEffect, useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, SendHorizonal, X } from 'lucide-react';
import { AANYA_PROFILE, AANYA_STATUS_SLIDES } from '../constants';
import type { StatusSlide } from '../types';
import { Avatar } from './Avatar';

interface StatusViewerProps {
  open: boolean;
  avatarUrl?: string;
  slides?: StatusSlide[];
  onClose: () => void;
  onReplyToStatus: (replyText: string, statusCaption: string) => void;
}

export function StatusViewer({
  open,
  avatarUrl = AANYA_PROFILE.avatarUrl,
  slides,
  onClose,
  onReplyToStatus,
}: StatusViewerProps) {
  const activeSlides = slides && slides.length > 0 ? slides : AANYA_STATUS_SLIDES;
  const [index, setIndex] = useState(0);
  const [replyValue, setReplyValue] = useState('');
  const [isPaused, setIsPaused] = useState(false);

  useEffect(() => {
    if (!open) {
      setIndex(0);
      setReplyValue('');
      setIsPaused(false);
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') {
        setIndex((prev) => (prev < activeSlides.length - 1 ? prev + 1 : prev));
      }
      if (e.key === 'ArrowLeft') {
        setIndex((prev) => (prev > 0 ? prev - 1 : 0));
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [activeSlides.length, open, onClose]);

  useEffect(() => {
    if (index >= activeSlides.length) {
      setIndex(0);
    }
  }, [activeSlides.length, index]);

  useEffect(() => {
    if (!open || isPaused) return;
    const timer = window.setTimeout(() => {
      if (index < activeSlides.length - 1) {
        setIndex((prev) => prev + 1);
      } else {
        onClose();
      }
    }, 5500);
    return () => window.clearTimeout(timer);
  }, [activeSlides.length, open, index, isPaused, onClose]);

  if (!open) return null;

  const slide = activeSlides[index] ?? activeSlides[0];

  const handleReplySubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = replyValue.trim();
    if (!trimmed) return;
    onReplyToStatus(trimmed, slide.caption);
    setReplyValue('');
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Aanya status update"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b141a]/95 backdrop-blur-sm animate-message-in"
    >
      <div className="relative w-full h-full sm:h-[min(90dvh,760px)] sm:max-w-[430px] sm:rounded-2xl overflow-hidden bg-black flex flex-col shadow-2xl">
        {/* Background photo */}
        <img
          src={slide.imageUrl}
          alt={slide.caption}
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />

        {/* Top & bottom readability scrims */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/75 via-black/35 to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black/85 via-black/45 to-transparent" />

        {/* Progress bars + header */}
        <div className="relative z-10 px-3 pt-3">
          <div className="flex items-center gap-1.5 mb-3">
            {activeSlides.map((s, i) => (
              <div
                key={s.id}
                className="flex-1 h-[3px] rounded-full bg-white/30 overflow-hidden"
              >
                {i < index ? (
                  <div className="h-full w-full bg-white" />
                ) : i === index ? (
                  <div
                    key={`${s.id}-${isPaused ? 'p' : 'r'}`}
                    className={`h-full w-full bg-white ${isPaused ? '' : 'animate-status-progress'}`}
                    style={isPaused ? { transform: 'scaleX(0.5)', transformOrigin: 'left' } : undefined}
                  />
                ) : null}
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5 min-w-0">
              <Avatar
                src={avatarUrl}
                alt={AANYA_PROFILE.name}
                sizeClass="w-9 h-9"
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white leading-tight truncate">
                  {AANYA_PROFILE.name}
                </p>
                <p className="text-[11.5px] text-white/75 leading-tight mt-0.5 tabular-nums">
                  {slide.timeLabel}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close status"
              className="w-10 h-10 flex items-center justify-center rounded-full text-white/90 hover:bg-white/15 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Left / right tap zones */}
        <div className="relative z-10 flex-1 flex">
          <button
            type="button"
            aria-label="Previous status"
            onClick={() => setIndex((prev) => (prev > 0 ? prev - 1 : 0))}
            className="flex-1 flex items-center justify-start px-2 group cursor-pointer focus:outline-none"
          >
            {index > 0 && (
              <span className="hidden sm:flex w-8 h-8 items-center justify-center rounded-full bg-black/30 text-white/80 opacity-0 group-hover:opacity-100 transition-opacity">
                <ChevronLeft className="w-5 h-5" />
              </span>
            )}
          </button>

          <button
            type="button"
            aria-label="Next status"
            onClick={() => {
              if (index < activeSlides.length - 1) {
                setIndex((prev) => prev + 1);
              } else {
                onClose();
              }
            }}
            className="flex-1 flex items-center justify-end px-2 group cursor-pointer focus:outline-none"
          >
            <span className="hidden sm:flex w-8 h-8 items-center justify-center rounded-full bg-black/30 text-white/80 opacity-0 group-hover:opacity-100 transition-opacity">
              <ChevronRight className="w-5 h-5" />
            </span>
          </button>
        </div>

        {/* Caption & quick reply */}
        <div className="relative z-10 px-4 pb-5 pt-2">
          <p className="text-[15px] leading-snug text-white text-center mb-4 drop-shadow">
            {slide.caption}
          </p>

          <form onSubmit={handleReplySubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={replyValue}
              onFocus={() => setIsPaused(true)}
              onBlur={() => setIsPaused(false)}
              onChange={(e) => setReplyValue(e.target.value)}
              placeholder="Reply to Aanya's status..."
              aria-label="Reply to status"
              className="flex-1 h-11 px-4 rounded-full bg-white/15 backdrop-blur-md text-white placeholder:text-white/70 text-sm border border-white/25 focus:outline-none focus:ring-2 focus:ring-[#00a884]"
            />
            <button
              type="submit"
              disabled={!replyValue.trim()}
              aria-label="Send status reply"
              className="w-11 h-11 rounded-full shrink-0 flex items-center justify-center bg-[#00a884] text-white disabled:bg-white/20 disabled:text-white/50 transition-colors cursor-pointer"
            >
              <SendHorizonal className="w-[18px] h-[18px] ml-0.5" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
