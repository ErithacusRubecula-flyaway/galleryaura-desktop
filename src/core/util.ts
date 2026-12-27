import { stat } from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../shared/api.ts';

const win = path.win32;

export const nowSec = (): number => Date.now() / 1000;
export const yieldLoop = (): Promise<void> => new Promise((r) => setImmediate(r));
export const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  if (typeof code === 'string' && code.startsWith('E') && !code.startsWith('ERR_')) {
    return new AppError('io', `Dateizugriff fehlgeschlagen (${code}).`, errText(e));
  }
  return new AppError('internal', 'Interner Fehler.', errText(e));
}

/** Backslashes, no trailing separator (except a drive root such as `C:\`). */
export function normalizePath(p: string): string {
  let n = win.normalize(p);
  if (/^[a-zA-Z]:\.?$/.test(n)) n = n.slice(0, 2) + '\\';
  if (n.length > 3 && n.endsWith('\\')) n = n.slice(0, -1);
  return n;
}
export const samePath = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
export const dirPrefix = (dir: string): string => (dir.endsWith('\\') ? dir : dir + '\\');
/** True when `p` is `dir` or lies below it. Literal comparison, ignoring case. */
export function isWithin(p: string, dir: string): boolean {
  return samePath(p, dir) || p.toLowerCase().startsWith(dirPrefix(dir).toLowerCase());
}
export const baseName = (p: string): string => win.basename(p) || p;

export async function statOrNull(p: string) {
  try {
    return await stat(p);
  } catch {
    return null;
  }
}
export const isDir = async (p: string): Promise<boolean> => (await statOrNull(p))?.isDirectory() ?? false;
export const isFile = async (p: string): Promise<boolean> => (await statOrNull(p))?.isFile() ?? false;

/** Runs `fn` over `items` with at most `limit` in flight. */
export async function mapLimit<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++] as T);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** Calls `send` at most every `ms`; the latest state is always delivered eventually. */
export function throttle(send: () => void, ms = 200): { poke(): void; flush(): void } {
  let last = 0;
  let timer: NodeJS.Timeout | null = null;
  const fire = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    last = Date.now();
    send();
  };
  return {
    poke() {
      const wait = last + ms - Date.now();
      if (wait <= 0 && !timer) fire();
      else timer ??= setTimeout(fire, Math.max(0, wait));
    },
    flush() {
      if (timer) fire();
    },
  };
}
