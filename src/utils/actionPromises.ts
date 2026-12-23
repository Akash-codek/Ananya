import type { AanyaMood, ChatMessage, CoupleGameKind } from '../types';

export type PromisedActionType = 'photo' | 'call' | 'voice' | 'game';

export interface PendingAction {
  type: PromisedActionType;
  gameKind?: CoupleGameKind;
  targetMessageId?: string;
  immediate?: boolean;
}

const URGENT_CUE_RE =
  /\b(right\s*now|abhi|abi|just\s*a\s*sec|one\s*sec|ek\s*sec|ruko|ruk|lo\s*bhej|sending\s+(?:it|one|now|a\s*(?:pic|photo|selfie|voice))|here\s*(?:you\s*go|it\s*is)|laga\s*rahi|calling\s*(?:you\s*)?now|dial\s*kar)\b/i;

/**
 * Only explicit, unambiguous media/call commands trigger without Aanya
 * having previously promised or suggested them.
 * Vague confirmations like "chalo dekte he", "start karo", "karo", "ok",
 * "bejo" ONLY fire when Aanya suggested/promised the action first.
 */
export function detectUserDirectActionRequest(text: string): PromisedActionType | null {
  const t = text.toLowerCase().trim();
  if (!t) return null;

  // Explicit call requests
  if (
    /\b(call\s*(?:karo|karna|lagao|laga\s*do|laga\s*de|laga|me|pe\s*aao|kar\s*do|kar\s*de|karde|kardo)|phone\s*(?:karo|lagao|kar\s*do|kar\s*de)|ring\s*me|voice\s*call\s*(?:karo|lagao|start))\b/i.test(
      t
    )
  ) {
    return 'call';
  }

  // Explicit voice note requests
  if (
    /\b(voice\s*(?:note\s*)?(?:bhejo|bejo|sunao|suna\s*do|suna\s*de|send|karo|bhej|bej)|awaaz\s*(?:sunao|suna\s*do|bhejo|bejo|sunna)|awaz\s*(?:sunao|suna\s*do|bhejo|bejo)|apni\s*(?:awaaz|awaz)\s*(?:sunao|bhejo|bejo)|bol\s*ke\s*(?:sunao|bhejo|bejo)|send\s*(?:a\s*)?voice(?:\s*note)?)\b/i.test(
      t
    )
  ) {
    return 'voice';
  }

  // Explicit photo / selfie requests
  if (
    /\b((?:ek\s*)?(?:pic|photo|selfie|tasveer|dp)\s*(?:bhejo|bejo|dikhao|dikha\s*do|dikha\s*de|send|de\s*do|dedo|bhej\s*do|bhejdo|bejdo|bhej\s*de|bhej|bej)|send\s*(?:me\s*)?(?:a\s*)?(?:pic|photo|selfie)|show\s*(?:me\s*)?(?:a\s*)?(?:pic|photo|selfie)|(?:pic|photo|selfie)\s*chahiye)\b/i.test(
      t
    )
  ) {
    return 'photo';
  }

  return null;
}

