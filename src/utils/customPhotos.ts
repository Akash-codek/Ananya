import { STORAGE_KEYS } from '../constants';
import type { CustomAanyaPhoto } from '../types';

export const MAX_CUSTOM_PHOTOS = 6;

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
      .map((item) => ({
        id: item.id.slice(0, 64),
        dataUrl: item.dataUrl,
        label: typeof item.label === 'string' ? item.label.trim().slice(0, 80) : '',
      }));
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
