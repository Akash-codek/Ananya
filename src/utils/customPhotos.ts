import { STORAGE_KEYS } from '../constants';
import type { AanyaMood, CustomAanyaPhoto, CustomPhotoCategory } from '../types';

export const MAX_CUSTOM_PHOTOS = 15;

export function parseKeywordsInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;\n]+/)) {
    const cleaned = part.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 40);
    if (cleaned.length >= 2 && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
      if (out.length >= 15) break;
    }
  }
  return out;
}

export function formatKeywordsInput(keywords?: string[]): string {
  return Array.isArray(keywords) && keywords.length > 0 ? keywords.join(', ') : '';
}

export function loadCustomAvatar(): string | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.customAvatar);
    if (raw && raw.startsWith('data:image/')) {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

export function saveCustomAvatar(dataUrl: string | null): boolean {
  try {
    if (!dataUrl) {
      localStorage.removeItem(STORAGE_KEYS.customAvatar);
    } else {
      localStorage.setItem(STORAGE_KEYS.customAvatar, dataUrl);
    }
    return true;
  } catch {
    return false;
  }
}

export function loadCustomPhotos(): CustomAanyaPhoto[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.customPhotos);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is CustomAanyaPhoto =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as CustomAanyaPhoto).id === 'string' &&
          typeof (item as CustomAanyaPhoto).dataUrl === 'string' &&
          (item as CustomAanyaPhoto).dataUrl.startsWith('data:image/')
      )
      .slice(0, MAX_CUSTOM_PHOTOS)
      .map((item) => {
        const category: CustomPhotoCategory =
          item.category === 'private' ? 'private' : 'selfie';
        const keywords = Array.isArray(item.keywords)
          ? parseKeywordsInput(
              item.keywords.filter((k): k is string => typeof k === 'string').join(', ')
            )
          : [];
        return {
          id: item.id.slice(0, 64),
          dataUrl: item.dataUrl,
          label: typeof item.label === 'string' ? item.label.trim().slice(0, 80) : '',
          category,
          keywords: keywords.length > 0 ? keywords : undefined,
          aiDescription:
            typeof item.aiDescription === 'string'
              ? item.aiDescription.trim().slice(0, 260)
              : undefined,
          statusCaption:
            typeof item.statusCaption === 'string'
              ? item.statusCaption.trim().slice(0, 180)
              : undefined,
          addedAt:
            typeof item.addedAt === 'number' && Number.isFinite(item.addedAt)
              ? item.addedAt
              : undefined,
        };
      });
  } catch {
    return [];
  }
}

export function saveCustomPhotos(photos: CustomAanyaPhoto[]): boolean {
  try {
    localStorage.setItem(STORAGE_KEYS.customPhotos, JSON.stringify(photos.slice(0, MAX_CUSTOM_PHOTOS)));
    return true;
  } catch {
    return false;
  }
}

export async function analyzeCustomPhoto(
  dataUrl: string,
  label: string,
  mood: AanyaMood,
  userName: string
): Promise<{ aiDescription?: string; statusCaption?: string }> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetch('/api/photo-analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl, label, mood, userName }),
        signal: controller.signal,
      });
      if (!response.ok) return {};
      const data = (await response.json()) as {
        aiDescription?: unknown;
        statusCaption?: unknown;
      };
      return {
        aiDescription:
          typeof data.aiDescription === 'string' && data.aiDescription.trim()
            ? data.aiDescription.trim().slice(0, 260)
            : undefined,
        statusCaption:
          typeof data.statusCaption === 'string' && data.statusCaption.trim()
            ? data.statusCaption.trim().slice(0, 180)
            : undefined,
      };
    } finally {
      window.clearTimeout(timer);
    }
  } catch {
    return {};
  }
}

export async function compressImageFile(
  file: File,
  maxDimension: number,
  quality = 0.82
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file (JPG, PNG, or WebP).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read this image.'));
      el.src = objectUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) {
      throw new Error('Image appears empty.');
    }

    const scale = Math.min(1, maxDimension / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas unavailable in this browser.');
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