export function detectAanyaPromise(
  aanyaReply: string,
  context?: {
    userText?: string;
    lastGameKind?: CoupleGameKind | null;
    targetMessageId?: string;
  }
): PendingAction | null {
  const reply = aanyaReply.trim();
  if (!reply) return null;

  const userLower = (context?.userText || '').toLowerCase();
  const urgent = URGENT_CUE_RE.test(reply);

  // Explicit or teasing photo/selfie promise
  const promisedPhoto =
    /\b((?:pic|photo|selfie|tasveer|dp)\s*(?:bhej(?:u|oon|ti|ungi|ne|di|r?ahi|\s*du|\s*doon|\s*rah[ia])|bej(?:u|oon|ti|ungi|ne|di|\s*du|\s*doon|\s*rah[ia])|dikha(?:u|oon|ti|ungi|\s*du|\s*doon|\s*rah[ia])|send\s*kar(?:u|oon|ti|ungi)?|de\s*(?:du|doon|ti|ungi)?)|sending\s+(?:you\s+)?(?:a\s+)?(?:pic|photo|selfie|one)|send\s+(?:you\s+)?(?:a\s+)?(?:pic|photo|selfie|one)|dil\s+nahi\s+todungi.{0,28}sending|ek\s+(?:cute|pyaari|hot|naughty|khaas|special)?\s*(?:si\s*)?(?:pic|photo|selfie))\b/i.test(
      reply
    ) ||
    (/\b(bhej(?:u|oon|ti|ungi|\s*du|\s*doon|\s*rah[ia])|bej(?:u|oon|ti|ungi|\s*du|\s*doon|\s*rah[ia])|sending\s+(?:one|it)|send\s+(?:one|it))\b/i.test(
      reply
    ) &&
      (/\b(pic|photo|selfie|tasveer|dikhao|bejo|bhejo)\b/i.test(userLower) ||
        /\b(pic|photo|selfie|tasveer)\b/i.test(reply)));

  // Guard: if Aanya teases ("sochna padega", "baad mein", "ya nahi"), wait for user confirmation
  const teasingWait =
    /\b(sochna\s+padega|ya\s+nahi|dekh\s*te\s*hain|dekhungi|baad\s*mein|thodi\s*der|pehle\s+ek|shart|mana\s*o|manao|wait\s+toh\s+karo)\b/i.test(
      reply
    );

  if (promisedPhoto) {
    return { type: 'photo', immediate: urgent && !teasingWait };
  }

  // Explicit or teasing voice note promise
  const promisedVoice =
    /\b(voice\s*(?:note\s*)?(?:bhej(?:u|oon|ti|ungi|\s*du|\s*doon|\s*rah[ia])|bej(?:u|oon|ti|ungi|\s*du|\s*doon|\s*rah[ia])|record\s*kar|send\s*kar)|(?:awaaz|awaz|aawaz)\s*(?:suna(?:u|oon|ti|ungi|\s*du|\s*doon|\s*rah[ia])|bhej(?:u|oon|ti|ungi|\s*du|\s*doon|\s*rah[ia]))|bol\s*ke\s*(?:suna|bhej)|recording\s+(?:a\s+)?voice|sending\s+(?:a\s+)?voice)\b/i.test(
      reply
    );
  if (promisedVoice) {
    return { type: 'voice', immediate: urgent && !teasingWait };
  }

  // Explicit or teasing call promise
  const promisedCall =
    /\b(call\s*(?:kar(?:u|oon|ti|ungi|\s*du|\s*doon|\s*rah[ia])|laga(?:u|oon|ti|ungi|\s*du|\s*doon|\s*rah[ia]))|phone\s*(?:kar(?:u|oon|ti|ungi|\s*du|\s*doon|\s*rah[ia])|laga)|calling\s*(?:you|now|right\s*now)|ringing\s*you)\b/i.test(
      reply
    );
  if (promisedCall) {
    return { type: 'call', immediate: urgent && !teasingWait };
  }

  // Explicit or teasing game / rematch / next round promise
  const promisedGame =
    /\b(rematch\s*(?:karte|khelte|khelein|chahiye|kab|lagate|karu|karen)?|play\s*again|one\s*more\s*(?:round|game|match|question|shayari)|ek\s*aur\s*(?:round|game|match|question|shayari|saawal|sawaal|baazi)|(?:new|next|agla|agli)\s*(?:round|game|match|question|shayari|baazi)|(?:phir|fir|dubara|dobara)\s*(?:se\s*)?khel|khelna\s*hai|khelte\s*hain|khelein|game\s*lagate|match\s*lagate|haar\s*mat\s*maano|bazi\s*palat|baazi\s*palat|jeetna\s*baaki)\b/i.test(
      reply
    );
  if (promisedGame) {
    return {
      type: 'game',
      gameKind: context?.lastGameKind ?? 'tictactoe',
      targetMessageId: context?.targetMessageId,
      immediate: false,
    };
  }

  return null;
}

