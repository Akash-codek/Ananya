import { useEffect, useRef, useState } from 'react';
import { EMOJI_CATEGORIES } from '../constants';

interface EmojiPickerProps {
  open: boolean;
  onSelect: (emoji: string) => void;
  onClose: () => void;
}

export function EmojiPicker({ open, onSelect, onClose }: EmojiPickerProps) {
  const [activeCategory, setActiveCategory] = useState<string>(EMOJI_CATEGORIES[0].id);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (
        containerRef.current &&
        target &&
        !containerRef.current.contains(target) &&
        !(target as HTMLElement).closest?.('[data-emoji-trigger="true"]')
      ) {
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const current =
    EMOJI_CATEGORIES.find((c) => c.id === activeCategory) ?? EMOJI_CATEGORIES[0];

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Emoji picker"
      className="animate-message-in absolute bottom-[calc(100%+10px)] left-2 sm:left-3 z-40 w-[min(320px,calc(100vw-24px))] rounded-2xl bg-white dark:bg-[#233138] border border-[#e2e6ea] dark:border-[#2f3d45] shadow-xl overflow-hidden"
    >
      <div className="flex items-center gap-1 p-1.5 bg-[#f0f2f5] dark:bg-[#1a252b] border-b border-[#e2e6ea] dark:border-[#2a3942]">
        {EMOJI_CATEGORIES.map((category) => {
          const isActive = category.id === current.id;
          return (
            <button
              key={category.id}
              type="button"
              onClick={() => setActiveCategory(category.id)}
              className={`flex-1 py-1.5 px-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884] ${
                isActive
                  ? 'bg-white dark:bg-[#2a3942] text-[#008069] dark:text-[#00a884] shadow-xs'
                  : 'text-[#54656f] dark:text-[#8696a0] hover:text-[#111b21] dark:hover:text-[#e9edef]'
              }`}
            >
              {category.label}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-8 gap-0.5 p-2.5 max-h-[210px] overflow-y-auto chat-scroll">
        {current.emojis.map((emoji) => (
          <button
            key={`${current.id}-${emoji}`}
            type="button"
            onClick={() => onSelect(emoji)}
            aria-label={`Insert ${emoji}`}
            className="h-9 w-9 flex items-center justify-center rounded-lg text-[21px] leading-none hover:bg-[#f0f2f5] dark:hover:bg-[#2a3942] active:scale-90 transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884]"
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
}
