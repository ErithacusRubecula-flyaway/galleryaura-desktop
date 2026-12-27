import type { DatabaseSync } from 'node:sqlite';
import type { Emit } from '../shared/api.ts';

/** Everything that needs Electron or Windows is injected, so core, aura and mobile run in plain Node tests. */
export interface Platform {
  /** Recycle bin. Must reject when the file is still there afterwards. */
  trash(path: string): Promise<void>;
  /** Bound to the current Windows user. Throws when encryption is unavailable; never falls back to plain text. */
  encrypt(text: string): Promise<string>;
  decrypt(blob: string): Promise<string>;
}

export interface Dirs {
  data: string;
  /** <data>/gallery.db */
  db: string;
  thumbs: string;
  mobilePreviews: string;
  auraThumbs: string;
  backups: string;
}

export interface Ctx {
  db: DatabaseSync;
  dirs: Dirs;
  platform: Platform;
  emit: Emit;
  log(level: 'info' | 'warn' | 'error', message: string, detail?: unknown): void;
}

export const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp']);
export const THUMB_EDGE = 480;
export const THUMB_QUALITY = 80;
export const MOBILE_PREVIEW_EDGE = 1600;
export const MOBILE_PREVIEW_QUALITY = 82;