/**
 * Scans the last few messages (including Shayari card reactions, verdictText,
 * and in-game mini-chat replies) so confirmations like "chalo dekte he",
 * "start karo", "karo", "bejo", or "ok" work strictly when Aanya suggested it.
 */
export function detectPendingActionFromMessages(
  messages: ChatMessage[],
  lastGameKind?: CoupleGameKind | null
): PendingAction | null {
  const recent = messages.filter((m) => !m.isError).slice(-6).reverse();
  let lastUserText = '';
  let sawPhotoSince = false;
  let sawVoiceSince = false;

  for (const msg of recent) {
    if (msg.sender === 'user') {
      if (!lastUserText) lastUserText = msg.text;
      continue;
    }

    if (msg.imageUrl) sawPhotoSince = true;
    if (msg.isVoiceNote) sawVoiceSince = true;

    const candidates: Array<{
      text: string;
      gameKind?: CoupleGameKind;
      targetMessageId?: string;
    }> = [];
    if (msg.text && !msg.imageUrl && !msg.isVoiceNote) {
      candidates.push({ text: msg.text });
    }
    if (msg.game) {
      if (msg.game.kind === 'complete_shayari' && msg.game.aanyaReaction) {
        candidates.push({
          text: msg.game.aanyaReaction,
          gameKind: 'complete_shayari',
          targetMessageId: msg.id,
        });
      }
      if (msg.game.kind === 'tictactoe' && msg.game.verdictText) {
        candidates.push({
          text: msg.game.verdictText,
          gameKind: 'tictactoe',
          targetMessageId: msg.id,
        });
      }
      if (msg.game.kind === 'twenty_questions' && msg.game.verdictText) {
        candidates.push({
          text: msg.game.verdictText,
          gameKind: 'twenty_questions',
          targetMessageId: msg.id,
        });
      }
      if (msg.game.kind === 'this_or_that' && msg.game.aanyaReasonMatch) {
        candidates.push({
          text: msg.game.aanyaReasonMatch,
          gameKind: 'this_or_that',
          targetMessageId: msg.id,
        });
      }
      if (msg.game.kind === 'this_or_that' && msg.game.aanyaReasonMismatch) {
        candidates.push({
          text: msg.game.aanyaReasonMismatch,
          gameKind: 'this_or_that',
          targetMessageId: msg.id,
        });
      }
      if (msg.game.kind !== 'twenty_questions' && Array.isArray(msg.game.chatLog)) {
        const lastAanyaChat = [...msg.game.chatLog].reverse().find((c) => c.sender === 'aanya');
        if (lastAanyaChat?.text) {
          candidates.push({
            text: lastAanyaChat.text,
            gameKind: msg.game.kind,
            targetMessageId: msg.id,
          });
        }
      }
    }

    for (const c of candidates) {
      const detected = detectAanyaPromise(c.text, {
        userText: lastUserText,
        lastGameKind: c.gameKind ?? lastGameKind ?? null,
        targetMessageId: c.targetMessageId,
      });
      if (detected) {
        if (detected.type === 'photo' && sawPhotoSince) continue;
        if (detected.type === 'voice' && sawVoiceSince) continue;
        return { ...detected, immediate: false };
      }
    }
  }

  return null;
}

