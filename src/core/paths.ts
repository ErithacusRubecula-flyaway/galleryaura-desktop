/** Keeps every path-keyed table in step with files and folders that move on disk. */
import path from 'node:path';
import { cleanFolders } from './clean.ts';
import type { Ctx } from './context.ts';
import { all, get, hasTable, run, tx } from './db.ts';
import { parseFolders } from './images.ts';
import { getJson, setSetting } from './settings.ts';
import { baseName, dirPrefix, isWithin, normalizePath, samePath } from './util.ts';

export function findRootId(ctx: Ctx, folder: string): number | null {
  let best: { id: number; len: number } | null = null;
  for (const r of all<{ id: number; path: string }>(ctx.db, 'SELECT id, path FROM roots')) {
    if (isWithin(folder, r.path) && r.path.length > (best?.len ?? -1)) best = { id: r.id, len: r.path.length };
  }
  return best?.id ?? null;
}

/** Sent photos and waiting uploads of the frame integration, present only once that was opened. */
const FRAME_TABLES = ['aura_sync_ledger', 'aura_upload_queue'] as const;

/** Group links, frame records and duplicate cache follow a file from `from` to `to`. */
function relinkPath(ctx: Ctx, from: string, to: string): void {
  if (from === to) return;
  run(ctx.db, 'UPDATE OR IGNORE collection_images SET image_path = ? WHERE image_path = ?', to, from);
  run(ctx.db, 'DELETE FROM collection_images WHERE image_path = ?', from);
  for (const table of FRAME_TABLES) if (hasTable(ctx.db, table)) run(ctx.db, `UPDATE ${table} SET local_path = ? WHERE local_path = ?`, to, from);
  run(ctx.db, 'UPDATE OR REPLACE duplicate_hashes SET path = ? WHERE path = ?', to, from);
}

/** Index update after one file was moved or renamed. */
export function relocateFile(ctx: Ctx, from: string, to: string): void {
  tx(ctx.db, () => {
    const row = get<{ id: number; root_id: number }>(ctx.db, 'SELECT id, root_id FROM images WHERE path = ?', from);
    if (row) {
      const folder = path.win32.dirname(to);
      const name = path.win32.basename(to);
      // A stale or freshly scanned row at the destination would violate the unique path.
      run(ctx.db, 'DELETE FROM images WHERE path = ? AND id != ?', to, row.id);
      run(
        ctx.db, 'UPDATE images SET root_id = ?, path = ?, folder_path = ?, filename = ?, ext = ? WHERE id = ?',
        findRootId(ctx, folder) ?? row.root_id, to, folder, name, path.win32.extname(name).toLowerCase(), row.id,
      );
    }
    relinkPath(ctx, from, to);
  });
}

/** Index update after a directory was renamed: images, roots, linked group folders, ledger. */
export function relocateFolder(ctx: Ctx, from: string, to: string): void {
  const moved = (p: string) => (samePath(p, from) ? to : dirPrefix(to) + p.slice(dirPrefix(from).length));
  const low = from.toLowerCase();
  tx(ctx.db, () => {
    if (!samePath(from, to)) run(ctx.db, 'DELETE FROM images WHERE path_under(folder_path, ?)', to.toLowerCase());
    const update = ctx.db.prepare('UPDATE images SET path = ?, folder_path = ? WHERE id = ?');
    for (const r of all<{ id: number; path: string; folder_path: string }>(ctx.db, 'SELECT id, path, folder_path FROM images WHERE path_under(folder_path, ?)', low)) {
      update.run(moved(r.path), moved(r.folder_path), r.id);
    }
    const linked = new Set<string>();
    for (const r of all<{ p: string }>(ctx.db, 'SELECT DISTINCT image_path AS p FROM collection_images WHERE path_under(image_path, ?)', low)) linked.add(r.p);
    for (const table of FRAME_TABLES) {
      if (!hasTable(ctx.db, table)) continue;
      for (const r of all<{ p: string }>(ctx.db, `SELECT DISTINCT local_path AS p FROM ${table} WHERE path_under(local_path, ?)`, low)) linked.add(r.p);
    }
    for (const p of linked) relinkPath(ctx, p, moved(p));
    for (const c of all<{ id: number; folders_json: string }>(ctx.db, 'SELECT id, folders_json FROM collections')) {
      const folders = parseFolders(c.folders_json).map(normalizePath);
      if (!folders.some((f) => isWithin(f, from))) continue;
      const next = cleanFolders(folders.map((f) => (isWithin(f, from) ? moved(f) : f)));
      run(ctx.db, 'UPDATE collections SET folders_json = ? WHERE id = ?', JSON.stringify(next), c.id);
    }
    const targets = Object.entries(getJson<Record<string, string>>(ctx, 'quick_targets', {}));
    if (targets.some(([, f]) => isWithin(f, from))) {
      setSetting(ctx, 'quick_targets', JSON.stringify(Object.fromEntries(targets.map(([d, f]) => [d, isWithin(f, from) ? moved(f) : f]))));
    }
    for (const r of all<{ id: number; path: string; label: string }>(ctx.db, 'SELECT id, path, label FROM roots')) {
      if (!isWithin(r.path, from)) continue;
      const next = moved(r.path);
      // A label the user chose stays; the automatic one follows the folder name.
      const label = r.label === baseName(r.path) ? baseName(next) : r.label;
      run(ctx.db, 'UPDATE roots SET path = ?, label = ? WHERE id = ?', next, label, r.id);
    }
  });
}
