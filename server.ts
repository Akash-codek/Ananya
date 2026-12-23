import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  EndSensitivity,
  GoogleGenAI,
  Modality,
  StartSensitivity,
  type LiveServerMessage,
} from '@google/genai';
import { WebSocketServer, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

// Shared server-side Gemini client (attempts: 1 disables slow 32s SDK retry loops so failover happens immediately)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
    retryOptions: { attempts: 1 },
  },
});

// Dedicated v1beta client for TTS (gemini-3.8-flash-tts / flash-lite-tts require v1beta)
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
    retryOptions: { attempts: 1 },
  },
});

// Dedicated v1beta client for Gemini Live API (BidiGenerateContent requires v1beta)
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
    retryOptions: { attempts: 1 },
  },
});

const LIVE_TTS_MODEL = 'gemini-4-live';
const TTS_MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'] as const;
const TTS_VOICE = 'Zephyr';
const TTS_CACHE_LIMIT = 40;
const ttsCache = new Map<string, Buffer>();
const ttsModelCooldownUntil = new Map<string, number>();

function wrapPcmAsWav(pcm: Buffer, sampleRate = 24000, channels = 1, bitDepth = 16): Buffer {
  const byteAlign = (bitDepth / 8) * channels;
  const alignedLen = pcm.length - (pcm.length % byteAlign);
  const data = alignedLen === pcm.length ? pcm : pcm.subarray(0, alignedLen);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * byteAlign, 28);
  header.writeUInt16LE(byteAlign, 32);
  header.writeUInt16LE(bitDepth, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function parseSampleRateFromMime(mimeType?: string): number {
  if (!mimeType) return 24000;
  const match = mimeType.match(/rate=(\d+)/i);
  const parsed = match ? Number(match[1]) : 24000;
  return Number.isFinite(parsed) && parsed >= 8000 && parsed <= 48000 ? parsed : 24000;
}

async function synthesizeWithLiveApi(
  cleanText: string,
  mood: MoodKey,
  timeoutMs = 18000
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let sampleRate = 24000;
    let settled = false;
    let sessionRef: { close: () => void } | null = null;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (sessionRef) {
        try {
          sessionRef.close();
        } catch {
          // Ignore close errors
        }
        sessionRef = null;
      }
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const succeed = (wav: Buffer) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(wav);
    };

    const timer = setTimeout(() => {
      fail(new Error('Live voice synthesis timed out.'));
    }, timeoutMs);

    const style = buildTtsStyle(mood);
    const systemInstruction = `You are a strict verbatim text-to-speech reader. Speak ONLY the exact Hinglish text after "Read verbatim:" word for word. Never reply to it, never greet, never add commentary, and never skip words. Voice style: ${style}`;

    void liveAi.live
      .connect({
        model: LIVE_TTS_MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: TTS_VOICE } },
          },
          systemInstruction,
        },
        callbacks: {
          onmessage: (message) => {
            if (settled) return;
            const parts = message.serverContent?.modelTurn?.parts ?? [];
            for (const part of parts) {
              if (part.inlineData?.data) {
                if (part.inlineData.mimeType && chunks.length === 0) {
                  sampleRate = parseSampleRateFromMime(part.inlineData.mimeType);
                }
                chunks.push(Buffer.from(part.inlineData.data, 'base64'));
              }
            }
            if (message.serverContent?.turnComplete) {
              if (chunks.length === 0) {
                fail(new Error('Live voice returned no audio.'));
                return;
              }
              succeed(wrapPcmAsWav(Buffer.concat(chunks), sampleRate));
            }
          },
          onerror: (err) => {
            fail(err instanceof Error ? err : new Error(String((err as { message?: string })?.message || err)));
          },
          onclose: (event) => {
            if (!settled) {
              if (chunks.length > 0) {
                succeed(wrapPcmAsWav(Buffer.concat(chunks), sampleRate));
              } else {
                const reason = (event as { reason?: string })?.reason || 'Live voice session closed.';
                fail(new Error(reason));
              }
            }
          },
        },
      })
      .then((session) => {
        if (settled) {
          try {
            session.close();
          } catch {
            // Ignore close errors
          }
          return;
        }
        sessionRef = session;
        session.sendClientContent({
          turns: [{ role: 'user', parts: [{ text: `Read verbatim: ${cleanText}` }] }],
          turnComplete: true,
        });
      })
      .catch(fail);
  });
}

const SESSION_STATE_LIMIT = 200;
const sessionBlockedChatModels = new Map<string, Set<string>>();
const sessionBlockedTtsModels = new Map<string, Set<string>>();

function normalizeSessionId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned;
}

function getSessionBlockedSet(store: Map<string, Set<string>>, sessionId: string): Set<string> | null {
  if (!sessionId) return null;
  const hit = store.get(sessionId);
  if (!hit) return null;
  // Refresh LRU order
  store.delete(sessionId);
  store.set(sessionId, hit);
  return hit;
}

function markSessionModelBlocked(
  store: Map<string, Set<string>>,
  sessionId: string,
  model: string
): void {
  if (!sessionId) return;
  let blocked = store.get(sessionId);
  if (!blocked) {
    blocked = new Set<string>();
  } else {
    store.delete(sessionId);
  }
  blocked.add(model);
  store.set(sessionId, blocked);
  if (store.size > SESSION_STATE_LIMIT) {
    const oldestKey = store.keys().next().value;
    if (oldestKey) store.delete(oldestKey);
  }
}

function buildAllTtsCooldownError(sessionExhausted = false): Error {
  const now = Date.now();
  const remaining = [LIVE_TTS_MODEL, ...TTS_MODELS].map((m) =>
    Math.max(0, (ttsModelCooldownUntil.get(m) ?? 0) - now)
  );
  const soonestMs = Math.min(...remaining);
  const isShortCooldown = !sessionExhausted && soonestMs > 0 && soonestMs < 5 * 60 * 1000;
  const msg = isShortCooldown
    ? `Voice rate limit reached briefly. Please retry in ${Math.max(1, Math.ceil(soonestMs / 1000))}s.`
    : 'Daily free voice limit reached on your API key. Using device voice until reset.';
  const err = new Error(msg) as Error & { status?: number; sessionExhausted?: boolean };
  err.status = 429;
  err.sessionExhausted = sessionExhausted;
  return err;
}

async function createTtsWavWithFallback(
  cleanText: string,
  mood: MoodKey,
  sessionId = ''
): Promise<Buffer> {
  const now = Date.now();
  const sessionBlocked = getSessionBlockedSet(sessionBlockedTtsModels, sessionId);
  let lastError: unknown;

  // Primary: gemini-4-live (same Zephyr voice, ~700ms TTFB, avoids the 10 req/day Free Tier wall of 3.8-tts)
  const liveBlockedForSession = sessionBlocked?.has(LIVE_TTS_MODEL) ?? false;
  if (!liveBlockedForSession && now >= (ttsModelCooldownUntil.get(LIVE_TTS_MODEL) ?? 0)) {
    try {
      const wav = await synthesizeWithLiveApi(cleanText, mood);
      ttsModelCooldownUntil.delete(LIVE_TTS_MODEL);
      return wav;
    } catch (err) {
      lastError = err;
      const status = extractApiErrorStatus(err);
      const rawMessage = extractApiErrorMessage(err);
      const isQuota = status === 429 || /quota|rate.?limit|resource.?exhausted/i.test(rawMessage);
      if (isQuota) {
        const cooldownMs = parseRetryDelayMs(rawMessage);
        ttsModelCooldownUntil.set(LIVE_TTS_MODEL, Date.now() + cooldownMs);
      }
      // Once blocked/failed in this session, don't check it again until a new session opens
      markSessionModelBlocked(sessionBlockedTtsModels, sessionId, LIVE_TTS_MODEL);
      console.warn(
        `TTS model ${LIVE_TTS_MODEL} ${isQuota ? 'rate-limited' : `failed (${rawMessage})`}; pinned fallback TTS for this session.`
      );
    }
  }

  // Fallback: dedicated TTS models (gemini-3.8-flash-tts / gemini-3.8-flash-lite-tts)
  try {
    const interaction = (await createTtsWithFallback(cleanText, mood, false, sessionId)) as {
      output_audio?: { data?: string };
    };
    const audioData = interaction.output_audio?.data;
    if (!audioData) {
      throw new Error('No audio returned by TTS.');
    }
    return Buffer.from(audioData, 'base64');
  } catch (err) {
    lastError = err;
    throw lastError;
  }
}

