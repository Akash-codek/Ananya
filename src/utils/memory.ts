import { STORAGE_KEYS } from '../constants';
import type { ChatMessage } from '../types';

export const MAX_MEMORIES = 20;

function cleanFact(raw: string): string {
  return raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[-*•\s]+/, '')
    .trim()
    .slice(0, 140);
}

function getFactKey(fact: string): string {
  const lower = fact.toLowerCase();
  if (lower.startsWith('lives in ')) return 'location';
  if (lower.startsWith('from ')) return 'origin';
  if (lower.startsWith('works as ') || lower.startsWith('job/role:')) return 'work';
  if (lower.startsWith('studies ')) return 'study';
  if (lower.startsWith('birthday:')) return 'birthday';
  return lower.replace(/[^a-z0-9\s]/g, '').trim();
}

export function extractQuickMemoriesFromText(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 500) return [];

  const found: string[] = [];

  const liveMatch = trimmed.match(
    /\b(?:i\s+live\s+in|i\s+stay\s+in|main\s+.*?\brehta\s+hoon|i[' ]?m\s+from|main\s+from)\s+([a-z][a-z\s]{1,28}?)(?=[.,!?;\n]|\s+(?:and|but|aur|so)\b|$)/i
  );
  if (liveMatch?.[1]) {
    const place = cleanFact(liveMatch[1]);
    if (place.length >= 2 && !/^(here|there|home|ghar)$/i.test(place)) {
      found.push(`Lives in ${place}`);
    }
  }

  const workMatch = trimmed.match(
    /\b(?:i\s+work\s+as\s+(?:a|an)?|i\s+am\s+(?:a|an)\s+)([a-z][a-z\s]{2,32}?)(?=[.,!?;\n]|\s+(?:and|but|aur|at|in)\b|$)/i
  );
  if (workMatch?.[1]) {
    const role = cleanFact(workMatch[1]);
    if (
      role.length >= 3 &&
      !/^(good|fine|okay|ok|tired|bored|sleepy|sad|happy|hungry|busy|free|boy|girl|guy|man|single|student)$/i.test(
        role
      )
    ) {
      found.push(`Works as ${role}`);
    }
  }

  const favMatch = trimmed.match(
    /\b(?:my\s+(?:fav|favourite|favorite)\s+(food|dish|drink|chai|coffee|song|gaana|movie|film|color|colour|place|game|sport)\s+is|i\s+(?:really\s+)?love\s+(?:eating|drinking|listening\s+to)?)\s+([a-z0-9][a-z0-9\s'&-]{1,36}?)(?=[.,!?;\n]|$)/i
  );
  if (favMatch?.[2]) {
    const item = cleanFact(favMatch[2]);
    const category = favMatch[1] ? `${favMatch[1].toLowerCase()}: ` : '';
    if (
      item.length >= 2 &&
      !/^(you|aanya|this|that|it|her|him|talking to you)$/i.test(item)
    ) {
      found.push(category ? `Favorite ${category}${item}` : `Loves ${item}`);
    }
  }

  const bdayMatch = trimmed.match(
    /\bmy\s+birthday\s+(?:is\s+(?:on\s+)?)?([a-z0-9\s]{3,24}?)(?=[.,!?;\n]|$)/i
  );
  if (bdayMatch?.[1]) {
    found.push(`Birthday: ${cleanFact(bdayMatch[1])}`);
  }

  return found.slice(0, 3);
}

export function mergeMemories(existing: string[], incoming: string[]): string[] {
  const cleanedIncoming = incoming.map(cleanFact).filter((f) => f.length >= 3);
  if (cleanedIncoming.length === 0) return existing.slice(0, MAX_MEMORIES);

  const result = [...existing.map(cleanFact).filter((f) => f.length >= 3)];

  for (const item of cleanedIncoming) {
    const key = getFactKey(item);
    const idx = result.findIndex((cur) => getFactKey(cur) === key);
    if (idx !== -1) {
      result.splice(idx, 1);
    }
    result.push(item);
  }

  return result.slice(-MAX_MEMORIES);
}

export function loadInitialMemories(existingMessages: ChatMessage[]): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.memories);
    if (raw !== null) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed
          .filter((item): item is string => typeof item === 'string')
          .map(cleanFact)
          .filter((item) => item.length >= 3)
          .slice(-MAX_MEMORIES);
      }
    }

    // First run after memory feature: scan existing messages read-only without changing them
    let seeded: string[] = [];
    for (const msg of existingMessages) {
      if (msg.sender === 'user' && !msg.isError) {
        const extracted = extractQuickMemoriesFromText(msg.text);
        if (extracted.length > 0) {
          seeded = mergeMemories(seeded, extracted);
        }
      }
    }
    return seeded;
  } catch {
    return [];
  }
}