const HINDI_CONFIRM_EXACT_RE =
  /^(?:ok|okay|okk|okie|tik|thik|theek|thek|tik\s*hai|thik\s*hai|theek\s*hai|tik\s*he|thik\s*he|theek\s*he|haan|ha|han|haanji|hanji|yes|yep|yeah|yup|sure|plz|please|pls|plzz+|chal|chalo|chal\s*phir|chal\s*fir|chalo\s*phir|chalo\s*fir|kar|karo|karlo|kar\s*lo|kardo|kar\s*do|kar\s*de|karde|kar\s*lete\s*(?:hain|hai|he)|kar\s*le|bhejo|bejo|bhej|bej|bhejdo|bejdo|bhej\s*do|bej\s*do|bhej\s*de|bej\s*de|bhejde|bejde|send|send\s*it|send\s*karo|send\s*kr|send\s*kar|dikhao|dikha\s*do|dikha\s*de|sunao|suna\s*do|suna\s*de|de\s*do|dedo|de\s*de|dede|batao|abhi|abi|jaldi|do\s*it|go\s*ahead|start|start\s*kar|start\s*karo|start\s*kar\s*do|start\s*kar\s*de|karo\s*start|maro\s*start|shuru|shuru\s*kar|shuru\s*karo|karo\s*shuru|shuru\s*kar\s*do|shuru\s*kar\s*de|shuru\s*karte\s*(?:hain|hai|he)|ready|ready\s*(?:hu|hoon)|aao|aaja|aajao|aa\s*jao|le\s*aao|ho\s*jaye|ho\s*jae|ho\s*jaaye|ho\s*ja|hoja|hojao|laga\s*lo|lagalo|laga\s*do|lagado|laga\s*de|lagade|lagao|pakka|done|done\s*(?:hai|he)|let'?s\s*go|bring\s*it\s*on|challenge\s*accepted|game\s*on|play|play\s*karo|khelo|khelte\s*(?:hain|hai|he)|khelein|ek\s*aur|one\s*more|rematch|phir\s*se|fir\s*se|dobara|dubara|hm+|hmm+|dekh(?:te|lete|le|lenge|enge)?\s*(?:hain|hai|he)?|dekhte\s*(?:hain|hai|he)|dekte\s*(?:hain|hai|he)|dekh\s*lete\s*(?:hain|hai|he)|dekle\s*(?:hain|hai|he)|dekh\s*lo|dekh\s*le|chalo\s*(?:dekhte|dekte|dekh\s*lete|dekle|dekh\s*lenge|dekhenge|dekhe|dekhein)\s*(?:hain|hai|he)?|aao\s*(?:dekhte|dekte|dekh\s*lete|dekle)\s*(?:hain|hai|he)?|yes\s*plz|yes\s*please|ok\s*bhejo|ok\s*bejo|ok\s*karo|ok\s*send|ok\s*start|ok\s*start\s*karo|tik\s*karo|thik\s*karo|theek\s*karo|tik\s*karo\s*start|thik\s*karo\s*start|theek\s*karo\s*start|ok\s*yaar|ok\s*babe|ok\s*baby|ok\s*jaan|haan\s*bhejo|haan\s*bejo|haan\s*karo|haan\s*send|haan\s*dikhao|haan\s*sunao|haan\s*chalo|haan\s*start|haan\s*start\s*karo|haan\s*yaar|ha\s*bejo|ha\s*bhejo|ha\s*karo|ha\s*start|ha\s*start\s*karo|chalo\s*karo|chalo\s*start|chalo\s*start\s*karo|abhi\s*bhejo|abhi\s*bejo|abhi\s*karo|jaldi\s*bhejo|jaldi\s*bejo|bhej\s*na|bejo\s*na|bhejo\s*na|bhej\s*de\s*na|bejde\s*na|kar\s*na|karo\s*na|chalo\s*na|chal\s*na|de\s*na|send\s*na|lagao\s*na|sunao\s*na|dikhao\s*na)[!.?\s🙈🤭💕❤️😘✨🔥🏆]*$/i;

const HINDI_CONFIRM_PHRASE_RE =
  /\b(chalo\s*(?:phir|fir|yaar)?\s*(?:dekhte|dekte|dekh\s*lete|dekle|dekh\s*lenge|dekhenge|start|shuru|khel)|(?:dekhte|dekte|dekh\s*lete|dekle)\s*(?:hain|hai|he)|ho\s*jaye|ho\s*jae|ho\s*jaaye|start\s*karo|karo\s*start|shuru\s*karo|karo\s*shuru|kar\s*lo\s*start|laga\s*do|laga\s*lo|challenge\s*accepted|game\s*on|let'?s\s*go)\b/i;

export function isUserConfirmingPendingAction(
  userText: string,
  pendingType: PromisedActionType
): boolean {
  const t = userText.toLowerCase().trim();
  if (!t || t.length > 70) return false;

  if (HINDI_CONFIRM_EXACT_RE.test(t) || HINDI_CONFIRM_PHRASE_RE.test(t)) {
    return true;
  }

  if (
    pendingType === 'photo' &&
    /\b(bhejo|bejo|bhej|bej|dikhao|send|pic|photo|selfie|kahan|kidhar|de\s*do|dedo|karo)\b/i.test(t)
  ) {
    return true;
  }
  if (
    pendingType === 'call' &&
    /\b(call|phone|ring|lagao|laga\s*do|karo|aao|uthao)\b/i.test(t)
  ) {
    return true;
  }
  if (
    pendingType === 'voice' &&
    /\b(voice|awaaz|awaz|sunao|bhejo|bejo|record|bol|karo)\b/i.test(t)
  ) {
    return true;
  }
  if (
    pendingType === 'game' &&
    /\b(rematch|play|khel|start|round|game|match|chalo|ready|shuru|tik|thik|theek|one\s*more|ek\s*aur|karo|dekhte|dekte|dekle|dekh\s*lete|ho\s*jaye|laga)\b/i.test(t)
  ) {
    return true;
  }
  return false;
}

const TEASE_LINES: Record<PromisedActionType, string[]> = {
  photo: [
    'Uff itni besabri? Achha aankhein band mat karna, abhi bhej rahi hoon 🙈💕',
    'Hehe pakka sharmaoge nahi na? Chalo ek cute si bhejti hoon abhi 🤭✨',
    'Oho bade demanded ho gaye ho mister! Ruko ek sec, bhej rahi hoon 😏📸',
    'Acha baba, itna mana rahe ho toh kaise na bhejoon... ruko abhi aayi 🙈',
  ],
  call: [
    'Awww itni yaad aa rahi thi meri? Chalo uthao, call laga rahi hoon 📞🤭',
    'Hehe awaaz sunne ka mann kar gaya na? Ruko abhi call karti hoon 💕',
    'Oho direct call? Chalo phir sharmana mat... ringing abhi 😏📞',
  ],
  voice: [
    'Hehe meri awaaz itni pasand hai? Ruko ek cute si voice note record kar rahi hoon 🤭🎙️',
    'Sachi sunna chahte ho? Chalo abhi bol ke bhejti hoon... dhyan se sunna 💕',
    'Uff nakhre nahi karungi aaj, ruko ek sec voice note bhej rahi hoon 🙈',
  ],
  game: [
    'Oho phir se haarne ka mann hai kya? Chalo shuru ho gaya 😏✨',
    'Hehe underestimate mat karo mujhe is baar! Pehli chaal tumhari 🏆',
    'Chal pakka is baar main jeetungi, ready ho jao 🤭🔥',
  ],
};

const SECRET_TEASE_LINES: Record<PromisedActionType, string[]> = {
  photo: ['Shh ruko, chupke se bhej rahi 🙈', 'Acha jaldi se dekh lena... bhej rahi 🤫'],
  call: ['Shh dheere bolna, call laga rahi 📞', 'Ruko abhi call karti, whisper karna 🤫'],
  voice: ['Shh dheere record kar rahi 🤫', 'Ruko ek choti si bhejti hoon...'],
  game: ['Chalo jaldi khelo, chupke se 😏', 'Ruko reset kar diya, khelo ab 🤫'],
};

export function pickTeaseMessage(type: PromisedActionType, mood: AanyaMood): string {
  const pool = mood === 'secret' ? SECRET_TEASE_LINES[type] : TEASE_LINES[type];
  return pool[Math.floor(Math.random() * pool.length)];
}