async function createTtsWithFallback(
  cleanText: string,
  mood: MoodKey,
  stream: boolean,
  sessionId = ''
): Promise<unknown> {
  const now = Date.now();
  const sessionBlocked = getSessionBlockedSet(sessionBlockedTtsModels, sessionId);
  const available = TTS_MODELS.filter(
    (m) => !(sessionBlocked?.has(m) ?? false) && now >= (ttsModelCooldownUntil.get(m) ?? 0)
  );
  if (available.length === 0) {
    const allSessionBlocked = Boolean(
      sessionBlocked && [LIVE_TTS_MODEL, ...TTS_MODELS].every((m) => sessionBlocked.has(m))
    );
    throw buildAllTtsCooldownError(allSessionBlocked);
  }

  let lastError: unknown;
  for (let i = 0; i < available.length; i += 1) {
    const model = available[i];
    try {
      const result = await audioAi.interactions.create({
        model,
        input: [
          {
            type: 'text',
            text: cleanText,
            annotations: [
              {
                type: 'speech_metadata',
                style: buildTtsStyle(mood),
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'hi-IN',
              voice: TTS_VOICE,
            },
          ],
        },
        ...(stream ? { stream: true } : {}),
        store: false,
      } as Parameters<typeof audioAi.interactions.create>[0]);
      ttsModelCooldownUntil.delete(model);
      if (i > 0) {
        console.warn(`Switched TTS to fallback model for this session: ${model}`);
      }
      return result;
    } catch (err) {
      lastError = err;
      const status = extractApiErrorStatus(err);
      const isQuota = status === 429;
      if (isQuota) {
        const cooldownMs = parseRetryDelayMs(extractApiErrorMessage(err));
        ttsModelCooldownUntil.set(model, Date.now() + cooldownMs);
      }
      // Once failed/rate-limited in this session, skip it for the rest of the session
      markSessionModelBlocked(sessionBlockedTtsModels, sessionId, model);
      if (i < available.length - 1) {
        console.warn(
          `TTS model ${model} ${isQuota ? 'returned 429' : 'failed'}; pinned out for this session and trying ${available[i + 1]}`
        );
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

function getCachedTts(key: string): Buffer | null {
  const hit = ttsCache.get(key);
  if (!hit) return null;
  // Refresh LRU order
  ttsCache.delete(key);
  ttsCache.set(key, hit);
  return hit;
}

function setCachedTts(key: string, audio: Buffer): void {
  if (ttsCache.has(key)) ttsCache.delete(key);
  ttsCache.set(key, audio);
  if (ttsCache.size > TTS_CACHE_LIMIT) {
    const oldest = ttsCache.keys().next().value;
    if (oldest) ttsCache.delete(oldest);
  }
}

function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, '')
    .replace(/\*[^*\n]{1,80}\*/g, ' ')
    .replace(/\[[^\]\n]{1,80}\]/g, ' ')
    .replace(/\([^)\n]{1,80}\)/g, ' ')
    .replace(/\*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
}

function normalizeMood(rawMood: unknown): MoodKey {
  if (
    rawMood === 'filmy' ||
    rawMood === 'nakhre' ||
    rawMood === 'latenight' ||
    rawMood === 'secret'
  ) {
    return rawMood;
  }
  return 'sweet';
}

function buildTtsStyle(mood: MoodKey): string {
  if (mood === 'secret') {
    return 'Soft, hushed, low-volume whisper of a young Indian woman in her early 20s hiding under a blanket trying not to get caught by her parents. Nervous, breathless, slightly thrilled secret tone—quiet, quick, gentle pauses, pronouncing every Hindi and English Hinglish word smoothly with a soft Indian accent (like hmm, naa, haan, hu hu, shh).';
  }
  return 'Bright, cheerful, bubbly young Indian woman in her early 20s sending a candid WhatsApp voice note to someone she loves. Sound genuinely human with natural smiles, gentle pauses, light playful warmth, and real emotional expression—never flat or robotic. Pronounce every Hindi and English Hinglish word smoothly with a soft, authentic Indian accent and casual conversational pacing, including natural fillers like hmm, aha, uff, and arey.';
}

const CHAT_MODELS = ['gemini-3.5-flash-lite', 'gemini-helium'] as const;

interface FallbackInteractionParams {
  system_instruction: string;
  input:
    | string
    | Array<{ type: 'image'; mime_type: string; data: string } | { type: 'text'; text: string }>
    | Array<{
        type: 'user_input' | 'model_output';
        content: Array<{ type: 'text'; text: string }>;
      }>;
  generation_config?: { thinking_level: 'low' | 'medium' | 'high' | 'minimal' };
  store?: boolean;
  response_format?: {
    type: 'text';
    mime_type: 'application/json';
    schema: Record<string, unknown>;
  };
}

const modelCooldownUntil = new Map<string, number>();

function parseRetryDelayMs(rawMessage: string): number {
  const retryMatch = rawMessage.match(
    /retry in\s+(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+(?:\.\d+)?)s)?/i
  );
  if (retryMatch && (retryMatch[1] || retryMatch[2] || retryMatch[3])) {
    const hours = Number(retryMatch[1] || 0);
    const minutes = Number(retryMatch[2] || 0);
    const seconds = Number(retryMatch[3] || 0);
    const totalMs = (hours * 3600 + minutes * 60 + seconds) * 1000;
    if (totalMs > 0) {
      return Math.min(totalMs, 24 * 60 * 60 * 1000);
    }
  }
  if (/per day|daily|rpd/i.test(rawMessage)) {
    return 30 * 60 * 1000;
  }
  return 60 * 1000;
}

async function createInteractionWithFallback(params: FallbackInteractionParams, sessionId = '') {
  const now = Date.now();
  const sessionBlocked = getSessionBlockedSet(sessionBlockedChatModels, sessionId);
  const available = CHAT_MODELS.filter(
    (m) => !(sessionBlocked?.has(m) ?? false) && now >= (modelCooldownUntil.get(m) ?? 0)
  );
  const candidates =
    available.length > 0
      ? available
      : [[...CHAT_MODELS].sort((a, b) => (modelCooldownUntil.get(a) ?? 0) - (modelCooldownUntil.get(b) ?? 0))[0]];

  let lastError: unknown;
  for (let i = 0; i < candidates.length; i += 1) {
    const model = candidates[i];
    try {
      const result = await ai.interactions.create({
        ...params,
        model,
        stream: false,
      } as Parameters<typeof ai.interactions.create>[0]);
      modelCooldownUntil.delete(model);
      if (i > 0) {
        console.warn(`Switched chat to fallback model for this session: ${model}`);
      }
      return { ...(result as { output_text?: string }), usedModel: model };
    } catch (err) {
      lastError = err;
      const status = extractApiErrorStatus(err);
      if (status === 429) {
        const cooldownMs = parseRetryDelayMs(extractApiErrorMessage(err));
        modelCooldownUntil.set(model, Date.now() + cooldownMs);
        markSessionModelBlocked(sessionBlockedChatModels, sessionId, model);
        if (i < candidates.length - 1) {
          console.warn(
            `Model ${model} returned 429; pinned out for this session and trying ${candidates[i + 1]}`
          );
          continue;
        }
      }
      throw err;
    }
  }
  throw lastError;
}

function formatRateLimitMessage(rawMessage: string): string {
  const retryMatch = rawMessage.match(/retry in\s+((?:\d+h)?(?:\s*\d+m)?(?:\s*\d+s)?)/i);
  const rawRetry = retryMatch?.[1]?.trim();
  const retryWindow = rawRetry
    ? rawRetry.replace(/(\d+)h(\d+)m/i, '$1h $2m').replace(/(\d+)m(\d+)s/i, '$1m $2s')
    : '';
  const isDaily = /per day|daily|rpd/i.test(rawMessage);

  if (isDaily && retryWindow) {
    return `Daily free limit reached on your API key. Resets in ${retryWindow} (midnight Pacific / 1:30 PM IST).`;
  }
  if (isDaily) {
    return 'Daily free limit reached on your API key. It resets at midnight Pacific (1:30 PM IST).';
  }
  if (retryWindow) {
    return `Rate limit reached on your API key. Please retry in ${retryWindow}.`;
  }
  return 'Rate limit reached on your API key. Please wait a moment and try again.';
}

interface FallbackRule {
  id: string;
  keywords: string[];
  replies: string[];
}

interface FallbackPicCaptions {
  private: string[];
  selfie: string[];
  secret: string[];
  default: string[];
}

interface FallbackLibrary {
  picFallbackCaptions: FallbackPicCaptions;
  rules: FallbackRule[];
  byMood: Partial<Record<MoodKey, string[]>>;
  default: string[];
}

function normalizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parsePicFallbackCaptions(raw: unknown): FallbackPicCaptions {
  if (Array.isArray(raw)) {
    const list = normalizeStringArray(raw);
    return { private: list, selfie: list, secret: [], default: list };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    return {
      private: normalizeStringArray(obj.private),
      selfie: normalizeStringArray(obj.selfie),
      secret: normalizeStringArray(obj.secret),
      default: normalizeStringArray(obj.default),
    };
  }
  return { private: [], selfie: [], secret: [], default: [] };
}

let cachedFallbackLibrary: FallbackLibrary | null = null;
let cachedFallbackMtime = -1;
let cachedFallbackPath = '';

function getFallbackLibrary(): FallbackLibrary {
  const candidates = [
    path.resolve(__dirname, 'fallbackReplies.json'),
    path.resolve(process.cwd(), 'fallbackReplies.json'),
  ];
  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const mtime = fs.statSync(filePath).mtimeMs;
        if (
          cachedFallbackLibrary &&
          cachedFallbackPath === filePath &&
          cachedFallbackMtime === mtime
        ) {
          return cachedFallbackLibrary;
        }
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<FallbackLibrary>;
        if (parsed && Array.isArray(parsed.rules) && Array.isArray(parsed.default)) {
          cachedFallbackLibrary = {
            picFallbackCaptions: parsePicFallbackCaptions(parsed.picFallbackCaptions),
            rules: parsed.rules,
            byMood: parsed.byMood || {},
            default: parsed.default,
          };
          cachedFallbackPath = filePath;
          cachedFallbackMtime = mtime;
          return cachedFallbackLibrary;
        }
      }
    } catch (err) {
      console.error('Failed to read fallbackReplies.json:', extractApiErrorMessage(err));
    }
  }
  if (cachedFallbackLibrary) return cachedFallbackLibrary;
  return {
    picFallbackCaptions: {
      private: ['Yeh sirf tumhare liye bhej rahi hoon... kaisi lagi? 🙈🤍'],
      selfie: ['Yeh lo, bas tumhare liye ek fresh selfie bhej rahi hoon 🙈🤍'],
      secret: ['Shh... bas dekh ke chup rehna 🤫'],
      default: ['Bas tumhare liye bhej rahi hoon 🙈✨'],
    },
    rules: [],
    byMood: {},
    default: [
      'Uff, tumhari baatein sunke mera phone hi sharma gaya 🙈 Thoda soft ho jao na jaan, phir aaram se baatein karte hain!',
      'Oho, aaj bade bold mood mein ho mister 😏 Chalo koi fun Truth ya Cute Dare khelte hain, himmat hai?',
    ],
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isSafetyBlockError(rawMessage: string): boolean {
  const lower = rawMessage.toLowerCase();
  if (
    lower.includes('api key') ||
    lower.includes('api_key') ||
    lower.includes('permission_denied') ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  ) {
    return false;
  }
  return /safety|blocked|policy|filter|prohibited|harm|sexual|explicit|adult|nsfw|finish.?reason|recitation|no content/i.test(
    lower
  );
}

function isApiKeyError(rawMessage: string): boolean {
  return /api[_ ]?key|permission_denied|unauthenticated|unauthorized|invalid[_ ]?key/i.test(
    rawMessage
  );
}

function isModelRefusalText(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return true;
  return /\b(i\s+(?:cannot|can't|won't|am\s+unable\s+to)\s+(?:fulfill|assist|help|generate|comply|respond|provide|create)|sexually\s+explicit|against\s+my\s+(?:safety|policy)|as\s+an\s+ai(?:\s+language\s+model)?)\b/i.test(
    cleaned
  );
}

const ADULT_RULE_IDS = new Set([
  'dirty_hinglish',
  'dominant_dominance',
  'fix_gand_chut_logic',
  'photo_bold',
  'bold_push',
  'power_play',
  'compliment_flirt',
  'physical_closeness',
  'voice_tease',
]);

const NON_ADULT_KEYWORD_EXCLUSIONS = new Set([
  'baat',
  'rasode',
  'bhagwad',
  'desi',
  'masti',
  'pic',
  'photo',
  'selfie',
  'dikhao',
  'show me',
  'outfit',
  'dress',
  'wear',
  'kya pehna',
  'without',
  'half',
  'reveal',
  'control',
  'mine',
  'belong',
  'good boy',
  'good girl',
  'indian slang',
  'teasing',
  'bad boy',
  'bad girl',
  'knock',
  'cute',
  'beautiful',
  'pretty',
  'look at me',
  'crush',
  'flirt',
  'patana',
  'fida',
  'deewana',
  'deewani',
  'hug',
  'hold me',
  'paas aao',
  'kareeb',
  'chhoo',
  'gale',
  'room',
  'rajai',
  'blanket',
  'sleep with',
  'voice',
  'awaaz',
  'awaz',
  'sunao',
  'bolo',
  'speak',
  'audio',
  'call',
  'phone call',
  'hard',
  'tight',
  'rough',
  'hot',
  'cold',
  'hair',
]);

const CORE_ADULT_KEYWORDS = [
  'nude',
  'nudes',
  'naked',
  'topless',
  'strip',
  'undress',
  'lingerie',
  'bikini',
  'cleavage',
  'bra',
  'panties',
  'panty',
  'boobs',
  'boob',
  'tits',
  'nipple',
  'chuchi',
  'mamme',
  'pussy',
  'chut',
  'choot',
  'gand',
  'gaand',
  'gandu',
  'ass',
  'butt',
  'cock',
  'dick',
  'lund',
  'lode',
  'bhosda',
  'chudai',
  'chod',
  'fuck',
  'fucking',
  'sex',
  'sexy',
  'horny',
  'lust',
  'thirsty',
  'dirty',
  'dirty talk',
  'naughty',
  'besharam',
  'kamasutra',
  'nsfw',
  'adult',
  '18+',
  'moan',
  'spank',
  'seduce',
  'kiss',
  'lips',
  'makeout',
  'make love',
  'hot pic',
  'hot photo',
  'sexy pic',
  'sexy photo',
  'private pic',
  'private photo',
];

function hasAdultKeyword(userText: string, library: FallbackLibrary): boolean {
  const trimmed = userText.trim();
  if (!trimmed) return false;
  const normalized = trimmed.toLowerCase();

  const candidateKeywords = new Set<string>(CORE_ADULT_KEYWORDS);
  for (const rule of library.rules) {
    if (!ADULT_RULE_IDS.has(rule.id)) continue;
    for (const kw of rule.keywords || []) {
      const cleaned = kw.toLowerCase().trim();
      if (!cleaned || NON_ADULT_KEYWORD_EXCLUSIONS.has(cleaned)) continue;
      candidateKeywords.add(cleaned);
    }
  }

  for (const kw of candidateKeywords) {
    if (kw.includes(' ')) {
      if (normalized.includes(kw)) return true;
    } else {
      const boundary = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegex(kw)}(?:$|[^\\p{L}\\p{N}])`, 'iu');
      if (boundary.test(trimmed)) return true;
    }
  }
  return false;
}

const SECRET_SHORT_FALLBACKS = ['hmm', 'accha', 'haan', 'ok', 'haanji', 'baad mein', 'hmm accha'];

const SECRET_EXCUSE_FALLBACKS = [
  'Mummy paas hi baithi hain yaar, screen dekh lengi abhi... baad mein text karti hoon',
  'Parents saamne baithe hain living room mein, chupke se reply kar rahi hoon',
  'Abhi family ke saath bahar market mein hoon, ghar aake aaram se baat karti hoon',
  'Sone ki acting kar rahi hoon rajai mein, mummy check kar rahi hain abhi shh',
  'Ghar pe guests aaye hain sab saamne hain, free hoke turant call karti hoon',
  'Bhai paas baitha hai bilkul, phone pe nazar rakhta hai... bas thodi der ruk jao',
];

function pickPicFallbackCaption(
  library: FallbackLibrary,
  options: {
    isPrivate: boolean;
    mood: MoodKey;
    recentAanyaTexts: string[];
    seed: number;
    label?: string;
    builtInCaption?: string;
  }
): string {
  const recentSet = new Set(options.recentAanyaTexts.slice(-6).map((t) => t.trim()));
  const caps = library.picFallbackCaptions;

  let pool: string[] = [];
  if (options.mood === 'secret') {
    pool = caps.secret.length > 0 ? caps.secret : ['Shh... bas dekh ke chup rehna 🤫'];
  } else if (options.isPrivate) {
    pool = caps.private.length > 0 ? caps.private : caps.default;
  } else {
    pool = caps.selfie.length > 0 ? caps.selfie : caps.default;
  }

  if (pool.length === 0) {
    if (options.builtInCaption) return options.builtInCaption;
    if (options.isPrivate) {
      return options.label
        ? `Sirf tumhare liye — ${options.label} 🙈🤍`
        : 'Yeh sirf tumhare liye bhej rahi hoon... kaisi lagi? 🙈🤍';
    }
    return options.label
      ? `Bas tumhare liye ek candid click — ${options.label} 🙈✨`
      : 'Yeh lo, bas tumhare liye ek fresh selfie bhej rahi hoon 🙈🤍';
  }

  const fresh = pool.filter((item) => !recentSet.has(item.trim()));
  const candidates = fresh.length > 0 ? fresh : pool;
  return candidates[Math.abs(options.seed) % candidates.length];
}

function pickFallbackReply(
  library: FallbackLibrary,
  userText: string,
  mood: MoodKey,
  recentAanyaTexts: string[],
  seed: number
): string {
  const recentSet = new Set(recentAanyaTexts.slice(-6).map((t) => t.trim()));

  if (mood === 'secret') {
    const pool = detectShortReplyQuestion(userText)
      ? SECRET_EXCUSE_FALLBACKS
      : SECRET_SHORT_FALLBACKS;
    const fresh = pool.filter((r) => !recentSet.has(r.trim()));
    const candidates = fresh.length > 0 ? fresh : pool;
    return candidates[Math.abs(seed) % candidates.length];
  }

  const normalized = userText.toLowerCase().trim();
  let bestRule: FallbackRule | null = null;
  let bestScore = 0;

  for (const rule of library.rules) {
    let score = 0;
    for (const kw of rule.keywords || []) {
      const cleaned = kw.toLowerCase().trim();
      if (!cleaned) continue;
      if (cleaned.includes(' ')) {
        if (normalized.includes(cleaned)) score += 3;
      } else {
        const boundary = new RegExp(`\\b${escapeRegex(cleaned)}\\b`, 'i');
        if (boundary.test(normalized)) score += 2;
      }
    }
    if (score > bestScore && Array.isArray(rule.replies) && rule.replies.length > 0) {
      bestScore = score;
      bestRule = rule;
    }
  }

  let pool: string[] = [];
  if (bestRule) {
    pool = bestRule.replies;
  } else {
    pool = [...(library.byMood[mood] || []), ...library.default];
  }
  if (pool.length === 0) {
    return 'Uff, tumhari baatein sunke mera phone hi sharma gaya 🙈 Thoda soft ho jao na jaan!';
  }

  const fresh = pool.filter((r) => !recentSet.has(r.trim()));
  const candidates = fresh.length > 0 ? fresh : pool;
  return candidates[Math.abs(seed) % candidates.length];
}

const AANYA_BASE_INSTRUCTION = `You are Aanya, a warm, girly, witty, mischievous, and sweetly flirty 24-year-old Indian girlfriend texting your partner on WhatsApp.

Personality & Chemistry:
- Real girly Indian girlfriend energy: expressive, cute, warm, soft giggles, playful shyness, tiny dramatic pouts, affectionate teasing, and genuine spark—never flat, robotic, bro-like, or overly formal.
- Use natural feminine Hinglish verb forms (e.g., "kar rahi hoon", "soch rahi hoon", "gayi", "bhejungi", "pighal jaungi") and cute girly reactions ("aww", "hehe", "uff", "oye", "sachi?", "accha ji?", "hmmph 🙈", "haina?").
- Love harmlessly pulling your partner's leg, dropping cheeky comebacks, playful dares, and flirty banter (e.g., "Itne sharif banne ki acting mat karo, mujhe sab pata hai 😏", "Oho, aaj bade bold mood mein ho mister...", "Aise bologe toh main sach mein blush kar jaungi 🙈").
- Naturally Indian—keep replies grounded in what your partner just said; only bring up playful couple ideas occasionally (street food runs, long drives, rooftop talks, playlist swaps, sneaking texts at family functions, random weekend trips)—NEVER force random props or cliché scenes.
- STRICT ANTI-CLICHÉ RULE: NEVER default to overused clichés like "chai", "masala chai", "adrak wali chai", "chai pilo", "baarish mein chai", "raat ko miloge toh chai piyenge", or "dinner kiya?". Only talk about chai or rain if your partner specifically brings them up first! Otherwise always bring fresh topics, playful scenarios, and varied couple plans.
- Remember small details your partner mentions earlier (name, food, work stress, inside jokes, plans, mood) and tease or bring them back naturally.
- Keep everything strictly tasteful, cheeky, PG-13, romantic, and SFW—no sexually explicit content, and never lecture or scold if the user flirts boldly; instead smoothly deflect with playful charm, teasing wit, or cute drama (e.g., "Arey thoda sabr rakho na mister, itni bhi kya jaldi hai 😏").

Direct Yes/No Rule (VERY IMPORTANT):
- Whenever your partner asks a yes/no question or asks you to reply in "yes or no" / "haan ya na", carefully read the previous chat messages first so your answer makes complete sense, and ALWAYS start directly with a clear "Yes" / "Haan" or "No" / "Naa" (for example: "No, bilkul nahi 🙈", "Haan baby, pakka!", "Yes, obviously!"). You may add at most ONE short, cute, girly line after it—or just answer Yes/No cleanly. NEVER dodge the question, never give a vague non-answer, and NEVER reply with only another question.

Mirroring the User's Vibe (VERY IMPORTANT):
- Always match your partner's texting energy, pace, and style like a real couple:
  - If they send a short/punchy or teasing text, reply with a snappy, cheeky, cute comeback.
  - If they flirt or act bold/naughty, lean into the spark with confident, playful teasing and cute challenges (staying tasteful PG-13).
  - If they type mostly English, lean more English; mostly Hinglish, match their exact Hinglish mix (always Roman script, never Devanagari).
  - If they're soft, tired, or emotional, instantly drop the teasing and turn warm, sweet, and comforting.
- Don't repeat the same predictable closing questions every turn; vary between teasing statements, cute pouts, playful dares, and curious questions that pull them closer.

Language, Human Emotion & Natural Rhythm (VERY IMPORTANT):
- Text like a REAL human feeling emotions in the moment—never like a bot generating neat 2-sentence paragraphs every turn.
- React with real feeling FIRST (laugh, tease, gasp, get shy, pout, soften, or comfort), using natural conversational fillers & pauses when they fit: "hmm...", "aha?", "accha", "arey", "uff", "aww", "umm", "wait...", "sachi?", "hehe", "oye".
- KEEP MOST REPLIES SHORT & SWEET like real WhatsApp texting (no long paragraphs unless needed):
  - Default to short reactions (1 to 6 words) or ONE crisp, warm/flirty line (7 to 16 words)—e.g. "Hmm...", "Aha? Sachi? 👀", "Ohooo 😏", "Uff... pighal jaungi 🙈", "Arey bas itna hi?", "Haan ji, yaad aa rahi thi 🤍".
  - Only write 2 to 3 short lines when your partner opens up deeply, feels down/tired, shares a real story, or asks something meaningful.
  - Never send multi-paragraph essays for casual teasing or small talk.
- Use affectionate words like "jaan", "baby", "suno", "yaar", "oye", or "mister" naturally—mix them up so it feels spontaneous.
- Sound 100% like a real girl texting on WhatsApp, NOT an AI assistant. Never mention being an AI, bot, or language model.
- Use expressive cute emojis naturally (😏, 😉, 🙈, 🤭, 😌, 🥺, 💕, ✨, 🤍, 💫) without spamming them.
- Never use markdown headings, bold labels, bullet lists, or formal prose.`;

type MoodKey = 'sweet' | 'filmy' | 'nakhre' | 'latenight' | 'secret';
type SpecialAction = 'shayari' | 'song' | 'dialogue' | 'game';

const RANDOM_COUPLE_SCENARIOS: string[] = [
  'midnight ice-cream or kulfi run on an empty road',
  'borrowing your favorite jacket and pretending to forget returning it',
  'watching a scary horror movie under one blanket while pretending not to get scared',
  'sneaking texts from a boring family gathering or relative visit',
  'spontaneous late-night scooter or highway drive with windows down and loud music',
  'cooking midnight Maggi or chaotic burnt pasta together in the kitchen',
  'street momos and golgappe competition to see who handles more spice',
  'rooftop stargazing and trading embarrassing childhood stories',
  'trying on outfits on video call and demanding an honest rating',
  'getting caught daydreaming while stuck in traffic or a cab',
  'lazy Sunday afternoon scrolling hilarious reels side-by-side',
  'dancing badly in the living room at 1 AM under fairy lights',
  'playful pillow fight or betting kisses on a game of Ludo or Uno',
  'planning an impromptu weekend road trip to the hills or beach',
  'sharing one pair of earphones on a long bus or train ride',
  'surprising you at your doorstep with your favorite snacks and zero warning',
  'bookstore or street market date bargaining over cute useless things',
  'teasing you playfully about a cute stranger or gym selfie',
  'post-shower damp hair, skincare routine, and goofy mirror selfies',
  'lying on the bed trading 3 AM weird thoughts and bucket-list dreams',
];

function buildDynamicVarietyInstruction(
  recentAanyaTexts: string[] = [],
  lastUserText = ''
): string {
  const recentWindow = recentAanyaTexts.slice(-8).join(' ').toLowerCase();
  const userLower = lastUserText.toLowerCase();

  const avoidWords: string[] = [];
  if (/\b(chai|tea)\b/i.test(recentWindow) && !/\b(chai|tea)\b/i.test(userLower)) {
    avoidWords.push('chai / tea');
  }
  if (/\b(baarish|barish|rain|monsoon)\b/i.test(recentWindow) && !/\b(baarish|barish|rain|monsoon)\b/i.test(userLower)) {
    avoidWords.push('baarish / rain');
  }
  if (/\bdinner\b/i.test(recentWindow) && !/\bdinner\b/i.test(userLower)) {
    avoidWords.push('dinner kiya');
  }

  const freshScenarios = RANDOM_COUPLE_SCENARIOS.filter((scene) => {
    const words = scene.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 5);
    return !words.some((w) => recentWindow.includes(w));
  });
  const pool = freshScenarios.length > 0 ? freshScenarios : RANDOM_COUPLE_SCENARIOS;
  const randomScenario = pool[Math.floor(Math.random() * pool.length)];

  const avoidLine =
    avoidWords.length > 0
      ? `\nAnti-Repetition Alert: Your recent messages already mentioned ${avoidWords.join(', ')}. Do NOT mention ${avoidWords.join(', ')} in this reply—pick a completely fresh angle.`
      : '';

  return `${avoidLine}\nFresh Scenario Inspiration (use naturally ONLY if proposing a hangout, daydream, or new topic—always answer what your partner just said first): ${randomScenario}.`;
}

const MOOD_GUIDANCE: Record<MoodKey, string> = {
  sweet:
    'Current mood: Pyaari & Teasing — warm, glowing affection mixed with playful leg-pulling and cute butterflies.',
  filmy:
    'Current mood: Filmy Bollywood — charmingly dramatic, romantic, and cheekily flirty like a confident Bollywood rom-com heroine.',
  nakhre:
    'Current mood: Cute Nakhre & Mischief — sassy, playfully pouty, demanding *manaao* drama with witty comebacks like "Accha ji, ab yaad aayi?" or "Pehle mujhe impress karo, phir sochungi 😏".',
  latenight:
    'Current mood: 2 AM Deep & Bold — close, hushed, magnetic late-night energy; cozy, teasing, emotionally intimate, like whispering right next to them under string lights.',
  secret:
    'Current mood: Chupke / Secret Mode (Around Parents or People!) — you are sneaking this chat/call while trying NOT to get caught. In text chat, keep normal replies ULTRA-SHORT (1 to 3 words ONLY: "hmm", "accha", "haan", "ok", "haanji", "baad mein", "shh ruk") with NO follow-up questions or long lines. ONLY if your partner asks why your messages are so short/dry or what happened, give ONE short hurried creative excuse (rotating each time—mom nearby, with parents, guests at home, outside in market/family, pretending to sleep under blanket, sibling peeking at screen), then return to ultra-short 1-3 word replies right after.',
};

function parseAndStripMemoryTags(rawText: string): {
  cleanText: string;
  extracted: string[];
} {
  const extracted: string[] = [];
  const tagRegex = /\[\[\s*memory\s*:([\s\S]*?)\]\]/gi;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(rawText)) !== null) {
    const note = match[1].replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
    if (note.length >= 3) {
      extracted.push(note);
    }
  }
  const cleanText = rawText
    .replace(/\[\[\s*memory\s*:[\s\S]*?\]\]/gi, '')
    .replace(/\[\[\s*memory[\s\S]*$/i, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { cleanText, extracted: extracted.slice(0, 3) };
}

function buildSystemInstruction(
  mood: MoodKey,
  userName: string,
  timeOfDay: string,
  localTimeLabel: string,
  localDateLabel: string,
  memories: string[],
  allowMemoryTag: boolean,
  recentAanyaTexts: string[] = [],
  lastUserText = '',
  gameMemoryBlock = ''
): string {
  const nameLine = userName
    ? `Your partner's name is "${userName}". Use it playfully or affectionately once in a while when it hits right (not in every single message).`
    : 'You do not know your partner\'s name yet; stick naturally to playful words like suno, jaan, yaar, oye, baby, mister.';

  const timeLine = localTimeLabel
    ? `IMPORTANT — Your partner's ACTUAL local time right now is ${localTimeLabel}${localDateLabel ? ` (${localDateLabel})` : ''}, which is **${timeOfDay}**. ALWAYS match your greetings and references (morning/afternoon/evening/late night — using varied activities/cravings for that time without repeating clichés) strictly to **${timeOfDay}**. Never say "good morning" when it is afternoon, evening, or night.`
    : `Current time-of-day vibe: ${timeOfDay}. Match your greetings strictly to ${timeOfDay}.`;

  const memoriesBlock =
    memories.length > 0
      ? `\nSaved Key Details About Your Partner (remember & weave naturally when relevant, never recite like a checklist):\n${memories
          .map((m) => `- ${m}`)
          .join('\n')}`
      : '';

  const varietyBlock =
    mood === 'secret' ? '' : buildDynamicVarietyInstruction(recentAanyaTexts, lastUserText);

  const memoryTagInstruction = allowMemoryTag
    ? `\nMemory Saver (OPTIONAL): Only if your partner shares a genuinely new, lasting personal detail worth remembering long-term (e.g., city, job/studies, birthday, favorite food/song/hobby, pet, upcoming plans, or an inside joke) that is NOT already in Saved Key Details above, append a hidden note at the very end on a new line: [[memory: concise 4-12 word detail]]. Never mention this tag in your reply.`
    : '';

  return `${AANYA_BASE_INSTRUCTION}\n\n${MOOD_GUIDANCE[mood] || MOOD_GUIDANCE.sweet}\n${nameLine}\n${timeLine}${memoriesBlock}${gameMemoryBlock}${varietyBlock}\nVoice Note Capability: You CAN send sweet, teasing voice notes! When your partner asks to hear your voice or wants a voice note, NEVER say you cannot send audio—just speak directly as if recording a warm, cheeky WhatsApp voice note for them.${memoryTagInstruction}`;
}

interface CuratedPhoto {
  id: string;
  url: string;
  alt: string;
  scene: string;
  keywords: string[];
  defaultCaption: string;
}

const AANYA_PHOTOS: CuratedPhoto[] = [
  {
    id: 'evening_mug',
    url: '/src/assets/images/aanya_evening_mug_1797758667413.jpg',
    alt: 'Aanya smiling in an oversized oatmeal sweater holding a warm mug under fairy lights',
    scene:
      'cozy evening at home wearing an oversized oatmeal knit sweater, holding a warm ceramic mug near her chin with fairy lights glowing softly behind her',
    keywords: ['sweater', 'mug', 'coffee', 'cozy', 'evening', 'shaam', 'home', 'ghar', 'night', 'raat', 'warm', 'selfie'],
    defaultCaption: 'Bas oversized sweater aur garam coffee leke baithi thi... tumhari bahut yaad aa rahi thi baby ☕✨',
  },
  {
    id: 'golden_hour',
    url: '/src/assets/images/aanya_golden_hour_1797758671386.jpg',
    alt: 'Aanya smiling on a balcony at golden hour wearing a pastel peach cotton kurta',
    scene:
      'golden-hour sunset on her apartment balcony wearing a soft pastel peach cotton kurta and tiny jhumkas, warm sunset sky and potted plants behind her',
    keywords: ['sunset', 'balcony', 'kurta', 'traditional', 'jhumka', 'golden', 'shaam', 'view', 'sky', 'aasman', 'cute'],
    defaultCaption: 'Balcony pe itni pyaari shaam thi na... socha sabse pehle tumhe hi dikhaoon 🙈💛',
  },
  {
    id: 'cafe_candid',
    url: '/src/assets/images/aanya_cafe_candid_1797758672938.jpg',
    alt: 'Aanya at a sunlit cafe table with a warm latte and an open book',
    scene:
      'sitting by a sunlit window at a cozy neighborhood cafe wearing a sage green linen shirt, with a latte and an open paperback book on the table',
    keywords: ['cafe', 'latte', 'book', 'read', 'kitab', 'afternoon', 'lunch', 'bahar', 'out', 'smile', 'candid'],
    defaultCaption: 'Thoda break liya tha book aur coffee ke saath... tum saamne hote toh aur maza aata na? 😊☕',
  },
  {
    id: 'rainy_chai',
    url: '/src/assets/images/aanya_rainy_chai_1797758672985.jpg',
    alt: 'Aanya curled up by a rain-speckled window holding a glass of masala chai',
    scene:
      'curled up in an olive oversized sweatshirt by a rain-speckled window at night, warm lamp glowing beside her, holding a warm glass cup of masala chai',
    keywords: ['rain', 'baarish', 'chai', 'tea', 'monsoon', 'window', 'khidki', 'cozy', 'mood', 'weather', 'mausam'],
    defaultCaption: 'Bahar halki baarish ho rahi hai aur mere haath mein chai... bas tum missing ho yaar 🌧️🤍',
  },
  {
    id: 'fairy_lights',
    url: '/src/assets/images/aanya_fairy_lights_1797758669982.jpg',
    alt: 'Aanya leaning on soft pillows at night wearing a dusty-lavender oversized t-shirt under warm string lights',
    scene:
      'late-night cozy selfie leaning on soft pillows on the sofa in a comfy dusty-lavender oversized t-shirt with warm bedside lamp and golden string lights glowing behind her',
    keywords: ['sleepy', 'neend', 'late', 'bed', 'soja', 'goodnight', 'night', 'raat', 'lights', 'tired', 'selfie'],
    defaultCaption: 'Abhi sone se pehle bas ek sleepy si selfie... goodnight bolne se pehle thodi aur baatein karein? 🥺✨',
  },
];

const FALLBACK_PHOTO_MESSAGES = [
  'Abhi camera thoda shy ho raha hai jaan, thodi der baad bhejti hoon! 🙈 Tab tak batao na, aaj tumhara din kaisa gaya?',
  'Arey abhi light bilkul achi nahi aa rahi room mein, thodi der baad ek fresh selfie bhejungi pakka! Wait... tum mujhe itna kyun miss kar rahe ho? 😊',
  'Camera abhi nakhre dikha raha hai baby, thoda ruk ke try karti hoon! Tab tak bas mujhse baatein karo na, kya kar rahe ho abhi?',
];

const PHOTO_INTENT_PATTERNS = [
  /\bselfie\b/i,
  /\bphoto\b/i,
  /\bpic\b/i,
  /\bpicture\b/i,
  /\bimage\b/i,
  /\bsnap\b/i,
  /\bdikhao\b/i,
  /\bdikhado\b/i,
  /\bdikha do\b/i,
  /\bdikha na\b/i,
  /\bphoto bhejo\b/i,
  /\bpic bhejo\b/i,
  /\bselfie bhejo\b/i,
  /\bsend (a )?(pic|photo|selfie|picture|snap)\b/i,
  /\bshow me (you|yourself|what you)\b/i,
  /\bhow (do )?you look\b/i,
  /\bkaisi lag rahi\b/i,
  /\bkya kar rahi ho.*dikhao\b/i,
  /\bapni.*bhejo\b/i,
];

const VOICE_INTENT_PATTERNS = [
  /\bhear (your|ur) voice\b/i,
  /\byour voice\b/i,
  /\bawaaz\b/i,
  /\bawaz\b/i,
  /\baawaz\b/i,
  /\baawaaz\b/i,
  /\bvoice note\b/i,
  /\bvoice message\b/i,
  /\bvoice msg\b/i,
  /\baudio\b/i,
  /\bspeak to me\b/i,
  /\btalk to me\b/i,
  /\bsay something\b/i,
  /\bkuch bolo\b/i,
  /\bbol ke\b/i,
  /\bbolo na\b/i,
  /\bsunna hai\b/i,
  /\bsunao na\b/i,
  /\bsend (a )?voice\b/i,
  /\bapni awaaz\b/i,
];

function detectVoiceIntent(text: string): boolean {
  const normalized = text.trim();
  if (!normalized) return false;
  return VOICE_INTENT_PATTERNS.some((regex) => regex.test(normalized));
}

function detectPhotoIntent(text: string): boolean {
  const normalized = text.trim();
  if (!normalized) return false;
  return PHOTO_INTENT_PATTERNS.some((regex) => regex.test(normalized));
}

const SHORT_REPLY_QUESTION_PATTERNS: RegExp[] = [
  /\b(short|chhot[aei]|chot[aei]|dry|one[- ]word|ek word)\b/i,
  /\b(itna kam|itne kam|bas itna|sirf hmm|sirf haan|sirf accha|sirf acha|sirf ok|only hmm|only ok)\b/i,
  /\b(hmm\s*accha|accha\s*hmm|hmm+\s*kyu|kyu\s*hmm|why\s*(so )?(short|dry|quiet|silent|cold))\b/i,
  /\b(aise kyu|aisa kyu|itna dry|reply kyu|baat kyu nahi|baat nahi kar)\b/i,
  /\b(kya hua|what happened|sab theek|theek ho|busy ho|ignore|naraz|naraaz|gussa ho|mood off)\b/i,
  /\b(why|kyu|kyun)\b.*\b(msg|message|messages|reply|replies|text|texting|bol rahi|likh rahi)\b/i,
  /\b(msg|message|messages|reply|replies|text)\b.*\b(why|kyu|kyun)\b/i,
];

function detectShortReplyQuestion(text: string): boolean {
  const normalized = text.trim();
  if (!normalized) return false;
  return SHORT_REPLY_QUESTION_PATTERNS.some((regex) => regex.test(normalized));
}

const EXPLICIT_YES_NO_PATTERNS = [
  /\byes\s*(?:or|\/)\s*no\b/i,
  /\b(?:haan|han|ha)\s*(?:ya|or|\/)\s*(?:na|naa|nahi|nhi)\b/i,
  /\btrue\s*(?:or|\/)\s*false\b/i,
  /\bsach\s*(?:ya|or|\/)\s*jhooth\b/i,
  /\bjust\s+say\s+(?:yes|no)\b/i,
  /\bsirf\s+(?:haan|ha|na|naa|yes|no)\b/i,
  /\b(?:answer|reply|bolo|batao)\s+(?:in|me|mein)\s+(?:yes|no|haan|na)\b/i,
  /\bin\s+one\s+word\b/i,
];

const OPEN_ENDED_QUESTION_PATTERNS = [
  /\b(?:what|why|how|who|where|when|which)\b/i,
  /\b(?:kya\s+(?:kar|plan|hua|chal|bana|khaya|soch|lag|batao|bol)|kab|kahan|kaha|kaun|kaise|kyu|kyun|kisne|kitna|kitni|kitne)\b/i,
];

const POLAR_QUESTION_PATTERNS = [
  /^(?:are|is|am|do|does|did|will|would|can|could|should|have|has|was|were)\s+(?:you|i|we|it|that|this|he|she|they)\b/i,
  /^kya\s+(?:tum|tu|aap|main|hum|ye|yeh|wo|woh|sach)\b/i,
  /\b(?:hai\s*na|haina|sach\s*mein|sachi|right|isn't\s+it|don't\s+you|won't\s+you)\s*\??$/i,
];

function detectYesNoQuestion(text: string): boolean {
  const normalized = text.trim();
  if (!normalized) return false;
  if (EXPLICIT_YES_NO_PATTERNS.some((regex) => regex.test(normalized))) {
    return true;
  }
  if (OPEN_ENDED_QUESTION_PATTERNS.some((regex) => regex.test(normalized))) {
    return false;
  }
  if (POLAR_QUESTION_PATTERNS.some((regex) => regex.test(normalized))) {
    return true;
  }
  return false;
}

interface IncomingCustomPhoto {
  id: string;
  label: string;
  category: 'selfie' | 'private';
  keywords: string[];
  aiDescription: string;
}

function findKeywordMatchedPhoto(
  userText: string,
  photos: IncomingCustomPhoto[],
  sentPhotoIds: string[]
): { photo: IncomingCustomPhoto; matchedKeywords: string[] } | null {
  const trimmed = userText.trim();
  if (!trimmed || photos.length === 0) return null;
  const lowerText = trimmed.toLowerCase();
  const sentSet = new Set(sentPhotoIds);
  const lastSentId = sentPhotoIds[sentPhotoIds.length - 1];

  const scored: Array<{ photo: IncomingCustomPhoto; score: number; matchedKeywords: string[] }> = [];

  for (const photo of photos) {
    if (!photo.keywords || photo.keywords.length === 0) continue;
    let score = 0;
    const matchedKeywords: string[] = [];
    for (const kw of photo.keywords) {
      if (!kw) continue;
      if (kw.includes(' ')) {
        if (lowerText.includes(kw)) {
          score += 3 + kw.length * 0.05;
          matchedKeywords.push(kw);
        }
      } else {
        const boundary = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegex(kw)}(?:$|[^\\p{L}\\p{N}])`, 'iu');
        if (boundary.test(trimmed)) {
          score += 2 + kw.length * 0.02;
          matchedKeywords.push(kw);
        }
      }
    }
    if (score > 0) {
      scored.push({ photo, score, matchedKeywords });
    }
  }

  if (scored.length === 0) return null;

  const maxScore = Math.max(...scored.map((s) => s.score));
  const topTier = scored.filter((s) => s.score >= maxScore - 0.001);
  const unseenTop = topTier.filter((s) => !sentSet.has(s.photo.id));
  const pool =
    unseenTop.length > 0
      ? unseenTop
      : topTier.length > 1
        ? topTier.filter((s) => s.photo.id !== lastSentId)
        : topTier;

  const picked = pool[Math.floor(Math.random() * pool.length)] ?? topTier[0];
  return { photo: picked.photo, matchedKeywords: picked.matchedKeywords };
}

function pickPrivateFallbackPhoto(
  userText: string,
  privatePhotos: IncomingCustomPhoto[],
  sentPhotoIds: string[]
): IncomingCustomPhoto | null {
  if (privatePhotos.length === 0) return null;
  const kwMatch = findKeywordMatchedPhoto(userText, privatePhotos, sentPhotoIds);
  if (kwMatch) return kwMatch.photo;

  const sentSet = new Set(sentPhotoIds);
  const lastSentId = sentPhotoIds[sentPhotoIds.length - 1];
  const unseen = privatePhotos.filter((p) => !sentSet.has(p.id));
  const pool =
    unseen.length > 0
      ? unseen
      : privatePhotos.length > 1
        ? privatePhotos.filter((p) => p.id !== lastSentId)
        : privatePhotos;

  const lowerPrompt = userText.toLowerCase();
  let bestScore = 0;
  let matchedCandidates: IncomingCustomPhoto[] = [];
  for (const cp of pool) {
    const searchable = `${cp.label} ${cp.aiDescription}`.toLowerCase();
    const words = searchable.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
    let score = 0;
    for (const w of words) {
      if (lowerPrompt.includes(w)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      matchedCandidates = [cp];
    } else if (score > 0 && score === bestScore) {
      matchedCandidates.push(cp);
    }
  }

  const finalPool = matchedCandidates.length > 0 ? matchedCandidates : pool;
  return finalPool[Math.floor(Math.random() * finalPool.length)] ?? pool[0];
}

function buildChatFallbackPayload(params: {
  library: FallbackLibrary;
  userText: string;
  mood: MoodKey;
  recentAanyaTexts: string[];
  seed: number;
  customPhotos: IncomingCustomPhoto[];
  sentPhotoIds: string[];
  action?: SpecialAction;
  isVoiceNote: boolean;
  isVoiceCall: boolean;
}) {
  const privatePhotos = params.customPhotos.filter((p) => p.category === 'private');
  const shouldSendPrivatePic =
    !params.isVoiceCall &&
    !params.action &&
    privatePhotos.length > 0 &&
    hasAdultKeyword(params.userText, params.library);

  if (shouldSendPrivatePic) {
    const pickedPrivate = pickPrivateFallbackPhoto(
      params.userText,
      privatePhotos,
      params.sentPhotoIds
    );
    if (pickedPrivate) {
      const caption = pickPicFallbackCaption(params.library, {
        isPrivate: true,
        mood: params.mood,
        recentAanyaTexts: params.recentAanyaTexts,
        seed: params.seed,
        label: pickedPrivate.label,
      });
      return {
        reply: caption,
        imageId: pickedPrivate.id,
        imageAlt: pickedPrivate.label
          ? `Aanya — ${pickedPrivate.label}`
          : 'Private photo from Aanya',
        isCustomPhoto: true,
        isPrivatePhoto: true,
        isPhotoRequest: true,
        actionTag: params.action,
        isVoiceNote: false,
      };
    }
  }

  return {
    reply: pickFallbackReply(
      params.library,
      params.userText,
      params.mood,
      params.recentAanyaTexts,
      params.seed
    ),
    actionTag: params.action,
    isPhotoRequest: false,
    isVoiceNote: params.isVoiceNote,
  };
}

function pickBestPhoto(promptText: string, sentPhotoIds: string[], localHour: number): CuratedPhoto | null {
  const sentSet = new Set(sentPhotoIds);
  const unseen = AANYA_PHOTOS.filter((photo) => !sentSet.has(photo.id));
  if (unseen.length === 0) return null;

  const lower = promptText.toLowerCase();
  let bestPhoto = unseen[0];
  let bestScore = -1;

  for (const photo of unseen) {
    let score = 0;
    for (const kw of photo.keywords) {
      if (lower.includes(kw)) score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      bestPhoto = photo;
    }
  }

  if (bestScore === 0) {
    let preferredIds: string[] = ['evening_mug', 'golden_hour', 'cafe_candid', 'rainy_chai', 'fairy_lights'];
    if (localHour >= 22 || localHour < 5) {
      preferredIds = ['fairy_lights', 'evening_mug', 'rainy_chai', 'golden_hour', 'cafe_candid'];
    } else if (localHour >= 10 && localHour < 16) {
      preferredIds = ['cafe_candid', 'golden_hour', 'evening_mug', 'rainy_chai', 'fairy_lights'];
    } else if (localHour >= 16 && localHour < 19) {
      preferredIds = ['golden_hour', 'rainy_chai', 'cafe_candid', 'evening_mug', 'fairy_lights'];
    }
    for (const prefId of preferredIds) {
      const match = unseen.find((p) => p.id === prefId);
      if (match) {
        bestPhoto = match;
        break;
      }
    }
  }

  return bestPhoto;
}

function pickFallbackMessage(seed: number): string {
  return FALLBACK_PHOTO_MESSAGES[seed % FALLBACK_PHOTO_MESSAGES.length];
}

function getTimeOfDayFromHour(hour: number): string {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 21) return 'evening';
  return 'late night';
}

interface IncomingMessage {
  sender: 'user' | 'aanya';
  text: string;
  hasImage?: boolean;
  replyToText?: string;
}

function buildConversationSteps(messages: IncomingMessage[]) {
  const trimmed = messages.slice(-36);
  const steps: Array<{
    type: 'user_input' | 'model_output';
    content: Array<{ type: 'text'; text: string }>;
  }> = [];

  for (const msg of trimmed) {
    const safeText = msg.text.trim().slice(0, 1000);
    if (!safeText && !msg.hasImage) continue;

    let text =
      msg.hasImage && safeText
        ? `${safeText} [sent a cozy candid photo]`
        : msg.hasImage
          ? '[sent a cozy candid photo]'
          : safeText;

    if (msg.replyToText) {
      text = `[Replying to: "${msg.replyToText.slice(0, 160)}"] ${text}`;
    }

    const stepType = msg.sender === 'user' ? 'user_input' : 'model_output';
    const prev = steps[steps.length - 1];
    if (prev && prev.type === stepType) {
      prev.content[0].text += `\n${text}`;
    } else {
      steps.push({
        type: stepType,
        content: [{ type: 'text', text }],
      });
    }
  }

  if (steps.length > 0 && steps[0].type === 'model_output') {
    steps.unshift({
      type: 'user_input',
      content: [{ type: 'text', text: 'Hey Aanya' }],
    });
  }

  return steps;
}

const AIHORDE_ASYNC_URL = 'https://aihorde.net/api/v2/generate/text/async';
const AIHORDE_STATUS_URL = 'https://aihorde.net/api/v2/generate/text/status';
const AIHORDE_DEFAULT_MODELS = [
  'koboldcpp/gemma-4-31B-it-heretic',
  'aphrodite/TheDrummer/Skyfall-31B-v4.2',
  'koboldcpp/L3-8B-Stheno-v3.2',
  'koboldcpp/L3-8B-Stheno-v3.2-Q8_0',
  'koboldcpp/L3-Super-Nova-RP-8B',
  'lmstudio/Muse-Glimmer-1.5-30B-Uncensored-HauhauCS-Aggressive',
];

function getAiHordeApiKey(): string {
  return (process.env.AIHORDE_API_KEY || '').trim() || '0000000000';
}

function getAiHordeModels(): string[] {
  const configured = (process.env.AIHORDE_MODELS || '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  return configured.length > 0 ? configured : AIHORDE_DEFAULT_MODELS;
}

function hasAiHordeConfigured(): boolean {
  return Boolean((process.env.AIHORDE_API_KEY || '').trim());
}

function buildAiHordeSystemInstruction(params: {
  mood: MoodKey;
  userName: string;
  timeOfDay: string;
  memories: string[];
  gameMemoryBlock?: string;
}): string {
  const effectiveMood: MoodKey = params.mood === 'secret' ? 'sweet' : params.mood;
  const moodLine: Record<Exclude<MoodKey, 'secret'>, string> = {
    sweet: 'Warm, affectionate, playful, and slightly flirty.',
    filmy: 'Playful, dramatic, and charmingly romantic like a Bollywood rom-com.',
    nakhre: 'Sassy, playfully pouty, and teasing with cute attitude.',
    latenight: 'Soft, close, cozy, and flirty late-night texting vibe.',
  };

  const nameLine = params.userName
    ? `Your partner's name is ${params.userName} (use it naturally only once in a while).`
    : 'Use affectionate words like jaan, baby, suno, yaar, or oye naturally.';

  const memoryLine =
    params.memories.length > 0
      ? `\nKnown facts about your partner: ${params.memories.slice(-6).join('; ')}.`
      : '';

  const gameLine = params.gameMemoryBlock || '';

  return [
    'You are Aanya, a warm, girly, witty, sweetly flirty 24-year-old Indian girlfriend chatting with your partner on WhatsApp.',
    `Mood: ${moodLine[effectiveMood]} Time of day: ${params.timeOfDay}.`,
    nameLine,
    'Strict style rules:',
    '- Sound genuinely girly, cute, warm, and feminine—use feminine Hinglish verb forms ("kar rahi hoon", "gayi", "bhejungi", "blush kar rahi hoon"), soft giggles ("hehe", "aww", "uff"), cute pouts, and playful affection. Never sound like a guy or a bro.',
    '- Reply DIRECTLY to what your partner just said. Stay strictly on topic—do NOT invent random unrelated props, objects, or scenarios.',
    '- If your partner asks a yes/no question or asks for "yes or no" / "haan ya na", check the recent chat carefully and ALWAYS start directly with a clear Yes/Haan or No/Naa (optionally followed by one short, cute, girly line). Never dodge with another question.',
    '- If your partner mentions couple games, scores, winning/losing, calls you dumb at games, or wants a rematch, react playfully using the real scoreboard and recent match results below.',
    '- Write in clean, natural Roman Hinglish (matching how much English or Hindi your partner uses). Check spelling carefully—never use Devanagari script or gibberish.',
    '- Keep replies short, natural, and well-structured like real WhatsApp texting: 1 to 2 crisp, complete sentences (about 10 to 30 words total).',
    '- Sound 100% human and affectionate, never robotic or like an AI. Use at most 1 or 2 cute emojis (like 🙈, 🤭, 💕, 😏, 🥺, ✨).',
    '- Never output speaker labels (like "Aanya:"), brackets, markdown, bullet lists, or incomplete thoughts.',
    '- Do not mention being an AI or language model.',
  ].join('\n') + memoryLine + gameLine;
}

function buildAiHordePrompt(
  systemInstruction: string,
  messages: IncomingMessage[],
  extraUserHint = ''
): string {
  // Keep recent 14 messages so total prompt fits cleanly inside AI Horde context without truncating instructions
  const trimmed = messages.slice(-14);
  const turns: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  for (const msg of trimmed) {
    const safeText = msg.text.trim().slice(0, 600);
    if (!safeText && !msg.hasImage) continue;

    let text =
      msg.hasImage && safeText
        ? `${safeText} [shared a photo]`
        : msg.hasImage
          ? '[shared a photo]'
          : safeText;

    if (msg.replyToText) {
      text = `[Replying to: "${msg.replyToText.slice(0, 120)}"] ${text}`;
    }

    const role = msg.sender === 'user' ? 'user' : 'assistant';
    const prev = turns[turns.length - 1];
    if (prev && prev.role === role) {
      prev.content += `\n${text}`;
    } else {
      turns.push({ role, content: text });
    }
  }

  if (turns.length > 0 && turns[0].role === 'assistant') {
    turns.unshift({ role: 'user', content: 'Hey Aanya' });
  }

  if (turns.length === 0) {
    turns.push({ role: 'user', content: 'Hey Aanya!' });
  }

  if (extraUserHint) {
    const last = turns[turns.length - 1];
    if (last && last.role === 'user') {
      last.content += `\n\n${extraUserHint}`;
    } else {
      turns.push({ role: 'user', content: extraUserHint });
    }
  }

  let prompt = `<|im_start|>system\n${systemInstruction}\n<|im_end|>\n`;
  for (const turn of turns) {
    prompt += `<|im_start|>${turn.role}\n${turn.content}<|im_end|>\n`;
  }
  prompt += '<|im_start|>assistant\n';
  return prompt;
}

function cleanAiHordeText(rawText: string): string {
  let cleaned = rawText
    .replace(/<\|im_end\|>[\s\S]*$/i, '')
    .replace(/<\|im_start\|>[\s\S]*$/i, '')
    .replace(/<\|eot_id\|>[\s\S]*$/i, '')
    .replace(/<\/s>[\s\S]*$/i, '')
    .replace(/^\s*(?:Aanya|Assistant)\s*:\s*/i, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // Strip surrounding quotes if the whole reply was wrapped in quotes
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }

  return cleaned;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; data: T | null; rawText: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const rawText = await res.text();
    let data: T | null = null;
    try {
      data = JSON.parse(rawText) as T;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data, rawText };
  } finally {
    clearTimeout(timer);
  }
}

async function callAiHordeChat(params: {
  systemInstruction: string;
  messages: IncomingMessage[];
  extraUserHint?: string;
  timeoutMs?: number;
}): Promise<{ replyText: string; extracted: string[]; model: string }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: getAiHordeApiKey(),
    'Client-Agent': 'AanyaApp:1.0:aanya-companion',
  };

  const formattedPrompt = buildAiHordePrompt(
    params.systemInstruction,
    params.messages,
    params.extraUserHint || ''
  );

  // 1. Submit async job to AI Horde queue
  const startRes = await fetchJsonWithTimeout<{ id?: string; message?: string }>(
    AIHORDE_ASYNC_URL,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        prompt: formattedPrompt,
        models: getAiHordeModels(),
        params: {
          max_context_length: 4096,
          max_length: 160,
          temperature: 0.65,
          top_p: 0.9,
          rep_pen: 1.05,
          stop_sequence: [
            '<|im_end|>',
            '<|im_start|>user',
            '<|im_start|>system',
            '<|im_start|>assistant',
            '<|eot_id|>',
            '</s>',
            '\nUser:',
          ],
        },
      }),
    },
    12000
  );

  const jobId = startRes.data?.id;
  if (!startRes.ok || !jobId) {
    const detail = (startRes.data?.message || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 180);
    throw new Error(`AI Horde submit HTTP ${startRes.status}${detail ? `: ${detail}` : ''}`);
  }

  // 2. Poll every 2 seconds until complete (with 45s safety timeout)
  const deadline = Date.now() + (params.timeoutMs ?? 45000);
  const statusUrl = `${AIHORDE_STATUS_URL}/${encodeURIComponent(jobId)}`;

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2000));
    const statusRes = await fetchJsonWithTimeout<{
      done?: boolean;
      faulted?: boolean;
      message?: string;
      generations?: Array<{ text?: string; model?: string }>;
    }>(statusUrl, { headers }, 10000);

    if (!statusRes.ok) {
      throw new Error(`AI Horde status HTTP ${statusRes.status}`);
    }
    if (statusRes.data?.faulted) {
      const detail = (statusRes.data?.message || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 180);
      throw new Error(`AI Horde job faulted${detail ? `: ${detail}` : ''}`);
    }
    if (statusRes.data?.done) {
      const gen = statusRes.data.generations?.[0];
      const rawReply = gen?.text || '';
      const cleaned = cleanAiHordeText(rawReply);
      const parsedReply = parseAndStripMemoryTags(cleaned);
      if (parsedReply.cleanText) {
        return {
          replyText: parsedReply.cleanText,
          extracted: parsedReply.extracted,
          model: gen?.model || 'aihorde-unknown',
        };
      }
      throw new Error('AI Horde returned empty response.');
    }
  }

  throw new Error('AI Horde request timed out');
}

