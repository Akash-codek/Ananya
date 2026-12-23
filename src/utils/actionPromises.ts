import type { AanyaMood, CoupleGameKind } from '../types';

export type PromisedActionType = 'photo' | 'call' | 'voice' | 'game';

export interface PendingAction {
  type: PromisedActionType;
  gameKind?: CoupleGameKind;
  immediate?: boolean;
}

const URGENT_CUE_RE =
  /\b(right\s*now|abhi|abi|just\s*a\s*sec|one\s*sec|ek\s*sec|ruko|ruk|lo\s*bhej|sending\s+(?:it|one|now|a\s*(?:pic|photo|selfie|voice))|here\s*(?:you\s*go|it\s*is)|laga\s*rahi|calling\s*(?:you\s*)?now|dial\s*kar)\b/i;

export function detectUserDirectActionRequest(text: string): PromisedActionType | null {
  const t = text.toLowerCase().trim();
  if (!t) return null;

  // Direct call requests
  if (
    /\b(call\s*(?:karo|karna|lagao|laga\s*do|laga|me|pe\s*aao|kar\s*do|karde|kardo)|phone\s*(?:karo|lagao|kar\s*do)|ring\s*me|voice\s*call\s*(?:karo|lagao|start))\b/i.test(
      t
    )
  ) {
    return 'call';
  }

  // Direct voice note requests
  if (
    /\b(voice\s*(?:note\s*)?(?:bhejo|bejo|sunao|suna\s*do|send|karo)|awaaz\s*(?:sunao|suna\s*do|bhejo|bejo)|apni\s*awaaz\s*sunao|bol\s*ke\s*(?:sunao|bhejo)|send\s*(?:a\s*)?voice(?:\s*note)?)\b/i.test(
      t
    )
  ) {
    return 'voice';
  }

  // Direct photo / selfie requests
  if (
    /\b((?:ek\s*)?(?:pic|photo|selfie|tasveer|dp)\s*(?:bhejo|bejo|dikhao|dikha\s*do|send|de\s*do|dedo|bhej\s*do|bhejdo|bhej)|send\s*(?:me\s*)?(?:a\s*)?(?:pic|photo|selfie)|show\s*(?:me\s*)?(?:a\s*)?(?:pic|photo|selfie)|pic\s*chahiye|photo\s*chahiye|selfie\s*chahiye)\b/i.test(
      t
    )
  ) {
    return 'photo';
  }

  return null;
}

export function detectAanyaPromise(
  aanyaReply: string,
  context?: { userText?: string; lastGameKind?: CoupleGameKind | null }
): PendingAction | null {
  const reply = aanyaReply.trim();
  if (!reply) return null;

  const userLower = (context?.userText || '').toLowerCase();
  const urgent = URGENT_CUE_RE.test(reply);

  // Explicit photo/selfie promise
  const promisedPhoto =
    /\b((?:pic|photo|selfie|tasveer)\s*(?:bhejti|bhejungi|bhej\s*rahi|bhej\s*di|dikhati|dikhaungi|send\s*kar)|sending\s+(?:you\s+)?(?:a\s+)?(?:pic|photo|selfie|one)|send\s+(?:you\s+)?(?:a\s+)?(?:pic|photo|selfie)|dil\s+nahi\s+todungi.{0,24}sending)\b/i.test(
      reply
    ) ||
    (/\bsending\s+(?:one|it)\s*(?:right\s*now|now|abhi)?\b/i.test(reply) &&
      /\b(pic|photo|selfie|tasveer|dikhao)\b/i.test(userLower));

  if (promisedPhoto) {
    return { type: 'photo', immediate: urgent };
  }

  // Explicit voice note promise
  const promisedVoice =
    /\b(voice\s*(?:note\s*)?(?:bhejti|bhejungi|bhej\s*rahi|record\s*kar)|awaaz\s*(?:sunati|sunaungi|bhejti|bhej\s*rahi)|recording\s+(?:a\s+)?voice|sending\s+(?:a\s+)?voice)\b/i.test(
      reply
    );
  if (promisedVoice) {
    return { type: 'voice', immediate: urgent };
  }

  // Explicit call promise
  const promisedCall =
    /\b(call\s*(?:karti|karungi|kar\s*rahi|laga\s*rahi|lagati|lagaungi)|phone\s*(?:karti|karungi|kar\s*rahi)|calling\s*(?:you|now|right\s*now)|ringing\s*you)\b/i.test(
      reply
    );
  if (promisedCall) {
    return { type: 'call', immediate: urgent };
  }

  // Explicit game / rematch promise
  const promisedGame =
    /\b(rematch\s*(?:karte|khelte|chahiye|kab|lagate)|play\s*again|ek\s*aur\s*(?:round|game)|new\s*round|phir\s*se\s*khel|fir\s*se\s*khel|next\s*round\s*shuru|agla\s*round)\b/i.test(
      reply
    );
  if (promisedGame) {
    return {
      type: 'game',
      gameKind: context?.lastGameKind ?? 'tictactoe',
      immediate: false,
    };
  }

  return null;
}

