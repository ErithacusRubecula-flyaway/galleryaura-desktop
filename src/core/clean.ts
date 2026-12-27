import type { Collection, PlayMode, SortOrder } from '../shared/types.ts';
import { normalizePath } from './util.ts';

export const cleanHotkey = (h: unknown): string | null => {
  const s = h === null || h === undefined ? '' : String(h).trim();
  return /^[0-9]$/.test(s) ? s : null;
};
export function cleanFolders(folders: unknown): string[] {
  const seen = new Map<string, string>();
  for (const raw of Array.isArray(folders) ? folders : []) {
    const s = String(raw ?? '').trim();
    if (!s) continue;
    const norm = normalizePath(s);
    if (!seen.has(norm.toLowerCase())) seen.set(norm.toLowerCase(), norm);
  }
  return [...seen.values()];
}
export const cleanMode = (v: unknown): PlayMode => (v === 'sorted' ? 'sorted' : 'shuffle');
export const cleanSortBy = (v: unknown): Collection['sort_by'] => (v === 'mtime' || v === 'ctime' || v === 'size' ? v : 'name');
export const cleanSortOrder = (v: unknown): SortOrder => (v === 'desc' ? 'desc' : 'asc');
export const cleanInterval = (v: unknown): number => {
  const n = Number(v ?? 5);
  return Number.isFinite(n) ? Math.min(3600, Math.max(0.5, n)) : 5;
};