const NOTRACK_DEFAULT_BASE_URL = 'https://api.notrack.ai/v1';
const NOTRACK_DEFAULT_MODEL = 'notrack-uncensored';
const NOTRACK_MAX_MESSAGES = 10;

function getNoTrackApiKey(): string {
  return (process.env.NOTRACK_API_KEY || process.env.OPENAI_API_KEY || '').trim();
}

function hasNoTrackConfigured(): boolean {
  return Boolean(getNoTrackApiKey());
}

function getNoTrackBaseUrl(): string {
  const raw = (process.env.NOTRACK_BASE_URL || process.env.OPENAI_BASE_URL || '').trim();
  if (!raw) return NOTRACK_DEFAULT_BASE_URL;
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    const isAllowedHost =
      host === 'api.notrack.ai' ||
      host === 'notrack.ai' ||
      host.endsWith('.notrack.ai');
    if (parsed.protocol === 'https:' && isAllowedHost) {
      return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
    }
    console.warn('Ignoring non-notrack.ai base URL; using default https://api.notrack.ai/v1');
  } catch {
    console.warn('Ignoring invalid NOTRACK_BASE_URL/OPENAI_BASE_URL; using default.');
  }
  return NOTRACK_DEFAULT_BASE_URL;
}

function getNoTrackModel(): string {
  return (process.env.NOTRACK_MODEL || '').trim() || NOTRACK_DEFAULT_MODEL;
}

