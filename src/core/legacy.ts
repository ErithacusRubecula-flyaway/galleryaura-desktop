import { existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from '../shared/api.ts';
import { scheduleBackup } from './backup.ts';
import { cleanFolders, cleanHotkey, cleanInterval, cleanMode, cleanSortBy, cleanSortOrder } from './clean.ts';
import type { Ctx } from './context.ts';
import { all, get, hasTable, type Param, run, tx } from './db.ts';
import { parseFolders } from './images.ts';
import { findRootId } from './paths.ts';
import { insertRoot } from './roots.ts';
import { errText, normalizePath, nowSec, samePath, yieldLoop } from './util.ts';

type Old = Record<string, string | number | null>;

/** Same definition as the Python version; created here only to receive imported rows. */
const LEDGER = `
CREATE TABLE IF NOT EXISTS aura_sync_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT, frame_id TEXT NOT NULL, content_hash TEXT NOT NULL, local_path TEXT NOT NULL,
  local_image_id INTEGER, aura_asset_id TEXT NOT NULL, local_identifier TEXT, md5_hash TEXT,
  state TEXT NOT NULL DEFAULT 'selected', caption TEXT, uploaded_at REAL NOT NULL, updated_at REAL NOT NULL,
  UNIQUE(frame_id, content_hash));
CREATE INDEX IF NOT EXISTS idx_aura_ledger_path ON aura_sync_ledger(local_path);
CREATE INDEX IF NOT EXISTS idx_aura_ledger_imgid ON aura_sync_ledger(local_image_id);
CREATE INDEX IF NOT EXISTS idx_aura_ledger_asset ON aura_sync_ledger(frame_id, aura_asset_id);
`;

export async function importLegacyDb(ctx: Ctx, dbPath: string) {
  if (!existsSync(dbPath)) throw new AppError('not_found', `Datei nicht gefunden: ${dbPath}`);
  if (samePath(path.resolve(dbPath), path.resolve(ctx.dirs.db))) throw new AppError('invalid_input', 'Das ist die aktuelle Datenbank.');
  let old: DatabaseSync | null = null;
  try {
    try {
      old = new DatabaseSync(dbPath, { readOnly: true });
      if (!hasTable(old, 'roots') || !hasTable(old, 'images')) throw new AppError('invalid_input', 'Das ist keine GalleryAura-Datenbank.');
    } catch (e) {
      throw e instanceof AppError ? e : new AppError('invalid_input', 'Die Datenbank kann nicht gelesen werden.', errText(e));
    }
    return await takeOver(ctx, old);
  } finally {
    old?.close();
  }
}

async function takeOver(ctx: Ctx, old: DatabaseSync) {
  const counts = { roots: 0, images: 0, collections: 0, favorites: 0 };
  const rows = (table: string, order = ''): Old[] => (hasTable(old, table) ? all<Old>(old, `SELECT * FROM ${table} ${order}`) : []);

  const rootMap = new Map<number, number>();
  tx(ctx.db, () => {
    for (const r of rows('roots', 'ORDER BY length(path)')) {
      const { id, created } = insertRoot(ctx, normalizePath(String(r.path)), String(r.label ?? ''));
      rootMap.set(Number(r.id), id);
      if (!created) continue;
      counts.roots++;
      run(ctx.db, 'UPDATE roots SET added_at = ?, last_scanned_at = ? WHERE id = ?', Number(r.added_at ?? nowSec()), r.last_scanned_at ?? null, id);
    }
  });

  const known = new Map(all<{ id: number; path: string }>(ctx.db, 'SELECT id, path FROM images').map((r) => [r.path.toLowerCase(), r]));
  const imageMap = new Map<number, number>();
  const images = rows('images', 'ORDER BY id');
  for (let i = 0; i < images.length; i += 500) {
    tx(ctx.db, () => {
      for (const r of images.slice(i, i + 500)) {
        const file = normalizePath(String(r.path));
        const viewed = r.last_viewed_at === null || r.last_viewed_at === undefined ? null : Number(r.last_viewed_at);
        const favorite = r.is_favorite ? 1 : 0;
        let target = known.get(file.toLowerCase());
        if (target) {
          if (favorite) counts.favorites += run(ctx.db, 'UPDATE images SET is_favorite = 1 WHERE id = ? AND is_favorite = 0', target.id).changes;
          if (viewed !== null) run(ctx.db, 'UPDATE images SET last_viewed_at = max(coalesce(last_viewed_at, 0), ?) WHERE id = ?', viewed, target.id);
        } else {
          const folder = path.win32.dirname(file);
          const rootId = findRootId(ctx, folder) ?? rootMap.get(Number(r.root_id));
          if (rootId === undefined) continue;
          const values: Param[] = [
            rootId, file, folder, path.win32.basename(file), path.win32.extname(file).toLowerCase(),
            Number(r.size_bytes ?? 0), Number(r.mtime ?? 0), Number(r.ctime ?? 0), Number(r.width ?? 0), Number(r.height ?? 0),
            String(r.thumb_hash ?? ''), favorite, viewed,
          ];
          const id = run(
            ctx.db,
            `INSERT INTO images (root_id, path, folder_path, filename, ext, size_bytes, mtime, ctime, width, height, thumb_hash, is_favorite, last_viewed_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            ...values,
          ).id;
          target = { id, path: file };
          known.set(file.toLowerCase(), target);
          counts.images++;
          counts.favorites += favorite;
        }
        imageMap.set(Number(r.id), target.id);
      }
    });
    await yieldLoop();
  }
  const localPath = (p: string) => known.get(normalizePath(p).toLowerCase())?.path ?? normalizePath(p);

  tx(ctx.db, () => {
    const groupMap = new Map<number, number>();
    const byName = (name: string) => get<{ id: number }>(ctx.db, 'SELECT id FROM collections WHERE name = ?', name)?.id;
    const insertGroup = (g: Old, name: string, color: string, hotkey: string | null): number => {
      counts.collections++;
      const now = nowSec();
      return run(
        ctx.db,
        `INSERT INTO collections (name, color, hotkey, folders_json, include_subfolders, interval_seconds, mode, sort_by, sort_order,
           pip_x, pip_y, pip_width, pip_height, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        name, color, hotkey, JSON.stringify(cleanFolders(parseFolders(g.folders_json as string))), g.include_subfolders === 0 ? 0 : 1,
        cleanInterval(g.interval_seconds), cleanMode(g.mode), cleanSortBy(g.sort_by), cleanSortOrder(g.sort_order),
        g.pip_x ?? null, g.pip_y ?? null, g.pip_width ?? null, g.pip_height ?? null, Number(g.created_at ?? now), Number(g.updated_at ?? now),
      ).id;
    };
    for (const g of rows('collections', 'ORDER BY id')) {
      const name = String(g.name);
      let id = byName(name);
      if (id === undefined) {
        let hotkey = cleanHotkey(g.hotkey);
        if (hotkey && get(ctx.db, 'SELECT 1 AS x FROM collections WHERE hotkey = ?', hotkey)) hotkey = null;
        id = insertGroup(g, name, String(g.color || '#3b82f6'), hotkey);
      }
      groupMap.set(Number(g.id), id);
    }
    // Very old databases: slideshows that were never turned into groups.
    const migrated = hasTable(old, 'settings') && get(old, "SELECT 1 AS x FROM settings WHERE key = 'migrated_slideshows_v1'");
    if (!migrated) {
      for (const s of rows('slideshows')) if (byName(String(s.name)) === undefined) insertGroup(s, String(s.name), '#8b5cf6', null);
    }
    const link = ctx.db.prepare('INSERT OR IGNORE INTO collection_images (collection_id, image_path, added_at) VALUES (?, ?, ?)');
    for (const l of rows('collection_images')) {
      const id = groupMap.get(Number(l.collection_id));
      if (id !== undefined) link.run(id, localPath(String(l.image_path)), Number(l.added_at ?? nowSec()));
    }
    // Choices already made in the new version win. Safe mode is deliberately not taken over.
    for (const s of rows('settings')) {
      if (String(s.key).startsWith('conflict_')) run(ctx.db, 'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', String(s.key), String(s.value));
    }
    const ledger = rows('aura_sync_ledger');
    if (!ledger.length) return;
    ctx.db.exec(LEDGER);
    for (const l of ledger) {
      run(
        ctx.db,
        `INSERT OR IGNORE INTO aura_sync_ledger (frame_id, content_hash, local_path, local_image_id, aura_asset_id, local_identifier,
           md5_hash, state, caption, uploaded_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        String(l.frame_id), String(l.content_hash), localPath(String(l.local_path)), imageMap.get(Number(l.local_image_id)) ?? null,
        String(l.aura_asset_id), l.local_identifier ?? null, l.md5_hash ?? null, String(l.state ?? 'selected'), l.caption ?? null,
        Number(l.uploaded_at ?? nowSec()), Number(l.updated_at ?? nowSec()),
      );
    }
  });
  scheduleBackup(ctx);
  ctx.emit('groups-changed', null);
  ctx.emit('library-changed', { reason: 'legacy-import' });
  return counts;
}
