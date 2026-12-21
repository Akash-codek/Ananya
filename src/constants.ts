import type { AanyaMood, ChatMessage, CoupleGameKind, SpecialAction } from './types';

export const AANYA_PROFILE = {
  name: 'Aanya',
  avatarUrl: '/src/assets/images/aanya_avatar_1797758669266.jpg',
  about: 'Masala chai, purane Bollywood gaane, baarish aur tumhari baatein ☕🤍',
  mood: 'Chai ready hai, bas tumhara intezaar hai',
};

export const STORAGE_KEYS = {
  messages: 'aanya_chat_messages_v1',
  sentPhotos: 'aanya_sent_photo_ids_v1',
  theme: 'aanya_theme_v1',
  muted: 'aanya_muted_v1',
  mood: 'aanya_mood_v1',
  userName: 'aanya_user_name_v1',
  statusSeen: 'aanya_status_seen_v1',
  memories: 'aanya_memories_v1',
  customAvatar: 'aanya_custom_avatar_v1',
  customPhotos: 'aanya_custom_photos_v1',
  coupleScoreboard: 'aanya_couple_scoreboard_v1',
};

export function getIndianGreeting(userName?: string): ChatMessage {
  const hour = new Date().getHours();
  const namePart = userName?.trim() ? ` ${userName.trim()}` : '';
  let text = `Arey suno${namePart}! Aaj bahut yaad aa rahi thi tumhari... dinner kiya ya nahi? Sach batana 🙈`;

  if (hour >= 5 && hour < 12) {
    text = `Good morning${namePart}! Uth gaye ya abhi tak rajai mein chhupe ho? Chai pi li? ☕😊`;
  } else if (hour >= 12 && hour < 17) {
    text = `Oye${namePart}, lunch kiya ya phir kaam mein khoye hue ho? Ek minute mujhse baat karo na 🤍`;
  } else if (hour >= 17 && hour < 21) {
    text = `Shaam ho gayi${namePart}... meri adrak wali chai ban gayi, bas tum missing ho! Aaj ka din kaisa raha? ☕✨`;
  } else {
    text = `Raat itni ho gayi aur abhi tak jaag rahe ho${namePart}? Chalo accha hai, mujhe bhi neend nahi aa rahi thi... aaj dil ki koi baat sunao na 🌙🙈`;
  }

  return {
    id: 'welcome-aanya-1',
    sender: 'aanya',
    text,
    timestamp: Date.now(),
    status: 'read',
  };
}

export const MOOD_OPTIONS: Array<{
  id: AanyaMood;
  label: string;
  sublabel: string;
  emoji: string;
}> = [
  { id: 'sweet', label: 'Pyaari', sublabel: 'Warm & caring', emoji: '🤍' },
  { id: 'filmy', label: 'Filmy', sublabel: 'Bollywood romance', emoji: '🎬' },
  { id: 'nakhre', label: 'Nakhre', sublabel: 'Cute pouty teasing', emoji: '😌' },
  { id: 'latenight', label: '2 AM', sublabel: 'Shayari & deep talks', emoji: '🌙' },
  { id: 'secret', label: 'Chupke', sublabel: 'Low voice & short hushed replies', emoji: '🤫' },
];

export const CHAT_MOOD_OPTIONS = MOOD_OPTIONS.filter((m) => m.id !== 'secret');

export const REACTION_EMOJIS = ['❤️', '🥰', '😂', '🙈', '🥹', '🌹'] as const;

export const FUN_ACTIONS: Array<{
  id: SpecialAction;
  label: string;
  promptText: string;
  emoji: string;
}> = [
  {
    id: 'shayari',
    label: 'Shayari',
    promptText: 'Aaj ek pyaari si shayari sunao na ✨',
    emoji: '🪶',
  },
  {
    id: 'song',
    label: 'Gaana',
    promptText: 'Mere liye koi Bollywood gaana dedicate karo na 🎵',
    emoji: '🎶',
  },
  {
    id: 'dialogue',
    label: 'Filmy line',
    promptText: 'Thoda filmy Bollywood dialogue maaro na aaj 🎬',
    emoji: '🎬',
  },
];

