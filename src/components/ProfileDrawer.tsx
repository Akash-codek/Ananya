import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Camera,
  Check,
  ImagePlus,
  Lock,
  Moon,
  Pencil,
  Plus,
  RotateCcw,
  Sun,
  Trash2,
  Trophy,
  UserCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AANYA_PROFILE, CHAT_MOOD_OPTIONS, SECRET_MOOD_META } from '../constants';
import type { AanyaMood, ChatMessage, CoupleScoreboard, CustomAanyaPhoto, CustomPhotoCategory } from '../types';
import {
  MAX_CUSTOM_PHOTOS,
  analyzeCustomPhoto,
  compressImageFile,
  formatKeywordsInput,
  parseKeywordsInput,
} from '../utils/customPhotos';
import { Avatar } from './Avatar';

interface ProfileDrawerProps {
  open: boolean;
  onClose: () => void;
  avatarUrl: string;
  hasCustomAvatar: boolean;
  onUpdateAvatar: (dataUrl: string | null) => boolean;
  customPhotos: CustomAanyaPhoto[];
  onAddCustomPhotos: (photos: CustomAanyaPhoto[]) => boolean;
  onUpdateCustomPhoto: (id: string, patch: Partial<CustomAanyaPhoto>) => boolean;
  onRemoveCustomPhoto: (id: string) => void;
  statusCount: number;
  photoNotice?: string | null;
  onClearPhotoNotice?: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  isMuted: boolean;
  onToggleMute: () => void;
  mood: AanyaMood;
  onChangeMood: (mood: AanyaMood) => void;
  onToggleChupke: () => void;
  adultMode: boolean;
  onToggleAdultMode: () => void;
  userName: string;
  onChangeUserName: (name: string) => void;
  memories: string[];
  onAddMemory: (note: string) => void;
  onRemoveMemory: (index: number) => void;
  onOpenStatus: () => void;
  sharedPhotos: ChatMessage[];
  onOpenPhoto: (message: ChatMessage) => void;
  scoreboard: CoupleScoreboard;
  onResetScoreboard: () => void;
  onClearChat: () => void;
}