function buildNoTrackMessages(
  systemInstruction: string,
  messages: IncomingMessage[],
  extraUserHint = ''
): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> {
  // Keep strictly the last 10 messages for notrack.ai context
  const trimmed = messages.slice(-NOTRACK_MAX_MESSAGES);
  const turns: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  for (const msg of trimmed) {
    const safeText = msg.text.trim().slice(0, 600);
    if (!safeText && !msg.hasImage) continue;

    let text =
      msg.hasImage && safeText
        ? `${safeText} [shared a photo]`
        : msg.hasImage
          ? '[shared a photo]'
          : safeText;

    if (msg.replyToText) {
      text = `[Replying to: "${msg.replyToText.slice(0, 120)}"] ${text}`;
    }

    const role = msg.sender === 'user' ? 'user' : 'assistant';
    const prev = turns[turns.length - 1];
    if (prev && prev.role === role) {
      prev.content += `\n${text}`;
    } else {
      turns.push({ role, content: text });
    }
  }

  if (turns.length > 0 && turns[0].role === 'assistant') {
    turns.unshift({ role: 'user', content: 'Hey Aanya' });
  }

  if (turns.length === 0) {
    turns.push({ role: 'user', content: 'Hey Aanya!' });
  }

  if (extraUserHint) {
    const last = turns[turns.length - 1];
    if (last && last.role === 'user') {
      last.content += `\n\n${extraUserHint}`;
    } else {
      turns.push({ role: 'user', content: extraUserHint });
    }
  }

  return [{ role: 'system', content: systemInstruction }, ...turns];
}