export function isUserConfirmingPendingAction(
  userText: string,
  pendingType: PromisedActionType
): boolean {
  const t = userText.toLowerCase().trim();
  if (!t || t.length > 60) return false;

  const generalConfirm =
    /^(?:ok|okay|okk|okie|haan|ha|han|haanji|hanji|yes|yep|yeah|yup|sure|plz|please|chal|chalo|karo|kardo|kar\s*do|bhejo|bejo|bhej|bhejdo|bhej\s*do|send|send\s*it|send\s*karo|dikhao|dikha\s*do|sunao|suna\s*do|abhi|abi|jaldi|do\s*it|go\s*ahead|start|start\s*karo|ready|aao|pakka|done|hm+|hmm+|yup|yes\s*plz|yes\s*please|ok\s*bhejo|ok\s*bejo|ok\s*karo|ok\s*send|haan\s*bhejo|haan\s*bejo|haan\s*karo|haan\s*send|haan\s*dikhao|haan\s*sunao|haan\s*chalo|chalo\s*karo|abhi\s*bhejo|abhi\s*karo|bhej\s*na|bejo\s*na|kar\s*na|karo\s*na)[!.?\s🙈🤭💕❤️😘✨]*$/i.test(
      t
    );
  if (generalConfirm) return true;

  if (pendingType === 'photo' && /\b(bhejo|bejo|dikhao|send|pic|photo|selfie|kahan|kidhar)\b/i.test(t)) {
    return true;
  }
  if (pendingType === 'call' && /\b(call|phone|ring|lagao|karo|aao|uthao)\b/i.test(t)) {
    return true;
  }
  if (pendingType === 'voice' && /\b(voice|awaaz|sunao|bhejo|bejo|record|bol)\b/i.test(t)) {
    return true;
  }
  if (pendingType === 'game' && /\b(rematch|play|khel|start|round|game|chalo|ready)\b/i.test(t)) {
    return true;
  }
  return false;
}

const TEASE_LINES: Record<PromisedActionType, string[]> = {
  photo: [
    'Uff itni besabri? Achha aankhein band mat karna, abhi bhej rahi hoon 🙈💕',
    'Hehe pakka sharmaoge nahi na? Chalo ek cute si bhejti hoon abhi 🤭✨',
    'Oho bade demanded ho gaye ho mister! Ruko ek sec, bhej rahi hoon 😏📸',
    'Acha baba, itna mana rahi ho toh kaise na bhejoon... ruko abhi aayi 🙈',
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
    'Oho phir se haarne ka mann hai kya? Chalo laga diya game 😏✨',
    'Hehe underestimate mat karo mujhe is baar! Chalo shuru karte hain 🏆',
    'Chal pakka is baar main jeetungi, ready ho jao 🤭🔥',
  ],
};

const SECRET_TEASE_LINES: Record<PromisedActionType, string[]> = {
  photo: ['Shh ruko, chupke se bhej rahi 🙈', 'Acha jaldi se dekh lena... bhej rahi 🤫'],
  call: ['Shh dheere bolna, call laga rahi 📞', 'Ruko abhi call karti, whisper karna 🤫'],
  voice: ['Shh dheere record kar rahi 🤫', 'Ruko ek choti si bhejti hoon...'],
  game: ['Chalo jaldi khelo, chupke se 😏', 'Ruko laga diya game 🤫'],
};

export function pickTeaseMessage(type: PromisedActionType, mood: AanyaMood): string {
  const pool = mood === 'secret' ? SECRET_TEASE_LINES[type] : TEASE_LINES[type];
  return pool[Math.floor(Math.random() * pool.length)];
}
