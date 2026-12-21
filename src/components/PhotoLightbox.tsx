import { useEffect } from 'react';
import { X } from 'lucide-react';
import type { ChatMessage } from '../types';
import { AANYA_PROFILE } from '../constants';
import { Avatar } from './Avatar';

interface PhotoLightboxProps {
  message: ChatMessage | null;
  avatarUrl?: string;
  onClose: () => void;
}

export function PhotoLightbox({
  message,
  avatarUrl = AANYA_PROFILE.avatarUrl,
  onClose,
}: PhotoLightboxProps) {
  useEffect(() => {
    if (!message) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [message, onClose]);

  if (!message || !message.imageUrl) return null;

  const formattedTime = new Date(message.timestamp).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Photo viewer"
      onClick={onClose}
      className="fixed inset-0 z-50 flex flex-col bg-[#0b141a]/95 backdrop-blur-sm animate-message-in"
    >
      {/* Top bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex items-center justify-between px-4 py-3 border-b border-white/10"
      >
        <div className="flex items-center gap-3 min-w-0">
          <Avatar
            src={avatarUrl}
            alt={AANYA_PROFILE.name}
            sizeClass="w-10 h-10"
          />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white truncate">
              {AANYA_PROFILE.name}
            </p>
            <p className="text-xs text-white/65 tabular-nums truncate">
              {formattedTime}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close photo viewer"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-white/85 hover:text-white hover:bg-white/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884]"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Centered image */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-4 sm:p-8">
        <img
          src={message.imageUrl}
          alt={message.imageAlt || 'Photo from Aanya'}
          referrerPolicy="no-referrer"
          onClick={(e) => e.stopPropagation()}
          className="max-h-full max-w-full rounded-xl object-contain shadow-2xl"
        />
      </div>

      {/* Caption footer */}
      {message.text && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="px-6 pb-6 pt-2 text-center"
        >
          <p className="max-w-xl mx-auto text-sm sm:text-[15px] leading-relaxed text-white/90">
            {message.text}
          </p>
        </div>
      )}
    </div>
  );
}