export function ProfileDrawer({
  open,
  onClose,
  avatarUrl,
  hasCustomAvatar,
  onUpdateAvatar,
  customPhotos,
  onAddCustomPhotos,
  onUpdateCustomPhoto,
  onRemoveCustomPhoto,
  statusCount,
  photoNotice,
  onClearPhotoNotice,
  isDark,
  onToggleTheme,
  isMuted,
  onToggleMute,
  mood,
  onChangeMood,
  onToggleChupke,
  adultMode,
  onToggleAdultMode,
  userName,
  onChangeUserName,
  memories,
  onAddMemory,
  onRemoveMemory,
  onOpenStatus,
  sharedPhotos,
  onOpenPhoto,
  scoreboard,
  onResetScoreboard,
  onClearChat,
}: ProfileDrawerProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [newMemoryDraft, setNewMemoryDraft] = useState('');
  const [uploadCategory, setUploadCategory] = useState<CustomPhotoCategory>('selfie');
  const [photoKeywordsDraft, setPhotoKeywordsDraft] = useState('');
  const [photoLabelDraft, setPhotoLabelDraft] = useState('');
  const [editingPhotoId, setEditingPhotoId] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState<CustomPhotoCategory>('selfie');
  const [editKeywordsDraft, setEditKeywordsDraft] = useState('');
  const [editLabelDraft, setEditLabelDraft] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isProcessingImage, setIsProcessingImage] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setConfirmClear(false);
      setNewMemoryDraft('');
      setPhotoKeywordsDraft('');
      setPhotoLabelDraft('');
      setEditingPhotoId(null);
      setUploadError(null);
      setIsProcessingImage(false);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleAvatarFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    onClearPhotoNotice?.();
    setIsProcessingImage(true);
    try {
      const dataUrl = await compressImageFile(file, 400, 0.84);
      const saved = onUpdateAvatar(dataUrl);
      if (!saved) {
        setUploadError('Storage is full—try removing an older photo first.');
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Could not update profile photo.');
    } finally {
      setIsProcessingImage(false);
    }
  };

  const handleSelfieFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    const remainingSlots = MAX_CUSTOM_PHOTOS - customPhotos.length;
    if (remainingSlots <= 0) {
      setUploadError(`You can save up to ${MAX_CUSTOM_PHOTOS} custom photos. Remove one to add another.`);
      return;
    }

    setUploadError(null);
    onClearPhotoNotice?.();
    setIsProcessingImage(true);
    try {
      const selectedFiles = files.slice(0, remainingSlots);
      const cleanedLabel = photoLabelDraft.trim().slice(0, 80);
      const parsedKeywords = parseKeywordsInput(photoKeywordsDraft);

      const newPhotos = await Promise.all(
        selectedFiles.map(async (file, idx) => {
          const dataUrl = await compressImageFile(file, 700, 0.78);
          const analysis = await analyzeCustomPhoto(dataUrl, cleanedLabel, mood, userName);
          return {
            id: `custom-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
            dataUrl,
            label: cleanedLabel,
            category: uploadCategory,
            keywords: parsedKeywords.length > 0 ? parsedKeywords : undefined,
            aiDescription: analysis.aiDescription,
            statusCaption: uploadCategory === 'private' ? undefined : analysis.statusCaption,
            addedAt: Date.now(),
          } satisfies CustomAanyaPhoto;
        })
      );

      const saved = onAddCustomPhotos(newPhotos);
      if (saved) {
        setPhotoLabelDraft('');
        setPhotoKeywordsDraft('');
        if (uploadCategory === 'private' && parsedKeywords.length === 0 && newPhotos[0]) {
          setEditingPhotoId(newPhotos[0].id);
          setEditCategory('private');
          setEditKeywordsDraft('');
          setEditLabelDraft(newPhotos[0].label);
          setUploadError('Add at least one trigger keyword below so this private pic sends on match.');
        } else if (files.length > remainingSlots) {
          setUploadError(`Added ${newPhotos.length} photo(s) (max ${MAX_CUSTOM_PHOTOS} reached).`);
        }
      } else {
        setUploadError('Browser storage is full—try deleting an older photo first.');
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Could not add this photo.');
    } finally {
      setIsProcessingImage(false);
    }
  };

  const openPhotoEditor = (photo: CustomAanyaPhoto) => {
    setUploadError(null);
    setEditingPhotoId(photo.id);
    setEditCategory(photo.category === 'private' ? 'private' : 'selfie');
    setEditKeywordsDraft(formatKeywordsInput(photo.keywords));
    setEditLabelDraft(photo.label);
  };

  const handleSavePhotoEdit = () => {
    if (!editingPhotoId) return;
    const parsedKeywords = parseKeywordsInput(editKeywordsDraft);
    const saved = onUpdateCustomPhoto(editingPhotoId, {
      category: editCategory,
      keywords: parsedKeywords.length > 0 ? parsedKeywords : undefined,
      label: editLabelDraft.trim().slice(0, 80),
    });
    if (!saved) {
      setUploadError('Could not save photo settings—browser storage may be full.');
      return;
    }
    setUploadError(null);
    setEditingPhotoId(null);
  };

  const activeError = uploadError || photoNotice;

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/40 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Aanya contact info"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[360px] h-full bg-[#f0f2f5] dark:bg-[#0b141a] text-[#111b21] dark:text-[#e9edef] border-l border-[#d1d7db] dark:border-[#2a3942] shadow-2xl flex flex-col animate-message-in"
      >
        <div className="h-[60px] px-4 flex items-center gap-3 bg-white dark:bg-[#202c33] border-b border-[#e9edef] dark:border-[#2a3942] shrink-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close contact info"
            className="min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center rounded-full text-[#54656f] dark:text-[#aebac1] hover:bg-[#f0f2f5] dark:hover:bg-[#2a3942] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <h2 className="text-[16px] font-semibold font-display">
            Contact info
          </h2>
        </div>

        <div className="flex-1 overflow-y-auto chat-scroll">
          {/* Portrait card with status ring + change photo controls */}
          <div className="flex flex-col items-center text-center px-6 py-7 bg-white dark:bg-[#111b21] border-b border-[#e9edef] dark:border-[#202c33]">
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleAvatarFileChange(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenStatus();
              }}
              aria-label="View Aanya's status"
              className="p-1 rounded-full ring-2 ring-[#00a884] ring-offset-2 ring-offset-white dark:ring-offset-[#111b21] hover:scale-[1.03] transition-transform cursor-pointer"
            >
              <Avatar
                src={avatarUrl}
                alt={AANYA_PROFILE.name}
                sizeClass="w-32 h-32"
              />
            </button>
            <h3 className="mt-4 text-2xl font-semibold font-display tracking-tight">
              {AANYA_PROFILE.name}
            </h3>
            <p className="mt-1 text-sm text-[#667781] dark:text-[#8696a0]">
              {AANYA_PROFILE.mood}
            </p>
            <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                disabled={isProcessingImage}
                onClick={() => avatarInputRef.current?.click()}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#f0f2f5] dark:bg-[#202c33] hover:bg-[#e2e6ea] dark:hover:bg-[#2a3942] text-xs font-medium text-[#111b21] dark:text-[#e9edef] flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Camera className="w-3.5 h-3.5 text-[#008069] dark:text-[#00a884]" />
                <span>{isProcessingImage ? 'Saving...' : 'Change photo'}</span>
              </button>
              {hasCustomAvatar && (
                <button
                  type="button"
                  disabled={isProcessingImage}
                  onClick={() => {
                    setUploadError(null);
                    onUpdateAvatar(null);
                  }}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#f0f2f5] dark:bg-[#202c33] hover:bg-[#fee4e2] dark:hover:bg-[#3f2224] text-xs font-medium text-[#54656f] dark:text-[#aebac1] hover:text-[#d92d20] dark:hover:text-[#f97066] flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenStatus();
              }}
              className="mt-3 text-xs font-medium text-[#008069] dark:text-[#00a884] hover:underline cursor-pointer"
            >
              View status updates ({statusCount})
            </button>
          </div>

          {/* Your Name setting */}
          <div className="mt-2.5 px-6 py-4 bg-white dark:bg-[#111b21] border-y border-[#e9edef] dark:border-[#202c33]">
            <label
              htmlFor="partner-name-input"
              className="block text-xs font-medium text-[#008069] dark:text-[#00a884]"
            >
              Your name
            </label>
            <input
              id="partner-name-input"
              type="text"
              maxLength={32}
              value={userName}
              onChange={(e) => onChangeUserName(e.target.value)}
              placeholder="So Aanya calls you by name..."
              className="mt-2 w-full h-10 px-3 rounded-lg bg-[#f0f2f5] dark:bg-[#202c33] text-[14.5px] text-[#111b21] dark:text-[#e9edef] placeholder:text-[#667781] dark:placeholder:text-[#8696a0] focus:outline-none focus:ring-2 focus:ring-[#00a884]"
            />
          </div>

          {/* Couple Scoreboard */}
          <div className="mt-2.5 px-6 py-4 bg-white dark:bg-[#111b21] border-y border-[#e9edef] dark:border-[#202c33]">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[#008069] dark:text-[#00a884] flex items-center gap-1.5">
                <Trophy className="w-3.5 h-3.5" />
                <span>Couple scoreboard</span>
              </p>
              {scoreboard.gamesPlayed > 0 && (
                <button
                  type="button"
                  onClick={onResetScoreboard}
                  className="text-[11px] text-[#667781] dark:text-[#8696a0] hover:text-[#d92d20] dark:hover:text-[#f97066] cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-2 text-center">
              <div className="px-2 py-2 rounded-lg bg-[#f6f7f8] dark:bg-[#1a252b]">
                <p className="text-sm font-semibold tabular-nums text-[#111b21] dark:text-[#e9edef]">
                  {scoreboard.youWins} : {scoreboard.aanyaWins}
                </p>
                <p className="text-[10.5px] text-[#667781] dark:text-[#8696a0] mt-0.5">
                  You vs Aanya
                </p>
              </div>
              <div className="px-2 py-2 rounded-lg bg-[#f6f7f8] dark:bg-[#1a252b]">
                <p className="text-sm font-semibold tabular-nums text-[#008069] dark:text-[#00a884]">
                  {scoreboard.lovePoints}
                </p>
                <p className="text-[10.5px] text-[#667781] dark:text-[#8696a0] mt-0.5">
                  Bond pts
                </p>
              </div>
              <div className="px-2 py-2 rounded-lg bg-[#f6f7f8] dark:bg-[#1a252b]">
                <p className="text-sm font-semibold tabular-nums text-[#111b21] dark:text-[#e9edef]">
                  {scoreboard.bestStreak}
                </p>
                <p className="text-[10.5px] text-[#667781] dark:text-[#8696a0] mt-0.5">
                  Best streak
                </p>
              </div>
            </div>
          </div>

          {/* Saved Key Details / Memory */}
          <div className="mt-2.5 px-6 py-4 bg-white dark:bg-[#111b21] border-y border-[#e9edef] dark:border-[#202c33]">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[#008069] dark:text-[#00a884]">
                What Aanya remembers
              </p>
              <span className="text-xs tabular-nums text-[#667781] dark:text-[#8696a0]">
                {memories.length}/20
              </span>
            </div>
            {memories.length === 0 ? (
              <p className="mt-2 text-xs text-[#667781] dark:text-[#8696a0] leading-relaxed">
                Key details like your city, favorite food, work, or inside jokes are saved automatically as you chat.
              </p>
            ) : (
              <ul className="mt-2.5 space-y-1.5">
                {memories.map((item, idx) => (
                  <li
                    key={`${idx}-${item}`}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[#f6f7f8] dark:bg-[#1a252b] text-[13px] text-[#111b21] dark:text-[#e9edef]"
                  >
                    <span className="leading-snug break-words min-w-0 flex-1">{item}</span>
                    <button
                      type="button"
                      onClick={() => onRemoveMemory(idx)}
                      aria-label={`Forget ${item}`}
                      className="w-7 h-7 shrink-0 flex items-center justify-center rounded-md text-[#667781] dark:text-[#8696a0] hover:text-[#d92d20] dark:hover:text-[#f97066] hover:bg-[#e9edef] dark:hover:bg-[#24323a] transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const cleaned = newMemoryDraft.trim();
                if (!cleaned) return;
                onAddMemory(cleaned);
                setNewMemoryDraft('');
              }}
              className="mt-2.5 flex items-center gap-2"
            >
              <input
                type="text"
                maxLength={140}
                value={newMemoryDraft}
                onChange={(e) => setNewMemoryDraft(e.target.value)}
                placeholder="Add detail (e.g. Loves momos)"
                className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-[#f0f2f5] dark:bg-[#202c33] text-[13.5px] text-[#111b21] dark:text-[#e9edef] placeholder:text-[#667781] dark:placeholder:text-[#8696a0] focus:outline-none focus:ring-2 focus:ring-[#00a884]"
              />
              <button
                type="submit"
                disabled={!newMemoryDraft.trim()}
                aria-label="Save detail"
                className="h-9 px-2.5 rounded-lg bg-[#00a884] text-white text-xs font-medium flex items-center gap-1 hover:bg-[#008f72] disabled:opacity-40 transition-colors cursor-pointer disabled:cursor-default shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Save</span>
              </button>
            </form>
          </div>

          {/* Aanya's mood */}
          <div className="mt-2.5 px-6 py-4 bg-white dark:bg-[#111b21] border-y border-[#e9edef] dark:border-[#202c33]">
            <p className="text-xs font-medium text-[#008069] dark:text-[#00a884] mb-2.5">
              Aanya&apos;s mood
            </p>
            <div className="grid grid-cols-2 gap-2">
              {CHAT_MOOD_OPTIONS.map((option) => {
                const active = option.id === mood;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => onChangeMood(option.id)}
                    className={`px-3 py-2 rounded-lg text-left transition-colors cursor-pointer border ${
                      active
                        ? 'bg-[#e7f8f3] dark:bg-[#0c352d] border-[#00a884] text-[#006954] dark:text-[#7ef2d4]'
                        : 'bg-[#f6f7f8] dark:bg-[#1a252b] border-transparent text-[#3b4a54] dark:text-[#cbd5dc] hover:bg-[#edf0f2] dark:hover:bg-[#24323a]'
                    }`}
                  >
                    <div className="text-[13.5px] font-medium flex items-center gap-1.5">
                      <span>{option.emoji}</span>
                      <span>{option.label}</span>
                    </div>
                    <p className="text-[11px] opacity-75 mt-0.5 truncate">
                      {option.sublabel}
                    </p>
                  </button>
                );
              })}
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                role="switch"
                aria-checked={mood === 'secret'}
                onClick={onToggleChupke}
                className={`px-3 py-2.5 rounded-lg border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                  mood === 'secret'
                    ? 'bg-[#e7f8f3] dark:bg-[#0c352d] border-[#00a884] text-[#006954] dark:text-[#7ef2d4]'
                    : 'bg-[#f6f7f8] dark:bg-[#1a252b] border-transparent text-[#3b4a54] dark:text-[#cbd5dc] hover:bg-[#edf0f2] dark:hover:bg-[#24323a]'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-medium flex items-center gap-1 whitespace-nowrap">
                    <span>{SECRET_MOOD_META.emoji}</span>
                    <span>{SECRET_MOOD_META.label}</span>
                  </div>
                  <p className="text-[10.5px] opacity-75 mt-0.5 truncate">
                    Short replies
                  </p>
                </div>
                <span
                  className={`w-8 h-[18px] rounded-full p-[2px] transition-colors shrink-0 flex items-center ${
                    mood === 'secret' ? 'bg-[#00a884]' : 'bg-[#cbd5dc] dark:bg-[#3b4a54]'
                  }`}
                >
                  <span
                    className={`w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-transform ${
                      mood === 'secret' ? 'translate-x-3.5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={adultMode}
                onClick={onToggleAdultMode}
                className={`px-3 py-2.5 rounded-lg border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                  adultMode
                    ? 'bg-[#fff1f2] dark:bg-[#3b151e] border-[#e11d48] text-[#9f1239] dark:text-[#fda4af]'
                    : 'bg-[#f6f7f8] dark:bg-[#1a252b] border-transparent text-[#3b4a54] dark:text-[#cbd5dc] hover:bg-[#edf0f2] dark:hover:bg-[#24323a]'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-medium flex items-center gap-1 whitespace-nowrap">
                    <span>🔥</span>
                    <span>Adult</span>
                  </div>
                  <p className="text-[10.5px] opacity-75 mt-0.5 truncate">
                    Normal length
                  </p>
                </div>
                <span
                  className={`w-8 h-[18px] rounded-full p-[2px] transition-colors shrink-0 flex items-center ${
                    adultMode ? 'bg-[#e11d48]' : 'bg-[#cbd5dc] dark:bg-[#3b4a54]'
                  }`}
                >
                  <span
                    className={`w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-transform ${
                      adultMode ? 'translate-x-3.5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            </div>
          </div>

          {/* About */}
          <div className="mt-2.5 px-6 py-4 bg-white dark:bg-[#111b21] border-y border-[#e9edef] dark:border-[#202c33]">
            <p className="text-xs font-medium text-[#008069] dark:text-[#00a884]">
              About
            </p>
            <p className="mt-1.5 text-[15px] leading-relaxed">
              {AANYA_PROFILE.about}
            </p>
          </div>

          {/* Custom Selfies & Private Keyword Pics */}
          <div className="mt-2.5 px-6 py-4 bg-white dark:bg-[#111b21] border-y border-[#e9edef] dark:border-[#202c33]">
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => void handleSelfieFileChange(e)}
              className="hidden"
            />
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[#008069] dark:text-[#00a884]">
                Photos &amp; private keyword pics
              </p>
              <span className="text-xs tabular-nums text-[#667781] dark:text-[#8696a0]">
                {customPhotos.length}/{MAX_CUSTOM_PHOTOS}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-[#667781] dark:text-[#8696a0] leading-relaxed">
              Add selfies (used for random pics &amp; Status) or private pics that stay hidden until a chat message matches your keywords.
            </p>

            {/* Selfie vs Private mode switch */}
            <div className="mt-3 grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#f0f2f5] dark:bg-[#1a252b]">
              <button
                type="button"
                onClick={() => setUploadCategory('selfie')}
                className={`h-8 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  uploadCategory === 'selfie'
                    ? 'bg-white dark:bg-[#2a3942] text-[#008069] dark:text-[#00a884] shadow-xs'
                    : 'text-[#54656f] dark:text-[#aebac1]'
                }`}
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Selfie</span>
              </button>
              <button
                type="button"
                onClick={() => setUploadCategory('private')}
                className={`h-8 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  uploadCategory === 'private'
                    ? 'bg-white dark:bg-[#2a3942] text-[#008069] dark:text-[#00a884] shadow-xs'
                    : 'text-[#54656f] dark:text-[#aebac1]'
                }`}
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Private (keyword)</span>
              </button>
            </div>

            {activeError && (
              <div className="mt-2.5 px-3 py-2 rounded-lg bg-[#fff5f5] dark:bg-[#2b1f22] border border-[#f5c7c0] dark:border-[#593237] text-xs text-[#b42318] dark:text-[#ffd6d6]">
                {activeError}
              </div>
            )}

            <div className="mt-2.5 space-y-2">
              <input
                type="text"
                maxLength={160}
                value={photoKeywordsDraft}
                onChange={(e) => setPhotoKeywordsDraft(e.target.value)}
                placeholder={
                  uploadCategory === 'private'
                    ? 'Trigger keywords (e.g. saree, red dress, dinner)'
                    : 'Optional keywords (e.g. coffee, balcony, saree)'
                }
                aria-label="Trigger keywords separated by commas"
                className="w-full h-9 px-3 rounded-lg bg-[#f0f2f5] dark:bg-[#202c33] text-[13px] text-[#111b21] dark:text-[#e9edef] placeholder:text-[#667781] dark:placeholder:text-[#8696a0] focus:outline-none focus:ring-2 focus:ring-[#00a884]"
              />
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={80}
                  value={photoLabelDraft}
                  onChange={(e) => setPhotoLabelDraft(e.target.value)}
                  placeholder="Optional caption hint or tag"
                  aria-label="Optional photo scene or caption hint"
                  className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-[#f0f2f5] dark:bg-[#202c33] text-[13px] text-[#111b21] dark:text-[#e9edef] placeholder:text-[#667781] dark:placeholder:text-[#8696a0] focus:outline-none focus:ring-2 focus:ring-[#00a884]"
                />
                <button
                  type="button"
                  disabled={isProcessingImage || customPhotos.length >= MAX_CUSTOM_PHOTOS}
                  onClick={() => photoInputRef.current?.click()}
                  className="h-9 px-3 rounded-lg bg-[#00a884] text-white text-xs font-medium flex items-center gap-1.5 hover:bg-[#008f72] disabled:opacity-45 transition-colors cursor-pointer disabled:cursor-default shrink-0"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>{isProcessingImage ? 'Reading...' : 'Add pics'}</span>
                </button>
              </div>
            </div>

            {customPhotos.length > 0 && (
              <div className="mt-3 grid grid-cols-3 gap-2">
                {customPhotos.map((photo) => {
                  const isPrivate = photo.category === 'private';
                  const isCurrentAvatar = !isPrivate && avatarUrl === photo.dataUrl;
                  const isEditing = editingPhotoId === photo.id;
                  const keywordText = formatKeywordsInput(photo.keywords);
                  return (
                    <div
                      key={photo.id}
                      className={`relative aspect-[3/4] rounded-lg overflow-hidden bg-[#e9edef] dark:bg-[#202c33] group ${
                        isEditing ? 'ring-2 ring-[#00a884]' : ''
                      }`}
                    >
                      <img
                        src={photo.dataUrl}
                        alt={photo.label || (isPrivate ? 'Private photo' : 'Selfie photo')}
                        className="w-full h-full object-cover"
                      />
                      {isPrivate && (
                        <span
                          title="Private photo — only sent when a keyword matches"
                          className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-medium text-white flex items-center gap-0.5 backdrop-blur-sm"
                        >
                          <Lock className="w-2.5 h-2.5" />
                          <span>Private</span>
                        </span>
                      )}
                      <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openPhotoEditor(photo)}
                          aria-label="Edit keywords and privacy"
                          title="Edit keywords & privacy"
                          className={`w-6 h-6 rounded-full flex items-center justify-center backdrop-blur-sm transition-colors cursor-pointer ${
                            isEditing
                              ? 'bg-[#00a884] text-white'
                              : 'bg-black/60 text-white hover:bg-[#00a884]'
                          }`}
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        {!isPrivate && (
                          <button
                            type="button"
                            onClick={() => {
                              setUploadError(null);
                              const saved = onUpdateAvatar(photo.dataUrl);
                              if (!saved) {
                                setUploadError('Browser storage is full—try deleting an older photo first.');
                              }
                            }}
                            aria-label="Use as profile pic"
                            title={isCurrentAvatar ? 'Current profile pic' : 'Use as profile pic'}
                            className={`w-6 h-6 rounded-full flex items-center justify-center backdrop-blur-sm transition-colors cursor-pointer ${
                              isCurrentAvatar
                                ? 'bg-[#00a884] text-white'
                                : 'bg-black/60 text-white hover:bg-[#00a884]'
                            }`}
                          >
                            <UserCheck className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setUploadError(null);
                            if (editingPhotoId === photo.id) setEditingPhotoId(null);
                            onRemoveCustomPhoto(photo.id);
                          }}
                          aria-label="Remove uploaded photo"
                          title="Remove photo"
                          className="w-6 h-6 rounded-full bg-black/60 hover:bg-[#d92d20] text-white flex items-center justify-center backdrop-blur-sm transition-colors cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                      {(keywordText || photo.label) && (
                        <div className="absolute inset-x-0 bottom-0 px-1.5 py-1 bg-gradient-to-t from-black/85 via-black/50 to-transparent">
                          <p className="text-[10px] leading-tight text-white truncate">
                            {keywordText ? `# ${keywordText}` : photo.label}
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Inline editor for selected photo's keywords, privacy, and label */}
            {editingPhotoId && (
              <div className="mt-3 p-3 rounded-xl bg-[#f6f7f8] dark:bg-[#1a252b] border border-[#e2e6ea] dark:border-[#2a3942] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#111b21] dark:text-[#e9edef]">
                    Edit photo trigger
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setEditCategory('selfie')}
                      className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                        editCategory === 'selfie'
                          ? 'bg-[#00a884] text-white'
                          : 'bg-white dark:bg-[#2a3942] text-[#54656f] dark:text-[#aebac1]'
                      }`}
                    >
                      Selfie
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditCategory('private')}
                      className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                        editCategory === 'private'
                          ? 'bg-[#00a884] text-white'
                          : 'bg-white dark:bg-[#2a3942] text-[#54656f] dark:text-[#aebac1]'
                      }`}
                    >
                      Private
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  maxLength={160}
                  value={editKeywordsDraft}
                  onChange={(e) => setEditKeywordsDraft(e.target.value)}
                  placeholder="Keywords (comma-separated, e.g. saree, dinner)"
                  aria-label="Edit photo keywords"
                  className="w-full h-8 px-2.5 rounded-lg bg-white dark:bg-[#202c33] text-[12.5px] text-[#111b21] dark:text-[#e9edef] placeholder:text-[#667781] dark:placeholder:text-[#8696a0] focus:outline-none focus:ring-2 focus:ring-[#00a884]"
                />
                <input
                  type="text"
                  maxLength={80}
                  value={editLabelDraft}
                  onChange={(e) => setEditLabelDraft(e.target.value)}
                  placeholder="Optional caption hint or tag"
                  aria-label="Edit photo caption hint"
                  className="w-full h-8 px-2.5 rounded-lg bg-white dark:bg-[#202c33] text-[12.5px] text-[#111b21] dark:text-[#e9edef] placeholder:text-[#667781] dark:placeholder:text-[#8696a0] focus:outline-none focus:ring-2 focus:ring-[#00a884]"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingPhotoId(null)}
                    className="h-8 px-3 rounded-lg bg-white dark:bg-[#2a3942] text-xs font-medium text-[#54656f] dark:text-[#aebac1] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSavePhotoEdit}
                    className="h-8 px-3 rounded-lg bg-[#00a884] text-white text-xs font-medium flex items-center gap-1 hover:bg-[#008f72] cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Save</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Shared photos */}
          <div className="mt-2.5 px-6 py-4 bg-white dark:bg-[#111b21] border-y border-[#e9edef] dark:border-[#202c33]">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[#008069] dark:text-[#00a884]">
                Shared photos
              </p>
              <span className="text-xs tabular-nums text-[#667781] dark:text-[#8696a0]">
                {sharedPhotos.length}
              </span>
            </div>
            {sharedPhotos.length === 0 ? (
              <p className="mt-2.5 text-sm text-[#667781] dark:text-[#8696a0]">
                No photos shared yet. Tap the camera button in chat to ask Aanya for a candid selfie.
              </p>
            ) : (
              <div className="mt-3 grid grid-cols-3 gap-2">
                {sharedPhotos.map((photo) => (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenPhoto(photo);
                    }}
                    className="aspect-[3/4] rounded-lg overflow-hidden bg-[#e9edef] dark:bg-[#202c33] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a884]"
                  >
                    <img
                      src={photo.imageUrl}
                      alt={photo.imageAlt || 'Shared moment with Aanya'}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover hover:scale-105 transition-transform duration-200"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Preferences */}
          <div className="mt-2.5 bg-white dark:bg-[#111b21] border-y border-[#e9edef] dark:border-[#202c33] divide-y divide-[#e9edef] dark:divide-[#202c33]">
            <button
              type="button"
              onClick={onToggleTheme}
              className="w-full min-h-[54px] px-6 flex items-center justify-between text-left hover:bg-[#f5f6f6] dark:hover:bg-[#202c33] transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-3 text-[15px]">
                {isDark ? (
                  <Sun className="w-5 h-5 text-[#00a884]" />
                ) : (
                  <Moon className="w-5 h-5 text-[#008069]" />
                )}
                <span>Appearance</span>
              </span>
              <span className="text-sm text-[#667781] dark:text-[#8696a0]">
                {isDark ? 'Dark' : 'Light'}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleMute}
              className="w-full min-h-[54px] px-6 flex items-center justify-between text-left hover:bg-[#f5f6f6] dark:hover:bg-[#202c33] transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-3 text-[15px]">
                {isMuted ? (
                  <VolumeX className="w-5 h-5 text-[#667781] dark:text-[#8696a0]" />
                ) : (
                  <Volume2 className="w-5 h-5 text-[#008069] dark:text-[#00a884]" />
                )}
                <span>Chat sounds</span>
              </span>
              <span className="text-sm text-[#667781] dark:text-[#8696a0]">
                {isMuted ? 'Muted' : 'On'}
              </span>
            </button>
          </div>

          {/* Clear chat with inline confirmation */}
          <div className="mt-2.5 mb-8 px-6 py-4 bg-white dark:bg-[#111b21] border-y border-[#e9edef] dark:border-[#202c33]">
            {!confirmClear ? (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="w-full min-h-[44px] flex items-center gap-3 text-[15px] text-[#d92d20] dark:text-[#f97066] hover:opacity-80 transition-opacity cursor-pointer"
              >
                <Trash2 className="w-5 h-5" />
                <span>Clear chat history</span>
              </button>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-[#54656f] dark:text-[#aebac1]">
                  Start a fresh conversation with Aanya? Your saved messages will be cleared.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClearChat();
                      setConfirmClear(false);
                      onClose();
                    }}
                    className="flex-1 min-h-[40px] px-4 rounded-lg bg-[#d92d20] text-white text-sm font-medium hover:bg-[#b42318] transition-colors cursor-pointer"
                  >
                    Clear chat
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="flex-1 min-h-[40px] px-4 rounded-lg bg-[#f0f2f5] dark:bg-[#2a3942] text-[#111b21] dark:text-[#e9edef] text-sm font-medium hover:bg-[#e2e6ea] dark:hover:bg-[#364752] transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