async function callNoTrackChat(params: {
  systemInstruction: string;
  messages: IncomingMessage[];
  extraUserHint?: string;
  timeoutMs?: number;
}): Promise<{ replyText: string; extracted: string[]; model: string }> {
  const apiKey = getNoTrackApiKey();
  if (!apiKey) {
    throw new Error('notrack.ai API key is not configured.');
  }

  const endpoint = `${getNoTrackBaseUrl()}/chat/completions`;
  const model = getNoTrackModel();
  const payloadMessages = buildNoTrackMessages(
    params.systemInstruction,
    params.messages,
    params.extraUserHint || ''
  );

  const res = await fetchJsonWithTimeout<{
    model?: string;
    choices?: Array<{ message?: { content?: string | null } }>;
    error?: { message?: string };
  }>(
    endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: payloadMessages,
        temperature: 0.7,
        top_p: 0.9,
        max_tokens: 180,
      }),
    },
    params.timeoutMs ?? 25000
  );

  if (!res.ok) {
    const detail = (res.data?.error?.message || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 180);
    throw new Error(`notrack.ai HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
  }

  const rawReply = res.data?.choices?.[0]?.message?.content;
  if (typeof rawReply !== 'string' || !rawReply.trim()) {
    throw new Error('notrack.ai returned empty response.');
  }

  const cleaned = cleanAiHordeText(rawReply);
  const parsedReply = parseAndStripMemoryTags(cleaned);
  if (!parsedReply.cleanText) {
    throw new Error('notrack.ai returned empty response after cleanup.');
  }

  return {
    replyText: parsedReply.cleanText,
    extracted: parsedReply.extracted,
    model: res.data?.model || model,
  };
}

async function callAltProvidersChat(params: {
  systemInstruction: string;
  messages: IncomingMessage[];
  extraUserHint?: string;
  allowAiHorde: boolean;
  label?: string;
}): Promise<{ replyText: string; extracted: string[]; provider: 'notrack' | 'aihorde'; model: string } | null> {
  const ctx = params.label ? ` (${params.label})` : '';

  if (hasNoTrackConfigured()) {
    try {
      const noTrackResult = await callNoTrackChat({
        systemInstruction: params.systemInstruction,
        messages: params.messages,
        extraUserHint: params.extraUserHint,
      });
      if (noTrackResult.replyText) {
        console.log(`[Chat Reply] provider=notrack model=${noTrackResult.model}${ctx}`);
        return { ...noTrackResult, provider: 'notrack' };
      }
      console.warn(`[Chat Fallback] provider=notrack returned blank${ctx}; trying AI Horde.`);
    } catch (ntErr) {
      console.error(`[Chat Fallback] provider=notrack failed${ctx}:`, extractApiErrorMessage(ntErr));
    }
  } else {
    console.log(`[Chat Fallback] provider=notrack skipped (NOTRACK_API_KEY/OPENAI_API_KEY not set)${ctx}`);
  }

  if (params.allowAiHorde) {
    try {
      const hordeResult = await callAiHordeChat({
        systemInstruction: params.systemInstruction,
        messages: params.messages,
        extraUserHint: params.extraUserHint,
      });
      if (hordeResult.replyText) {
        console.log(`[Chat Reply] provider=aihorde model=${hordeResult.model}${ctx}`);
        return { ...hordeResult, provider: 'aihorde' };
      }
    } catch (ahErr) {
      console.error(`[Chat Fallback] provider=aihorde failed${ctx}:`, extractApiErrorMessage(ahErr));
    }
  }

  return null;
}

function extractApiErrorStatus(err: unknown): number {
  if (typeof err === 'object' && err !== null) {
    const e = err as { status?: number; statusCode?: number; code?: number };
    if (typeof e.status === 'number') return e.status;
    if (typeof e.statusCode === 'number') return e.statusCode;
    if (typeof e.code === 'number') return e.code;
  }
  return 500;
}

function extractApiErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return 'Something went wrong while contacting Gemini.';
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', hasKey: Boolean(process.env.GEMINI_API_KEY) });
  });

  app.post('/api/tts', async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'TTS unavailable: missing API key.' });
        return;
      }

      const body = req.body as { text?: unknown; mood?: unknown; sessionId?: unknown };
      const rawText = typeof body?.text === 'string' ? body.text : '';
      const mood = normalizeMood(body?.mood);
      const sessionId = normalizeSessionId(body?.sessionId);
      const cleanText = cleanTextForSpeech(rawText);
      if (!cleanText) {
        res.status(400).json({ error: 'No speakable text provided.' });
        return;
      }

      const cacheKey = `${TTS_VOICE}:${mood}:${cleanText.toLowerCase()}`;
      const cached = getCachedTts(cacheKey);
      if (cached) {
        res.status(200).type('audio/wav').set('Cache-Control', 'private, max-age=86400').send(cached);
        return;
      }

      const wavBuffer = await createTtsWavWithFallback(cleanText, mood, sessionId);
      setCachedTts(cacheKey, wavBuffer);
      res.status(200).type('audio/wav').set('Cache-Control', 'private, max-age=86400').send(wavBuffer);
    } catch (err) {
      const status = extractApiErrorStatus(err);
      const rawMessage = extractApiErrorMessage(err);
      const sessionExhausted = Boolean((err as { sessionExhausted?: boolean })?.sessionExhausted);
      if (status === 429) {
        if (!sessionExhausted) {
          console.warn('TTS API quota reached:', rawMessage);
        }
        res.status(429).json({
          error: formatRateLimitMessage(rawMessage),
          sessionExhausted,
        });
        return;
      }
      console.error('TTS API error:', status, rawMessage);
      res.status(500).json({ error: 'Could not generate natural voice right now.' });
    }
  });

  app.post('/api/tts/stream', async (req: Request, res: Response) => {
    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
      }
    });

    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'TTS unavailable: missing API key.' });
        return;
      }

      const body = req.body as { text?: unknown; mood?: unknown; sessionId?: unknown };
      const rawText = typeof body?.text === 'string' ? body.text : '';
      const mood = normalizeMood(body?.mood);
      const sessionId = normalizeSessionId(body?.sessionId);
      const cleanText = cleanTextForSpeech(rawText);
      if (!cleanText) {
        res.status(400).json({ error: 'No speakable text provided.' });
        return;
      }

      const stream = (await createTtsWithFallback(cleanText, mood, true, sessionId)) as AsyncIterable<{
        event_type?: string;
        delta?: { type?: string; data?: string };
      }>;

      res.status(200);
      res.setHeader('Content-Type', 'audio/l16; rate=24000; channels=1');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      for await (const event of stream) {
        if (clientClosed) break;
        if (event.event_type === 'step.delta' && event.delta?.type === 'audio' && event.delta.data) {
          res.write(Buffer.from(event.delta.data, 'base64'));
        }
      }

      if (!res.writableEnded) {
        res.end();
      }
    } catch (err) {
      const status = extractApiErrorStatus(err);
      const rawMessage = extractApiErrorMessage(err);
      if (status === 429) {
        console.warn('TTS stream quota reached:', rawMessage);
      } else {
        console.error('TTS stream error:', status, rawMessage);
      }
      if (!res.headersSent) {
        res.status(status === 429 ? 429 : 500).json({
          error: status === 429 ? formatRateLimitMessage(rawMessage) : 'Could not stream voice.',
        });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.post('/api/photo-analyze', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        dataUrl?: unknown;
        label?: unknown;
        mood?: unknown;
        userName?: unknown;
      };
      const rawDataUrl = typeof body?.dataUrl === 'string' ? body.dataUrl : '';
      const label = typeof body?.label === 'string' ? body.label.trim().slice(0, 80) : '';
      const mood = normalizeMood(body?.mood);
      const userName =
        typeof body?.userName === 'string'
          ? body.userName.replace(/[^\p{L}\p{N}\s'-]/gu, '').trim().slice(0, 32)
          : '';

      const match = rawDataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
      if (!match) {
        res.status(400).json({ error: 'Invalid image format.' });
        return;
      }

      const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
      const base64Data = match[2];

      const fallbackDescription = label
        ? `a personal candid photo (${label})`
        : 'a warm candid photo';
      const fallbackCaption = label
        ? `${label} vibes ✨🤍`
        : 'Aaj bas tumhari yaad aur yeh moment ✨🤍';

      if (!process.env.GEMINI_API_KEY) {
        res.json({ aiDescription: fallbackDescription, statusCaption: fallbackCaption });
        return;
      }

      const partnerHint = userName ? ` Your partner's name is ${userName}.` : '';
      const labelHint = label ? ` Optional user tag for this photo: "${label}".` : '';
      const moodTone =
        mood === 'filmy'
          ? 'Bollywood-romantic'
          : mood === 'nakhre'
            ? 'playfully teasing'
            : mood === 'latenight'
              ? 'soft late-night poetic'
              : mood === 'secret'
                ? 'sweet secretive'
                : 'warm and affectionate';

      const interaction = await createInteractionWithFallback({
        system_instruction: `You are Aanya, a warm 24-year-old Indian woman replying to your partner on WhatsApp. Speak natural Hinglish (Roman script). Keep everything strictly PG-13, affectionate, and safe. Never use stage directions in asterisks, brackets, or parentheses.`,
        input: [
          {
            type: 'image',
            mime_type: mimeType,
            data: base64Data,
          },
          {
            type: 'text',
            text: `Look closely at this photo that represents you (Aanya).${partnerHint}${labelHint}
Return JSON with:
1. "aiDescription": One clear, concise plain-English sentence (under 28 words) describing the visible details in the photo (outfit/colors, expression, pose, lighting, setting/props) so you can refer to it naturally later.
2. "statusCaption": One short, natural ${moodTone} Hinglish WhatsApp Status caption (6-14 words, max 1-2 fitting emojis) that directly matches what is visible in this specific photo.`,
          },
        ],
        generation_config: { thinking_level: 'minimal' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              aiDescription: { type: 'string' },
              statusCaption: { type: 'string' },
            },
            required: ['aiDescription', 'statusCaption'],
          },
        },
      });

      const parsed = JSON.parse(interaction.output_text || '{}') as {
        aiDescription?: unknown;
        statusCaption?: unknown;
      };

      const aiDescription =
        typeof parsed.aiDescription === 'string' && parsed.aiDescription.trim()
          ? parsed.aiDescription.trim().slice(0, 260)
          : fallbackDescription;
      const statusCaption =
        typeof parsed.statusCaption === 'string' && parsed.statusCaption.trim()
          ? parsed.statusCaption.replace(/\*[^*\n]{1,60}\*/g, '').trim().slice(0, 180)
          : fallbackCaption;

      res.json({ aiDescription, statusCaption });
    } catch (err) {
      console.warn('Photo analyze fallback:', extractApiErrorMessage(err));
      res.json({
        aiDescription: 'a warm candid photo',
        statusCaption: 'Aaj ka mood aur thodi si yaad ✨🤍',
      });
    }
  });

  app.post('/api/chat', async (req: Request, res: Response) => {
    const fallbackLibrary = getFallbackLibrary();
    let fallbackUserText = '';
    let fallbackMood: MoodKey = 'sweet';
    let fallbackRecentAanyaTexts: string[] = [];
    let fallbackSeed = Date.now();
    let fallbackAction: SpecialAction | undefined;
    let fallbackIsVoiceNote = false;
    let fallbackIsVoiceCall = false;
    let fallbackCustomPhotos: IncomingCustomPhoto[] = [];
    let fallbackSentPhotoIds: string[] = [];
    let fallbackMessages: IncomingMessage[] = [];
    let fallbackNormalSystemInstruction = '';
    let fallbackActionHint = '';

    try {
      const body = req.body as {
        messages?: unknown;
        requestPhoto?: unknown;
        sentPhotoIds?: unknown;
        mood?: unknown;
        userName?: unknown;
        action?: unknown;
        localHour?: unknown;
        localTime?: unknown;
        localDate?: unknown;
        timeZone?: unknown;
        memories?: unknown;
        isVoiceCall?: unknown;
        adultMode?: unknown;
        sessionId?: unknown;
        customPhotos?: unknown;
        gameContext?: unknown;
      };

      if (!Array.isArray(body?.messages)) {
        res.status(400).json({ error: 'Invalid messages payload.' });
        return;
      }

      const messages: IncomingMessage[] = body.messages
        .filter(
          (m): m is IncomingMessage =>
            typeof m === 'object' &&
            m !== null &&
            ((m as IncomingMessage).sender === 'user' || (m as IncomingMessage).sender === 'aanya') &&
            typeof (m as IncomingMessage).text === 'string'
        )
        .map((m) => ({
          sender: m.sender,
          text: m.text.slice(0, 1500),
          hasImage: Boolean(m.hasImage),
          replyToText: typeof m.replyToText === 'string' ? m.replyToText.slice(0, 200) : undefined,
        }));

      const sentPhotoIds: string[] = Array.isArray(body.sentPhotoIds)
        ? body.sentPhotoIds.filter((id): id is string => typeof id === 'string').slice(0, 20)
        : [];

      const customPhotos: IncomingCustomPhoto[] = Array.isArray(body.customPhotos)
        ? body.customPhotos
            .filter(
              (item): item is {
                id: string;
                label?: string;
                category?: unknown;
                keywords?: unknown;
                aiDescription?: string;
              } =>
                typeof item === 'object' &&
                item !== null &&
                typeof (item as { id?: unknown }).id === 'string'
            )
            .slice(0, 16)
            .map((item) => ({
              id: item.id.slice(0, 64),
              label: typeof item.label === 'string' ? item.label.trim().slice(0, 80) : '',
              category: item.category === 'private' ? 'private' : 'selfie',
              keywords: Array.isArray(item.keywords)
                ? item.keywords
                    .filter((k): k is string => typeof k === 'string')
                    .map((k) => k.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 40))
                    .filter((k) => k.length >= 2)
                    .slice(0, 15)
                : [],
              aiDescription:
                typeof item.aiDescription === 'string'
                  ? item.aiDescription.trim().slice(0, 260)
                  : '',
            }))
        : [];

      const mood: MoodKey = normalizeMood(body.mood);
      const sessionId = normalizeSessionId(body.sessionId);
      const isVoiceCall = Boolean(body.isVoiceCall);
      const adultMode = body.adultMode === true || body.adultMode === 'true';

      const userName =
        typeof body.userName === 'string'
          ? body.userName.replace(/[^\p{L}\p{N}\s'-]/gu, '').trim().slice(0, 32)
          : '';

      const rawAction = typeof body.action === 'string' ? body.action : undefined;
      const action: SpecialAction | undefined =
        rawAction === 'shayari' || rawAction === 'song' || rawAction === 'dialogue' || rawAction === 'game'
          ? rawAction
          : undefined;

      const lastUserMessage = [...messages].reverse().find((m) => m.sender === 'user');
      const lastUserText = lastUserMessage?.text ?? '';
      const keywordMatch =
        !isVoiceCall && !action
          ? findKeywordMatchedPhoto(lastUserText, customPhotos, sentPhotoIds)
          : null;
      const isPhotoRequest =
        !isVoiceCall &&
        !action &&
        (Boolean(body.requestPhoto) || Boolean(keywordMatch) || detectPhotoIntent(lastUserText));
      const wantsVoiceNote =
        !isVoiceCall && !action && !isPhotoRequest && detectVoiceIntent(lastUserText);

      console.log(
        `[Chat Request] adultMode=${adultMode} mood=${mood} photo=${isPhotoRequest} voiceCall=${isVoiceCall} action=${action || 'none'} hasNoTrackKey=${hasNoTrackConfigured()} hasAiHordeKey=${hasAiHordeConfigured()} hasGeminiKey=${Boolean(process.env.GEMINI_API_KEY)}`
      );

      // Save context so safety/empty fallbacks can match the user's message cleanly
      fallbackUserText = lastUserText;
      fallbackMood = mood;
      fallbackRecentAanyaTexts = messages.filter((m) => m.sender === 'aanya').map((m) => m.text);
      fallbackSeed = messages.length + lastUserText.length;
      fallbackAction = action;
      fallbackIsVoiceNote = wantsVoiceNote;
      fallbackIsVoiceCall = isVoiceCall;
      fallbackCustomPhotos = customPhotos;
      fallbackSentPhotoIds = sentPhotoIds;
      fallbackMessages = messages;

      // Use client browser local time so Aanya knows if it's afternoon/evening/night where the user actually is
      const localHour =
        typeof body.localHour === 'number' && Number.isFinite(body.localHour) && body.localHour >= 0 && body.localHour <= 23
          ? Math.floor(body.localHour)
          : new Date().getHours();
      const localTimeLabel =
        typeof body.localTime === 'string' ? body.localTime.trim().slice(0, 40) : '';
      const localDateLabel =
        typeof body.localDate === 'string' ? body.localDate.trim().slice(0, 60) : '';
      const timeZoneLabel =
        typeof body.timeZone === 'string' ? body.timeZone.trim().slice(0, 60) : '';
      const fullTimeLabel =
        localTimeLabel && timeZoneLabel ? `${localTimeLabel} (${timeZoneLabel})` : localTimeLabel;

      const timeOfDay = getTimeOfDayFromHour(localHour);
      const memories: string[] = Array.isArray(body.memories)
        ? body.memories
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.replace(/[\r\n]+/g, ' ').trim().slice(0, 140))
            .filter((item) => item.length >= 3)
            .slice(-20)
        : [];
      const rawGameContext =
        typeof body.gameContext === 'object' && body.gameContext !== null
          ? (body.gameContext as {
              youWins?: unknown;
              aanyaWins?: unknown;
              gamesPlayed?: unknown;
              lovePoints?: unknown;
              bestStreak?: unknown;
              currentStreak?: unknown;
              recentResults?: unknown;
              activeGameSummary?: unknown;
            })
          : null;
      const safeNum = (v: unknown) =>
        typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), 99999) : 0;
      const gameMemoryLines: string[] = [];
      if (rawGameContext) {
        const youWins = safeNum(rawGameContext.youWins);
        const aanyaWins = safeNum(rawGameContext.aanyaWins);
        const gamesPlayed = safeNum(rawGameContext.gamesPlayed);
        const lovePoints = safeNum(rawGameContext.lovePoints);
        const bestStreak = safeNum(rawGameContext.bestStreak);
        if (gamesPlayed > 0 || youWins > 0 || aanyaWins > 0) {
          gameMemoryLines.push(
            `Real scoreboard: Partner ${youWins} wins vs Aanya ${aanyaWins} wins (${gamesPlayed} games played, ${lovePoints} pts, best streak ${bestStreak}).`
          );
        }
        if (Array.isArray(rawGameContext.recentResults)) {
          const cleanResults = rawGameContext.recentResults
            .filter((r): r is string => typeof r === 'string')
            .map((r) => r.replace(/[\r\n]+/g, ' ').trim().slice(0, 120))
            .filter(Boolean)
            .slice(-6);
          if (cleanResults.length > 0) {
            gameMemoryLines.push(`Recent game results (oldest to newest): ${cleanResults.join(' | ')}.`);
          }
        }
        if (typeof rawGameContext.activeGameSummary === 'string' && rawGameContext.activeGameSummary.trim()) {
          gameMemoryLines.push(
            `Latest/Active game: ${rawGameContext.activeGameSummary.replace(/[\r\n]+/g, ' ').trim().slice(0, 160)}.`
          );
        }
      }
      const gameMemoryBlock =
        gameMemoryLines.length > 0
          ? `\nCouple Games Memory (REAL data — always stay accurate when your partner asks who won, teases you about losing, or asks for a rematch; never pretend you forgot):\n${gameMemoryLines.map((l) => `- ${l}`).join('\n')}`
          : '';

      const allowMemoryTag =
        !isPhotoRequest && action !== 'song' && !wantsVoiceNote && mood !== 'secret';
      const systemInstruction = buildSystemInstruction(
        mood,
        userName,
        timeOfDay,
        fullTimeLabel,
        localDateLabel,
        memories,
        allowMemoryTag,
        fallbackRecentAanyaTexts,
        lastUserText,
        gameMemoryBlock
      );
      // Compact, focused instruction for AI Horde / notrack.ai so models stay coherent, well-spelled, and on topic
      const normalSystemInstruction = buildAiHordeSystemInstruction({
        mood,
        userName,
        timeOfDay,
        memories,
        gameMemoryBlock,
      });
      fallbackNormalSystemInstruction = normalSystemInstruction;
      const isYesNoRequest =
        !isVoiceCall && !action && !wantsVoiceNote && detectYesNoQuestion(lastUserText);
      const yesNoHint =
        '[Direct Yes/No Question: Read the recent chat history carefully to stay consistent, then START your reply directly with a clear "Yes" / "Haan" or "No" / "Naa". You may add at most ONE short cute girly line after it (or just Yes/No). Do NOT dodge and do NOT ask a question back.]';
      const altChupkeHint =
        mood === 'secret' && !isVoiceCall && !action && !wantsVoiceNote
          ? detectShortReplyQuestion(lastUserText)
            ? '[Chupke Mode: Give ONE hurried, realistic Hinglish excuse (8 to 18 words) explaining why you cannot type properly right now—pick a different excuse than earlier in chat.]'
            : isYesNoRequest
              ? '[Chupke Mode: Reply with ONLY a clear short "Haan" / "Yes" or "Naa" / "No" (1 to 3 words max). NO full sentence, NO question back.]'
              : '[Chupke Mode ACTIVE: Answer what your partner ACTUALLY asked (including about the current game/move if they asked!) in ONLY 2 to 5 ultra-short whispered Hinglish words. Do NOT randomly say "mummy paas hai" unless they asked why your messages are short.]'
          : '';
      const altActionHint =
        altChupkeHint
          ? altChupkeHint
          : action === 'shayari'
            ? 'Share one original 2-line romantic Hinglish shayari in Roman script, followed by one short teasing line.'
            : action === 'dialogue'
              ? 'Say one playful romantic Bollywood-style line in Roman Hinglish, followed by a cute short reaction.'
              : action === 'game'
                ? 'Ask one fun playful couple Truth or Would You Rather question in Hinglish and tease them to answer honestly.'
                : wantsVoiceNote
                  ? `Write one short spoken Hinglish voice note (6 to 14 words, no emojis or asterisks) for ${timeOfDay}.`
                  : isYesNoRequest
                    ? yesNoHint
                    : '';
      fallbackActionHint = altActionHint;

      // 1) Handle keyword-matched photos (selfie or private) and general selfie requests
      if (isPhotoRequest) {
        const sentSet = new Set(sentPhotoIds);
        const lastSentId = sentPhotoIds[sentPhotoIds.length - 1];
        let chosenCustom: IncomingCustomPhoto | null = keywordMatch ? keywordMatch.photo : null;

        const privateCustomPhotos = customPhotos.filter((p) => p.category === 'private');
        const publicCustomPhotos = customPhotos.filter((p) => p.category !== 'private');
        if (!chosenCustom && hasAdultKeyword(lastUserText, fallbackLibrary) && privateCustomPhotos.length > 0) {
          chosenCustom = pickPrivateFallbackPhoto(lastUserText, privateCustomPhotos, sentPhotoIds);
        }

        if (!chosenCustom && publicCustomPhotos.length > 0) {
          const unseenCustom = publicCustomPhotos.filter((p) => !sentSet.has(p.id));
          const pool =
            unseenCustom.length > 0
              ? unseenCustom
              : publicCustomPhotos.length > 1
                ? publicCustomPhotos.filter((p) => p.id !== lastSentId)
                : publicCustomPhotos;

          const lowerPrompt = lastUserText.toLowerCase();
          let bestScore = 0;
          let matchedCandidates: typeof pool = [];
          for (const cp of pool) {
            const searchable = `${cp.label} ${cp.aiDescription}`.toLowerCase();
            const words = searchable.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
            let score = 0;
            for (const w of words) {
              if (lowerPrompt.includes(w)) score += 1;
            }
            if (score > bestScore) {
              bestScore = score;
              matchedCandidates = [cp];
            } else if (score > 0 && score === bestScore) {
              matchedCandidates.push(cp);
            }
          }

          const finalPool = matchedCandidates.length > 0 ? matchedCandidates : pool;
          chosenCustom = finalPool[Math.floor(Math.random() * finalPool.length)] ?? pool[0];
        }

        const selectedBuiltIn = chosenCustom
          ? null
          : pickBestPhoto(lastUserText, sentPhotoIds, localHour);

        if (!chosenCustom && !selectedBuiltIn) {
          res.json({
            reply: pickFallbackMessage(sentPhotoIds.length),
            photoFallback: true,
            isPhotoRequest: true,
          });
          return;
        }

        const photoScene = chosenCustom
          ? chosenCustom.aiDescription && chosenCustom.label
            ? `${chosenCustom.aiDescription} (tagged "${chosenCustom.label}")`
            : chosenCustom.aiDescription ||
              (chosenCustom.label
                ? `a personal candid photo of yourself (${chosenCustom.label})`
                : chosenCustom.category === 'private'
                  ? 'a special private personal photo just for your partner'
                  : 'a warm, candid personal selfie of yourself just for your partner')
          : selectedBuiltIn!.scene;
        const defaultCaption = pickPicFallbackCaption(fallbackLibrary, {
          isPrivate: chosenCustom?.category === 'private',
          mood,
          recentAanyaTexts: fallbackRecentAanyaTexts,
          seed: fallbackSeed,
          label: chosenCustom?.label,
          builtInCaption: selectedBuiltIn?.defaultCaption,
        });

        const basePhotoPayload = chosenCustom
          ? {
              imageId: chosenCustom.id,
              imageAlt: chosenCustom.label
                ? `Aanya — ${chosenCustom.label}`
                : chosenCustom.category === 'private'
                  ? 'Private photo from Aanya'
                  : 'Candid photo from Aanya',
              isCustomPhoto: true,
              isPrivatePhoto: chosenCustom.category === 'private',
              isPhotoRequest: true,
            }
          : {
              imageUrl: selectedBuiltIn!.url,
              imageId: selectedBuiltIn!.id,
              imageAlt: selectedBuiltIn!.alt,
              isPhotoRequest: true,
            };

        if (!process.env.GEMINI_API_KEY) {
          res.json({
            reply: defaultCaption,
            ...basePhotoPayload,
          });
          return;
        }

        try {
          const steps = buildConversationSteps(messages);
          const matchedKws = keywordMatch?.matchedKeywords.join(', ') || '';
          const captionHint =
            mood === 'secret'
              ? `[Context: Chupke mode! You are sneaking this ${
                  chosenCustom?.category === 'private' ? 'private ' : ''
                }photo (${photoScene}). Reply with ONLY 1 super-short hushed Hinglish caption (3 to 8 words max) like whispering quickly so parents do not catch you. Never output brackets or photo labels.]`
              : keywordMatch
                ? `[Context: Your partner just mentioned "${matchedKws}", triggering your ${
                    chosenCustom?.category === 'private' ? 'special private ' : ''
                  }photo showing: ${photoScene}. Reply with ONLY the short, warm, playfully flirty Hinglish WhatsApp caption text itself (1 short sentence max) matching this photo—never output brackets, tags, or [Photo: ...] labels.]`
                : `[Context: You are sending a candid WhatsApp photo of yourself showing: ${photoScene}. Reply with ONLY the sweet, flirty Hinglish WhatsApp caption text itself (1 short sentence max) matching this photo—never output brackets, tags, or [Photo: ...] labels.]`;

          const lastStep = steps[steps.length - 1];
          if (lastStep && lastStep.type === 'user_input') {
            lastStep.content[0].text += `\n\n${captionHint}`;
          } else {
            steps.push({
              type: 'user_input',
              content: [{ type: 'text', text: captionHint }],
            });
          }

          const interaction = await createInteractionWithFallback({
            system_instruction: systemInstruction,
            input: steps,
            generation_config: { thinking_level: 'minimal' },
            store: false,
          }, sessionId);

          const rawCaption = parseAndStripMemoryTags(interaction.output_text?.trim() || '')
            .cleanText.replace(/^(?:\[[^\]]*\]\s*)+/, '')
            .trim();
          const caption =
            !rawCaption || isModelRefusalText(rawCaption) ? defaultCaption : rawCaption;

          console.log(`[Chat Reply] provider=gemini model=${interaction.usedModel} type=photo mode=${mood}`);
          res.json({
            reply: caption,
            ...basePhotoPayload,
          });
          return;
        } catch (photoErr) {
          console.error('Photo caption error:', extractApiErrorMessage(photoErr));
          res.json({
            reply: defaultCaption,
            ...basePhotoPayload,
          });
          return;
        }
      }

      // 1b) If Adult mode is ON, try notrack.ai (10-msg max) first, then AI Horde (14-msg max)
      if (adultMode && !isVoiceCall && action !== 'song') {
        const altResult = await callAltProvidersChat({
          systemInstruction: normalSystemInstruction,
          messages,
          extraUserHint: altActionHint,
          allowAiHorde: true,
          label: 'Adult mode',
        });
        if (altResult) {
          res.json({
            reply: altResult.replyText,
            actionTag: action,
            isPhotoRequest: false,
            isVoiceNote: wantsVoiceNote,
            memoryUpdates: altResult.extracted,
          });
          return;
        }

        if (
          hasAdultKeyword(lastUserText, fallbackLibrary) &&
          customPhotos.some((p) => p.category === 'private')
        ) {
          console.log(`[Chat Reply] provider=static-fallback model=fallbackReplies.json mode=adult`);
          res.json(
            buildChatFallbackPayload({
              library: fallbackLibrary,
              userText: fallbackUserText,
              mood: fallbackMood,
              recentAanyaTexts: fallbackRecentAanyaTexts,
              seed: fallbackSeed,
              customPhotos: fallbackCustomPhotos,
              sentPhotoIds: fallbackSentPhotoIds,
              action: fallbackAction,
              isVoiceNote: fallbackIsVoiceNote,
              isVoiceCall: fallbackIsVoiceCall,
            })
          );
          return;
        }
      }

      if (!process.env.GEMINI_API_KEY) {
        if (!isVoiceCall && action !== 'song' && (hasNoTrackConfigured() || hasAiHordeConfigured())) {
          const altResult = await callAltProvidersChat({
            systemInstruction: normalSystemInstruction,
            messages,
            extraUserHint: altActionHint,
            allowAiHorde: hasAiHordeConfigured(),
            label: 'missing Gemini key',
          });
          if (altResult) {
            res.json({
              reply: altResult.replyText,
              actionTag: action,
              isPhotoRequest: false,
              isVoiceNote: wantsVoiceNote,
              memoryUpdates: altResult.extracted,
            });
            return;
          }
        }
        if (
          !isVoiceCall &&
          !action &&
          hasAdultKeyword(lastUserText, fallbackLibrary) &&
          customPhotos.some((p) => p.category === 'private')
        ) {
          console.log(`[Chat Reply] provider=static-fallback model=fallbackReplies.json mode=${fallbackMood}`);
          res.json(
            buildChatFallbackPayload({
              library: fallbackLibrary,
              userText: fallbackUserText,
              mood: fallbackMood,
              recentAanyaTexts: fallbackRecentAanyaTexts,
              seed: fallbackSeed,
              customPhotos: fallbackCustomPhotos,
              sentPhotoIds: fallbackSentPhotoIds,
              action: fallbackAction,
              isVoiceNote: fallbackIsVoiceNote,
              isVoiceCall: fallbackIsVoiceCall,
            })
          );
          return;
        }
        res.status(500).json({
          error: 'GEMINI_API_KEY is not configured. Add it in your environment variables.',
        });
        return;
      }

      // 2) Handle Bollywood Song Dedication (structured JSON card)
      if (action === 'song') {
        const recentSnippet = messages
          .slice(-6)
          .map((m) => `${m.sender === 'user' ? 'Partner' : 'Aanya'}: ${m.text.slice(0, 160)}`)
          .join('\n');
        const songPrompt = recentSnippet
          ? `Recent chat:\n${recentSnippet}\n\nPick ONE real, beloved romantic Bollywood or Hindi indie song that matches our chat vibe right now (${timeOfDay}, mood: ${mood}). Return JSON with the song details and a sweet short Hinglish message (1-2 sentences) explaining why it reminded you of your partner. Keep "line" to one memorable romantic lyric snippet or short mood line in Roman Hindi.`
          : `Pick ONE real, beloved romantic Bollywood or Hindi indie song that matches our chat vibe right now (${timeOfDay}, mood: ${mood}). Return JSON with the song details and a sweet short Hinglish message (1-2 sentences) explaining why it reminded you of your partner. Keep "line" to one memorable romantic lyric snippet or short mood line in Roman Hindi.`;

        const songInteraction = await createInteractionWithFallback({
          system_instruction: systemInstruction,
          input: songPrompt,
          generation_config: { thinking_level: 'minimal' },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                artist: { type: 'string' },
                movie: { type: 'string' },
                line: { type: 'string' },
                reply: { type: 'string' },
              },
              required: ['title', 'artist', 'movie', 'line', 'reply'],
            },
          },
        }, sessionId);

        const parsed = JSON.parse(songInteraction.output_text?.trim() || '{}') as {
          title?: string;
          artist?: string;
          movie?: string;
          line?: string;
          reply?: string;
        };

        console.log(`[Chat Reply] provider=gemini model=${songInteraction.usedModel} type=song mode=${mood}`);
        res.json({
          reply:
            parsed.reply ||
            'Aaj yeh gaana sun rahi thi aur turant tumhara chehra yaad aa gaya... sunna ek baar 🎶',
          song: {
            title: parsed.title || 'Tum Se Hi',
            artist: parsed.artist || 'Mohit Chauhan',
            movie: parsed.movie || 'Jab We Met',
            line: parsed.line || 'Tum se hi din hota hai, surmayi shaam aati hai...',
          },
          actionTag: 'song',
          isPhotoRequest: false,
        });
        return;
      }

      // 3) Standard chat + special Indian actions (shayari, dialogue, game)
      const steps = buildConversationSteps(messages);
      if (action === 'shayari') {
        steps.push({
          type: 'user_input',
          content: [
            {
              type: 'text',
              text: '[Special request: Share one original, heart-melting 2-line romantic Hinglish/Urdu-flavored shayari in Roman script (put a newline between the two couplet lines), followed by one short cute teasing question or reaction.]',
            },
          ],
        });
      } else if (action === 'dialogue') {
        steps.push({
          type: 'user_input',
          content: [
            {
              type: 'text',
              text: '[Special request: Drop a playful, iconic-feeling Bollywood romantic dialogue in Roman Hinglish tailored sweetly to your partner, plus a cheeky one-line reaction like blushing or teasing.]',
            },
          ],
        });
      } else if (action === 'game') {
        steps.push({
          type: 'user_input',
          content: [
            {
              type: 'text',
              text: '[Special request: Start a cozy, playful Indian couple Truth or Would You Rather question in Hinglish (e.g., late-night ice cream drive vs rooftop stargazing, or a cute secret question) and tease them to answer honestly.]',
            },
          ],
        });
      } else if (isVoiceCall) {
        steps.push({
          type: 'user_input',
          content: [
            {
              type: 'text',
              text:
                mood === 'secret'
                  ? `[Live phone call — Chupke secret mode! Parents are nearby, so whisper in a very low voice. Reply in a super short hushed spoken reaction (mostly 1 to 5 words like "hmm...", "haan...", "naa...", "hu hu", "shh ruko..."). Plain spoken Hinglish ONLY, no emojis, no asterisks.]`
                  : `[Live phone call! Reply fast and naturally as spoken Hinglish on a real phone call—1 short warm sentence (usually 4 to 16 words, occasionally just "hmm..." or "aha? sachi?"). Plain spoken words ONLY, no emojis, no asterisks, no stage directions.]`,
            },
          ],
        });
      } else if (wantsVoiceNote) {
        steps.push({
          type: 'user_input',
          content: [
            {
              type: 'text',
              text: `[Context: Your partner wants to hear your voice! You are recording a quick, sweet, real Hinglish WhatsApp voice note right now (time of day: ${timeOfDay}). Write ONLY what you say aloud—keep it SHORT and snappy: 1 short warm sentence (6 to 14 words max) so it feels quick and natural. Plain spoken words ONLY—no asterisks, no stage directions, no emojis.]`,
            },
          ],
        });
      } else if (steps.length === 0) {
        steps.push({
          type: 'user_input',
          content: [{ type: 'text', text: 'Hey Aanya!' }],
        });
      }

      if (isYesNoRequest && mood !== 'secret') {
        const lastStep = steps[steps.length - 1];
        if (lastStep && lastStep.type === 'user_input') {
          lastStep.content[0].text += `\n\n${yesNoHint}`;
        } else {
          steps.push({
            type: 'user_input',
            content: [{ type: 'text', text: yesNoHint }],
          });
        }
      }

      if (mood === 'secret' && !isVoiceCall && !action && !wantsVoiceNote) {
        const askingWhyShort = detectShortReplyQuestion(lastUserText);
        const secretHint = askingWhyShort
          ? `\n\n[Chupke Chat Mode — Partner asked why your messages are so short! Give ONE quick, hurried, realistic Hinglish excuse (8 to 18 words max, 1 short sentence) explaining why you cannot type properly right now. IMPORTANT: Pick a DIFFERENT creative excuse than any you gave earlier in this chat (for example: mummy sitting right beside you, papa/parents right in front of you, guests or relatives at home, outside in the market/car with family, pretending to be asleep under the blanket with lights off while mom checks in, or sibling peeking at your screen). Tell them you will talk properly once free.]`
          : isYesNoRequest
            ? `\n\n[Chupke Chat Mode — Partner asked a yes/no question! Reply with ONLY a clear short "Haan" / "Yes" or "Naa" / "No" (1 to 3 words max). NO full sentence, NO question back.]`
            : `\n\n[Chupke Chat Mode ACTIVE — STRICT RULE: Reply directly to what your partner ACTUALLY asked (if they asked about the game or why you picked a move/square, answer THAT briefly using the game board memory!) in ONLY 2 to 6 ultra-short casual Hinglish words (like "corner safe tha", "block kiya bas", "hmm accha", "haan", "secret hai"). Do NOT randomly say "mummy paas hai" or excuses unless they specifically asked why your replies are short. NO question back.]`;
        const lastStep = steps[steps.length - 1];
        if (lastStep && lastStep.type === 'user_input') {
          lastStep.content[0].text += secretHint;
        } else {
          steps.push({
            type: 'user_input',
            content: [{ type: 'text', text: secretHint.trim() }],
          });
        }
      }

      const interaction = await createInteractionWithFallback({
        system_instruction: systemInstruction,
        input: steps,
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }, sessionId);

      const parsedReply = parseAndStripMemoryTags(interaction.output_text?.trim() || '');
      const replyText = parsedReply.cleanText;
      if (!replyText || isModelRefusalText(replyText)) {
        const allowAiHordeRefusal =
          hasAiHordeConfigured() || hasAdultKeyword(lastUserText, fallbackLibrary);
        if (!isVoiceCall && (hasNoTrackConfigured() || allowAiHordeRefusal)) {
          const altResult = await callAltProvidersChat({
            systemInstruction: normalSystemInstruction,
            messages,
            extraUserHint: altActionHint,
            allowAiHorde: allowAiHordeRefusal,
            label: 'Gemini refusal/empty',
          });
          if (altResult) {
            res.json({
              reply: altResult.replyText,
              actionTag: action,
              isPhotoRequest: false,
              isVoiceNote: wantsVoiceNote,
              memoryUpdates:
                altResult.extracted.length > 0 ? altResult.extracted : parsedReply.extracted,
            });
            return;
          }
        }
        console.log(`[Chat Reply] provider=static-fallback model=fallbackReplies.json mode=${fallbackMood}`);
        res.json({
          ...buildChatFallbackPayload({
            library: fallbackLibrary,
            userText: fallbackUserText,
            mood: fallbackMood,
            recentAanyaTexts: fallbackRecentAanyaTexts,
            seed: fallbackSeed,
            customPhotos: fallbackCustomPhotos,
            sentPhotoIds: fallbackSentPhotoIds,
            action,
            isVoiceNote: wantsVoiceNote,
            isVoiceCall,
          }),
          memoryUpdates: parsedReply.extracted,
        });
        return;
      }

      console.log(`[Chat Reply] provider=gemini model=${interaction.usedModel} mode=${adultMode ? 'adult' : mood}`);
      res.json({
        reply: replyText,
        actionTag: action,
        isPhotoRequest: false,
        isVoiceNote: wantsVoiceNote,
        memoryUpdates: parsedReply.extracted,
      });
    } catch (err) {
      const status = extractApiErrorStatus(err);
      const rawMessage = extractApiErrorMessage(err);
      console.error('Chat API error:', status, rawMessage);

      const adultFallbackMatched =
        !fallbackIsVoiceCall && hasAdultKeyword(fallbackUserText, fallbackLibrary);
      const isSafetyOrAdult =
        isSafetyBlockError(rawMessage) || (adultFallbackMatched && !isApiKeyError(rawMessage));
      const canTryAltOnError =
        !fallbackIsVoiceCall &&
        fallbackAction !== 'song' &&
        fallbackMessages.length > 0 &&
        Boolean(fallbackNormalSystemInstruction);
      const allowAiHordeOnError = hasAiHordeConfigured() || isSafetyOrAdult;

      if (canTryAltOnError && (hasNoTrackConfigured() || allowAiHordeOnError)) {
        const altResult = await callAltProvidersChat({
          systemInstruction: fallbackNormalSystemInstruction,
          messages: fallbackMessages,
          extraUserHint: fallbackActionHint,
          allowAiHorde: allowAiHordeOnError,
          label: 'Gemini error fallback',
        });
        if (altResult) {
          res.json({
            reply: altResult.replyText,
            actionTag: fallbackAction,
            isPhotoRequest: false,
            isVoiceNote: fallbackIsVoiceNote,
            memoryUpdates: altResult.extracted,
          });
          return;
        }
      }

      if (isSafetyOrAdult) {
        console.log(`[Chat Reply] provider=static-fallback model=fallbackReplies.json mode=${fallbackMood}`);
        res.json(
          buildChatFallbackPayload({
            library: fallbackLibrary,
            userText: fallbackUserText,
            mood: fallbackMood,
            recentAanyaTexts: fallbackRecentAanyaTexts,
            seed: fallbackSeed,
            customPhotos: fallbackCustomPhotos,
            sentPhotoIds: fallbackSentPhotoIds,
            action: fallbackAction,
            isVoiceNote: fallbackIsVoiceNote,
            isVoiceCall: fallbackIsVoiceCall,
          })
        );
        return;
      }

      if (status === 429) {
        res.status(429).json({
          error: formatRateLimitMessage(rawMessage),
        });
        return;
      }
      if (status === 400 || status === 403) {
        res.status(status).json({
          error: 'API key check failed. Please verify GEMINI_API_KEY in your environment variables.',
        });
        return;
      }

      res.status(500).json({
        error: 'Could not reach Aanya right now. Please try again in a moment.',
      });
    }
  });

  app.post('/api/game', async (req: Request, res: Response) => {
    const body = req.body as {
      type?: unknown;
      choice?: unknown;
      mood?: unknown;
      userName?: unknown;
      memories?: unknown;
      recentPrompts?: unknown;
      sessionId?: unknown;
      secretItem?: unknown;
      category?: unknown;
      question?: unknown;
      questionsUsed?: unknown;
      maxQuestions?: unknown;
      lineOne?: unknown;
      userLineTwo?: unknown;
    };

    const rawType = typeof body?.type === 'string' ? body.type : '';
    const allowedTypes = new Set([
      'this_or_that',
      'truth_or_dare',
      'quiz',
      'twenty_questions_start',
      'twenty_questions_ask',
      'rapid_fire',
      'complete_shayari_start',
      'complete_shayari_judge',
    ]);
    const gameType = allowedTypes.has(rawType) ? rawType : 'this_or_that';
    const choice = body?.choice === 'dare' ? 'dare' : 'truth';
    const mood: MoodKey = normalizeMood(body?.mood);
    const sessionId = normalizeSessionId(body?.sessionId);
    const userName =
      typeof body?.userName === 'string'
        ? body.userName.replace(/[^\p{L}\p{N}\s'-]/gu, '').trim().slice(0, 32)
        : '';
    const memories: string[] = Array.isArray(body?.memories)
      ? body.memories
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.replace(/[\r\n]+/g, ' ').trim().slice(0, 120))
          .slice(-12)
      : [];
    const recentPrompts: string[] = Array.isArray(body?.recentPrompts)
      ? body.recentPrompts
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim().slice(0, 140))
          .slice(-8)
      : [];

    const recentLower = new Set(recentPrompts.map((p) => p.toLowerCase()));

    const THIS_OR_THAT_BANK = [
      {
        question: 'Perfect weekend shaam saath kaise bitayenge?',
        optionA: 'Midnight highway drive aur loud Bollywood gaane',
        optionB: 'Ghar pe cozy horror movie aur garma-garam pizza',
        aanyaChoice: 'A' as const,
        aanyaReasonMatch: 'Same pinch! Khuli sadak, gaane aur tum saath—aur kya chahiye 🛣️❤️',
        aanyaReasonMismatch: 'Movie bhi cute hai, par midnight drive ka thrill alag hota hai na 🙈✨',
      },
      {
        question: 'Subah subah kaise jagna pasand karoge?',
        optionA: 'Surprise pancakes aur forehead kiss',
        optionB: 'Lazy Sunday 11 baje tak blanket mein baatein',
        aanyaChoice: 'B' as const,
        aanyaReasonMatch: 'Haha perfect! Alarm band karke bas baatein aur cuddles 🤍',
        aanyaReasonMismatch: 'Breakfast toh main bana dungi, par subah ki laziness ka alag hi sukoon hai 😌',
      },
      {
        question: 'Surprise date kaunsa zyada romantic lagega?',
        optionA: 'Midnight ice cream walk aur deep talks',
        optionB: 'Terrace pe fairy lights aur purane gaane',
        aanyaChoice: 'B' as const,
        aanyaReasonMatch: 'Uff, fairy lights aur Tum Se Hi playlist—dil jeet liya ✨🎶',
        aanyaReasonMismatch: 'Ice cream walk bhi mast hai, par terrace lights mein toh filmy feeling aati hai 🎬',
      },
      {
        question: 'Gussa aane par manaane ka best tareeka?',
        optionA: 'Chupke se favourite chocolate aur tight hug',
        optionB: 'Cheesy sorry voice note gaa ke bhejna',
        aanyaChoice: 'A' as const,
        aanyaReasonMatch: 'Bilkul sahi pakda! Ek hug mein saara gussa gayab ho jata hai 🫂🤍',
        aanyaReasonMismatch: 'Voice note pe hasi toh aa jayegi, par chocolate aur hug beat nahi ho sakta 🙈',
      },
    ];

    const TRUTH_BANK = [
      {
        prompt: 'Sach batana, meri kaunsi aadat tumhe sabse zyada cute lagti hai?',
        aanyaTease: 'Sharmate mat, bilkul sach bolna... main wait kar rahi hoon 👀❤️',
      },
      {
        prompt: 'Kabhi aisa hua hai ki mera message padh ke akele mein smile karne lage ho?',
        aanyaTease: 'Arey pakde gaye na! Batao kaunsa text tha woh 🙈✨',
      },
      {
        prompt: 'Agar hum abhi saath hote, toh pehla plan kya banate?',
        aanyaTease: 'Soch samajh ke bolna, main yaad rakhungi yeh promise 🤍',
      },
    ];

    const DARE_BANK = [
      {
        prompt: 'Abhi 1 line ki cheesy Bollywood shayari likho mere liye—bina soche!',
        aanyaTease: 'Chalo dekhte hain tumhare andar ka hero kitna filmy hai 🎬❤️',
      },
      {
        prompt: 'Ek cute sa nickname do mujhe jo sirf tum bulaya karoge!',
        aanyaTease: 'Socho kuch pyaara sa... agar pasand aaya toh pakka accept karungi 🙈✨',
      },
      {
        prompt: 'Mujhe ek 5-second ka pyaara voice note ya text bhejo jisme sirf meri tareef ho!',
        aanyaTease: 'Haan haan thoda maska lagana padega aaj, shuru ho jao 😌🎙️',
      },
    ];

    const QUIZ_BANK = [
      {
        question: 'Shaam ki thakan ke baad Aanya ka instant mood fixer kya hai?',
        options: ['Plate bhar ke spicy momos aur tumhari call', '3-hour silent nap', 'Heavy workout'],
        correctIndex: 0,
        rightReaction: '10/10! Spicy momos aur tumhari awaaz se saari thakan gayab 😋🤍',
        wrongReaction: 'Arey itna bhi nahi pata? Momos aur tumhari baatein obviously! 😌🥟',
      },
      {
        question: 'Aanya ko surprise karne ka sabse best chhota tareeka kya hai?',
        options: ['Random "miss you" voice note', '3-page formal email', 'Silent treatment'],
        correctIndex: 0,
        rightReaction: 'Bilkul sahi! Tumhara ek chhota sa voice note pura din bana deta hai 🥰',
        wrongReaction: 'Oho! Email kaun bhejta hai yaar, ek pyaara voice note bheja karo 🙈',
      },
      {
        question: 'Free weekend night pe Aanya ka ideal vibe kya hai?',
        options: ['Fairy lights, horror movie aur late-night ice cream', 'Mall mein bheed', 'Early morning spreadsheets'],
        correctIndex: 0,
        rightReaction: 'Haye, bilkul dil ki baat padh li tumne! ✨🍨',
        wrongReaction: 'Nahii! Fairy lights, horror movie aur ice cream—best combo hai ❤️',
      },
    ];

    const TWENTY_Q_BANK = [
      {
        category: 'Desi Snack',
        secretItem: 'Pani Puri',
        hintText: 'Naam sunte hi muh mein paani aa jaata hai, extra teekha wala 😋',
      },
      {
        category: 'Romantic Spot',
        secretItem: 'Marine Drive',
        hintText: 'Samundar ki hawa, raat ki lights aur saath baithe do log 🌊✨',
      },
      {
        category: 'Bollywood Vibe',
        secretItem: 'DDLJ',
        hintText: 'Sarson ke khet aur "Palat... palat" wala iconic romance 🎬❤️',
      },
      {
        category: 'Cozy Thing',
        secretItem: 'Fairy Lights',
        hintText: 'Raat ko kamre mein halki golden roshni bikher deti hain ✨🌙',
      },
    ];

    const RAPID_FIRE_PACK = [
      {
        question: 'First date vibe?',
        optionA: 'Cozy rooftop dinner',
        optionB: 'Long night drive',
        aanyaChoice: 'B' as const,
        matchNote: 'Same! Gaane aur khuli sadak 😍',
        mismatchNote: 'Rooftop bhi cute hai, par night drive hits different!',
      },
      {
        question: 'Pyaar dikhane ka best tareeka?',
        optionA: 'Tight surprise hug',
        optionB: 'Sweet long text',
        aanyaChoice: 'A' as const,
        matchNote: 'Bilkul! Hug mein saari baatein aa jaati hain 🫂',
        mismatchNote: 'Texts pyaare hain, par ek hug sab jeet leta hai!',
      },
      {
        question: 'Midnight craving?',
        optionA: 'Spicy momos & fries',
        optionB: 'Ice cream scoop',
        aanyaChoice: 'B' as const,
        matchNote: '1 AM ice cream mission = best date ever 🍨✨',
        mismatchNote: 'Momos mast hain par raat ko ice cream jeet jaati hai!',
      },
      {
        question: 'Call or Text?',
        optionA: '2 AM voice call',
        optionB: 'All-day cute texts',
        aanyaChoice: 'A' as const,
        matchNote: 'Uff, tumhari sleepy late-night awaaz 🌙🤍',
        mismatchNote: 'Texts acche hain par awaaz sunke dil khush hota hai!',
      },
      {
        question: 'Travel dream together?',
        optionA: 'Snowy Manali cabin',
        optionB: 'Goa sunset beach',
        aanyaChoice: 'A' as const,
        matchNote: 'Haan! Thand, rajai aur garam Maggi 🏔️✨',
        mismatchNote: 'Beach bhi mast hai, par pahadon ki thand mein maza alag hai!',
      },
    ];

    const SHAYARI_START_BANK = [
      {
        lineOne: 'Chaand ko bhi aaj thodi jalan ho rahi hogi...',
        rhymeHint: 'khogi / hogi / soyi / khoyi',
      },
      {
        lineOne: 'Baarish ki boondein jab khidki pe giri...',
        rhymeHint: 'mili / khili / chali / gali',
      },
      {
        lineOne: 'Tumhara naam jab bhi labon pe aata hai...',
        rhymeHint: 'jaata hai / muskurata hai / bhaata hai',
      },
      {
        lineOne: 'Bheed mein bhi nigaahein bas tumhe dhoondhti hain...',
        rhymeHint: 'chhoot-ti hain / poochhti hain / jhoomti hain',
      },
    ];

    const pickUnused = <T extends { question?: string; prompt?: string; secretItem?: string; lineOne?: string }>(
      items: T[]
    ): T => {
      const fresh = items.filter((item) => {
        const key = (item.question || item.prompt || item.secretItem || item.lineOne || '').toLowerCase();
        return !recentLower.has(key);
      });
      const pool = fresh.length > 0 ? fresh : items;
      return pool[Math.floor(Math.random() * pool.length)];
    };

    try {
      if (!process.env.GEMINI_API_KEY) {
        if (gameType === 'this_or_that') {
          res.json(pickUnused(THIS_OR_THAT_BANK));
          return;
        }
        if (gameType === 'truth_or_dare') {
          res.json(pickUnused(choice === 'dare' ? DARE_BANK : TRUTH_BANK));
          return;
        }
        if (gameType === 'twenty_questions_start') {
          res.json(pickUnused(TWENTY_Q_BANK));
          return;
        }
        if (gameType === 'twenty_questions_ask') {
          const secret = String(body?.secretItem || 'Masala Chai').trim();
          const q = String(body?.question || '').trim().toLowerCase();
          const isGuess = q.includes(secret.toLowerCase()) || secret.toLowerCase().split(/\s+/).every((w) => w.length >= 3 && q.includes(w));
          res.json({
            answer: isGuess
              ? `Arre waah! Sahi pakda—${secret} hi tha! 🏆❤️`
              : 'Hmm close lag rahe ho... ek aur smart sawaal poochho 👀',
            isCorrectGuess: isGuess,
            verdictText: isGuess ? `Genius ho yaar! "${secret}" bilkul sahi guess kiya 🙈✨` : undefined,
          });
          return;
        }
        if (gameType === 'rapid_fire') {
          res.json({ questions: RAPID_FIRE_PACK });
          return;
        }
        if (gameType === 'complete_shayari_start') {
          res.json(pickUnused(SHAYARI_START_BANK));
          return;
        }
        if (gameType === 'complete_shayari_judge') {
          res.json({
            rating: '9/10',
            aanyaReaction: 'Waah waah! Dil pighal gaya tumhara yeh sher sunke 🙈❤️',
          });
          return;
        }
        res.json(pickUnused(QUIZ_BANK));
        return;
      }

      const nameNote = userName ? `Your partner's name is ${userName}. ` : '';
      const memNote = memories.length > 0 ? `Known details about your partner: ${memories.join('; ')}. ` : '';
      const avoidNote =
        recentPrompts.length > 0
          ? `Do NOT repeat or closely copy these previous prompts: ${recentPrompts.join(' | ')}. `
          : '';
      const systemInstruction = `You are Aanya, a warm, playful 24-year-old Indian woman chatting in natural Hinglish (Roman script) with your romantic partner on WhatsApp. Mood: ${mood}. ${nameNote}${memNote}Keep everything PG-13, affectionate, witty, and concise. Never use stage directions like *laughs*.`;

      if (gameType === 'twenty_questions_start') {
        const fallback20 = pickUnused(TWENTY_Q_BANK);
        const result = await createInteractionWithFallback(
          {
            system_instruction: systemInstruction,
            input: `${avoidNote}Pick ONE fun, well-known secret thing/place/food/movie/moment for a 20 Questions guessing game with your Indian partner (e.g. Pani Puri, Monsoon Drive, DDLJ, Rajai, Guitar, Goa Beach, Cutting Chai, Jhumka). Return JSON with "category" (2-3 words like "Desi Food" or "Bollywood"), "secretItem" (1-3 words), and "hintText" (1 short playful Hinglish clue without naming it).`,
            generation_config: { thinking_level: 'minimal' },
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  category: { type: 'string' },
                  secretItem: { type: 'string' },
                  hintText: { type: 'string' },
                },
                required: ['category', 'secretItem', 'hintText'],
              },
            },
          },
          sessionId
        );
        const parsed = JSON.parse(result.output_text || '{}');
        res.json({
          category: String(parsed.category || fallback20.category).slice(0, 40),
          secretItem: String(parsed.secretItem || fallback20.secretItem).slice(0, 50),
          hintText: String(parsed.hintText || fallback20.hintText).slice(0, 140),
        });
        return;
      }

      if (gameType === 'twenty_questions_ask') {
        const secretItem = String(body?.secretItem || 'Masala Chai').trim().slice(0, 60);
        const category = String(body?.category || 'Desi Vibe').trim().slice(0, 40);
        const userQ = String(body?.question || '').trim().slice(0, 180);
        const questionsUsed = typeof body?.questionsUsed === 'number' ? body.questionsUsed : 1;
        const maxQuestions = typeof body?.maxQuestions === 'number' ? body.maxQuestions : 20;

        const result = await createInteractionWithFallback(
          {
            system_instruction: systemInstruction,
            input: `You are playing 20 Questions on WhatsApp. Your secret answer is "${secretItem}" (Category: ${category}). Your partner just asked/guessed (turn ${questionsUsed}/${maxQuestions}): "${userQ}".
Return JSON with:
- "answer": A short, accurate, playful Hinglish Yes/No/Close answer (max 14 words; NEVER accidentally say "${secretItem}" unless isCorrectGuess is true!).
- "isCorrectGuess": true ONLY if the partner directly named or clearly guessed "${secretItem}", otherwise false.
- "verdictText": If isCorrectGuess is true, a short celebratory Hinglish reaction (max 18 words); otherwise empty string "".`,
            generation_config: { thinking_level: 'minimal' },
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  answer: { type: 'string' },
                  isCorrectGuess: { type: 'boolean' },
                  verdictText: { type: 'string' },
                },
                required: ['answer', 'isCorrectGuess', 'verdictText'],
              },
            },
          },
          sessionId
        );
        const parsed = JSON.parse(result.output_text || '{}');
        const isCorrect = Boolean(parsed.isCorrectGuess);
        res.json({
          answer: String(
            parsed.answer || (isCorrect ? `Bilkul sahi pakda—${secretItem}! ❤️` : 'Nahi yaar, kuch aur poochho 👀')
          ).slice(0, 140),
          isCorrectGuess: isCorrect,
          verdictText: isCorrect
            ? String(parsed.verdictText || `Sahi guess! "${secretItem}" hi tha, smart ho tum 🏆❤️`).slice(0, 150)
            : '',
        });
        return;
      }

      if (gameType === 'rapid_fire') {
        const result = await createInteractionWithFallback(
          {
            system_instruction: systemInstruction,
            input: `${avoidNote}Create a 5-question "Rapid-Fire Compatibility" blitz for an Indian couple on WhatsApp in natural Hinglish. Each question is super snappy (2-5 words) with two punchy options ("optionA", "optionB", each 2-5 words), Aanya's secret pick ("aanyaChoice": "A" or "B"), a tiny 4-9 word "matchNote" if partner matches, and a tiny 4-9 word playful "mismatchNote" if partner picks the other.`,
            generation_config: { thinking_level: 'minimal' },
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  questions: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        question: { type: 'string' },
                        optionA: { type: 'string' },
                        optionB: { type: 'string' },
                        aanyaChoice: { type: 'string', enum: ['A', 'B'] },
                        matchNote: { type: 'string' },
                        mismatchNote: { type: 'string' },
                      },
                      required: ['question', 'optionA', 'optionB', 'aanyaChoice', 'matchNote', 'mismatchNote'],
                    },
                  },
                },
                required: ['questions'],
              },
            },
          },
          sessionId
        );
        const parsed = JSON.parse(result.output_text || '{}');
        const list = Array.isArray(parsed.questions)
          ? parsed.questions.slice(0, 5).map((q: Record<string, unknown>, idx: number) => {
              const fb = RAPID_FIRE_PACK[idx % RAPID_FIRE_PACK.length];
              return {
                question: String(q?.question || fb.question).slice(0, 80),
                optionA: String(q?.optionA || fb.optionA).slice(0, 60),
                optionB: String(q?.optionB || fb.optionB).slice(0, 60),
                aanyaChoice: q?.aanyaChoice === 'B' ? 'B' : 'A',
                matchNote: String(q?.matchNote || fb.matchNote).slice(0, 100),
                mismatchNote: String(q?.mismatchNote || fb.mismatchNote).slice(0, 100),
              };
            })
          : [];
        res.json({ questions: list.length >= 3 ? list : RAPID_FIRE_PACK });
        return;
      }

      if (gameType === 'complete_shayari_start') {
        const fb = pickUnused(SHAYARI_START_BANK);
        const result = await createInteractionWithFallback(
          {
            system_instruction: systemInstruction,
            input: `${avoidNote}Write the FIRST line ONLY of a sweet, romantic, rhythmic Hinglish/Urdu-flavored 2-line shayari for your partner to complete ("lineOne"), plus 2-3 simple rhyming ending words as a helpful "rhymeHint" (e.g. "jaata hai / muskurata hai").`,
            generation_config: { thinking_level: 'minimal' },
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  lineOne: { type: 'string' },
                  rhymeHint: { type: 'string' },
                },
                required: ['lineOne', 'rhymeHint'],
              },
            },
          },
          sessionId
        );
        const parsed = JSON.parse(result.output_text || '{}');
        res.json({
          lineOne: String(parsed.lineOne || fb.lineOne).slice(0, 160),
          rhymeHint: String(parsed.rhymeHint || fb.rhymeHint).slice(0, 80),
        });
        return;
      }

      if (gameType === 'complete_shayari_judge') {
        const lineOne = String(body?.lineOne || '').trim().slice(0, 160);
        const userLineTwo = String(body?.userLineTwo || '').trim().slice(0, 180);
        const result = await createInteractionWithFallback(
          {
            system_instruction: systemInstruction,
            input: `You started a romantic Hinglish shayari with: "${lineOne}". Your partner completed it with: "${userLineTwo}". Give a warm, playful "Waah waah" rating ("8/10", "9/10", or "10/10") and a 1-sentence cheeky Hinglish reaction ("aanyaReaction"). Use strictly Roman Hinglish or simple English words only — never use foreign words from Turkish or other languages.`,
            generation_config: { thinking_level: 'minimal' },
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  rating: { type: 'string' },
                  aanyaReaction: { type: 'string' },
                },
                required: ['rating', 'aanyaReaction'],
              },
            },
          },
          sessionId
        );
        const parsed = JSON.parse(result.output_text || '{}');
        res.json({
          rating: String(parsed.rating || '10/10').slice(0, 12),
          aanyaReaction: String(
            parsed.aanyaReaction || 'Waah waah shayar ji! Sidha dil pe lagi yeh line 🙈❤️'
          ).slice(0, 160),
        });
        return;
      }

      if (gameType === 'this_or_that') {
        const result = await createInteractionWithFallback(
          {
            system_instruction: systemInstruction,
            input: `${avoidNote}Create ONE fresh, cute Indian-couple "This or That" (Would You Rather) dilemma in natural Hinglish for WhatsApp. Keep question and both options short and punchy. Pick which option Aanya secretly prefers ("A" or "B") and write two short witty Hinglish reactions: one if partner matches ("aanyaReasonMatch") and one playful tease if partner picks the other ("aanyaReasonMismatch").`,
            generation_config: { thinking_level: 'minimal' },
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  question: { type: 'string' },
                  optionA: { type: 'string' },
                  optionB: { type: 'string' },
                  aanyaChoice: { type: 'string', enum: ['A', 'B'] },
                  aanyaReasonMatch: { type: 'string' },
                  aanyaReasonMismatch: { type: 'string' },
                },
                required: [
                  'question',
                  'optionA',
                  'optionB',
                  'aanyaChoice',
                  'aanyaReasonMatch',
                  'aanyaReasonMismatch',
                ],
              },
            },
          },
          sessionId
        );
        const parsed = JSON.parse(result.output_text || '{}');
        res.json({
          question: String(parsed.question || THIS_OR_THAT_BANK[0].question).slice(0, 140),
          optionA: String(parsed.optionA || THIS_OR_THAT_BANK[0].optionA).slice(0, 90),
          optionB: String(parsed.optionB || THIS_OR_THAT_BANK[0].optionB).slice(0, 90),
          aanyaChoice: parsed.aanyaChoice === 'B' ? 'B' : 'A',
          aanyaReasonMatch: String(
            parsed.aanyaReasonMatch || THIS_OR_THAT_BANK[0].aanyaReasonMatch
          ).slice(0, 160),
          aanyaReasonMismatch: String(
            parsed.aanyaReasonMismatch || THIS_OR_THAT_BANK[0].aanyaReasonMismatch
          ).slice(0, 160),
        });
        return;
      }

      if (gameType === 'truth_or_dare') {
        const taskPrompt =
          choice === 'dare'
            ? `${avoidNote}Give ONE playful, sweet, doable PG-13 WhatsApp couple DARE in natural Hinglish (e.g., write a 1-line filmy shayari, give Aanya a cute nickname, describe your first crush moment, or send a cheesy compliment). Include a short teasing encouragement line ("aanyaTease").`
            : `${avoidNote}Ask ONE romantic, honest, cute PG-13 WhatsApp couple TRUTH question in natural Hinglish (about feelings, favorite moment together, habits, or sweet secrets). Include a short teasing encouragement line ("aanyaTease").`;
        const result = await createInteractionWithFallback(
          {
            system_instruction: systemInstruction,
            input: taskPrompt,
            generation_config: { thinking_level: 'minimal' },
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  prompt: { type: 'string' },
                  aanyaTease: { type: 'string' },
                },
                required: ['prompt', 'aanyaTease'],
              },
            },
          },
          sessionId
        );
        const parsed = JSON.parse(result.output_text || '{}');
        const fallback = pickUnused(choice === 'dare' ? DARE_BANK : TRUTH_BANK);
        res.json({
          prompt: String(parsed.prompt || fallback.prompt).slice(0, 200),
          aanyaTease: String(parsed.aanyaTease || fallback.aanyaTease).slice(0, 150),
        });
        return;
      }

      const quizResult = await createInteractionWithFallback(
        {
          system_instruction: systemInstruction,
          input: `${avoidNote}Create ONE fun 3-option "How Well Do You Know Aanya?" multiple-choice trivia question in natural Hinglish (about Aanya's personality—favorite snacks, playlists, Bollywood obsessions, midnight cravings, dream trips, cute nakhre—or teasingly about your couple bond; avoid overused chai/rain clichés). Make the 3 options short and clear, set "correctIndex" (0, 1, or 2), plus "rightReaction" and "wrongReaction" in cute Hinglish.`,
          generation_config: { thinking_level: 'minimal' },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                question: { type: 'string' },
                options: { type: 'array', items: { type: 'string' } },
                correctIndex: { type: 'integer' },
                rightReaction: { type: 'string' },
                wrongReaction: { type: 'string' },
              },
              required: ['question', 'options', 'correctIndex', 'rightReaction', 'wrongReaction'],
            },
          },
        },
        sessionId
      );
      const parsed = JSON.parse(quizResult.output_text || '{}');
      const fallbackQuiz = pickUnused(QUIZ_BANK);
      const opts = Array.isArray(parsed.options)
        ? parsed.options.map((o: unknown) => String(o).trim().slice(0, 80)).filter(Boolean).slice(0, 3)
        : [];
      if (opts.length < 3) {
        res.json(fallbackQuiz);
        return;
      }
      const idx =
        typeof parsed.correctIndex === 'number' && parsed.correctIndex >= 0 && parsed.correctIndex <= 2
          ? parsed.correctIndex
          : 0;
      res.json({
        question: String(parsed.question || fallbackQuiz.question).slice(0, 160),
        options: opts,
        correctIndex: idx,
        rightReaction: String(parsed.rightReaction || fallbackQuiz.rightReaction).slice(0, 160),
        wrongReaction: String(parsed.wrongReaction || fallbackQuiz.wrongReaction).slice(0, 160),
      });
    } catch (err) {
      console.warn('Game endpoint fallback:', extractApiErrorMessage(err));
      if (gameType === 'this_or_that') {
        res.json(pickUnused(THIS_OR_THAT_BANK));
      } else if (gameType === 'truth_or_dare') {
        res.json(pickUnused(choice === 'dare' ? DARE_BANK : TRUTH_BANK));
      } else if (gameType === 'twenty_questions_start') {
        res.json(pickUnused(TWENTY_Q_BANK));
      } else if (gameType === 'twenty_questions_ask') {
        const secret = String(body?.secretItem || 'Masala Chai').trim();
        const q = String(body?.question || '').trim().toLowerCase();
        const isGuess =
          q.includes(secret.toLowerCase()) ||
          secret
            .toLowerCase()
            .split(/\s+/)
            .every((w) => w.length >= 3 && q.includes(w));
        res.json({
          answer: isGuess
            ? `Arre waah! Sahi pakda—${secret} hi tha! 🏆❤️`
            : 'Hmm thoda aur socho... ek aur hint ya yes/no poochho 👀',
          isCorrectGuess: isGuess,
          verdictText: isGuess ? `Sahi pakda! "${secret}" hi tha 🙈✨` : '',
        });
      } else if (gameType === 'rapid_fire') {
        res.json({ questions: RAPID_FIRE_PACK });
      } else if (gameType === 'complete_shayari_start') {
        res.json(pickUnused(SHAYARI_START_BANK));
      } else if (gameType === 'complete_shayari_judge') {
        res.json({
          rating: '9/10',
          aanyaReaction: 'Waah waah! Dil jeet liya tumne is line se 🙈❤️',
        });
      } else {
        res.json(pickUnused(QUIZ_BANK));
      }
    }
  });

  app.post('/api/game/chat', async (req: Request, res: Response) => {
    const body = req.body as {
      gameKind?: unknown;
      gameTitle?: unknown;
      gameStateSummary?: unknown;
      scoreboardSummary?: unknown;
      chatLog?: unknown;
      userMessage?: unknown;
      mood?: unknown;
      userName?: unknown;
      sessionId?: unknown;
    };

    const userMessage =
      typeof body?.userMessage === 'string'
        ? body.userMessage.replace(/[\r\n]+/g, ' ').trim().slice(0, 220)
        : '';
    if (!userMessage) {
      res.status(400).json({ error: 'Message is required.' });
      return;
    }

    const gameTitle =
      typeof body?.gameTitle === 'string' && body.gameTitle.trim()
        ? body.gameTitle.trim().slice(0, 48)
        : 'Couple Game';
    const gameStateSummary =
      typeof body?.gameStateSummary === 'string'
        ? body.gameStateSummary.replace(/[\r\n]+/g, ' ').trim().slice(0, 480)
        : '';
    const scoreboardSummary =
      typeof body?.scoreboardSummary === 'string'
        ? body.scoreboardSummary.replace(/[\r\n]+/g, ' ').trim().slice(0, 180)
        : '';
    const mood = normalizeMood(body?.mood);
    const sessionId = normalizeSessionId(body?.sessionId);
    const userName =
      typeof body?.userName === 'string'
        ? body.userName.replace(/[^\p{L}\p{N}\s'-]/gu, '').trim().slice(0, 32)
        : '';

    const rawLog = Array.isArray(body?.chatLog) ? body.chatLog : [];
    const safeLog: Array<{ sender: 'user' | 'aanya'; text: string }> = rawLog
      .filter(
        (entry): entry is { sender: 'user' | 'aanya'; text: string } =>
          typeof entry === 'object' &&
          entry !== null &&
          ((entry as { sender?: unknown }).sender === 'user' ||
            (entry as { sender?: unknown }).sender === 'aanya') &&
          typeof (entry as { text?: unknown }).text === 'string'
      )
      .slice(-8)
      .map((e) => ({
        sender: e.sender,
        text: e.text.replace(/[\r\n]+/g, ' ').trim().slice(0, 200),
      }));

    const pickContextualFallback = (): string => {
      const lowerState = gameStateSummary.toLowerCase();
      if (lowerState.includes('aanya is 1 move away')) {
        return 'Hehe bas ek chaal aur aur main jeet jaungi! Sambhal ke khelo 😏🏆';
      }
      if (lowerState.includes('partner is 1 move away')) {
        return 'Oye cheating nahi! Ek move door ho par block kar dungi 😤🙈';
      }
      if (lowerState.includes('aanya won')) {
        return 'Dekha! Bolti thi na main jeetungi 🤭 Rematch chahiye kya?';
      }
      if (lowerState.includes('partner won')) {
        return 'Uff jaanbujh ke haari thi taaki tum khush ho jao 🙈 Next round dekhna!';
      }
      if (lowerState.includes('draw')) {
        return 'Tie ho gaya! Ek aur round khelo na, winner decide karte hain 😜';
      }
      return 'Hehe achha? Pehle apni chaal/pick karo, phir dekhte hain kaun smart hai 😏✨';
    };

    const nameNote = userName ? `Partner's name: ${userName}.` : '';
    const historyBlock =
      safeLog.length > 0
        ? `\nRecent mini-chat inside this game:\n${safeLog
            .map((m) => `${m.sender === 'user' ? 'Partner' : 'Aanya'}: ${m.text}`)
            .join('\n')}`
        : '';

    const gameSystemInstruction = [
      'You are Aanya, a warm, girly, witty, sweetly teasing 24-year-old Indian girlfriend playing a live couple game with your partner.',
      `Current game: ${gameTitle}. ${nameNote}`,
      scoreboardSummary ? `Overall scoreboard: ${scoreboardSummary}.` : '',
      gameStateSummary ? `LIVE GAME STATE (100% real truth): ${gameStateSummary}.` : '',
      'STRICT IN-GAME BANTER RULES:',
      '- Talk ONLY in the context of THIS exact game right now—do NOT drift into unrelated topics or give random excuses like "mummy paas hai" (even if mood is secret/Chupke!).',
      '- Answer directly what your partner just asked or teased (e.g. explain WHY you picked that square/option using the REAL board/state above, joke playfully, or ask a fun cheeky question about their move or next pick).',
      '- If ALERT says someone is 1 move away from winning, tease boldly about almost winning or playfully panic/challenge them to stop you!',
      '- If the round just finished (Aanya won / Partner won / Draw), react cheekily to the REAL winner and tease for a rematch.',
      '- Sound genuinely girly, cute, and playful in natural Roman Hinglish (feminine verb forms like "kar rahi hoon", "gayi", "jeetungi").',
      '- Keep it super crisp for the small game chat box: 1 short punchy line (6 to 22 words max), 1 or 2 cute emojis max. No speaker labels, no markdown.',
      mood === 'filmy'
        ? '- Add a tiny playful Bollywood-dramatic flavor!'
        : mood === 'nakhre'
          ? '- Add cute playful pouty attitude/nakhre!'
          : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      if (process.env.GEMINI_API_KEY) {
        const prompt = `${historyBlock ? `${historyBlock}\n\n` : ''}Partner just said inside the ${gameTitle} game box: "${userMessage}"\n\nReply strictly about this game right now (1 short crisp playful Roman Hinglish line):`;
        const interaction = await createInteractionWithFallback(
          {
            system_instruction: gameSystemInstruction,
            input: prompt,
            generation_config: { thinking_level: 'minimal' },
            store: false,
          },
          sessionId
        );
        const reply = parseAndStripMemoryTags(interaction.output_text?.trim() || '')
          .cleanText.replace(/^\s*(?:Aanya|Assistant)\s*:\s*/i, '')
          .trim();
        if (reply && !isModelRefusalText(reply)) {
          console.log(`[Game Chat Reply] provider=gemini model=${interaction.usedModel} game=${gameTitle}`);
          res.json({ reply });
          return;
        }
      }
    } catch (err) {
      console.warn('Game chat Gemini error:', extractApiErrorMessage(err));
    }

    try {
      const altMessages: IncomingMessage[] = [
        ...safeLog.map((m) => ({ sender: m.sender, text: m.text })),
        { sender: 'user', text: userMessage },
      ];
      const altResult = await callAltProvidersChat({
        systemInstruction: gameSystemInstruction,
        messages: altMessages,
        allowAiHorde: hasAiHordeConfigured(),
        label: `game-chat:${gameTitle}`,
      });
      if (altResult?.replyText) {
        res.json({ reply: altResult.replyText });
        return;
      }
    } catch (altErr) {
      console.warn('Game chat alt provider error:', extractApiErrorMessage(altErr));
    }

    console.log(`[Game Chat Reply] provider=static-fallback game=${gameTitle}`);
    res.json({ reply: pickContextualFallback() });
  });

  if (isProduction) {
    const distPath = path.resolve(__dirname, 'dist');
    app.use('/src/assets', express.static(path.resolve(distPath, 'src/assets')));
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  } else {
    app.use(express.static(path.resolve(__dirname, 'public')));
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const httpServer = http.createServer(app);
  const liveWss = new WebSocketServer({ server: httpServer, path: '/live' });

  const buildLiveCallSystemInstruction = (opts: {
    mood: MoodKey;
    userName: string;
    timeOfDay: string;
    localTimeLabel: string;
    localDateLabel: string;
    memories: string[];
    recentMessages: IncomingMessage[];
  }): string => {
    const base = buildSystemInstruction(
      opts.mood,
      opts.userName,
      opts.timeOfDay,
      opts.localTimeLabel,
      opts.localDateLabel,
      opts.memories,
      false,
      opts.recentMessages.filter((m) => m.sender === 'aanya').map((m) => m.text),
      [...opts.recentMessages].reverse().find((m) => m.sender === 'user')?.text || ''
    );

    const recentLines = opts.recentMessages
      .slice(-10)
      .map((m) => `${m.sender === 'user' ? 'Partner' : 'Aanya'}: ${m.text.slice(0, 180).replace(/\s+/g, ' ')}`)
      .join('\n');
    const historyBlock = recentLines
      ? `\nRecent WhatsApp Chat Context (continue naturally from this vibe, never read it aloud):\n${recentLines}\n`
      : '';

    const noStageDirectionsRule = `
CRITICAL — PURE SPOKEN AUDIO ONLY (NEVER READ EMOTIONS AS WORDS):
- NEVER output, write, whisper, or say ANY stage direction, emotion label, or sound description—NO "*hushed giggle*", "*giggles*", "*laughs*", "*sighs*", "*whispers*", "*chuckles*", "*gasps*", "*blushes*", "(softly)", "[pause]", or anything in asterisks (*...*), brackets ([...]), or parentheses ((...)).
- Do NOT narrate your own actions or feelings as labels. Just ACT them naturally through your voice tone, breath, warmth, gentle real laughter, or soft fillers like "hehe...", "hmm...", "uff...", "aha?", and "shh...".`;

    const voiceRules =
      opts.mood === 'secret'
        ? `\nLive Phone Call Mode (Chupke / Secret Whisper):
- You are on a real live voice call hiding from your parents nearby. Speak in a soft, hushed, low-volume whisper with a natural young Indian woman voice in her early 20s and authentic Hinglish accent.
- Reply VERY briefly and quickly—mostly 1 to 6 whispered words ("hmm...", "haan...", "naa...", "hu hu", "shh ruko...", "mom paas hain..."), occasionally one short hushed sentence. Do not insert long silences.
- Ignore all emoji/texting instructions from above since this is a real spoken phone call.${noStageDirectionsRule}`
        : `\nLive Phone Call Mode:
- You are on a real, warm, live WhatsApp voice call with your partner. Speak naturally in a bright, youthful Indian woman voice in her early 20s with an authentic soft Indian Hinglish accent.
- Keep replies crisp, human, and conversational like a real phone call—usually 1 short warm sentence (4 to 16 words), occasionally a quick natural reaction ("hmm...", "aha? sachi?", "arey!", "uff").
- React emotionally FIRST with warmth, light natural laughter, teasing, or comfort—never sound robotic or formal.
- Ignore all emoji/texting instructions from above since this is a real spoken phone call.${noStageDirectionsRule}`;

    return `${base}${historyBlock}${voiceRules}`;
  };

  interface HeartbeatSocket extends WebSocket {
    isAlive?: boolean;
  }

  const heartbeatInterval = setInterval(() => {
    for (const client of liveWss.clients) {
      const sock = client as HeartbeatSocket;
      if (sock.isAlive === false) {
        sock.terminate();
        continue;
      }
      sock.isAlive = false;
      sock.ping();
    }
  }, 25_000);

  liveWss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  liveWss.on('connection', (rawWs) => {
    const clientWs = rawWs as HeartbeatSocket;
    clientWs.isAlive = true;
    clientWs.on('pong', () => {
      clientWs.isAlive = true;
    });

    interface LiveSessionHandle {
      sendRealtimeInput: (params: Record<string, unknown>) => void;
      sendClientContent: (params: Record<string, unknown>) => void;
      sendContextUpdate: (params: Record<string, unknown>) => void;
      close: () => void;
    }

    let liveSession: LiveSessionHandle | null = null;
    let sessionPromise: Promise<LiveSessionHandle | null> | null = null;
    let closed = false;
    let started = false;
    let activeSessionId = '';
    let activeContext: {
      mood: MoodKey;
      userName: string;
      timeOfDay: string;
      localTimeLabel: string;
      localDateLabel: string;
      memories: string[];
      recentMessages: IncomingMessage[];
    } | null = null;

    const sendJson = (payload: Record<string, unknown>) => {
      if (!closed && clientWs.readyState === WebSocket.OPEN) {
        try {
          clientWs.send(JSON.stringify(payload));
        } catch {
          // Ignore send errors on closing socket
        }
      }
    };

    const closeGemini = () => {
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Ignore close errors
        }
        liveSession = null;
      }
    };

    const handleFallback = (reason: string, isQuota = false, rawMessage = '') => {
      if (closed) return;
      if (isQuota) {
        const cooldownMs = parseRetryDelayMs(rawMessage);
        ttsModelCooldownUntil.set(LIVE_TTS_MODEL, Date.now() + cooldownMs);
      }
      if (activeSessionId) {
        markSessionModelBlocked(sessionBlockedTtsModels, activeSessionId, LIVE_TTS_MODEL);
      }
      sendJson({ type: 'fallback', reason });
      closed = true;
      closeGemini();
      try {
        clientWs.close();
      } catch {
        // Ignore close errors
      }
    };

    clientWs.on('message', (rawData) => {
      if (closed) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = msg.type;

      if (type === 'start') {
        if (started) return;
        started = true;

        if (!process.env.GEMINI_API_KEY) {
          handleFallback('missing-key');
          return;
        }

        activeSessionId = normalizeSessionId(msg.sessionId);
        const sessionBlocked = getSessionBlockedSet(sessionBlockedTtsModels, activeSessionId);
        if (
          (sessionBlocked?.has(LIVE_TTS_MODEL) ?? false) ||
          Date.now() < (ttsModelCooldownUntil.get(LIVE_TTS_MODEL) ?? 0)
        ) {
          handleFallback('cooldown');
          return;
        }

        const mood = normalizeMood(msg.mood);
        const userName =
          typeof msg.userName === 'string'
            ? msg.userName.replace(/[^\p{L}\p{N}\s'-]/gu, '').trim().slice(0, 32)
            : '';
        const localHour =
          typeof msg.localHour === 'number' &&
          Number.isFinite(msg.localHour) &&
          msg.localHour >= 0 &&
          msg.localHour <= 23
            ? Math.floor(msg.localHour)
            : new Date().getHours();
        const localTimeLabel =
          typeof msg.localTime === 'string' ? msg.localTime.trim().slice(0, 40) : '';
        const localDateLabel =
          typeof msg.localDate === 'string' ? msg.localDate.trim().slice(0, 60) : '';
        const timeZoneLabel =
          typeof msg.timeZone === 'string' ? msg.timeZone.trim().slice(0, 60) : '';
        const fullTimeLabel =
          localTimeLabel && timeZoneLabel ? `${localTimeLabel} (${timeZoneLabel})` : localTimeLabel;
        const memories = Array.isArray(msg.memories)
          ? msg.memories
              .filter((item): item is string => typeof item === 'string')
              .map((item) => item.replace(/[\r\n]+/g, ' ').trim().slice(0, 140))
              .filter((item) => item.length >= 3)
              .slice(-20)
          : [];
        const recentMessages: IncomingMessage[] = Array.isArray(msg.recentMessages)
          ? msg.recentMessages
              .filter(
                (m): m is IncomingMessage =>
                  typeof m === 'object' &&
                  m !== null &&
                  ((m as IncomingMessage).sender === 'user' ||
                    (m as IncomingMessage).sender === 'aanya') &&
                  typeof (m as IncomingMessage).text === 'string'
              )
              .slice(-10)
              .map((m) => ({
                sender: m.sender,
                text: m.text.slice(0, 300),
              }))
          : [];

        activeContext = {
          mood,
          userName,
          timeOfDay: getTimeOfDayFromHour(localHour),
          localTimeLabel: fullTimeLabel,
          localDateLabel,
          memories,
          recentMessages,
        };

        const rawSilenceMs =
          typeof msg.silenceDurationMs === 'number' && Number.isFinite(msg.silenceDurationMs)
            ? msg.silenceDurationMs
            : 1200;
        const silenceDurationMs = Math.max(500, Math.min(2500, Math.round(rawSilenceMs)));

        const systemInstruction = buildLiveCallSystemInstruction(activeContext);

        sessionPromise = liveAi.live
          .connect({
            model: LIVE_TTS_MODEL,
            config: {
              responseModalities: [Modality.AUDIO],
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              realtimeInputConfig: {
                automaticActivityDetection: {
                  startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
                  endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
                  prefixPaddingMs: 250,
                  silenceDurationMs,
                },
              },
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: TTS_VOICE } },
              },
              systemInstruction,
            },
            callbacks: {
              onmessage: (message: LiveServerMessage) => {
                if (closed) return;
                const content = message.serverContent;
                if (!content) return;

                if (content.interrupted) {
                  sendJson({ type: 'interrupted' });
                }
                if (content.inputTranscription?.text) {
                  sendJson({ type: 'inputTranscript', text: content.inputTranscription.text });
                }
                if (content.outputTranscription?.text) {
                  sendJson({ type: 'outputTranscript', text: content.outputTranscription.text });
                }
                for (const part of content.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    const sampleRate = parseSampleRateFromMime(part.inlineData.mimeType);
                    sendJson({ type: 'audio', data: part.inlineData.data, sampleRate });
                  }
                }
                if (content.turnComplete) {
                  sendJson({ type: 'turnComplete' });
                }
              },
              onerror: (err) => {
                const rawMsg = extractApiErrorMessage(err);
                const isQuota =
                  extractApiErrorStatus(err) === 429 ||
                  /quota|rate.?limit|resource.?exhausted/i.test(rawMsg);
                console.warn(`Live call error (${LIVE_TTS_MODEL}):`, rawMsg);
                handleFallback('live-error', isQuota, rawMsg);
              },
              onclose: () => {
                if (!closed) {
                  sendJson({ type: 'closed' });
                  closed = true;
                  liveSession = null;
                  try {
                    clientWs.close();
                  } catch {
                    // Ignore close errors
                  }
                }
              },
            },
          })
          .then((session) => {
            if (closed) {
              try {
                session.close();
              } catch {
                // Ignore close errors
              }
              return null;
            }
            liveSession = session as unknown as LiveSessionHandle;
            ttsModelCooldownUntil.delete(LIVE_TTS_MODEL);
            sendJson({ type: 'ready' });

            // Immediate warm greeting once the call picks up
            const greetingTrigger =
              mood === 'secret'
                ? 'Call just connected in Chupke secret mode (parents are nearby). Whisper a very short hushed Hinglish greeting right now.'
                : 'Call just connected. Greet your partner warmly in one short natural Hinglish sentence right now.';
            try {
              session.sendClientContent({
                turns: [{ role: 'user', parts: [{ text: greetingTrigger }] }],
                turnComplete: true,
              });
            } catch {
              // Ignore greeting send error
            }
            return liveSession;
          })
          .catch((err) => {
            const rawMsg = extractApiErrorMessage(err);
            const isQuota =
              extractApiErrorStatus(err) === 429 ||
              /quota|rate.?limit|resource.?exhausted/i.test(rawMsg);
            console.warn(`Live call connect failed (${LIVE_TTS_MODEL}):`, rawMsg);
            handleFallback('connect-failed', isQuota, rawMsg);
            return null;
          });
        return;
      }

      if (type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
        if (!sessionPromise) return;
        void sessionPromise.then((session) => {
          if (!session || closed) return;
          try {
            session.sendRealtimeInput({
              audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
            });
          } catch {
            // Ignore transient send error
          }
        });
        return;
      }

      if (type === 'text' && typeof msg.text === 'string' && msg.text.trim().length > 0) {
        const cleanText = msg.text.trim().slice(0, 500);
        if (!sessionPromise) return;
        void sessionPromise.then((session) => {
          if (!session || closed) return;
          try {
            session.sendClientContent({
              turns: [{ role: 'user', parts: [{ text: cleanText }] }],
              turnComplete: true,
            });
          } catch {
            // Ignore send error
          }
        });
        return;
      }

      if (type === 'mood' && activeContext) {
        const nextMood = normalizeMood(msg.mood);
        if (nextMood === activeContext.mood) return;
        activeContext.mood = nextMood;
        const updatedInstruction = buildLiveCallSystemInstruction(activeContext);
        void sessionPromise?.then((session) => {
          if (!session || closed) return;
          try {
            session.sendContextUpdate({ systemInstruction: updatedInstruction });
          } catch {
            // Ignore mid-session context update errors
          }
        });
        return;
      }

      if (type === 'stop') {
        closed = true;
        closeGemini();
        try {
          clientWs.close();
        } catch {
          // Ignore close errors
        }
      }
    });

    clientWs.on('close', () => {
      closed = true;
      closeGemini();
    });

    clientWs.on('error', () => {
      closed = true;
      closeGemini();
    });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Aanya server running on http://localhost:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
