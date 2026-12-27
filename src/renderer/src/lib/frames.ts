import type { AuraAsset, AuraFrame } from '@shared/types.ts';

export const INTERVALS = [[30, '30 s'], [60, '1 min'], [300, '5 min'], [900, '15 min'], [3600, '1 h'], [86400, '24 h']] as const;

/** The service reports 0/1 for landscape and 2/3 for portrait. */
export const isPortrait = (f: AuraFrame | null | undefined): boolean => f?.['orientation'] === 2 || f?.['orientation'] === 3;

export const asset = (f: AuraFrame | null | undefined): AuraAsset | null => (f?.['last_impression'] as { asset?: AuraAsset } | null | undefined)?.asset ?? null;

export const text = (f: Record<string, unknown> | null | undefined, key: string, fallback = ''): string => {
  const v = f?.[key];
  return v == null || v === '' ? fallback : String(v);
};
export const amount = (f: AuraFrame, key: string, fallback: number): number => {
  const v = f[key];
  return typeof v === 'number' ? v : fallback;
};

/** Width divided by height as the frame hangs, from texts like "16:10" or "landscape_16_10". */
export function frameRatio(f: AuraFrame | null | undefined): { ratio: number; label: string } {
  const tall = isPortrait(f);
  const m = /(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)/.exec(text(f, 'display_aspect_ratio'));
  let a = Number(m?.[1] ?? (tall ? 4 : 16));
  let b = Number(m?.[2] ?? (tall ? 5 : 10));
  if (!a || !b) [a, b] = tall ? [4, 5] : [16, 10];
  if (tall ? a > b : a < b) [a, b] = [b, a];
  return { ratio: a / b, label: `${a}:${b}` };
}

export function asleep(f: AuraFrame, now = new Date()): boolean {
  if (!f['scheduled_display_sleep']) return false;
  const minutes = (key: string) => {
    const m = /(\d{1,2}):(\d{2})/.exec(text(f, key));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const on = minutes('scheduled_display_on_at');
  const off = minutes('scheduled_display_off_at');
  if (on === null || off === null) return false;
  const t = now.getHours() * 60 + now.getMinutes();
  return off > on ? t >= off || t < on : t >= off && t < on;
}