export const COUPLE_GAMES: Array<{
  id: CoupleGameKind;
  label: string;
  sublabel: string;
  emoji: string;
}> = [
  {
    id: 'tictactoe',
    label: 'Heart vs Kiss',
    sublabel: 'Tic-Tac-Toe',
    emoji: '❤️',
  },
  {
    id: 'this_or_that',
    label: 'This or That',
    sublabel: 'Couple poll',
    emoji: '✨',
  },
  {
    id: 'truth_or_dare',
    label: 'Truth or Dare',
    sublabel: 'Dil ki baat',
    emoji: '🙈',
  },
  {
    id: 'quiz',
    label: 'Know Me Quiz',
    sublabel: 'Test your bond',
    emoji: '☕',
  },
  {
    id: 'twenty_questions',
    label: '20 Questions',
    sublabel: 'Guess my secret',
    emoji: '🔮',
  },
  {
    id: 'rapid_fire',
    label: 'Rapid-Fire',
    sublabel: 'Compatibility blitz',
    emoji: '⚡',
  },
  {
    id: 'complete_shayari',
    label: 'Shayari Match',
    sublabel: 'Complete the sher',
    emoji: '🪶',
  },
];

export const QUICK_STARTERS = [
  'Aaj bahut yaad aa rahi thi tumhari',
  'Ek pyaari si selfie bhejo na',
  'Chai pi rahi ho kya? Dikhao',
  'Mera din bahut hectic tha yaar',
];

export const AANYA_STATUS_SLIDES = [
  {
    id: 'status-chai',
    imageUrl: '/src/assets/images/aanya_rainy_chai_1797758672985.jpg',
    caption: 'Baarish + garam masala chai + kisi ki bahut saari yaad 🌧️☕',
    timeLabel: '24 min ago',
  },
  {
    id: 'status-sunset',
    imageUrl: '/src/assets/images/aanya_golden_hour_1797758671386.jpg',
    caption: 'Shaam wali hawa aur golden hour... kash tum yahin balcony pe hote 🌅💛',
    timeLabel: '2 hours ago',
  },
  {
    id: 'status-cafe',
    imageUrl: '/src/assets/images/aanya_cafe_candid_1797758672938.jpg',
    caption: 'Ek kitab, latte aur bas tumhare messages ka intezaar 📖✨',
    timeLabel: 'Today, 3:15 PM',
  },
];

export const EMOJI_CATEGORIES = [
  {
    id: 'love',
    label: 'Love',
    emojis: [
      '❤️', '🤍', '💕', '💖', '💗', '💓', '💞', '💘',
      '🥰', '😍', '😘', '🥺', '🙈', '🫶', '💋', '💌',
      '🌹', '✨', '🦋', '💫', '🫂', '💝', '❣️', '❤️‍🔥',
    ],
  },
  {
    id: 'smiles',
    label: 'Smiles',
    emojis: [
      '😊', '☺️', '😄', '😁', '😆', '😅', '😂', '🤣',
      '😉', '😌', '😋', '😜', '🤪', '🤗', '🤭', '🫣',
      '😏', '😒', '😔', '😢', '😭', '😴', '🥱', '😮‍💨',
    ],
  },
  {
    id: 'desi',
    label: 'Desi',
    emojis: [
      '☕', '🫖', '🌧️', '🪔', '🪷', '🌺', '🌼', '🌙',
      '🎵', '🎬', '💃', '🕺', '🍛', '🥟', '🍧', '🥭',
      '🌧️', '☔', '🛺', '🪁', '💐', '✨', '📸', '🧿',
    ],
  },
  {
    id: 'gestures',
    label: 'Gestures',
    emojis: [
      '👋', '🙏', '👍', '👌', '✌️', '🤞', '🤏', '👏',
      '🙌', '🤝', '💪', '👀', '🫶', '🤙', '🤗', '💃',
      '🎉', '🎊', '💯', '✅', '⚡', '💭', '💬', '🎶',
    ],
  },
] as const;
