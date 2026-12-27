import { existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AppError } from '../shared/api.ts';
import type { BackupFile, BackupImportSummary, BackupPayload } from '../shared/types.ts';
import { cleanFolders, cleanHotkey, cleanInterval, cleanMode, cleanSortBy, cleanSortOrder } from './clean.ts';
import type { Ctx } from './context.ts';
import { all, get, run, tx } from './db.ts';
import { parseFolders } from './images.ts';
import { nowSec } from './util.ts';

/** Local time, e.g. 2026-12-27T14:03:59 */
const localIso = (): string => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
const fileStamp = (): string => localIso().replace('T', '_').replaceAll(':', '-');

export function buildBackupPayload(ctx: Ctx): BackupPayload {
  const collections = all<Record<string, unknown>>(ctx.db, 'SELECT * FROM collections ORDER BY id').map((r) => ({
    name: String(r.name),
    color: String(r.color),
    hotkey: (r.hotkey as string | null) ?? null,
    folders: parseFolders(r.folders_json as string),
    include_subfolders: !!r.include_subfolders,
    interval_seconds: Number(r.interval_seconds),
    mode: cleanMode(r.mode),
    sort_by: cleanSortBy(r.sort_by),
    sort_order: cleanSortOrder(r.sort_order),
  }));
  // No prototype: a group may be called "constructor".
  const links = Object.create(null) as Record<string, string[]>;
  for (const r of all<{ name: string; image_path: string }>(
    ctx.db, 'SELECT c.name, ci.image_path FROM collection_images ci JOIN collections c ON c.id = ci.collection_id ORDER BY c.id, ci.image_path',
  )) (links[r.name] ??= []).push(r.image_path);
  return {
    schema_version: 2,
    exported_at: localIso(),
    collections,
    collection_images: links,
    favorites: all<{ path: string }>(ctx.db, 'SELECT path FROM images WHERE is_favorite = 1').map((r) => r.path),
  };
}

/** Keeps the newest `keep` files of one kind; these are the app's own files in its data folder. */
function rotate(dir: string, pattern: RegExp, keep: number): void {
  for (const name of readdirSync(dir).filter((n) => pattern.test(n)).sort().slice(0, -keep)) {
    try {
      unlinkSync(path.join(dir, name));
    } catch { /* locked by a virus scanner: next time */ }
  }
}

export function writeBackupFile(ctx: Ctx, kind: 'manual' | 'auto'): string {
  mkdirSync(ctx.dirs.backups, { recursive: true });
  const stamp = fileStamp();
  let target = path.join(ctx.dirs.backups, kind === 'auto' ? `auto_backup_${stamp.slice(0, 10)}.json` : `manual_backup_${stamp}.json`);
  for (let n = 2; kind === 'manual' && existsSync(target); n++) target = path.join(ctx.dirs.backups, `manual_backup_${stamp}_${n}.json`);
  const tmp = `${target}.tmp`;
  writeFileSync(tmp, JSON.stringify(buildBackupPayload(ctx), null, 2), 'utf8');
  renameSync(tmp, target);
  if (kind === 'auto') rotate(ctx.dirs.backups, /^auto_backup_.*\.json$/, 14);
  return target;
}

/** Daily database snapshot plus JSON backup, run once at start. */
export function startupBackup(ctx: Ctx): void {
  const n = (sql: string) => get<{ n: number }>(ctx.db, sql)!.n;
  const groups = n('SELECT count(*) AS n FROM collections');
  if (groups || n('SELECT count(*) AS n FROM images WHERE is_favorite = 1')) writeBackupFile(ctx, 'auto');
  if (groups || n('SELECT count(*) AS n FROM images')) {
    const dir = path.join(ctx.dirs.backups, 'db');
    mkdirSync(dir, { recursive: true });
    const target = path.join(dir, `gallery_${fileStamp().slice(0, 10)}.db`);
    if (!existsSync(target)) {
      const tmp = `${target}.${Date.now()}.tmp`;
      run(ctx.db, 'VACUUM INTO ?', tmp);
      renameSync(tmp, target);
    }
    rotate(dir, /^gallery_.*\.db$/, 7);
  }
}

