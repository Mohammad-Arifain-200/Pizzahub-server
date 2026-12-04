import type { MenuItemStatus, PizzaCategory } from '../types/domain.js';

export const ALLOWED_CATEGORIES: readonly PizzaCategory[] = [
  'Classic Pizzas',
  'Vegetarian Pizzas',
  'Meat Lovers',
  'Specialty / Gourmet Pizzas',
  'Sides & Appetizers',
  'Beverages & Desserts',
];

export const ALLOWED_MENU_STATUSES: readonly MenuItemStatus[] = [
  'pending',
  'approved',
  'rejected',
  'inactive',
];

export function asSafeString(value: unknown, maxLen = 500): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

export function asSafeEmail(value: unknown): string {
  const email = asSafeString(value, 200).toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return '';
  return email;
}

export function isValidPassword(password: string): string | null {
  if (password.length < 6 || password.length > 128) {
    return 'Password must be between 6 and 128 characters.';
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password)) {
    return 'Password must include at least one uppercase and one lowercase letter.';
  }
  return null;
}

export function isValidCategory(value: unknown): value is PizzaCategory {
  return typeof value === 'string' && (ALLOWED_CATEGORIES as readonly string[]).includes(value);
}

export function isValidMenuStatus(value: unknown): value is MenuItemStatus {
  return typeof value === 'string' && (ALLOWED_MENU_STATUSES as readonly string[]).includes(value);
}

export function isSafeImageUrl(url: string): boolean {
  if (!url) return false;
  if (
    url.startsWith('/src/assets/') ||
    url.startsWith('/assets/') ||
    url.startsWith('/api/upload/file/')
  ) {
    return true;
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(url)) {
    return url.length <= 7_000_000;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isHostedImageUrl(url: string): boolean {
  if (!url || url.startsWith('data:')) return false;
  if (
    url.startsWith('/src/assets/') ||
    url.startsWith('/assets/') ||
    url.startsWith('/api/upload/file/')
  ) {
    return true;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeImageList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const valid: string[] = [];
  for (const item of raw.slice(0, 6)) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (isSafeImageUrl(trimmed)) {
        valid.push(trimmed);
      }
    }
  }
  return valid;
}

export function sanitizeHostedImageList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const valid: string[] = [];
  for (const item of raw.slice(0, 6)) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (isHostedImageUrl(trimmed)) {
        valid.push(trimmed);
      }
    }
  }
  return valid;
}

export function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