const timers = new WeakMap<Ctx, NodeJS.Timeout>();

/** Debounced JSON backup after any curation change. */
export function scheduleBackup(ctx: Ctx, delayMs = 4000): void {
  clearTimeout(timers.get(ctx));
  const timer = setTimeout(() => flushBackup(ctx), delayMs);
  timer.unref();
  timers.set(ctx, timer);
}

export function flushBackup(ctx: Ctx): void {
  const timer = timers.get(ctx);
  if (!timer) return;
  clearTimeout(timer);
  timers.delete(ctx);
  try {
    writeBackupFile(ctx, 'auto');
  } catch (e) {
    ctx.log('error', 'Automatische Sicherung fehlgeschlagen', e);
    ctx.emit('backup-failed', { message: e instanceof Error ? e.message : String(e) });
  }
}

export function importBackupPayload(ctx: Ctx, payload: unknown): BackupImportSummary {
  const p = payload as Partial<BackupPayload> | null;
  if (!p || typeof p !== 'object' || !Array.isArray(p.collections)) {
    throw new AppError('invalid_input', 'Das ist keine gültige Sicherungsdatei.');
  }
  const summary: BackupImportSummary = { collections: 0, links: 0, favorites: 0 };
  const now = nowSec();
  tx(ctx.db, () => {
    for (const c of p.collections ?? []) {
      const name = String(c?.name ?? '').trim();
      if (!name || get(ctx.db, 'SELECT 1 AS x FROM collections WHERE name = ?', name)) continue;
      let hotkey = cleanHotkey(c.hotkey);
      if (hotkey && get(ctx.db, 'SELECT 1 AS x FROM collections WHERE hotkey = ?', hotkey)) hotkey = null;
      run(
        ctx.db,
        `INSERT INTO collections (name, color, hotkey, folders_json, include_subfolders, interval_seconds, mode, sort_by, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        name, String(c.color || '#3b82f6'), hotkey, JSON.stringify(cleanFolders(c.folders)), c.include_subfolders === false ? 0 : 1,
        cleanInterval(c.interval_seconds), cleanMode(c.mode), cleanSortBy(c.sort_by), cleanSortOrder(c.sort_order), now, now,
      );
      summary.collections++;
    }
    const known = new Map(all<{ path: string }>(ctx.db, 'SELECT path FROM images').map((r) => [r.path.toLowerCase(), r.path]));
    const insert = ctx.db.prepare('INSERT OR IGNORE INTO collection_images (collection_id, image_path, added_at) VALUES (?, ?, ?)');
    for (const [name, paths] of Object.entries(p.collection_images ?? {})) {
      const group = get<{ id: number }>(ctx.db, 'SELECT id FROM collections WHERE name = ?', name);
      if (!group || !Array.isArray(paths)) continue;
      for (const raw of paths) {
        if (typeof raw !== 'string' || !raw) continue;
        summary.links += Number(insert.run(group.id, known.get(raw.toLowerCase()) ?? raw, now).changes);
      }
    }
    const mark = ctx.db.prepare('UPDATE images SET is_favorite = 1 WHERE path = ? AND is_favorite = 0');
    for (const raw of Array.isArray(p.favorites) ? p.favorites : []) {
      const file = known.get(String(raw).toLowerCase());
      if (file) summary.favorites += Number(mark.run(file).changes);
    }
  });
  scheduleBackup(ctx);
  ctx.emit('groups-changed', null);
  ctx.emit('library-changed', { reason: 'backup-import' });
  return summary;
}

export function listBackups(ctx: Ctx): BackupFile[] {
  if (!existsSync(ctx.dirs.backups)) return [];
  return readdirSync(ctx.dirs.backups)
    .filter((n) => n.toLowerCase().endsWith('.json'))
    .map((filename) => {
      const file = path.join(ctx.dirs.backups, filename);
      const s = statSync(file);
      return { filename, path: file, size_bytes: s.size, mtime: s.mtimeMs / 1000 };
    })
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, 30);
}
